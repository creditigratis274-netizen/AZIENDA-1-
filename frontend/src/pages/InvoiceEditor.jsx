import { useEffect, useState, useMemo, useRef } from "react";
import { InvoiceDocument } from "@/components/InvoiceDocument";
import { QuotationDocument } from "@/components/QuotationDocument";
import { ExpiredQuotationModal } from "@/components/ExpiredQuotationModal";
import { DeliveryNote, orderLines } from "@/components/DeliveryNote";
import { elementToPdf, printElement } from "@/lib/pdf";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { fmtMoney, fmtDate, fmtDateTime, today, newKey, STATUS_META, documentFilename } from "@/lib/format";
import {
  defaultInvoicePaymentTerms,
  includePreviousInvoiceBalanceByDefault,
  invoiceCustomerBalanceLabels,
  invoiceStockDeductionEnabled,
  companyProfileName,
  usesFreeformInvoiceItems,
  usesPriceZones,
  usesUnifiedPriceList,
} from "@/lib/company";
import { PAYMENT_METHODS } from "@/lib/paymentMethods";
import { availableAdvancePayment } from "@/lib/advancePayments.mjs";
import { canReinstateInvoicePayment, invoicePaymentActionPath } from "@/lib/paymentActions.mjs";
import { invoiceOrderIdsFromSource } from "@/lib/invoiceSource.mjs";
import {
  QUOTATION_STATUS_META,
  quotationAvailabilityStatus,
  quotationValidUntil,
} from "@/lib/quotationMath.mjs";
import { useAuth } from "@/context/AuthContext";
import { Card, Btn, Input, Select, Textarea, Badge, Modal } from "@/components/common";
import { Copy, Download, Save, Send, CreditCard, Plus, Trash2, ArrowLeft, Ban, Printer, AlertTriangle, Pencil, X, History, Eye, EyeOff, Archive, Check, SlidersHorizontal } from "lucide-react";
import {
  canonicalInvoiceCategory,
  canonicalInvoiceSize,
  sameInvoicePriceCategory,
  invoiceCategoriesFor,
  invoicePriceCategory,
  invoiceSizesFor,
  invoiceStockLinesChanged,
  isManualInvoicePrice,
  lookupInvoicePrice,
  resolveInvoiceLineForIssue,
} from "@/lib/invoicePricing.mjs";

const isOpeningBalancePlaceholder = (item) => !item.category && !item.size && item.description?.trim().toLowerCase() === "opening balance";
const AUDIT_FIELD_LABELS = {
  customer_name: "Customer",
  date: "Invoice date",
  due_date: "Due date",
  zone: "Price zone",
  payment_terms: "Payment terms",
  reference: "Reference",
  destination: "Delivery address",
  notes: "Notes",
  discount: "Discount",
  extra_charges: "Additional charges",
  delivery_fee: "Delivery fee",
  made_by: "Made by",
  client_number: "Client number",
  assigned_driver_name: "Assigned driver",
  tax_enabled: "Tax enabled",
  tax_rate: "Tax rate",
  include_previous_balance: "Show previous invoice BLN",
  total: "Invoice total",
  items: "Products and prices",
  cod_amount_due: "Cash to collect",
  cod_amount_collected: "Cash collected",
  status: "Status",
};
const auditFieldLabel = (field) => AUDIT_FIELD_LABELS[field]
  || field.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const auditActionLabel = (action) => ({
  invoice_created: "Created invoice",
  invoice_edited: "Edited invoice",
  invoice_issued: "Issued invoice",
  invoice_voided: "Voided invoice",
}[action] || action.replaceAll("_", " "));
const auditValue = (field, value) => {
  if (value == null || value === "") return "—";
  if (field === "items" && Array.isArray(value)) {
    return value.length
      ? value.map((item, index) => {
        const product = [item.category, item.size].filter(Boolean).join(" · ") || item.description || "Product";
        const quantity = Number(item.qty) || 0;
        const price = Number(item.unit_price) || 0;
        const total = item.line_total == null ? quantity * price : Number(item.line_total) || 0;
        return `${index + 1}. ${quantity} × ${product} — ${fmtMoney(price)} each (line total ${fmtMoney(total)})${item.price_override ? " · manual price" : ""}`;
      }).join("\n")
      : "No products";
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (["total", "discount", "extra_charges", "delivery_fee", "cod_amount_due", "cod_amount_collected"].includes(field)) {
    return fmtMoney(value);
  }
  if (Array.isArray(value)) return value.length ? value.join(", ") : "—";
  if (typeof value === "object") return Object.entries(value).map(([key, item]) => `${auditFieldLabel(key)}: ${item}`).join("\n");
  return String(value);
};

const emptyItem = (category = "Simple/Mix color") => ({ qty: 1, category, size: "", description: "", unit_price: 0, price_override: false, tax: false, _needsConfig: false });
const INTERCOMPANY_COMPANIES = [
  { id: "superiqfoam", name: "SUPERIQFOAM" },
  { id: "iqfoam-manufactoring", name: "IQFOAM MANUFACTURING" },
  { id: "iqfoam-whole-sallers", name: "IQFOAM WHOLESALERS" },
  { id: "imraan-plastics", name: "IMRAAN PLASTICS" },
];

const isIntercompanyNotificationFailure = (error) =>
  error.response?.data?.detail?.code === "INVOICE_DELIVERY_NOTIFICATIONS_FAILED";

export default function InvoiceEditor({
  express = false,
}) {
  const { user } = useAuth();
  const isGlobalOwner = !!(user?.is_primary_owner && user?.is_owner && !user?.is_worker);
  const isInvoiceOwner = user?.is_owner || user?.is_company_owner || user?.role === "owner";
  const unifiedPriceList = usesUnifiedPriceList(user?.company_id);
  const priceZonesEnabled = usesPriceZones(user?.company_id);
  const freeformInvoiceItems = usesFreeformInvoiceItems(user?.company_id);
  const stockDeductionEnabled = invoiceStockDeductionEnabled(user?.company_id);
  const makeEmptyItem = () => emptyItem(freeformInvoiceItems ? "" : undefined);
  const { id } = useParams();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const initialDate = today();
  const isNewQuotation = !id && sp.get("quotation") === "1";
  const invoicesPath = express ? "/express-invoices" : "/invoices";
  const [customers, setCustomers] = useState([]);
  const [zoneFromLastInvoice, setZoneFromLastInvoice] = useState(false);
  const [drivers, setDrivers] = useState([]);
  const [deliveryNotes, setDeliveryNotes] = useState([]);
  const [quotations, setQuotations] = useState([]);
  const [loadingDeliveryNotes, setLoadingDeliveryNotes] = useState(false);
  const [selectedDeliveryNote, setSelectedDeliveryNote] = useState("");
  const [previousInvoices, setPreviousInvoices] = useState([]);
  const [customerBalanceBeforeInvoice, setCustomerBalanceBeforeInvoice] = useState(0);
  const [advancePaymentAmount, setAdvancePaymentAmount] = useState(0);
  const [showAdvancePayment, setShowAdvancePayment] = useState(false);
  const [loadingPreviousInvoices, setLoadingPreviousInvoices] = useState(false);
  const [prices, setPrices] = useState([]);
  const [customerInvoicePrices, setCustomerInvoicePrices] = useState([]);
  const [stockItems, setStockItems] = useState([]);
  const [settings, setSettings] = useState({});
  const [intercompanyRecipientId, setIntercompanyRecipientId] = useState("");
  const [inv, setInv] = useState(() => ({
    customer_id: "", customer_name: "", customer_phone: "", customer_city: "", date: initialDate,
    due_date: isNewQuotation ? quotationValidUntil(initialDate) : initialDate, zone: 1,
    payment_terms: defaultInvoicePaymentTerms(user?.company_id), reference: "", notes: "", items: [makeEmptyItem()],
    discount: 0, extra_charges: 0, delivery_fee: 0,
    made_by: user?.is_worker ? (user.name || user.username || user.email || "") : "",
    client_number: "", assigned_driver_id: "", assigned_driver_name: "",
    idempotency_key: newKey(), tax_enabled: false, tax_rate: 15, status: "draft",
    amount_paid: 0, number: null, include_previous_balance: includePreviousInvoiceBalanceByDefault(user?.company_id),
  }));
  const [payRecords, setPayRecords] = useState([]);
  const [invoiceAudit, setInvoiceAudit] = useState([]);
  const [payModal, setPayModal] = useState(null);
  const [nextNum, setNextNum] = useState("");
  const [pendingSave, setPendingSave] = useState(null);
  const [pendingCustomerPriceSave, setPendingCustomerPriceSave] = useState(null);
  const [pendingStockSubmit, setPendingStockSubmit] = useState(null);
  const [pendingNegativeStock, setPendingNegativeStock] = useState(null);
  const [pendingUnmatchedStock, setPendingUnmatchedStock] = useState(null);
  const [downloadIssuedDraft, setDownloadIssuedDraft] = useState(false);
  const [pdfAutoDownload, setPdfAutoDownload] = useState(false);
  const [expiredQuotationPromptOpen, setExpiredQuotationPromptOpen] = useState(false);
  const docRef = useRef(null);
  const zoneLookupRef = useRef(0);
  const advancePaymentCustomerRef = useRef("");
  const saveLockRef = useRef(false);
  const pdfBusyRef = useRef(false);
  const deliveryNoteReturnToInvoicesRef = useRef(false);
  const expiredQuotationPdfConfirmedRef = useRef(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const isQuotation = inv.document_type === "quotation" || (!id && sp.get("quotation") === "1");
  const quotationIsExpired = () => isQuotation
    && quotationAvailabilityStatus(inv.due_date, inv.date, today()) === "expired";
  const [editing, setEditing] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [editAuthOpen, setEditAuthOpen] = useState(false);
  const [supervisorPassword, setSupervisorPassword] = useState("");
  const [editAuthorization, setEditAuthorization] = useState("");
  const [pendingInvoiceAction, setPendingInvoiceAction] = useState(null);
  const [authorizingEdit, setAuthorizingEdit] = useState(false);
  const [compactPreview, setCompactPreview] = useState(false);
  const deliveryNoteRef = useRef(null);
  const locked = !!id && !editing;
  const invoiceItemPriceLocked = user?.is_worker && !user?.can_edit_invoice_prices;

  useEffect(() => {
    if (!id && user?.is_worker) {
      const madeBy = user.name || user.username || user.email || "";
      setInv((current) => current.made_by === madeBy
        ? current
        : { ...current, made_by: madeBy });
    }
  }, [id, user?.email, user?.is_worker, user?.name, user?.username]);

  const prepareForEdit = (invoice) => invoice.opening_balance
    ? { ...invoice, opening_balance: false, reference: "", notes: "", items: [makeEmptyItem()] }
    : invoice;

  const refreshInvoiceAudit = () => {
    if (!id || !isInvoiceOwner) return;
    api.getUncached(`/invoices/${id}/audit`)
      .then(setInvoiceAudit)
      .catch((error) => toast.error(`Could not load invoice audit history: ${apiError(error)}`));
  };

  useEffect(() => {
    api.get("/customers")
      .then(setCustomers)
      .catch((error) => toast.error(`Could not load customers: ${apiError(error)}`));
    Promise.all([api.getUncached("/prices"), api.getUncached("/settings"), api.get("/drivers")])
      .then(([p, s, d]) => {
        setPrices(p); setSettings(s); setDrivers(d.filter((driver) => driver.active !== false));
        if (!id) setInv((prev) => ({
          ...prev,
          tax_enabled: sp.get("quotation") === "1" ? true : s.tax_enabled,
          tax_rate: s.tax_rate,
        }));
      })
      .catch((error) => toast.error(apiError(error)));
    api.getUncached("/stock")
      .then(setStockItems)
      .catch((error) => toast.error(`Could not load stock products for invoices: ${apiError(error)}`));
    setEditing(false);
    if (id && isInvoiceOwner) {
      setInvoiceAudit([]);
      refreshInvoiceAudit();
    } else {
      setInvoiceAudit([]);
    }
    if (id) api.get(`/invoices/${id}`).then((d) => {
      if ((d.invoice_type || "standard") !== (express ? "express" : "standard")) {
        toast.error("This invoice belongs to a different invoice section");
        nav(express ? "/invoices" : "/express-invoices", { replace: true });
        return;
      }
      const loaded = { ...d, zone: priceZonesEnabled ? d.zone : 1, items: (d.items || []).map((item) => ({
        ...item,
        category: freeformInvoiceItems ? "" : ["Standard", "Simple"].includes(item.category) ? "Simple/Mix color" : item.category,
        size: freeformInvoiceItems ? "" : item.size,
        description: freeformInvoiceItems
          ? item.description || [item.category, item.size].filter(Boolean).join(" ")
          : item.description,
      })) };
      setInv(loaded);
      setPayRecords(d.payment_records || []);
      setPreviousInvoices(d.previous_invoices_pending || []);
      setCustomerBalanceBeforeInvoice(Number(d.customer_balance_before_invoice) || 0);
      if (sp.get("edit") && d.status !== "void") {
        if (user?.can_edit_invoices_without_supervisor) {
          setSnapshot(loaded);
          setInv(prepareForEdit(loaded));
          setEditAuthorization("");
          setEditing(true);
        } else {
          setEditAuthOpen(true);
        }
        setSp({}, { replace: true });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user?.can_edit_invoices_without_supervisor, isInvoiceOwner, express, priceZonesEnabled, freeformInvoiceItems]);

  useEffect(() => {
    const refreshSettingsOnFocus = () => {
      if (document.visibilityState === "hidden") return;
      api.getUncached("/settings")
        .then(setSettings)
        .catch((error) => toast.error(`Could not refresh company settings: ${apiError(error)}`));
    };
    window.addEventListener("focus", refreshSettingsOnFocus);
    return () => window.removeEventListener("focus", refreshSettingsOnFocus);
  }, []);

  useEffect(() => {
    if (!id || !inv.customer_id) return;
    const customer = customers.find((item) => item.id === inv.customer_id);
    if (!customer) return;
    setInv((current) => ({
      ...current,
      customer_phone: current.customer_phone ?? customer.phone ?? "",
      customer_city: current.customer_city ?? customer.city ?? "",
    }));
  }, [customers, id, inv.customer_id]);

  useEffect(() => {
    if (id) {
      setDeliveryNotes([]);
      setQuotations([]);
      setSelectedDeliveryNote("");
      return undefined;
    }

    let active = true;
    setLoadingDeliveryNotes(true);
    const deliveryNotesRequest = api.getUncached("/orders")
      .then((orders) => {
        if (active) setDeliveryNotes((orders || []).filter((order) => order.status !== "Cancelled" && !order.invoice_id));
      })
      .catch((error) => {
        if (active) toast.error(`Could not load delivery notes: ${apiError(error)}`);
      });
    const quotationsRequest = api.getUncached("/invoices", { document_type: "quotation" })
      .then((items) => {
        if (active) setQuotations(items || []);
      })
      .catch((error) => {
        if (active) toast.error(`Could not load quotations: ${apiError(error)}`);
      });
    Promise.all([deliveryNotesRequest, quotationsRequest]).finally(() => {
      if (active) setLoadingDeliveryNotes(false);
    });

    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    let active = true;
    const refreshCatalog = () => {
      api.getUncached("/prices")
        .then((nextPrices) => { if (active) setPrices(nextPrices); })
        .catch((error) => { if (active) toast.error(`Could not refresh invoice prices: ${apiError(error)}`); });
      api.getUncached("/stock")
        .then((nextStock) => { if (active) setStockItems(nextStock); })
        .catch((error) => { if (active) toast.error(`Could not refresh invoice stock products: ${apiError(error)}`); });
    };
    window.addEventListener("focus", refreshCatalog);
    window.addEventListener("erp:data-changed", refreshCatalog);
    return () => {
      active = false;
      window.removeEventListener("focus", refreshCatalog);
      window.removeEventListener("erp:data-changed", refreshCatalog);
    };
  }, []);

  useEffect(() => {
    if (id) {
      setPreviousInvoices([]);
      setLoadingPreviousInvoices(false);
      setAdvancePaymentAmount(0);
      setShowAdvancePayment(false);
      advancePaymentCustomerRef.current = "";
      return;
    }
    if (!inv.customer_id) {
      setPreviousInvoices([]);
      setCustomerBalanceBeforeInvoice(0);
      setAdvancePaymentAmount(0);
      setShowAdvancePayment(false);
      advancePaymentCustomerRef.current = "";
      setLoadingPreviousInvoices(false);
      return;
    }

    let active = true;
    setCustomerBalanceBeforeInvoice(0);
    setAdvancePaymentAmount(0);
    setLoadingPreviousInvoices(true);
    api.getUncached(`/customers/${inv.customer_id}/summary`)
      .then((summary) => {
        if (!active) return;
        const availableAdvance = availableAdvancePayment(summary.advance_payments, express);
        setAdvancePaymentAmount(availableAdvance);
        if (advancePaymentCustomerRef.current !== inv.customer_id) {
          advancePaymentCustomerRef.current = inv.customer_id;
          setShowAdvancePayment(availableAdvance > 0);
        }
        const customerInvoices = summary.invoices || [];
        const existingInvoiceBalance = customerInvoices.reduce((total, invoice) => {
          if (["draft", "void"].includes(invoice.status)) return total;
          const outstanding = Number(invoice.outstanding);
          return total + (Number.isFinite(outstanding) && outstanding > 0 ? outstanding : 0);
        }, 0);
        const otherBalance = Number(summary.other_balance);
        setCustomerBalanceBeforeInvoice(
          Math.round((existingInvoiceBalance + (Number.isFinite(otherBalance) ? otherBalance : 0)) * 100) / 100,
        );
        setPreviousInvoices(customerInvoices
          .filter((invoice) =>
            invoice.id !== inv.id
            && !["draft", "void"].includes(invoice.status)
            && Number(invoice.outstanding) > 0
            && (!inv.date || !invoice.date || invoice.date < inv.date),
          )
          .sort((a, b) => String(a.date || "").localeCompare(String(b.date || ""))));
      })
      .catch((error) => {
        if (!active) return;
        setPreviousInvoices([]);
        setCustomerBalanceBeforeInvoice(0);
        setAdvancePaymentAmount(0);
        toast.error(`Could not load previous invoice balances: ${apiError(error)}`);
      })
      .finally(() => {
        if (active) setLoadingPreviousInvoices(false);
      });

    return () => { active = false; };
  }, [id, inv.customer_id, inv.date, express]);

  useEffect(() => {
    if (!id && !isQuotation && /^\d{4}-/.test(inv.date)) {
      api.get(`/invoices/next-number?year=${encodeURIComponent(inv.date.slice(0, 4))}&express=${express}`)
        .then((d) => setNextNum(d.number))
        .catch((error) => toast.error(apiError(error)));
    }
  }, [id, inv.date, isQuotation]);

  const startEdit = () => {
    if (user?.can_edit_invoices_without_supervisor) {
      setSnapshot(inv);
      setInv(prepareForEdit(inv));
      setEditAuthorization("");
      setEditing(true);
      return;
    }
    setEditAuthOpen(true);
  };
  const performInvoiceAction = async (action, supervisor_authorization) => {
    try {
      if (action.action === "void") {
        const result = await api.post(`/invoices/${id}/void`, {
          reason: action.reason,
          supervisor_authorization,
        });
        setInv({ ...inv, status: result.status, void_reason: action.reason });
        toast.success("Invoice voided");
      } else {
        const isReinstate = action.action === "reinstate_payment";
        await api.post(invoicePaymentActionPath(action.paymentId, action.action), {
          reason: action.reason,
          supervisor_authorization,
        });
        await reloadInv();
        toast.success(isReinstate ? "Payment reinstated" : "Payment reversed");
      }
      setPendingInvoiceAction(null);
      setEditAuthOpen(false);
      setSupervisorPassword("");
    } catch (error) {
      toast.error(apiError(error));
    }
  };
  const authorizeEdit = async (event) => {
    event.preventDefault();
    if (!supervisorPassword || authorizingEdit) return;
    setAuthorizingEdit(true);
    try {
      if (pendingInvoiceAction) {
        const approval = await api.post(`/invoices/${id}/authorize-action`, {
          password: supervisorPassword,
          action: pendingInvoiceAction.action,
          target_id: pendingInvoiceAction.paymentId,
        });
        await performInvoiceAction(pendingInvoiceAction, approval.authorization_id);
        return;
      }
      const approval = await api.post(`/invoices/${id}/authorize-edit`, { password: supervisorPassword });
      setSnapshot(inv);
      setInv(prepareForEdit(inv));
      setEditAuthorization(approval.authorization_id);
      setEditing(true);
      setEditAuthOpen(false);
      setSupervisorPassword("");
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setAuthorizingEdit(false);
    }
  };
  const cancelEdit = () => {
    setInv(snapshot);
    setEditing(false);
    setEditAuthorization("");
  };

  const categoriesFor = (zone) => {
    return invoiceCategoriesFor(zone, unifiedPriceList, prices, stockItems, user?.company_id);
  };

  const sizesFor = (zone, cat) => {
    return invoiceSizesFor(zone, cat, unifiedPriceList, prices, stockItems, user?.company_id);
  };

  const lookupPrice = (zone, cat, size) => {
    return lookupInvoicePrice(zone, cat, size, unifiedPriceList, prices, user?.company_id);
  };

  const customerPriceZone = (zone) => priceZonesEnabled ? Number(zone) || 1 : 1;
  const normalizedCustomerPriceDescription = (value) => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
  const customerInvoicePriceKey = (item) => [
    freeformInvoiceItems ? "" : invoicePriceCategory(item.category, unifiedPriceList).trim().toLowerCase(),
    freeformInvoiceItems ? "" : canonicalInvoiceSize(item.size).toLowerCase(),
    freeformInvoiceItems ? normalizedCustomerPriceDescription(item.description) : "",
  ].join("|");

  const findCustomerInvoicePrice = (item, zone = inv.zone, priceList = customerInvoicePrices) => {
    if (freeformInvoiceItems ? !normalizedCustomerPriceDescription(item.description) : !item.category || !item.size) return null;
    const key = customerInvoicePriceKey(item);
    const matches = (priceList || []).filter((price) => customerInvoicePriceKey(price) === key);
    if (!matches.length) return null;

    // New records are global across zones. Legacy records remain zone-specific
    // until replaced, preserving previously stored customer pricing.
    const sharedPrice = matches.find((price) => price.zone_independent === true);
    if (sharedPrice) return sharedPrice;
    const zonePrice = matches.find((price) => (Number(price.zone) || 1) === customerPriceZone(zone));
    if (zonePrice) return zonePrice;
    const legacyPrices = new Set(matches.map((price) => Number(price.price)));
    return legacyPrices.size === 1 ? matches[0] : null;
  };

  const applyCustomerInvoicePrice = (item, zone = inv.zone, priceList = customerInvoicePrices) => {
    if (item._manualPriceEdited || (item.price_override && !item._customerPrice)) return item;
    const custom = findCustomerInvoicePrice(item, zone, priceList);
    if (!custom) return item;
    const originalPrice = freeformInvoiceItems ? null : lookupPrice(zone, item.category, item.size).price;
    return {
      ...item,
      unit_price: Number(custom.price),
      price_override: true,
      _customerPrice: true,
      _customerPriceOriginal: originalPrice == null ? null : Number(originalPrice),
      _customerPriceSavedPrice: Number(custom.price),
      _customerPriceBaseUnitPrice: Number(item.unit_price) || 0,
      _manualPriceEdited: false,
      _needsConfig: false,
    };
  };

  const updateFreeformDescription = (idx, description) => {
    const current = inv.items[idx];
    const base = current._customerPrice && !current._manualPriceEdited
      ? {
        ...current,
        unit_price: Number(current._customerPriceBaseUnitPrice) || 0,
        price_override: false,
        _customerPrice: false,
        _customerPriceOriginal: null,
        _customerPriceSavedPrice: null,
        _customerPriceBaseUnitPrice: null,
      }
      : current;
    updateItem(idx, applyCustomerInvoicePrice({
      ...base,
      category: "",
      size: "",
      description,
    }, inv.zone));
  };

  const updateItem = (idx, patch) => {
    setInv((prev) => {
      const items = [...prev.items];
      items[idx] = { ...items[idx], ...patch };
      return { ...prev, items };
    });
  };

  const onCatSize = (idx, patch) => {
    const currentItem = inv.items[idx];
    const it = {
      ...currentItem,
      ...patch,
      _assistantUnmatchedProduct: false,
      ...(currentItem._assistantUnmatchedProduct ? { description: "" } : {}),
    };
    const next = {
      ...it,
      price_override: false,
      _customerPrice: false,
      _customerPriceOriginal: null,
      _customerPriceSavedPrice: null,
      _customerPriceBaseUnitPrice: null,
      _manualPriceEdited: false,
    };
    if (it.category && it.size) {
      const r = lookupPrice(inv.zone, it.category, it.size);
      next.unit_price = r.price ?? 0;
      next._needsConfig = r.needsConfig || r.missing;
    } else {
      next.unit_price = 0;
      next._needsConfig = false;
    }
    updateItem(idx, applyCustomerInvoicePrice(next, inv.zone));
  };

  const repriceItems = (items, zone, savedPrices = customerInvoicePrices) => items.map((it) => {
    if (freeformInvoiceItems) {
      const base = it._customerPrice && !it._manualPriceEdited
        ? {
          ...it,
          unit_price: Number(it._customerPriceBaseUnitPrice) || 0,
          price_override: false,
          _customerPrice: false,
          _customerPriceOriginal: null,
          _customerPriceSavedPrice: null,
          _customerPriceBaseUnitPrice: null,
        }
        : it;
      return applyCustomerInvoicePrice(base, zone, savedPrices);
    }
    if (it._manualPriceEdited || (it.price_override && !it._customerPrice)) return it;
    const cats = categoriesFor(zone);
    const cat = cats.find((item) => canonicalInvoiceCategory(item) === canonicalInvoiceCategory(it.category))
      || (it.category || (it._assistantUnmatchedProduct ? "" : cats[0]));
    const r = lookupPrice(zone, cat, it.size);
    const base = {
      ...it,
      category: cat,
      unit_price: r.price ?? 0,
      price_override: false,
      _needsConfig: !!it.size && (r.needsConfig || r.missing),
      _customerPrice: false,
      _customerPriceOriginal: r.price ?? null,
      _customerPriceSavedPrice: null,
      _customerPriceBaseUnitPrice: null,
      _manualPriceEdited: false,
    };
    return applyCustomerInvoicePrice(base, zone, savedPrices);
  });

  const confirmReprice = (items, next) => {
    const changes = items.map((it, i) => ({ it, n: next[i] })).filter(({ it, n }) => it.size && Number(it.unit_price) !== Number(n.unit_price));
    if (!changes.length) return true;
    const kept = items.filter((it) => it.price_override && it.size).length;
    return window.confirm(`Apply new zone prices?\n\n${changes.map(({ it, n }) => `${it.category} ${it.size}: ${fmtMoney(it.unit_price)} → ${n._needsConfig ? "needs confirmation" : fmtMoney(n.unit_price)}`).join("\n")}${kept ? `\n\n${kept} manual price(s) will be kept.` : ""}`);
  };

  const changeZone = (zone) => {
    zoneLookupRef.current += 1;
    setZoneFromLastInvoice(false);
    const next = repriceItems(inv.items, zone);
    if (!confirmReprice(inv.items, next)) return;
    setInv({ ...inv, zone, items: next });
  };

  const lastInvoiceZoneForCustomer = async (customer) => {
    if (!priceZonesEnabled || !customer?.id) {
      return { zone: Number(customer?.default_zone) || 1, fromLastInvoice: false };
    }
    try {
      const { zone } = await api.getUncached(
        `/customers/${customer.id}/last-invoice-zone?express=${express}`,
      );
      if (zone === 1 || zone === 2) return { zone, fromLastInvoice: true };
    } catch (error) {
      toast.error(`Could not load the customer's last invoice zone: ${apiError(error)}`);
    }
    return { zone: Number(customer.default_zone) || 1, fromLastInvoice: false };
  };

  const selectCustomer = async (cid, { confirmPriceChange = true } = {}) => {
    const c = customers.find((x) => x.id === cid);
    if (!c) {
      zoneLookupRef.current += 1;
      setZoneFromLastInvoice(false);
      setCustomerInvoicePrices([]);
      setInv((prev) => ({ ...prev, customer_id: "", customer_name: "" }));
      return;
    }
    const lookupId = ++zoneLookupRef.current;
    setZoneFromLastInvoice(false);
    setCustomerInvoicePrices([]);
    const [lastZone, savedPrices] = await Promise.all([
      lastInvoiceZoneForCustomer(c),
      api.getUncached(`/invoices/customer-prices/${c.id}`)
        .catch((error) => {
          toast.error(`Could not load customer-specific prices: ${apiError(error)}`);
          return [];
        }),
    ]);
    if (lookupId !== zoneLookupRef.current) return;
    const zone = priceZonesEnabled ? (lastZone.zone || Number(c.default_zone) || 1) : 1;
    let items = inv.items;
    let selectedZone = zone;
    if (priceZonesEnabled && zone !== inv.zone) {
      const next = repriceItems(inv.items, zone, savedPrices);
      if (!confirmPriceChange || confirmReprice(inv.items, next)) items = next;
      else selectedZone = inv.zone;
    }
    if (selectedZone === inv.zone) items = repriceItems(inv.items, selectedZone, savedPrices);
    setCustomerInvoicePrices(savedPrices || []);
    setZoneFromLastInvoice(priceZonesEnabled && lastZone.fromLastInvoice && selectedZone === zone);
    setInv({ ...inv, customer_id: cid, customer_name: c.name, customer_phone: c.phone || "", customer_city: c.city || "", client_number: c.client_number || "", payment_terms: user?.company_id === "superiqfoam" ? defaultInvoicePaymentTerms(user.company_id) : c.payment_terms, zone: selectedZone, items, destination: inv.destination || c.city || "" });
    if (!c.city && !isQuotation) toast.info("This customer has no saved city. Please confirm the delivery destination.");
  };

  const setCustomerName = (name) => {
    const normalizedName = name.trim().toLocaleLowerCase("it-IT");
    const matchingCustomer = customers.find((customer) =>
      customer.active !== false
      && customer.name.trim().toLocaleLowerCase("it-IT") === normalizedName
    );
    if (matchingCustomer) {
      void selectCustomer(matchingCustomer.id);
      return;
    }

    zoneLookupRef.current += 1;
    setZoneFromLastInvoice(false);
    setCustomerInvoicePrices([]);
    setInv((current) => ({
      ...current,
      customer_id: "",
      customer_name: name,
      customer_phone: "",
      customer_city: "",
      client_number: "",
      destination: "",
    }));
  };

  const loadSourceDocument = async (sourceKey) => {
    const lookupId = ++zoneLookupRef.current;
    setZoneFromLastInvoice(false);
    setSelectedDeliveryNote(sourceKey);
    if (!sourceKey) return;
    const [sourceType, sourceId] = sourceKey.split(":", 2);
    const isQuotationSource = sourceType === "quotation";
    const order = (isQuotationSource ? quotations : deliveryNotes).find((item) => item.id === sourceId);
    if (!order) return;

    const hasInvoiceData = !!inv.customer_id || !!inv.customer_name
      || (inv.items || []).some((item) => item.size || item.description);
    const sourceLabel = isQuotationSource ? "quotation" : "delivery note";
    if (hasInvoiceData && !window.confirm(`Replace the current customer and products with the selected ${sourceLabel}?`)) {
      setSelectedDeliveryNote("");
      return;
    }

    const customer = customers.find((item) => item.id === order.customer_id)
      || customers.find((item) => item.name.trim().toLowerCase() === String(order.customer_name || "").trim().toLowerCase());
    const [lastZone, savedPrices] = await Promise.all([
      lastInvoiceZoneForCustomer(customer),
      customer?.id
        ? api.getUncached(`/invoices/customer-prices/${customer.id}`).catch((error) => {
          toast.error(`Could not load customer-specific prices: ${apiError(error)}`);
          return [];
        })
        : Promise.resolve([]),
    ]);
    if (lookupId !== zoneLookupRef.current) return;
    const zone = priceZonesEnabled ? Number(customer ? lastZone.zone : inv.zone) : 1;
    const noteItems = orderLines(order).map((item) => ({
      ...makeEmptyItem(),
      qty: Number(item.qty) || 0,
      category: freeformInvoiceItems ? "" : ["Standard", "Simple"].includes(item.category) ? "Simple/Mix color" : item.category || "",
      size: freeformInvoiceItems ? "" : item.size || "",
      description: freeformInvoiceItems
        ? item.description || [item.category, item.size].filter(Boolean).join(" ")
        : item.description || "",
    }));
    const items = noteItems.length
      ? noteItems.map((item) => repriceItems([item], zone, savedPrices)[0])
      : [makeEmptyItem()];

    setInv((current) => ({
      ...current,
      customer_id: customer?.id || order.customer_id || "",
      customer_name: customer?.name || order.customer_name || "",
      customer_phone: customer?.phone || "",
      customer_city: customer?.city || "",
      client_number: customer?.client_number || "",
      payment_terms: user?.company_id === "superiqfoam" ? defaultInvoicePaymentTerms(user.company_id) : customer?.payment_terms || current.payment_terms,
      zone,
      destination: order.destination || customer?.city || "",
      items,
    }));
    setCustomerInvoicePrices(savedPrices || []);
    setZoneFromLastInvoice(priceZonesEnabled && lastZone.fromLastInvoice);
    toast.success(`Loaded customer and products from ${sourceLabel} ${isQuotationSource ? order.number || "draft" : order.reference}`);
  };

  const chooseIntercompanyRecipient = (recipientId) => {
    setIntercompanyRecipientId(recipientId);
    const recipient = INTERCOMPANY_COMPANIES.find((company) => company.id === recipientId);
    if (!recipient) return;
    const customer = customers.find((item) =>
      item.active
      && item.name.trim().toLowerCase() === recipient.name.toLowerCase()
    );
    if (customer) selectCustomer(customer.id);
    else setCustomerName(recipient.name);
  };

  const paymentTermOptions = [...new Set([
    ...(settings.payment_terms || ["Due on Delivery", "7 Days", "30 Days"]),
    "Cash on Delivery",
    ...(inv.payment_terms ? [inv.payment_terms] : []),
  ])];
  const isCod = (inv.payment_terms || "").trim().toLowerCase() === "cash on delivery";
  const totals = useMemo(() => {
    const subtotal = inv.items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unit_price) || 0), 0);
    const taxed = Math.max(subtotal - Number(inv.discount || 0) + Number(inv.delivery_fee || 0) + Number(inv.extra_charges || 0), 0);
    const tax = inv.tax_enabled ? taxed * (Number(inv.tax_rate) || 0) / 100 : 0;
    const total = taxed + tax;
    const outstanding = total - Number(inv.amount_paid || 0);
    return { subtotal, tax, total, outstanding };
  }, [inv]);
  const invoiceItems = (inv.items || []).filter((item) => !isOpeningBalancePlaceholder(item));
  const openingBalanceOnly = !!inv.opening_balance && invoiceItems.length === 0;

  const requestMissingStock = (detail, retry) => {
    const lineNumber = Number(detail.match(/^Stock item not found for invoice line (\d+):/)?.[1]);
    const invoiceLines = inv.items.filter((item) => item.size || item.description);
    const item = Number.isInteger(lineNumber) ? invoiceLines[lineNumber - 1] : null;
    if (!item?.category?.trim() || !item.size?.trim()) {
      toast.error(detail);
      return;
    }
    const product = item.category.trim().toLowerCase() === "candy"
      ? "Candy"
      : invoicePriceCategory(item.category, unifiedPriceList);
    setPendingUnmatchedStock({
      detail,
      product,
      size: item.size.trim(),
      unitPrice: String(item.unit_price ?? ""),
      confirmed: false,
      retry,
    });
  };

  const addMissingStockProduct = async () => {
    if (!pendingUnmatchedStock || busy) return;
    if (user?.is_worker) {
      toast.error("An administrator must add the product and selling price to stock");
      return;
    }
    const price = Number(pendingUnmatchedStock.unitPrice);
    if (pendingUnmatchedStock.unitPrice.trim() === "" || !Number.isFinite(price) || price < 0) {
      toast.error("Enter a valid non-negative unit price");
      return;
    }
    setBusy(true);
    try {
      await api.post("/stock", {
        product: pendingUnmatchedStock.product,
        size: pendingUnmatchedStock.size,
        opening: 0,
        threshold: 5,
        selling_price: price,
        zone: priceZonesEnabled ? inv.zone : 1,
      });
      setPendingUnmatchedStock(null);
      window.dispatchEvent(new Event("erp:data-changed"));
      toast.success(`${pendingUnmatchedStock.product} · ${pendingUnmatchedStock.size} saved to stock with zero opening quantity. Enter the verified quantity before issuing, or confirm negative stock if appropriate.`);
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy(false);
    }
  };

  const hasConfigIssue = inv.items.some((item) =>
    resolveInvoiceLineForIssue(item, inv.zone, unifiedPriceList, prices).needsConfig
  );
  const [busy, setBusy] = useState(false);

  const buildPayload = (status) => ({
    invoice_type: express ? "express" : "standard",
    document_type: isQuotation ? "quotation" : "invoice",
    previous_invoices_pending: previousInvoices.map(({ id: invoiceId, date, number, outstanding }) => ({
      id: invoiceId,
      date: date || "",
      number: number || "",
      outstanding: Number(outstanding) || 0,
    })),
    include_previous_balance: inv.include_previous_balance !== false,
    customer_id: inv.customer_id, customer_name: inv.customer_name,
    customer_phone: inv.customer_phone || "", customer_city: inv.customer_city || "",
    date: inv.date,
    due_date: inv.due_date, zone: inv.zone, payment_terms: inv.payment_terms,
    reference: inv.reference, notes: inv.notes, destination: inv.destination || "",
    order_ids: invoiceOrderIdsFromSource(selectedDeliveryNote),
    cod_amount_due: isCod && inv.cod_amount_due !== "" && inv.cod_amount_due != null ? Number(inv.cod_amount_due) : null,
    cod_amount_collected: isCod && inv.cod_amount_collected !== "" && inv.cod_amount_collected != null ? Number(inv.cod_amount_collected) : null,
    items: inv.items.filter((it) => (it.category && it.size) || it.description).map((it) => {
      const { unitPrice } = resolveInvoiceLineForIssue(it, inv.zone, unifiedPriceList, prices);
      return {
        qty: Number(it.qty) || 0, category: it.category, size: it.size, description: it.description,
        unit_price: unitPrice, price_override: it.price_override, tax: it.tax,
      };
    }),
    opening_balance: !!inv.opening_balance,
    discount: Number(inv.discount) || 0, extra_charges: Number(inv.extra_charges) || 0,
    delivery_fee: Number(inv.delivery_fee) || 0, made_by: inv.made_by || "",
    client_number: inv.client_number || "", assigned_driver_id: isQuotation ? "" : inv.assigned_driver_id || "",
    assigned_driver_name: isQuotation ? "" : inv.assigned_driver_name || "",
    idempotency_key: inv.idempotency_key || "",
    tax_enabled: inv.tax_enabled, tax_rate: Number(inv.tax_rate) || 0, status,
  });

  const customerPriceChangesFor = (customerId) => {
    if (!customerId) return [];
    const changes = new Map();
    let hasConflictingPrices = false;
    inv.items.forEach((item) => {
      if (!item._manualPriceEdited || !item.price_override) return;
      const price = Number(item.unit_price);
      if (!Number.isFinite(price) || price < 0) return;
      const description = freeformInvoiceItems ? normalizedCustomerPriceDescription(item.description) : "";
      if (freeformInvoiceItems ? !description : (!item.category?.trim() || !item.size?.trim())) return;
      const originalPrice = freeformInvoiceItems ? null : lookupPrice(inv.zone, item.category, item.size).price;
      const existing = findCustomerInvoicePrice(item, inv.zone, customerInvoicePrices);
      const differsFromList = freeformInvoiceItems || originalPrice == null
        || Math.abs(price - Number(originalPrice)) > 0.005;
      const differsFromSaved = existing
        && Math.abs(price - Number(existing.price)) > 0.005;
      if (!differsFromList && !differsFromSaved) return;
      if (existing && !differsFromSaved) return;
      const entry = {
        zone: customerPriceZone(inv.zone),
        category: freeformInvoiceItems ? "" : invoicePriceCategory(item.category, unifiedPriceList),
        size: freeformInvoiceItems ? "" : item.size.trim(),
        description,
        price,
        previousPrice: existing ? Number(existing.price) : null,
        productLabel: freeformInvoiceItems ? description : `${item.category} · ${item.size}`,
      };
      const key = customerInvoicePriceKey(item, inv.zone);
      const previous = changes.get(key);
      if (previous && Math.abs(previous.price - price) > 0.005) hasConflictingPrices = true;
      changes.set(key, entry);
    });
    if (hasConflictingPrices) {
      toast.error("The same product has different manual prices on this invoice. Submit it without saving customer prices, or make the prices consistent.");
      return [];
    }
    return [...changes.values()];
  };

  const validate = (status) => {
    if (!inv.customer_name.trim()) { toast.error("Enter or select a customer"); return false; }
    if (!id && !inv.made_by.trim()) { toast.error("Made By is required"); return false; }
    if (isQuotation && (!inv.due_date || (!isGlobalOwner && inv.due_date < inv.date))) {
      toast.error("Valid Until must be on or after the quotation date");
      return false;
    }
    if (Number(inv.delivery_fee || 0) < 0 || !Number.isFinite(Number(inv.delivery_fee || 0))) { toast.error("Delivery Fee must be a valid non-negative amount"); return false; }
    if (inv.assigned_driver_id && !drivers.some((driver) => driver.id === inv.assigned_driver_id)) { toast.error("Select an eligible driver"); return false; }
    const enteredItems = inv.items.filter((item) => item.category?.trim() || item.size?.trim() || item.description?.trim());
    if (!enteredItems.length) { toast.error("Add at least one item"); return false; }
    if (enteredItems.some((item) => (Number(item.qty) || 0) <= 0)) { toast.error("Quantity must be positive"); return false; }
    if (freeformInvoiceItems && enteredItems.some((item) => !item.description?.trim())) {
      toast.error("Enter a description for every invoice item");
      return false;
    }
    if (freeformInvoiceItems && status !== "draft" && enteredItems.some((item) => !(Number(item.unit_price) > 0))) {
      toast.error("Enter a unit price for every invoice item before issuing");
      return false;
    }
    if (!freeformInvoiceItems && enteredItems.some((item) => (!!item.category?.trim() !== !!item.size?.trim()))) {
      toast.error("Complete both the product category and size for every invoice line");
      return false;
    }
    if (status !== "draft" && hasConfigIssue) { toast.error("Some items require administrator confirmation. Enter a manual price before issuing."); return false; }
    return true;
  };

  const save = async (status, saveNewEntries = null, downloadAfterSave = false, deductStock = null, allowNegativeStock = false, resolvedCustomerId = null, saveCustomerPrices = null, customerPriceEntries = null, downloadDeliveryNoteAfterSave = false) => {
    if (isQuotation) {
      status = "draft";
      deductStock = false;
    }
    if (!validate(status) || busy || saveLockRef.current) return false;
    if (!stockDeductionEnabled) deductStock = false;
    const matchedCustomer = customers.find((customer) =>
      customer.active !== false
      && customer.name.trim().toLocaleLowerCase("it-IT")
        === inv.customer_name.trim().toLocaleLowerCase("it-IT")
    );
    if (status !== "draft" && deductStock === null) {
      setPendingStockSubmit({ action: "save", status, downloadAfterSave, downloadDeliveryNoteAfterSave });
      return "additional_confirmation";
    }
    if (!id && saveNewEntries === null) {
      const knownCustomer = Boolean(matchedCustomer);
      const newProducts = [...new Map(invoiceItems
        .filter((item) => item.category?.trim() && item.size?.trim())
        .filter((item) => !item.price_override && !item._manualPriceEdited)
        .filter((item) => !prices.some((price) => price.zone === inv.zone &&
          sameInvoicePriceCategory(price.category, item.category, unifiedPriceList)
          && canonicalInvoiceSize(price.size) === canonicalInvoiceSize(item.size)))
        .map((item) => [`${invoicePriceCategory(item.category, unifiedPriceList).toLowerCase()}|${canonicalInvoiceSize(item.size)}`, item])).values()];
      if (!knownCustomer || newProducts.length) {
        setPendingSave({ status, newCustomer: !knownCustomer, newProducts, downloadAfterSave, downloadDeliveryNoteAfterSave, deductStock });
        return "additional_confirmation";
      }
    }
    saveLockRef.current = true;
    setBusy(true);
    let customerId = resolvedCustomerId || inv.customer_id || matchedCustomer?.id || "";
    try {
      if (saveNewEntries && !customerId) {
        const existingCustomer = customers.find((customer) => customer.name.trim().toLowerCase() === inv.customer_name.trim().toLowerCase());
        if (existingCustomer) customerId = existingCustomer.id;
        else if (inv.customer_name.trim()) {
          const createdCustomer = await api.post("/customers", {
            name: inv.customer_name.trim(),
            client_number: inv.client_number || "",
            phone: inv.customer_phone || "",
            city: inv.customer_city || "",
            default_zone: inv.zone,
            payment_terms: inv.payment_terms,
            active: true,
          });
          customerId = createdCustomer.id;
          setCustomers((current) => [...current, createdCustomer]);
        }
      }
      const savedCustomer = customers.find((customer) => customer.id === customerId);
      const contactChanges = {};
      const phone = (inv.customer_phone || "").trim();
      const city = (inv.customer_city || "").trim();
      const clientNumber = (inv.client_number || "").trim();
      if (phone && phone !== (savedCustomer?.phone || "")) contactChanges.phone = phone;
      if (clientNumber && clientNumber !== (savedCustomer?.client_number || "")) contactChanges.client_number = clientNumber;
      if (city && city !== (savedCustomer?.city || "")) contactChanges.city = city;
      if (customerId && Object.keys(contactChanges).length) {
        const updatedCustomer = await api.put(`/customers/${customerId}/invoice-contact`, contactChanges);
        setCustomers((current) => current.map((customer) => customer.id === customerId ? updatedCustomer : customer));
      }
      const newProductsToSave = saveNewEntries && !invoiceItemPriceLocked ? (pendingSave?.newProducts || []) : [];
      if (newProductsToSave.length) {
        const savedPrices = await Promise.all(newProductsToSave.map((item) => {
          const price = Number(item.unit_price);
          return api.post("/prices", {
            zone: unifiedPriceList ? 1 : inv.zone,
            category: invoicePriceCategory(item.category, unifiedPriceList),
            size: item.size.trim(),
            price: price > 0 ? price : null,
            active: true,
            confirmed: price > 0,
          });
        }));
        if (savedPrices.length) setPrices((current) => [...current, ...savedPrices]);
      }
      if (!id && status !== "draft" && saveCustomerPrices === null && customerId) {
        const customerPriceEntriesToSave = customerPriceChangesFor(customerId);
        if (customerPriceEntriesToSave.length) {
          setPendingSave(null);
          setPendingCustomerPriceSave({
            status,
            saveNewEntries: saveNewEntries ?? false,
            downloadAfterSave,
            downloadDeliveryNoteAfterSave,
            deductStock,
            allowNegativeStock,
            customerId,
            items: customerPriceEntriesToSave,
          });
          return "additional_confirmation";
        }
      }
      setPendingSave(null);
      const payload = { ...buildPayload(status), customer_id: customerId, customer_name: inv.customer_name.trim(), deduct_stock: !!deductStock, allow_negative_stock: allowNegativeStock };
      const res = id ? await api.put(`/invoices/${id}`, { ...payload, supervisor_authorization: editAuthorization }) : await api.post("/invoices", payload);
      if (status !== "draft" && (res.status === "draft" || !res.number)) {
        toast.error("Invoice was not issued. It remains a draft; review the invoice and try again.");
        if (res.id) nav(`${invoicesPath}/${res.id}`);
        return false;
      }
      const submitted = !id && status !== "draft";
      if (submitted && saveCustomerPrices && customerPriceEntries?.length) {
        try {
          const savedPrices = await api.put(`/invoices/customer-prices/${customerId}`, {
            items: customerPriceEntries.map(({ zone, category, size, description, price }) => ({
              zone, category, size, description, price,
            })),
          });
          setCustomerInvoicePrices(savedPrices || []);
        } catch (priceError) {
          toast.error(`Invoice submitted, but customer-specific prices could not be saved: ${apiError(priceError)}`);
        }
      }
      let deliveryFailed = false;
      let deliveryNotificationFailed = false;
      if (submitted && intercompanyRecipientId) {
        try {
          await api.post("/intercompany/invoices/send", {
            invoice_id: res.id,
            recipient_company_id: intercompanyRecipientId,
          });
        } catch (deliveryError) {
          deliveryNotificationFailed = isIntercompanyNotificationFailure(deliveryError);
          deliveryFailed = !deliveryNotificationFailed;
          toast.error(deliveryNotificationFailed
            ? "Invoice delivery was recorded, but notifications could not all be created. Edit the invoice and send it again to retry."
            : `Invoice saved, but it could not be sent to the selected company: ${apiError(deliveryError)}`);
        }
      }
      if (!deliveryFailed && !deliveryNotificationFailed) {
        toast.success(
          submitted && intercompanyRecipientId
            ? "Invoice submitted and sent to the selected company."
            : submitted ? "INVOICE SUBMITTED" : isQuotation ? "Quotation saved" : status === "draft" ? "Saved as draft" : "Invoice saved",
        );
      }
      setPendingSave(null);
      if (downloadDeliveryNoteAfterSave && submitted) {
        nav(`${invoicesPath}/${res.id}?delivery-note=1&return-to-invoices=1`);
      } else if (downloadAfterSave && (submitted || isQuotation)) {
        setInv(res);
        setPdfAutoDownload(true);
        setDownloadIssuedDraft(true);
        if (isQuotation) nav(`${invoicesPath}/${res.id}`);
      } else {
        if (isQuotation) setInv(res);
        nav(submitted ? invoicesPath : `${invoicesPath}/${res.id}`);
      }
      if (id) { setInv(res); setEditAuthorization(""); }
      return true;
    } catch (e) {
      const detail = e.response?.data?.detail;
      if (detail?.code === "INSUFFICIENT_STOCK") {
        setPendingNegativeStock({
          items: detail.items || [],
          retry: () => save(status, false, downloadAfterSave, deductStock, true, customerId, saveCustomerPrices, customerPriceEntries, downloadDeliveryNoteAfterSave),
        });
      } else if (deductStock && typeof detail === "string" && detail.startsWith("Stock item not found for invoice line")) {
        requestMissingStock(detail, () => save(status, false, downloadAfterSave, false, false, customerId, saveCustomerPrices, customerPriceEntries, downloadDeliveryNoteAfterSave));
      } else toast.error(apiError(e));
      return detail?.code === "INSUFFICIENT_STOCK"
        || (deductStock && typeof detail === "string" && detail.startsWith("Stock item not found for invoice line"))
        ? "additional_confirmation"
        : false;
    } finally { saveLockRef.current = false; setBusy(false); }
  };

  const continuePendingCustomerPriceSave = (savePrices) => {
    const pending = pendingCustomerPriceSave;
    if (!pending) return;
    let shouldSave = savePrices;
    if (shouldSave) {
      const replacements = pending.items.filter((item) => item.previousPrice != null);
      if (replacements.length) {
        const details = replacements.map((item) =>
          `${item.productLabel}: ${fmtMoney(item.previousPrice)} → ${fmtMoney(item.price)}`
        ).join("\n");
        shouldSave = window.confirm(
          `A customer-specific price already exists for this client. Do you want to replace it with the new price?\n\n${details}`,
        );
      }
    }
    setPendingCustomerPriceSave(null);
    save(
      pending.status,
      pending.saveNewEntries,
      pending.downloadAfterSave,
      pending.deductStock,
      pending.allowNegativeStock,
      pending.customerId,
      shouldSave,
      pending.items,
      pending.downloadDeliveryNoteAfterSave,
    );
  };

  const saveEdit = async (targetStatus = inv.status === "draft" ? "draft" : "issued") => {
    if (isQuotation) targetStatus = "draft";
    if (!validate(targetStatus) || busy || saveLockRef.current) return;
    const reason = window.prompt("Reason for this change (required):", "");
    if (reason === null) return;
    if (!reason.trim()) return toast.error("A reason is required to edit an invoice");
    if (targetStatus !== "draft") {
      if (!stockDeductionEnabled) {
        await submitEdit(false, reason, false, targetStatus);
        return;
      }
      if (snapshot?.stock_deducted && !invoiceStockLinesChanged(snapshot.items, inv.items)) {
        await submitEdit(false, reason, false, targetStatus);
        return;
      }
      setPendingStockSubmit({ action: "edit", reason, status: targetStatus });
      return;
    }
    await submitEdit(false, reason, false, targetStatus);
  };

  const submitEdit = async (deductStock, reason, allowNegativeStock = false, targetStatus = inv.status === "draft" ? "draft" : "issued") => {
    if (isQuotation) {
      targetStatus = "draft";
      deductStock = false;
    }
    if (busy || saveLockRef.current) return;
    if (!stockDeductionEnabled) deductStock = false;
    saveLockRef.current = true;
    setBusy(true);
    try {
      const res = await api.put(`/invoices/${id}`, {
        ...buildPayload(targetStatus),
        edit_reason: reason,
        deduct_stock: deductStock,
        allow_negative_stock: allowNegativeStock,
        supervisor_authorization: editAuthorization,
      });
      if (targetStatus !== "draft" && (res.status === "draft" || !res.number)) {
        toast.error("Invoice was not issued. It remains a draft; review the invoice and try again.");
        await reloadInv();
        return;
      }
      let deliveryFailed = false;
      let deliveryNotificationFailed = false;
      if (targetStatus !== "draft" && intercompanyRecipientId) {
        try {
          await api.post("/intercompany/invoices/send", {
            invoice_id: res.id,
            recipient_company_id: intercompanyRecipientId,
          });
        } catch (deliveryError) {
          deliveryNotificationFailed = isIntercompanyNotificationFailure(deliveryError);
          deliveryFailed = !deliveryNotificationFailed;
          toast.error(deliveryNotificationFailed
            ? "Invoice delivery was recorded, but notifications could not all be created. Edit the invoice and send it again to retry."
            : `Invoice updated, but it could not be sent to the selected company: ${apiError(deliveryError)}`);
        }
      }
      setInv(res); setPayRecords(res.payment_records || []); setEditing(false); setEditAuthorization("");
      refreshInvoiceAudit();
      if (!deliveryFailed && !deliveryNotificationFailed) {
        toast.success(
          targetStatus === "draft"
            ? "Invoice updated"
            : intercompanyRecipientId
              ? "Invoice updated and sent to the selected company."
              : "Invoice issued",
        );
      }
    } catch (e) {
      const detail = e.response?.data?.detail;
      if (detail?.code === "INSUFFICIENT_STOCK") {
        setPendingNegativeStock({
          items: detail.items || [],
          retry: () => submitEdit(deductStock, reason, true, targetStatus),
        });
      } else if (deductStock && typeof detail === "string" && detail.startsWith("Stock item not found for invoice line")) {
        requestMissingStock(detail, () => submitEdit(false, reason, false, targetStatus));
      } else toast.error(apiError(e));
    } finally { saveLockRef.current = false; setBusy(false); }
  };

  const issueExisting = () => !stockDeductionEnabled
    ? issueWithStock(false, "issue")
    : setPendingStockSubmit({ action: "issue" });

  const issueWithStock = async (deductStock, action, allowNegativeStock = false) => {
    if (busy) return;
    if (!stockDeductionEnabled) deductStock = false;
    setBusy(true);
    try {
      const res = await api.post(`/invoices/${id}/issue`, {
        deduct_stock: deductStock,
        allow_negative_stock: allowNegativeStock,
      });
      if (res.status === "draft" || !res.number) {
        toast.error("Invoice was not issued. It remains a draft; review the invoice and try again.");
        await reloadInv();
        return;
      }
      setInv(res);
      if (action === "download") {
        setPdfAutoDownload(true);
        setDownloadIssuedDraft(true);
        toast.success("Invoice issued");
      } else if (action === "download-delivery-note") {
        setSp({ "delivery-note": "1", "return-to-invoices": "1" }, { replace: true });
        toast.success("Invoice issued");
      } else {
        toast.success("Invoice issued");
        nav(invoicesPath);
      }
    } catch (e) {
      const detail = e.response?.data?.detail;
      if (detail?.code === "INSUFFICIENT_STOCK") {
        setPendingNegativeStock({
          items: detail.items || [],
          retry: () => issueWithStock(deductStock, action, true),
        });
      } else if (deductStock && typeof detail === "string" && detail.startsWith("Stock item not found for invoice line")) {
        requestMissingStock(detail, () => issueWithStock(false, action));
      } else toast.error(apiError(e));
    } finally { setBusy(false); }
  };

  const chooseStockDeduction = async (deductStock) => {
    const pending = pendingStockSubmit;
    if (!pending) return;
    setPendingStockSubmit(null);
    if (pending.action === "save") {
      save(pending.status, null, pending.downloadAfterSave, deductStock, false, null, null, null, pending.downloadDeliveryNoteAfterSave);
      return;
    }
    if (pending.action === "edit") {
      submitEdit(deductStock, pending.reason, false, pending.status);
      return;
    }
    await issueWithStock(deductStock, pending.action);
  };

  const voidInvoice = async () => {
    const reason = window.prompt("Reason for voiding this invoice (required):");
    if (reason === null) return;
    if (!reason.trim()) return toast.error("A reason is required to void an invoice");
    const action = { action: "void", reason: reason.trim() };
    setPendingInvoiceAction(action);
    if (user?.can_skip_supervisor_approval) await performInvoiceAction(action);
    else setEditAuthOpen(true);
  };

  const archiveDraft = async () => {
    if (!window.confirm(isInvoiceOwner
      ? `Archive this draft ${isQuotation ? "quotation" : "invoice"}?`
      : `Delete this draft ${isQuotation ? "quotation" : "invoice"}?`)) return;
    try {
      await api.del(`/invoices/${id}`);
      toast.success(isInvoiceOwner ? "Draft archived" : "Draft deleted");
      nav(invoicesPath);
    } catch (e) { toast.error(apiError(e)); }
  };

  const reloadInv = async () => { const d = await api.get(`/invoices/${id}`); setInv(d); setPayRecords(d.payment_records || []); };

  const recordPayment = async () => {
    if (busy) return;
    if (!(Number(payModal.amount) > 0)) return toast.error("Amount must be greater than 0");
    setBusy(true);
    try {
      await api.post(`/invoices/${id}/payments`, { ...payModal, amount: Number(payModal.amount) });
      await reloadInv(); setPayModal(null);
      toast.success("Payment recorded");
    } catch (e) { toast.error(apiError(e)); } finally { setBusy(false); }
  };

  const reversePayment = async (p) => {
    const reason = window.prompt(`Reverse payment of ${fmtMoney(p.amount)}? Enter a reason:`);
    if (reason === null) return;
    if (!reason.trim()) return toast.error("A reason is required");
    const action = { action: "reverse_payment", paymentId: p.id, reason: reason.trim() };
    setPendingInvoiceAction(action);
    if (user?.can_skip_supervisor_approval) await performInvoiceAction(action);
    else setEditAuthOpen(true);
  };

  const reinstatePayment = async (p) => {
    const reason = window.prompt(`Reinstate payment of ${fmtMoney(p.amount)}? Enter a reason:`);
    if (reason === null) return;
    if (!reason.trim()) return toast.error("A reason is required");
    const action = { action: "reinstate_payment", paymentId: p.id, reason: reason.trim() };
    setPendingInvoiceAction(action);
    if (user?.can_skip_supervisor_approval) await performInvoiceAction(action);
    else setEditAuthOpen(true);
  };

  const invoiceText = () => {
    const L = [];
    const documentLabel = isQuotation ? "QUOTATION" : "INVOICE";
    L.push(settings.company_name || "SUPER IQ-FOAM");
    L.push(`${documentLabel}: ${inv.number || "DRAFT"}`);
    L.push("");
    L.push(`Customer: ${inv.customer_name || "-"}`);
    if (inv.client_number) L.push(`Client Number: ${inv.client_number}`);
    if (inv.made_by) L.push(`Made By: ${inv.made_by}`);
    if (!isQuotation && inv.assigned_driver_name) L.push(`Assigned Driver: ${inv.assigned_driver_name}`);
    L.push(`${isQuotation ? "Quotation" : "Invoice"} Date: ${fmtDate(inv.date)}`);
    L.push(`Due Date: ${fmtDate(inv.due_date)}`);
    if (priceZonesEnabled) L.push(`Price Zone: Zone ${inv.zone}`);
    L.push(`Payment Terms: ${inv.payment_terms}`);
    if (isCod && inv.cod_amount_due != null && inv.cod_amount_due !== "") L.push(`Cash to collect: ${fmtMoney(Number(inv.cod_amount_due))}`);
    if (inv.destination) L.push(`Delivery To: ${inv.destination}`);
    if (inv.reference && !inv.opening_balance) L.push(`Reference: ${inv.reference}`);
    if (showCustomerBalance && !inv.opening_balance && previousInvoices.length > 0) {
      L.push("");
      L.push("PREVIOUS INVOICES PENDING PAYMENTS:");
      previousInvoices.forEach((invoice) => {
        L.push(`${fmtDate(invoice.date)} · INV. ${invoice.number || "—"} · BLN: ${fmtMoney(invoice.outstanding)}`);
      });
      L.push(`Total previous BLN: ${fmtMoney(previousInvoicesBalance)}`);
    }
    L.push("");
    const textItems = invoiceItems.filter((it) => it.size || it.description);
    if (textItems.length) {
      L.push("ITEMS");
      L.push("--------------------------------");
      textItems.forEach((it) => {
        L.push(`Qty: ${it.qty}`);
        L.push(`Category: ${it.category}`);
        L.push(`Size: ${it.size || it.description}`);
        L.push(`Unit Price: ${fmtMoney(it.unit_price)}`);
        L.push(`Line Total: ${fmtMoney((Number(it.qty) || 0) * (Number(it.unit_price) || 0))}`);
        L.push("--------------------------------");
      });
    }
    L.push(`Subtotal: ${fmtMoney(totals.subtotal)}`);
    if (Number(inv.discount)) L.push(`Discount: ${fmtMoney(inv.discount)}`);
    if (Number(inv.delivery_fee)) L.push(`Delivery Fee: ${fmtMoney(inv.delivery_fee)}`);
    if (Number(inv.extra_charges)) L.push(`Added: ${fmtMoney(inv.extra_charges)}`);
    if (inv.tax_enabled) L.push(`Tax (${inv.tax_rate}%): ${fmtMoney(totals.tax)}`);
    L.push(`Total: ${fmtMoney(totals.total)}`);
    if (!isQuotation) {
      L.push(`Amount Paid: ${fmtMoney(inv.amount_paid)}`);
      L.push(`Outstanding Balance: ${fmtMoney(totals.outstanding)}`);
    }
    if (showCustomerBalance) L.push(`${customerBalanceLabels.invoice}: ${fmtMoney(totalCustomerBalance)}`);
    if (inv.notes && !inv.opening_balance) { L.push(""); L.push(`Notes: ${inv.notes}`); }
    if (settings.telephone || settings.email) {
      L.push(""); L.push([settings.telephone, settings.email].filter(Boolean).join(" | "));
    }
    return L.join("\n");
  };

  const copyInvoice = async () => {
    const text = invoiceText();
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        toast.success(`${isQuotation ? "Quotation" : "Invoice"} copied successfully`);
      } else throw new Error("fallback");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.focus(); ta.select();
      try { document.execCommand("copy"); toast.success(`${isQuotation ? "Quotation" : "Invoice"} copied successfully`); }
      catch { window.prompt(`Copy the ${isQuotation ? "quotation" : "invoice"} text below:`, text); }
      document.body.removeChild(ta);
    }
  };

  const runPdfDownload = async (element, filename, successMessage, errorLabel, returnToInvoices = false, automatic = false) => {
    if (pdfBusyRef.current) return;
    pdfBusyRef.current = true;
    setPdfBusy(true);
    try {
      const latestSettings = await api.getUncached("/settings");
      setSettings(latestSettings);
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      await elementToPdf(element, filename);
      if (successMessage) toast.success(successMessage);
      if (returnToInvoices) nav(invoicesPath);
    } catch (error) {
      toast.error(`${errorLabel}: ${error.message}`);
    } finally {
      pdfBusyRef.current = false;
      setPdfBusy(false);
      if (automatic) setPdfAutoDownload(false);
    }
  };
  const downloadPDF = async (allowExpiredQuotation = false) => {
    const proceedExpiredQuotation = allowExpiredQuotation === true;
    if (quotationIsExpired() && !proceedExpiredQuotation) {
      expiredQuotationPdfConfirmedRef.current = false;
      setExpiredQuotationPromptOpen(true);
      return;
    }
    if (isQuotation && proceedExpiredQuotation && !id && quotationIsExpired()) {
      expiredQuotationPdfConfirmedRef.current = true;
    }
    if (!id) {
      await save(isQuotation ? "draft" : "issued", null, true);
      return;
    }
    if (isQuotation) {
      setPdfAutoDownload(true);
      return runPdfDownload(
        docRef.current,
        `${documentFilename("Quotation", inv.customer_name || "Customer", inv.number || "Draft")}.pdf`,
        "",
        "Could not generate the quotation PDF",
        false,
        true,
      );
    }
    if (inv.status === "draft") {
      if (busy) return;
      setPendingStockSubmit({ action: "download" });
      return;
    }
    setPdfAutoDownload(true);
    return runPdfDownload(
      docRef.current,
      `${documentFilename("Invoice", inv.customer_name || "Customer", inv.number || "Draft")}.pdf`,
      "",
      isQuotation ? "Could not generate the quotation PDF" : "Could not generate the invoice PDF",
      false,
      true,
    );
  };
  const proceedWithExpiredQuotationPdf = () => {
    setExpiredQuotationPromptOpen(false);
    downloadPDF(true);
  };
  const changeExpiredQuotationValidity = () => {
    setExpiredQuotationPromptOpen(false);
    if (id && !editing) startEdit();
    window.setTimeout(() => {
      document.querySelector('[data-testid="quotation-valid-until"]')?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }, 0);
  };
  const returnToQuotations = () => {
    setExpiredQuotationPromptOpen(false);
    nav("/invoices?show_quotations=1");
  };
  const savedCustomer = customers.find((c) => c.id === inv.customer_id) || {};
  const custObj = {
    ...savedCustomer,
    phone: inv.customer_phone ?? savedCustomer.phone ?? "",
    city: inv.customer_city ?? savedCustomer.city ?? "",
  };
  const canEditClientNumber = !user?.is_worker || user.allowed_sections?.includes("customers");
  const previousInvoicesBalance = previousInvoices.reduce(
    (total, invoice) => total + (Number(invoice.outstanding) || 0),
    0,
  );
  const showCustomerBalance = !isQuotation
    && inv.include_previous_balance !== false
    && ((!id && !!inv.customer_id) || (id && inv.customer_balance_before_invoice != null));
  const totalCustomerBalance = customerBalanceBeforeInvoice;
  const customerBalanceLabels = invoiceCustomerBalanceLabels(settings.company_name);
  const invoiceDeliveryNote = {
    reference: inv.number || "DRAFT",
    invoice_number: inv.number || "",
    expected_ship_date: inv.date,
    customer_name: inv.customer_name,
    customer_address: custObj.address || "",
    customer_phone: custObj.phone || "",
    customer_email: custObj.email || "",
    destination: inv.destination || custObj.city || "",
    vehicle_id: "",
    notes: inv.notes || "",
    opening_balance: !!inv.opening_balance,
    items: inv.opening_balance ? [] : (inv.items || []).filter((item) => item.size || item.description).map((item) => ({
      qty: item.qty,
      category: item.category || "",
      description: item.description || "",
      size: item.size || "",
    })),
  };
  const downloadDeliveryNote = async () => {
    if (pdfBusyRef.current) return;
    pdfBusyRef.current = true;
    setPdfBusy(true);
    try {
      if (!isQuotation && !id) {
        await save("issued", null, false, null, false, null, null, null, true);
        return;
      }
      if (!isQuotation && inv.status === "draft") {
        setPendingStockSubmit({ action: "download-delivery-note" });
        return;
      }
      if (user?.company_id === "iqfoam-manufactoring" && !isQuotation) {
        const selectedOrderId = selectedDeliveryNote.startsWith("delivery-note:")
          ? selectedDeliveryNote.slice("delivery-note:".length)
          : "";
        if (!selectedOrderId) {
          const orders = await api.getUncached("/orders");
          const existingOrder = id
            ? orders.find((order) => order.invoice_id === id
              && !order.archived
              && order.status !== "Cancelled")
            : null;
          if (!existingOrder) {
            const items = invoiceDeliveryNote.items.map((item) => ({
              qty: Number(item.qty) || 0,
              category: item.category || "",
              size: item.size || "",
              description: item.description || "",
            }));
            const order = await api.post("/orders", {
              customer_id: inv.customer_id || "",
              customer_name: String(inv.customer_name || "").trim(),
              customer_address: custObj.address || "",
              customer_phone: custObj.phone || "",
              customer_email: custObj.email || "",
              invoice_id: id || "",
              invoice_number: inv.number || "",
              destination: invoiceDeliveryNote.destination,
              products: items.map((item) => `${item.qty} x ${[
                item.category, item.size, item.description,
              ].filter(Boolean).join(" ")}`).join("\n"),
              items,
              priority: "Normal",
              status: "To Send",
              expected_ship_date: inv.date,
              vehicle_id: "",
              notes: inv.notes || "",
            });
            if (!id) {
              setDeliveryNotes((current) => [
                order,
                ...current.filter((note) => note.id !== order.id),
              ]);
              setSelectedDeliveryNote(`delivery-note:${order.id}`);
            }
            window.dispatchEvent(new Event("erp:data-changed"));
          }
        }
      }
      const latestSettings = await api.getUncached("/settings");
      setSettings(latestSettings);
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      await elementToPdf(
        deliveryNoteRef.current,
        `${documentFilename("Delivery-note", inv.customer_name || "Customer", inv.number || "Draft")}.pdf`,
        { fitToOnePage: true },
      );
      toast.success("Delivery note PDF downloaded");
      if (deliveryNoteReturnToInvoicesRef.current) {
        deliveryNoteReturnToInvoicesRef.current = false;
        nav(invoicesPath);
      }
    } catch (error) {
      deliveryNoteReturnToInvoicesRef.current = false;
      toast.error(`Could not download the delivery note: ${apiError(error)}`);
    } finally {
      pdfBusyRef.current = false;
      setPdfBusy(false);
    }
  };
  const createAndDownload = async () => {
    if (id) return downloadPDF();
    await downloadPDF();
  };
  useEffect(() => {
    if (id && inv.id === id && customers.length && sp.get("pdf") === "1") {
      setSp({}, { replace: true });
      if (quotationIsExpired() && !expiredQuotationPdfConfirmedRef.current) {
        setExpiredQuotationPromptOpen(true);
      } else {
        expiredQuotationPdfConfirmedRef.current = false;
        setPdfAutoDownload(true);
        runPdfDownload(
          docRef.current,
          `${documentFilename(isQuotation ? "Quotation" : "Invoice", inv.customer_name || "Customer", inv.number || "Draft")}.pdf`,
          "",
          isQuotation ? "Could not generate the quotation PDF" : "Could not generate the invoice PDF",
          false,
          true,
        );
      }
    }
    if (id && inv.id === id && customers.length && sp.get("delivery-note") === "1") {
      deliveryNoteReturnToInvoicesRef.current = sp.get("return-to-invoices") === "1";
      setSp({}, { replace: true });
      setTimeout(downloadDeliveryNote, 500);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, inv.id, customers.length, sp]);
  useEffect(() => {
    if (!downloadIssuedDraft || (inv.status !== "issued" && !isQuotation)) return;
    setDownloadIssuedDraft(false);
    if (quotationIsExpired() && !expiredQuotationPdfConfirmedRef.current) {
      setExpiredQuotationPromptOpen(true);
      return;
    }
    expiredQuotationPdfConfirmedRef.current = false;
    runPdfDownload(
      docRef.current,
      `${documentFilename(isQuotation ? "Quotation" : "Invoice", inv.customer_name || "Customer", inv.number || "Draft")}.pdf`,
      "",
      isQuotation ? "Could not generate the quotation PDF" : "Could not generate the invoice PDF",
      false,
      true,
    );
  }, [downloadIssuedDraft, inv, isQuotation]);
  const printInvoice = () => {
    if (quotationIsExpired()) {
      expiredQuotationPdfConfirmedRef.current = false;
      setExpiredQuotationPromptOpen(true);
      return;
    }
    api.getUncached("/settings")
      .then((latestSettings) => {
        setSettings(latestSettings);
        window.requestAnimationFrame(() => {
          if (!printElement(docRef.current, inv.number || (isQuotation ? "Quotation" : "Invoice"))) {
            toast.error("Allow pop-ups to print");
          }
        });
      })
      .catch((error) => toast.error(`Could not refresh company settings: ${apiError(error)}`));
  };

  const st = isQuotation
    ? QUOTATION_STATUS_META[quotationAvailabilityStatus(inv.due_date, inv.date, today())]
    : STATUS_META[inv.status] || STATUS_META.draft;

  return (
    <div className={pdfAutoDownload ? "invoice-auto-download" : ""} aria-busy={pdfAutoDownload}>
      {pdfAutoDownload && <p className="invoice-auto-download-status" role="status" data-testid="invoice-auto-download-status">Preparing invoice download…</p>}
      <div className="flex items-center justify-between mb-5 no-print">
      <button onClick={() => nav(invoicesPath)} className="flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-slate-800">
        <ArrowLeft size={16} /> Back to {isQuotation ? "Quotations" : "Invoices"}
      </button>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Btn variant="outline" onClick={downloadDeliveryNote} disabled={busy || pdfBusy || editing || !inv.customer_name || !invoiceDeliveryNote.items.length} data-testid="download-delivery-note-btn">
            <Download size={15} /> {busy ? "Submitting invoice..." : pdfBusy ? "Generating PDF..." : "Download Delivery Note PDF"}
          </Btn>
          <button onClick={() => setCompactPreview((v) => !v)} className="inline-flex items-center gap-1.5 h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:border-primary hover:text-primary transition-colors" data-testid="toggle-invoice-preview-mode">
            {compactPreview ? <Eye size={15} /> : <EyeOff size={15} />}
            {compactPreview ? "Show invoice form" : "Hide invoice form"}
          </button>
          <Badge cls={st.cls}>{st.label}</Badge>
          {isQuotation && <Badge cls="border-sky-200 bg-sky-50 text-sky-800">Quotation</Badge>}
          {inv.opening_balance && <Badge cls="bg-violet-50 text-violet-700 border-violet-200">Opening Balance</Badge>}
          {locked && inv.status !== "void" && (
            <button onClick={startEdit} data-testid="edit-invoice-btn"
              className="inline-flex items-center gap-1.5 h-9 rounded-lg border border-primary/50 bg-white px-3 text-sm font-semibold text-primary hover:bg-blue-50 transition-colors">
              <Pencil size={15} /> Edit
            </button>)}
          <button onClick={copyInvoice} title="Copy invoice to clipboard" data-testid="copy-invoice-btn"
            className="h-9 w-9 flex items-center justify-center rounded-lg border border-border bg-white text-slate-600 hover:text-primary hover:border-primary">
            <Copy size={17} />
          </button>
        </div>
      </div>

      {editing && (
        <div className="no-print mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5" data-testid="editing-bar">
          <span className="text-sm font-semibold text-amber-800">Editing — unsaved changes</span>
          <div className="flex gap-2">
            <Btn variant="outline" onClick={cancelEdit} data-testid="cancel-edit-btn"><X size={15} /> Cancel</Btn>
            <Btn disabled={busy} onClick={() => saveEdit()} data-testid="save-edit-btn"><Save size={15} /> {busy ? "Saving..." : "Save changes"}</Btn>
            {inv.status === "draft" && !isQuotation && <Btn disabled={busy} onClick={() => saveEdit("issued")} data-testid="save-and-issue-draft-btn"><Send size={15} /> {busy ? "Issuing..." : "Save & Issue"}</Btn>}
          </div>
        </div>
      )}
      {editing && snapshot?.opening_balance && (
        <div className="no-print mb-5 rounded-lg border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-800" data-testid="opening-balance-conversion-warning">
          Saving this change will replace the imported opening balance with the products and prices entered below.
        </div>
      )}

      <div className={`grid gap-6 ${compactPreview ? "grid-cols-1 xl:grid-cols-[1fr_420px]" : "grid-cols-1 xl:grid-cols-5"}`}>
        {!compactPreview && (
          <div className="xl:col-span-3 space-y-6 min-w-0">          <fieldset disabled={locked} className="space-y-6 min-w-0" data-testid="invoice-form">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Card className="p-5"><h3 className="font-bold text-slate-800 font-display mb-4 flex items-center gap-2">1. Customer Information</h3>
                <div className="space-y-4">
                {!id && <Select
                  label="Load from Delivery Note/Quotation"
                  value={selectedDeliveryNote}
                  onChange={(event) => loadSourceDocument(event.target.value)}
                  disabled={loadingDeliveryNotes}
                  data-testid="invoice-delivery-note-select"
                >
                  <option value="">{loadingDeliveryNotes ? "Loading delivery notes and quotations..." : "Select a delivery note or quotation..."}</option>
                  {deliveryNotes.map((order) => <option key={`delivery-note:${order.id}`} value={`delivery-note:${order.id}`}>
                    {order.reference} · {order.customer_name || "Customer"}{order.expected_ship_date ? ` · ${order.expected_ship_date}` : ""}
                  </option>)}
                  {quotations.map((quotation) => <option
                    key={`quotation:${quotation.id}`}
                    value={`quotation:${quotation.id}`}
                    style={{ fontWeight: 700 }}
                  >
                    Quotation · {quotation.number || "DRAFT"} · {quotation.customer_name || "Customer"}{quotation.date ? ` · ${quotation.date}` : ""}
                  </option>)}
                </Select>}
                <Input label="Customer *" list="invoice-customer-options" value={inv.customer_name || ""} onChange={(e) => setCustomerName(e.target.value)} data-testid="invoice-customer-select" />
                <datalist id="invoice-customer-options">{customers.filter((customer) => customer.active !== false).map((customer) => <option key={customer.id} value={customer.name} />)}</datalist>
                <Input label="Client Number" value={inv.client_number || ""} onChange={(event) => setInv({ ...inv, client_number: event.target.value })} disabled={!canEditClientNumber} data-testid="invoice-client-number" />
                {isCod && <div className="grid grid-cols-2 gap-3 rounded-md border border-amber-200 bg-amber-50/50 p-3" data-testid="invoice-cod-fields">
                  <Input label="Cash to collect (R)" type="number" min="0" step="0.01" value={inv.cod_amount_due ?? ""} placeholder={totals.total ? String(Math.round(totals.total * 100) / 100) : ""} onChange={(e) => setInv({ ...inv, cod_amount_due: e.target.value })} data-testid="invoice-cod-due" />
                  <Input label="Cash actually collected (R)" type="number" min="0" step="0.01" value={inv.cod_amount_collected ?? ""} onChange={(e) => setInv({ ...inv, cod_amount_collected: e.target.value })} data-testid="invoice-cod-collected" />
                  {inv.cod_amount_due !== "" && inv.cod_amount_due != null && inv.cod_amount_collected !== "" && inv.cod_amount_collected != null && Number(inv.cod_amount_due) !== Number(inv.cod_amount_collected) && (
                    <p className="col-span-2 text-xs font-semibold text-amber-700">Difference: {fmtMoney(Number(inv.cod_amount_collected) - Number(inv.cod_amount_due))}</p>
                  )}
                </div>}
                <Input label={isQuotation ? "Delivery Destination (Optional)" : "Delivery Destination"} value={inv.destination || ""} onChange={(e) => setInv({ ...inv, destination: e.target.value })} data-testid="invoice-destination-input" /></div></Card>
              <Card className="p-5"><div className="flex items-center justify-between mb-4"><h3 className="font-bold text-slate-800 font-display">2. {isQuotation ? "Quotation" : "Invoice"} Details</h3><span className="font-mono text-sm font-bold text-primary">{inv.number || nextNum || "DRAFT"}</span></div>
                <div className="space-y-4">
                  <div className={`grid ${isQuotation ? "grid-cols-1" : "grid-cols-2"} gap-3`}>
                    <Input
                      label={isQuotation ? "Quotation Date" : "Invoice Date"}
                      type="date"
                      value={inv.date}
                      onChange={(event) => {
                        const date = event.target.value;
                        setInv((current) => ({
                          ...current,
                          date,
                          ...(isQuotation && (!current.due_date || current.due_date < date)
                            ? { due_date: quotationValidUntil(date) }
                            : {}),
                        }));
                      }}
                    />
                    {!isQuotation && <Input label="Due Date" type="date" value={inv.due_date} onChange={(e) => setInv({ ...inv, due_date: e.target.value })} />}
                  </div>
                  <div className={`grid ${priceZonesEnabled ? "grid-cols-2" : "grid-cols-1"} gap-3`}>{priceZonesEnabled && <div>
                    <Select label="Price Zone" value={inv.zone} onChange={(e) => changeZone(Number(e.target.value))} data-testid="invoice-zone-select">
                      <option value={1}>Zone 1</option><option value={2}>Zone 2</option>
                    </Select>
                    {zoneFromLastInvoice && <p className="mt-1 text-[10px] text-slate-500" data-testid="invoice-zone-last-used-note">Selected automatically based on the customer's last invoice.</p>}
                  </div>}<Select label="Payment Terms" value={inv.payment_terms} onChange={(e) => setInv({ ...inv, payment_terms: e.target.value })}>
                    {paymentTermOptions.map((t) => <option key={t}>{t}</option>)}
                  </Select></div>
                  {!id ? <>
                    <Input label="Made By *" value={inv.made_by || ""} onChange={(event) => setInv({ ...inv, made_by: event.target.value })} readOnly={user?.is_worker} required data-testid="invoice-made-by" />
                    {isQuotation && <Input
                      label="Valid Until"
                      type="date"
                      value={inv.due_date || ""}
                      min={isGlobalOwner ? undefined : inv.date}
                      onChange={(event) => setInv({ ...inv, due_date: event.target.value })}
                      data-testid="quotation-valid-until"
                    />}
                    {!isQuotation && <Select label="Assigned Driver" value={inv.assigned_driver_id || ""} onChange={(event) => {
                      const driver = drivers.find((item) => item.id === event.target.value);
                      setInv({ ...inv, assigned_driver_id: event.target.value, assigned_driver_name: driver?.name || "" });
                    }} data-testid="invoice-assigned-driver">
                      <option value="">No driver assigned</option>{drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                    </Select>}
                  </> : <>
                    <Input label="Made By" value={inv.made_by || ""} readOnly data-testid="invoice-made-by" />
                    {isQuotation && <Input
                      label="Valid Until"
                      type="date"
                      value={inv.due_date || ""}
                      min={isGlobalOwner ? undefined : inv.date}
                      onChange={(event) => setInv({ ...inv, due_date: event.target.value })}
                      data-testid="quotation-valid-until"
                    />}
                    {!isQuotation && <Select label="Assigned Driver" value={inv.assigned_driver_id || ""} onChange={(event) => {
                      const driver = drivers.find((item) => item.id === event.target.value);
                      setInv({ ...inv, assigned_driver_id: event.target.value, assigned_driver_name: driver?.name || "" });
                    }} data-testid="invoice-assigned-driver">
                      <option value="">No driver assigned</option>{drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
                    </Select>}
                    <Input label="Reference (optional)" value={inv.reference || ""} onChange={(e) => setInv({ ...inv, reference: e.target.value })} />
                    <Textarea label="Notes (optional)" rows={2} value={inv.notes || ""} onChange={(e) => setInv({ ...inv, notes: e.target.value })} placeholder="Additional notes..." />
                  </>}
                </div></Card>
            </div>

            {(!openingBalanceOnly || editing) && <Card className="p-5">
              <h3 className="font-bold text-slate-800 mb-4 font-display">{freeformInvoiceItems ? "3. Items" : "3. Products"}</h3>
              {!locked && !isQuotation && <div className="mb-4 max-w-xl space-y-4">
                <label className="block space-y-1 text-sm font-medium text-slate-700">
                  Send this invoice to another IQ Company?
                  <select
                    value={intercompanyRecipientId}
                    onChange={(event) => chooseIntercompanyRecipient(event.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    data-testid="invoice-intercompany-recipient"
                  >
                    <option value="">Do not send to another company</option>
                    {INTERCOMPANY_COMPANIES.filter((company) => company.id !== user?.company_id).map((company) => (
                      <option key={company.id} value={company.id}>{company.name}</option>
                    ))}
                  </select>
                </label>
              </div>}
              <div className="overflow-x-auto -mx-5 px-5">
                <table className="w-full text-sm min-w-[780px]">
                  <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-border bg-slate-50">
                    <th className="px-2 pb-2 pt-2 font-semibold w-10">#</th><th className="px-2 pb-2 pt-2 font-semibold w-20">Qty</th><th className="px-2 pb-2 pt-2 font-semibold">{freeformInvoiceItems ? "Description" : "Product / Category"}</th>{!freeformInvoiceItems && <th className="px-2 pb-2 pt-2 font-semibold">Size / Unit</th>}<th className="px-2 pb-2 pt-2 font-semibold w-32">Unit Price (R)</th><th className="px-2 pb-2 pt-2 font-semibold text-right w-28">Line Total</th><th className="w-10"></th>
                  </tr></thead>
                  <tbody>{invoiceItems.map((it, idx) => (
                    <tr key={idx} className={`border-b border-border/50 align-middle ${idx % 2 ? "bg-slate-50/70" : "bg-white"}`} data-testid={`item-row-${idx}`}>
                      <td className="px-2 py-2 text-center text-xs font-semibold text-slate-400">{idx + 1}</td>
                      <td className="px-2 py-2">
                        <input type="number" min="1" value={it.qty} onChange={(e) => updateItem(idx, { qty: e.target.value })} data-testid={`item-qty-${idx}`}
                          className="w-16 rounded-md border border-input bg-white px-2 py-2 text-center text-sm font-medium focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
                      </td>
                      <td className="px-2 py-2" colSpan={!freeformInvoiceItems && !it.category && it.description && !it._assistantUnmatchedProduct ? 2 : 1}>
                        {freeformInvoiceItems ? (
                          <input value={it.description} placeholder="Enter item or service description" onChange={(e) => updateFreeformDescription(idx, e.target.value)} data-testid={`item-desc-${idx}`}
                            className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
                        ) : !it.category && it.description && !it._assistantUnmatchedProduct ? (
                          <input value={it.description} onChange={(e) => updateItem(idx, { description: e.target.value })} data-testid={`item-desc-${idx}`}
                            className="w-full rounded-md border border-input bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
                        ) : (
                        <>
                        <input list={`invoice-category-options-${idx}`} value={it.category} placeholder="Select product" onChange={(e) => onCatSize(idx, { category: e.target.value, size: "" })} data-testid={`item-cat-${idx}`}
                          className="w-full min-w-[130px] rounded-md border border-input bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
                        <datalist id={`invoice-category-options-${idx}`}>{categoriesFor(inv.zone).map((category) => <option key={category} value={category} />)}</datalist>
                        {it._assistantUnmatchedProduct && it.description && <span className="mt-1 block text-[10px] text-slate-500">Recognized text: {it.description}</span>}
                        </>)}
                      </td>
                      {!freeformInvoiceItems && !(!it.category && it.description && !it._assistantUnmatchedProduct) && <td className="px-2 py-2">
                        <input list={`invoice-size-options-${idx}`} value={it.size} placeholder="Select size" onChange={(e) => onCatSize(idx, { size: e.target.value })} data-testid={`item-size-${idx}`}
                          className="w-full min-w-[110px] rounded-md border border-input bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15" />
                        <datalist id={`invoice-size-options-${idx}`}>{sizesFor(inv.zone, it.category).map((size) => <option key={size} value={size} />)}</datalist>
                      </td>}
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-1">
                          <input type="number" step="0.01" value={it.unit_price} placeholder="0.00"
                            readOnly={invoiceItemPriceLocked}
                            onChange={(e) => updateItem(idx, { unit_price: e.target.value, price_override: true, _manualPriceEdited: true })} data-testid={`item-price-${idx}`}
                            className={`w-24 rounded-md border px-2 py-2 text-right text-sm font-mono ${it._needsConfig && it.size && !(it.price_override && Number(it.unit_price) > 0) ? "border-red-400 bg-red-50" : it.price_override ? "border-amber-400 bg-amber-50" : "border-input bg-white"}`} />
                          {it._customerPrice && it._customerPriceOriginal != null && Math.abs(Number(it.unit_price) - Number(it._customerPriceOriginal)) > 0.005 && <span title="Customer-specific price" className="text-[10px] font-extrabold text-[#ff6b00] drop-shadow-[0_0_4px_rgba(255,107,0,0.75)]">M</span>}
                        </div>
                        {it._assistantUnmatchedProduct && <span className="text-[10px] text-amber-700 flex items-center gap-0.5 mt-0.5" data-testid={`item-unmatched-${idx}`}><AlertTriangle size={10} /> Product not matched to the catalog; review its category and size.</span>}
                        {it._needsConfig && it.size && <span className="text-[10px] text-red-600 flex items-center gap-0.5 mt-0.5" data-testid={`item-needs-config-${idx}`}><AlertTriangle size={10} /> {isManualInvoicePrice(it.category, it.size, unifiedPriceList) ? "Manual price required" : "Requires administrator confirmation"}</span>}
                      </td>
                      <td className="px-2 py-2 text-right font-mono font-semibold text-slate-800">{fmtMoney((Number(it.qty) || 0) * (Number(it.unit_price) || 0))}</td>
                      <td className="px-2 py-2 text-right">
                        <button onClick={() => setInv({ ...inv, items: inv.items.filter((_, i) => i !== idx) })} className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" title="Remove line" aria-label={`Remove invoice line ${idx + 1}`} data-testid={`item-delete-${idx}`}><Trash2 size={16} /></button>
                      </td>
                    </tr>))}</tbody>
                </table>
              </div>
              <Btn variant="outline" className="mt-4" onClick={() => setInv({ ...inv, items: [...inv.items, makeEmptyItem()] })} data-testid="add-item-btn"><Plus size={16} /> {freeformInvoiceItems ? "Add Item" : "Add Product"}</Btn>
            </Card>}
          </fieldset>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
              <div className="space-y-6">

            <Card className="p-5 space-y-2 no-print">
              <h3 className="font-bold text-slate-800 mb-3 font-display">4. Payment Information</h3>
              {!isQuotation && <label className="flex items-start gap-2 border-b border-border pb-3 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={inv.include_previous_balance !== false}
                  disabled={locked}
                  onChange={(e) => setInv({ ...inv, include_previous_balance: e.target.checked })}
                  data-testid="include-previous-balance-checkbox"
                />
                <span>{customerBalanceLabels.option}</span>
              </label>}
              {advancePaymentAmount > 0 && <label className="flex items-start gap-2 border-b border-border pb-3 text-sm text-slate-600" data-testid="advance-payment-toggle">
                <input
                  type="checkbox"
                  checked={showAdvancePayment}
                  disabled={locked}
                  onChange={(event) => setShowAdvancePayment(event.target.checked)}
                  data-testid="include-advance-payment-checkbox"
                />
                <span>Show available advance payment in Invoice Summary</span>
              </label>}
              {inv.status === "void" ? <p className="text-sm text-slate-400" data-testid="void-reason">This invoice is voided.{inv.void_reason ? ` Reason: ${inv.void_reason}` : ""}</p> : (
                <div className="grid grid-cols-2 gap-2">
                  {id && inv.status === "draft" && !editing && <p className="col-span-2 text-sm text-amber-700" data-testid="draft-payment-guidance">{isQuotation ? "Quotations cannot accept payments or be issued as invoices." : "Draft invoices cannot accept payments. Issue this invoice first."}</p>}
                  {!id && <Btn variant="outline" disabled={busy} onClick={() => save("draft")} data-testid="save-draft-btn"><Save size={15} /> {busy ? "Saving…" : isQuotation ? "Save Quotation" : "Draft"}</Btn>}
                  {!id && !isQuotation && <Btn disabled={busy} onClick={() => save("issued")} data-testid="issue-invoice-btn"><Send size={15} /> {busy ? "Saving…" : "Issue"}</Btn>}
                  <Btn variant="outline" onClick={copyInvoice} data-testid="copy-btn-2"><Copy size={15} /> Copy</Btn>
                  <Btn variant="outline" onClick={downloadPDF} disabled={busy || pdfBusy} data-testid="download-pdf-btn"><Download size={15} /> {busy ? "Issuing..." : pdfBusy ? "Generating PDF..." : "Download PDF"}</Btn>
                  <Btn variant="outline" onClick={downloadDeliveryNote} disabled={busy || pdfBusy || editing || !inv.customer_name || !invoiceDeliveryNote.items.length} data-testid="payment-download-delivery-note-btn">
                    <Download size={15} /> {busy ? "Submitting invoice..." : pdfBusy ? "Generating PDF..." : "Download Delivery Note PDF"}
                  </Btn>
                  <Btn variant="outline" onClick={printInvoice} data-testid="print-invoice-btn"><Printer size={15} /> Print</Btn>
                  {id && inv.status !== "draft" && totals.outstanding > 0 && !editing && (
                    <Btn variant="success" onClick={() => setPayModal({ amount: totals.outstanding.toFixed(2), method: "Cash", date: today(), reference: "", notes: "", idempotency_key: newKey() })} data-testid="record-payment-btn"><CreditCard size={15} /> Pay</Btn>
                  )}
                  {id && inv.status === "draft" && !editing && !isQuotation && <Btn variant="subtle" onClick={issueExisting} data-testid="issue-existing-btn"><Send size={15} /> Issue</Btn>}
                  {(user?.is_admin || user?.role === "admin" || user?.is_owner) && id && inv.status === "draft" && !inv.number && !editing && <Btn variant="ghost" className="col-span-2 text-amber-700" onClick={archiveDraft} data-testid="archive-draft-btn"><Archive size={15} /> Archive Draft</Btn>}
                  {id && inv.number && <Btn variant="ghost" className="col-span-2 text-red-600" onClick={voidInvoice} data-testid="void-invoice-btn"><Ban size={15} /> Void Invoice</Btn>}
                </div>
              )}
            </Card>

            {payRecords.length > 0 && (
              <Card className="p-5 no-print">
                <h3 className="font-bold text-slate-800 mb-3 font-display">Payment History</h3>
                <div className="space-y-2">{payRecords.map((p) => (
                  <div key={p.id} className={`flex items-center justify-between gap-2 text-sm border border-border rounded-lg px-3 py-2 ${p.reversed ? "opacity-60" : ""}`} data-testid={`payment-row-${p.id}`}>
                    <span className="text-slate-500">{fmtDate(p.date)} · {p.method}{p.reversed && <span className="ml-1 text-red-600 font-semibold">Reversed</span>}</span>
                    <span className={`font-mono font-semibold ${p.reversed ? "line-through text-slate-400" : "text-emerald-600"}`}>{fmtMoney(p.amount)}</span>
                    {!p.reversed && <button onClick={() => reversePayment(p)} className="text-xs text-red-500 hover:underline" data-testid={`reverse-payment-${p.id}`}>Reverse</button>}
                    {canReinstateInvoicePayment(p, user?.company_id) && <button onClick={() => reinstatePayment(p)} className="text-xs text-emerald-700 hover:underline" data-testid={`reinstate-payment-${p.id}`}>Reinstate</button>}
                  </div>))}</div>
              </Card>
            )}

            {isInvoiceOwner && invoiceAudit.length > 0 && (
              <Card className="p-5 no-print" data-testid="change-history">
                <h3 className="font-bold text-slate-800 mb-3 font-display flex items-center gap-2"><History size={16} /> Invoice Audit History</h3>
                <ol className="space-y-5">
                  {invoiceAudit.map((entry) => {
                    const before = entry.before || {};
                    const after = entry.after || {};
                    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
                      .filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
                    return (
                      <li key={entry.id} className="border-l-2 border-primary/30 pl-4" data-testid={`invoice-audit-entry-${entry.id}`}>
                        <div className="flex flex-wrap justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-700">{auditActionLabel(entry.action)} by {entry.user_name || entry.user || "Historical actor not recorded"}</span>
                          <time className="text-slate-500">{fmtDateTime(entry.at)}</time>
                        </div>
                        {entry.reason && <p className="mt-1 text-xs text-slate-600"><span className="font-semibold">Reason for change:</span> {entry.reason}</p>}
                        {fields.length > 0 && (
                          <div className="mt-3 overflow-x-auto">
                            <table className="w-full min-w-[560px] text-xs">
                              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Changed field</th><th className="py-2 pr-3">Before</th><th className="py-2">After</th></tr></thead>
                              <tbody>{fields.map((field) => (
                                <tr key={field} className="border-b border-slate-100 align-top">
                                  <th className="py-2 pr-3 text-left font-semibold text-slate-700">{auditFieldLabel(field)}</th>
                                  <td className="max-w-[260px] whitespace-pre-wrap break-words py-2 pr-3 text-slate-500">{auditValue(field, before[field])}</td>
                                  <td className="max-w-[260px] whitespace-pre-wrap break-words py-2 text-slate-700">{auditValue(field, after[field])}</td>
                                </tr>
                              ))}</tbody>
                            </table>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </Card>
            )}
          </div>
              
            <Card className="p-5">
              <h3 className="font-bold text-slate-800 mb-4 font-display">5. {isQuotation ? "Quotation" : "Invoice"} Summary</h3>
              <fieldset disabled={locked} className="space-y-3 text-sm min-w-0">
                <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span className="font-mono font-semibold">{fmtMoney(totals.subtotal)}</span></div>
                <div className="flex justify-between items-center"><span className="text-slate-500">Discount</span>
                  <input type="number" step="0.01" value={inv.discount} onChange={(e) => setInv({ ...inv, discount: e.target.value })} data-testid="discount-input" className="w-24 rounded border border-input px-2 py-1 text-sm font-mono text-right" /></div>
                <div className="flex justify-between items-center"><span className="text-slate-500">Delivery Fee</span>
                  <input type="number" min="0" step="0.01" value={inv.delivery_fee ?? 0} onChange={(e) => setInv({ ...inv, delivery_fee: e.target.value })} data-testid="delivery-fee-input" className="w-24 rounded border border-input px-2 py-1 text-sm font-mono text-right" /></div>
                <div className="flex justify-between items-center"><span className="text-slate-500">Added</span>
                  <input type="number" step="0.01" value={inv.extra_charges} onChange={(e) => setInv({ ...inv, extra_charges: e.target.value })} className="w-24 rounded border border-input px-2 py-1 text-sm font-mono text-right" /></div>
                <label className="flex items-center justify-between"><span className="text-slate-500">Apply Tax {inv.tax_enabled ? `(${inv.tax_rate}%)` : ""}</span>
                  <input type="checkbox" checked={inv.tax_enabled} onChange={(e) => setInv({ ...inv, tax_enabled: e.target.checked })} /></label>
                {inv.tax_enabled && <div className="flex justify-between"><span className="text-slate-500">Tax</span><span className="font-mono">{fmtMoney(totals.tax)}</span></div>}
                <div className="flex justify-between border-t border-border pt-3 text-base"><span className="font-bold text-slate-800">Total</span><span className="font-mono font-bold text-slate-900" data-testid="invoice-total">{fmtMoney(totals.total)}</span></div>
                {!isQuotation && <div className="flex justify-between"><span className="text-slate-500">Amount Paid</span><span className="font-mono text-emerald-600">{fmtMoney(inv.amount_paid)}</span></div>}
                {showAdvancePayment && advancePaymentAmount > 0 && <div className="flex items-center justify-between gap-3 rounded-lg border-2 border-emerald-300 bg-emerald-50 px-3 py-3 text-lg font-extrabold text-emerald-900" data-testid="invoice-advance-payment">
                  <span>Advance Payment</span><span className="font-mono text-2xl">{fmtMoney(advancePaymentAmount)}</span>
                </div>}
                {!isQuotation && <div className="flex justify-between"><span className="font-semibold text-slate-700">BLN (Balance Remaining)</span><span className="font-mono font-bold text-red-600" data-testid="invoice-outstanding">{fmtMoney(totals.outstanding)}</span></div>}
              </fieldset>
            </Card>
            </div>
            <div className="no-print flex flex-wrap justify-between gap-3">
              <Btn variant="outline" onClick={() => (editing ? cancelEdit() : nav(invoicesPath))} data-testid="bottom-cancel-btn">Cancel</Btn>
              <div className="flex flex-wrap gap-2">
                {!id && <Btn variant="outline" disabled={busy} onClick={() => save("draft")} data-testid="bottom-save-draft-btn"><Save size={15} /> {busy ? "Saving…" : isQuotation ? "Save Quotation" : "Save Draft"}</Btn>}
                <Btn variant="outline" onClick={() => document.querySelector('[data-testid="invoice-preview"]')?.scrollIntoView({ behavior: "smooth" })} data-testid="bottom-preview-btn">Preview {isQuotation ? "Quotation" : "Invoice"}</Btn>
                <Btn disabled={busy || pdfBusy} onClick={createAndDownload} data-testid="create-download-pdf-btn"><Download size={15} /> {pdfBusy ? "Generating PDF..." : id ? "Download PDF" : `Create & Download ${isQuotation ? "Quotation PDF" : "PDF"}`}</Btn>
              </div>
            </div>
          </div>
        )}
        <div className={compactPreview ? "xl:col-start-2 xl:row-start-1 min-w-0" : "xl:col-span-2 min-w-0"}>
          <div className="xl:sticky xl:top-20 space-y-3 no-print" data-testid="invoice-preview">
            <div className="grid grid-cols-2 rounded-lg bg-white border border-border p-1">
              <button className="rounded-md bg-primary text-white py-2 text-sm font-semibold" data-testid="tab-preview">{isQuotation ? "Quotation" : "Invoice"} Preview</button>
              <button onClick={downloadPDF} disabled={busy || pdfBusy} className="rounded-md py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50" data-testid="tab-pdf">{busy ? "Issuing..." : pdfBusy ? "Generating PDF..." : "Download PDF"}</button>
            </div>
            <Card className="p-3 overflow-hidden"><FitPreview>
              {isQuotation
                ? <QuotationDocument inv={inv} totals={totals} settings={settings} customer={custObj} profileName={companyProfileName(user?.company_id)} />
                : <InvoiceDocument inv={inv} totals={totals} settings={settings} customer={custObj} previousInvoices={previousInvoices} customerBalanceBeforeInvoice={customerBalanceBeforeInvoice} showCustomerBalance={showCustomerBalance} documentType="invoice" />}
            </FitPreview></Card>
          </div>
          {loadingPreviousInvoices && !id && inv.customer_id && <p className="no-print text-xs text-slate-500" role="status">Loading previous invoice balances...</p>}
          {showCustomerBalance && !id && !inv.opening_balance && previousInvoices.length > 0 && <div className="no-print rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950" data-testid="previous-invoices-pending-summary">
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
              <span>PREVIOUS INVOICES PENDING PAYMENTS</span>
              <span>Total previous balance: {fmtMoney(previousInvoicesBalance)}</span>
            </div>
            <ul className="mt-2 space-y-1">
              {previousInvoices.map((invoice) => (
                <li key={invoice.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-amber-200 pt-1.5">
                  <span>{fmtDate(invoice.date)} · INV. {invoice.number || "—"}</span>
                  <span className="font-mono font-semibold">BLN: {fmtMoney(invoice.outstanding)}</span>
                </li>
              ))}
            </ul>
          </div>}
          <div style={{ position: "fixed", left: -10000, top: 0 }} aria-hidden="true">
            {isQuotation
              ? <QuotationDocument ref={docRef} inv={inv} totals={totals} settings={settings} customer={custObj} profileName={companyProfileName(user?.company_id)} />
              : <InvoiceDocument ref={docRef} inv={inv} totals={totals} settings={settings} customer={custObj} previousInvoices={previousInvoices} customerBalanceBeforeInvoice={customerBalanceBeforeInvoice} showCustomerBalance={showCustomerBalance} documentType="invoice" />}
          </div>
          <div style={{ position: "fixed", left: -10000, top: 0 }} aria-hidden="true">
            <DeliveryNote ref={deliveryNoteRef} order={invoiceDeliveryNote} settings={settings} />
          </div>
        </div>
      </div>

      <Modal open={!!payModal} onClose={() => setPayModal(null)} title="Record Payment">
        {payModal && (
          <div className="space-y-4">
            <Input label="Amount (R)" type="number" step="0.01" value={payModal.amount} onChange={(e) => setPayModal({ ...payModal, amount: e.target.value })} data-testid="payment-amount-input" />
            <div className="grid grid-cols-2 gap-3">
              <Select label="Payment Method" value={payModal.method} onChange={(e) => setPayModal({ ...payModal, method: e.target.value })}>
                {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}
              </Select>
              <Input label="Date" type="date" value={payModal.date} onChange={(e) => setPayModal({ ...payModal, date: e.target.value })} />
            </div>
            <Input label="Reference (optional)" value={payModal.reference} onChange={(e) => setPayModal({ ...payModal, reference: e.target.value })} />
            <Textarea label="Notes (optional)" rows={2} value={payModal.notes} onChange={(e) => setPayModal({ ...payModal, notes: e.target.value })} />
            <p className="text-xs text-slate-400">Outstanding: {fmtMoney(totals.outstanding)}. Only confirmed payments count as received.</p>
            <div className="flex justify-end gap-2"><Btn variant="outline" onClick={() => setPayModal(null)}>Cancel</Btn><Btn variant="success" disabled={busy} onClick={recordPayment} data-testid="confirm-payment-btn">{busy ? "Saving..." : "Confirm Payment"}</Btn></div>
          </div>
        )}
      </Modal>
      <Modal open={editAuthOpen} onClose={() => { setEditAuthOpen(false); setSupervisorPassword(""); setPendingInvoiceAction(null); }} title="Supervisor approval required">
        <form onSubmit={authorizeEdit} className="space-y-4" data-testid="invoice-edit-authorization-form">
          <p className="text-sm text-slate-600">Enter the supervisor password to {pendingInvoiceAction?.action === "void" ? "void this invoice" : pendingInvoiceAction?.action === "reverse_payment" ? "reverse this payment" : pendingInvoiceAction?.action === "reinstate_payment" ? "reinstate this payment" : "edit this invoice"}.</p>
          <Input label="Supervisor password" type="password" autoComplete="current-password" autoFocus required value={supervisorPassword} onChange={(event) => setSupervisorPassword(event.target.value)} data-testid="supervisor-password-input" />
          <div className="flex justify-end gap-2">
            <Btn type="button" variant="outline" onClick={() => { setEditAuthOpen(false); setSupervisorPassword(""); setPendingInvoiceAction(null); }}>Cancel</Btn>
            <Btn type="submit" disabled={authorizingEdit} data-testid="authorize-invoice-edit-btn">{authorizingEdit ? "Checking..." : pendingInvoiceAction ? "Approve action" : "Continue to edit"}</Btn>
          </div>
        </form>
      </Modal>
      <Modal open={!!pendingSave} onClose={() => {
        setPendingSave(null);
      }} title="Save new customer or products?">
        {pendingSave && <div className="space-y-4">
          <p className="text-sm text-slate-600">It seems like you've added new information that does not exist in your lists. Do you want to save it?</p>
          {pendingSave.newCustomer && <p className="text-sm"><span className="font-semibold">New customer:</span> {inv.customer_name}</p>}
          {pendingSave.newProducts.length > 0 && <ul className="list-inside list-disc text-sm text-slate-700">
            {pendingSave.newProducts.map((item) => <li key={`${item.category}-${item.size}`}>{item.category} · {item.size} · {fmtMoney(item.unit_price)}</li>)}
          </ul>}
          <p className="text-xs text-slate-500">If you choose not to save, the customer name and product details will still appear on this invoice only.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Btn variant="outline" disabled={busy} onClick={() => { const { status, downloadAfterSave, downloadDeliveryNoteAfterSave, deductStock } = pendingSave; setPendingSave(null); save(status, false, downloadAfterSave, deductStock, false, null, null, null, downloadDeliveryNoteAfterSave); }} data-testid="invoice-dont-save-new-entry">Don't save it</Btn>
            <Btn disabled={busy} onClick={() => save(pendingSave.status, true, pendingSave.downloadAfterSave, pendingSave.deductStock, false, null, null, null, pendingSave.downloadDeliveryNoteAfterSave)} data-testid="invoice-save-new-entry">Save it</Btn>
          </div>
        </div>}
      </Modal>
      <Modal open={!!pendingCustomerPriceSave} onClose={() => continuePendingCustomerPriceSave(false)} title="Save customer-specific prices?">
        {pendingCustomerPriceSave && <div className="space-y-4">
          <p className="text-sm text-slate-700">Do you want to save these product prices for this client?</p>
          <ul className="space-y-2 rounded-lg border border-border p-3 text-sm">
            {pendingCustomerPriceSave.items.map((item, index) => (
              <li key={`${item.zone}-${item.category}-${item.size}-${item.description}-${index}`} className="flex items-start justify-between gap-3">
                <span className="text-slate-700">{item.productLabel}{item.previousPrice != null ? <span className="block text-xs text-slate-500">Saved price: {fmtMoney(item.previousPrice)}</span> : null}</span>
                <span className="shrink-0 font-mono font-semibold">{fmtMoney(item.price)}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <Btn variant="outline" disabled={busy} onClick={() => continuePendingCustomerPriceSave(false)} data-testid="customer-price-save-no">No, continue</Btn>
            <Btn disabled={busy} onClick={() => continuePendingCustomerPriceSave(true)} data-testid="customer-price-save-yes">Yes, save prices</Btn>
          </div>
        </div>}
      </Modal>
      <Modal open={!!pendingStockSubmit} onClose={() => {
        setPendingStockSubmit(null);
      }}
        title={pendingStockSubmit?.action === "edit" ? "Update stock for edited invoice?" : "Deduct invoice items from stock?"}>
        {pendingStockSubmit && <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {pendingStockSubmit.action === "edit"
              ? "Do you want to update stock to match the edited invoice? Added or removed quantities will be reconciled."
              : "Do you want to subtract the quantities on this invoice from finished stock?"}
          </p>
          <div className="max-h-48 overflow-y-auto rounded-lg border border-border divide-y divide-border">
            {invoiceItems.map((item, index) => (
              <div key={`${item.category}-${item.size}-${index}`} className="flex justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-slate-700">{[item.category, item.size || item.description].filter(Boolean).join(" · ") || "Invoice item"}</span>
                <span className="shrink-0 font-mono font-semibold">× {item.qty}</span>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">
            {pendingStockSubmit.action === "edit"
              ? "Choosing no saves the invoice but leaves stock unchanged. If an added quantity exceeds available stock, you can confirm whether to allow negative stock."
              : "Choosing no will issue the invoice without changing stock. If you choose to deduct stock and a size is unavailable, you can confirm whether to allow negative stock."}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Btn variant="outline" disabled={busy} onClick={() => chooseStockDeduction(false)} data-testid="invoice-submit-without-stock">No, keep stock unchanged</Btn>
            <Btn disabled={busy} onClick={() => chooseStockDeduction(true)} data-testid="invoice-submit-deduct-stock">
              {pendingStockSubmit.action === "edit" ? "Yes, update stock" : "Yes, deduct from stock"}
            </Btn>
          </div>
        </div>}
      </Modal>
      <Modal open={!!pendingNegativeStock} onClose={() => {
        setPendingNegativeStock(null);
      }} title="Insufficient stock">
        {pendingNegativeStock && <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Attention: Some sizes are currently unavailable. Proceeding will make their stock negative. Do you want to continue?
          </p>
          <ul className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-border p-3 text-sm">
            {pendingNegativeStock.items.map((item) => (
              <li key={`${item.product}-${item.size}`} className="text-slate-700">
                <span className="font-semibold">{item.product} · {item.size}</span>
                <span className="block text-xs text-slate-500">
                  Available: {Number(item.available).toFixed(2)} · Requested: {Number(item.requested).toFixed(2)} · After invoice: {Number(item.stock_after).toFixed(2)}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <Btn variant="outline" disabled={busy} onClick={() => setPendingNegativeStock(null)} data-testid="invoice-cancel-negative-stock">
              No, cancel
            </Btn>
            <Btn disabled={busy} onClick={() => {
              const retry = pendingNegativeStock.retry;
              setPendingNegativeStock(null);
              retry();
            }} data-testid="invoice-confirm-negative-stock">
              Yes, proceed
            </Btn>
          </div>
        </div>}
      </Modal>
      <Modal open={!!pendingUnmatchedStock} onClose={() => {
        setPendingUnmatchedStock(null);
      }} title="Invoice item not linked to stock">
        {pendingUnmatchedStock && <div className="space-y-4">
          {!pendingUnmatchedStock.confirmed ? <>
            <p className="text-sm text-slate-700">
              This product is not registered in stock: <strong>{pendingUnmatchedStock.product} · {pendingUnmatchedStock.size}</strong>. Do you want to add it?
            </p>
            <p className="text-sm text-amber-800">
              The new item will start with zero quantity. Enter the verified quantity in Stock before issuing, or confirm negative stock if appropriate.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Btn variant="outline" disabled={busy} onClick={() => setPendingUnmatchedStock(null)} data-testid="invoice-cancel-unmatched-stock">
                Cancel
              </Btn>
              <Btn disabled={busy} onClick={() => setPendingUnmatchedStock((current) => ({ ...current, confirmed: true }))} data-testid="invoice-confirm-add-missing-stock">
                Yes, add it
              </Btn>
              <Btn variant="outline" disabled={busy} onClick={() => {
                const retry = pendingUnmatchedStock.retry;
                setPendingUnmatchedStock(null);
                retry();
              }} data-testid="invoice-issue-without-stock">
                Issue without changing stock
              </Btn>
            </div>
          </> : <>
            <p className="text-sm text-slate-700">
              Enter the selling unit price for <strong>{pendingUnmatchedStock.product} · {pendingUnmatchedStock.size}</strong>.
            </p>
            <Input
              label="Unit price"
              type="number"
              min="0"
              step="0.01"
              value={pendingUnmatchedStock.unitPrice}
              onChange={(event) => setPendingUnmatchedStock((current) => ({ ...current, unitPrice: event.target.value }))}
              data-testid="invoice-missing-stock-unit-price"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Btn variant="outline" disabled={busy} onClick={() => setPendingUnmatchedStock((current) => ({ ...current, confirmed: false }))}>
                Back
              </Btn>
              <Btn disabled={busy} onClick={addMissingStockProduct} data-testid="invoice-save-missing-stock">
                {busy ? "Saving..." : "Save product to stock"}
              </Btn>
            </div>
          </>}
        </div>}
      </Modal>
      <ExpiredQuotationModal
        open={expiredQuotationPromptOpen}
        validUntil={inv.due_date || quotationValidUntil(inv.date)}
        onProceed={proceedWithExpiredQuotationPdf}
        onChangeDate={changeExpiredQuotationValidity}
        onClose={returnToQuotations}
      />
    </div>
  );
}

function FitPreview({ children }) {
  const box = useRef(null);
  const [zoom, setZoom] = useState(0.6);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setZoom(Math.min(1, e.contentRect.width / 794)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div ref={box} data-testid="invoice-preview-fit"><div style={{ zoom }}>{children}</div></div>;
}
