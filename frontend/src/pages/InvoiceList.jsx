import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { fmtMoney, fmtDate, fmtDateTime, STATUS_META, documentFilename, today } from "@/lib/format";
import { Card, Btn, Input, Badge, PageHeader, Empty, Modal } from "@/components/common";
import { Eye, FileText, Package, Search, Plus, Pencil, Trash2, Download, RotateCcw, Archive, Link2Off, RefreshCw, LoaderCircle, Printer, Send, Building2 } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { companyProfileName, usesFreeformInvoiceItems, usesPriceZones } from "@/lib/company";
import { resolveWhatsAppPhone } from "@/lib/whatsappPhone.mjs";
import { InvoiceDocument } from "@/components/InvoiceDocument";
import { QuotationDocument } from "@/components/QuotationDocument";
import { ExpiredQuotationModal } from "@/components/ExpiredQuotationModal";
import { elementToPdf, printElements } from "@/lib/pdf";
import {
  QUOTATION_STATUS_META,
  quotationAvailabilityStatus,
  quotationValidUntil,
} from "@/lib/quotationMath.mjs";

const receivedInvoicesSeenKey = (companyId) => `received-invoices-seen:${companyId || "default"}`;
const receivedInvoicesNotifiedKey = (companyId) => `received-invoices-notified:${companyId || "default"}`;
const INTERCOMPANY_COMPANIES = [
  "superiqfoam",
  "iqfoam-manufactoring",
  "iqfoam-whole-sallers",
  "imraan-plastics",
];
const receivedInvoiceItems = (invoice) => (invoice?.items || [])
  .filter((item) => (item.category || item.size || item.description)
    && !(!item.category && !item.size && item.description?.trim().toLowerCase() === "opening balance"))
  .map((item, index) => ({ ...item, key: String(index) }));
const receivedInvoiceItemName = (item) => (item.category || item.description || "").trim();
const receivedInvoiceItemMeasure = (item) => {
  const size = String(item.size || "").trim();
  const measure = size.match(/^(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)$/);
  return {
    capacity: Number(String(item.capacity ?? measure?.[1] ?? "").replace(",", ".")),
    unit: String(item.unit || measure?.[2] || "").trim(),
  };
};
const invoiceStatusMeta = (invoice, currentDate) => invoice?.document_type === "quotation"
  ? QUOTATION_STATUS_META[quotationAvailabilityStatus(invoice.due_date, invoice.date, currentDate)]
  : STATUS_META[invoice?.status];

function WhatsAppIcon({ size }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.198-.347.223-.644.074-.297-.149-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.149-.174.198-.298.298-.497.099-.198.05-.372-.025-.521-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.875 1.213 3.074c.149.198 2.095 3.2 5.077 4.487.709.306 1.262.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.999-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.002-5.45 4.44-9.886 9.893-9.886 2.64.001 5.122 1.03 6.985 2.896a9.825 9.825 0 0 1 2.888 6.99c-.002 5.45-4.44 9.887-9.883 9.887m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c-.001 2.096.547 4.143 1.588 5.946L.057 24l6.304-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}

export default function InvoiceList({ express = false }) {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const isGlobalOwner = Boolean(user?.is_primary_owner && user?.is_owner && !user?.is_worker);
  const isInvoiceOwner = user?.is_owner || user?.is_company_owner || user?.role === "owner";
  const canAccessInvoiceArchive = Boolean(isInvoiceOwner);
  const canManageInvoices = user?.is_admin || user?.role === "admin" || user?.is_owner
    || (user?.is_worker && user?.allowed_sections?.includes(express ? "express-invoices" : "invoices")
      && user?.write_permissions?.[express ? "express-invoices" : "invoices"]?.delete !== "deny");
  const priceZonesEnabled = usesPriceZones(user?.company_id);
  const freeformInvoiceItems = usesFreeformInvoiceItems(user?.company_id);
  const [list, setList] = useState([]);
  const [section, setSection] = useState(() =>
    sp.get("section") === "receiving" ? "receiving" : "invoices");
  const [receivedInvoices, setReceivedInvoices] = useState([]);
  const [receivedLoading, setReceivedLoading] = useState(false);
  const [receivedReload, setReceivedReload] = useState(0);
  const [receivedInvoiceReceipt, setReceivedInvoiceReceipt] = useState(null);
  const [receivedInvoiceDetails, setReceivedInvoiceDetails] = useState(null);
  const [receivedInvoiceLoading, setReceivedInvoiceLoading] = useState(false);
  const [seenReceivedInvoiceIds, setSeenReceivedInvoiceIds] = useState([]);
  const [newReceivedInvoiceIds, setNewReceivedInvoiceIds] = useState([]);
  const [receivedGRVAssignments, setReceivedGRVAssignments] = useState({});
  const [receivedGRVExpanded, setReceivedGRVExpanded] = useState(false);
  const [receivedGRVBusy, setReceivedGRVBusy] = useState(false);
  const [receivedInvoicePdfBusy, setReceivedInvoicePdfBusy] = useState(false);
  const [sendInvoiceRequest, setSendInvoiceRequest] = useState(null);
  const [sendInvoiceRecipient, setSendInvoiceRecipient] = useState("");
  const [sendingInvoice, setSendingInvoice] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState(sp.get("q") || "");
  const [debouncedQ, setDebouncedQ] = useState(sp.get("q") || "");
  const [status, setStatus] = useState("all");
  const [zone, setZone] = useState("all");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [invoiceSummaryOpen, setInvoiceSummaryOpen] = useState(false);
  const [invoiceSummaryStartDate, setInvoiceSummaryStartDate] = useState(today());
  const [invoiceSummaryEndDate, setInvoiceSummaryEndDate] = useState(today());
  const [invoiceSummary, setInvoiceSummary] = useState(null);
  const [invoiceSummaryLoading, setInvoiceSummaryLoading] = useState(false);
  const [invoiceSummaryError, setInvoiceSummaryError] = useState("");
  const [dailyItemsOpen, setDailyItemsOpen] = useState(false);
  const [dailyItemsDate, setDailyItemsDate] = useState(today());
  const [dailyItems, setDailyItems] = useState(null);
  const [dailyItemsLoading, setDailyItemsLoading] = useState(false);
  const [dailyItemsError, setDailyItemsError] = useState("");
  const [dailyItemsDeducting, setDailyItemsDeducting] = useState(false);
  const [stockFromOpen, setStockFromOpen] = useState(false);
  const [stockFromText, setStockFromText] = useState("");
  const [stockPreview, setStockPreview] = useState(null);
  const [stockPreviewError, setStockPreviewError] = useState("");
  const [stockPreviewLoading, setStockPreviewLoading] = useState(false);
  const [stockConfirming, setStockConfirming] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const canSelectInvoicesForDeletion = canManageInvoices && (!showArchived || isGlobalOwner);
  const [showQuotations, setShowQuotations] = useState(() => sp.get("show_quotations") === "1");
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const nav = useNavigate();
  const [sel, setSel] = useState([]);
  const [printSel, setPrintSel] = useState([]);
  const [printPreview, setPrintPreview] = useState([]);
  const [printPreviewFailures, setPrintPreviewFailures] = useState([]);
  const [printPreviewLoading, setPrintPreviewLoading] = useState(false);
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [batchPrintResult, setBatchPrintResult] = useState(null);
  const [batchDownloadBusy, setBatchDownloadBusy] = useState(false);
  const [batchPdfDownload, setBatchPdfDownload] = useState(null);
  const [viewOpen, setViewOpen] = useState(false);
  const [viewLoading, setViewLoading] = useState(false);
  const [viewInvoice, setViewInvoice] = useState(null);
  const [permanentDeleteRequest, setPermanentDeleteRequest] = useState(null);
  const [viewCustomer, setViewCustomer] = useState(null);
  const [whatsappDraft, setWhatsappDraft] = useState(null);
  const [pdfDownload, setPdfDownload] = useState(null);
  const [expiredQuotationPdf, setExpiredQuotationPdf] = useState(null);
  const [pdfBusyId, setPdfBusyId] = useState("");
  const detailRequest = useRef(0);
  const pdfDocumentRef = useRef(null);
  const receivedInvoiceDocumentRef = useRef(null);
  const receivedInvoiceRequestsRef = useRef(new Map());
  const receivedInvoicesCompanyRef = useRef(user?.company_id);
  const activeSectionRef = useRef(section);
  activeSectionRef.current = section;
  const pdfBusyRef = useRef(false);
  const pendingExpiredQuotationActionRef = useRef(null);
  const pdfDownloadStartedRef = useRef("");
  const batchPrintRefs = useRef(new Map());
  const batchPdfRefs = useRef(new Map());
  const batchPdfDownloadIdRef = useRef(0);
  const batchPdfDownloadStartedRef = useRef(0);
  const listPath = express ? "/express-invoices" : "/invoices";
  const documentLabel = showQuotations ? "quotation" : "invoice";
  const documentLabelPlural = showQuotations ? "quotations" : "invoices";
  const selectSection = (nextSection) => {
    setSection(nextSection);
    setSp((current) => {
      const next = new URLSearchParams(current);
      if (nextSection === "receiving") next.set("section", "receiving");
      else next.delete("section");
      return next;
    }, { replace: true });
  };
  useEffect(() => {
    const requestedSection = sp.get("section") === "receiving" ? "receiving" : "invoices";
    if (requestedSection === section) return;
    setSection(requestedSection);
    if (requestedSection === "receiving") {
      setReceivedReload((current) => current + 1);
    }
  }, [section, sp]);
  const requestExpiredQuotationConfirmations = (invoices, onProceed, onCancel = () => {}) => {
    const expired = invoices.filter((invoice) => invoice.document_type === "quotation"
      && quotationAvailabilityStatus(invoice.due_date, invoice.date, today()) === "expired");
    if (!expired.length) {
      onProceed();
      return false;
    }
    pendingExpiredQuotationActionRef.current = { expired, index: 0, onProceed, onCancel };
    setExpiredQuotationPdf(expired[0]);
    return true;
  };

  useEffect(() => {
    if (express) return undefined;
    if (receivedInvoicesCompanyRef.current !== user?.company_id) {
      receivedInvoicesCompanyRef.current = user?.company_id;
      setReceivedInvoices([]);
      setNewReceivedInvoiceIds([]);
    }
    const requestKey = `${user?.company_id || "default"}:${receivedReload}`;
    let active = true;
    let request = receivedInvoiceRequestsRef.current.get(requestKey);
    if (!request) {
      setReceivedLoading(true);
      request = api.getUncached("/intercompany/invoices/received");
      receivedInvoiceRequestsRef.current.set(requestKey, request);
      request.then(
        () => {
          if (receivedInvoiceRequestsRef.current.get(requestKey) === request) {
            receivedInvoiceRequestsRef.current.delete(requestKey);
          }
        },
        () => {
          if (receivedInvoiceRequestsRef.current.get(requestKey) === request) {
            receivedInvoiceRequestsRef.current.delete(requestKey);
          }
        },
      );
    }
    request.then((result) => {
        if (!Array.isArray(result)) throw new Error("The received invoice list response is not valid.");
        if (active) {
          setReceivedInvoices(result);
          try {
            const notified = JSON.parse(localStorage.getItem(receivedInvoicesNotifiedKey(user?.company_id)) || "[]");
            const seen = JSON.parse(localStorage.getItem(receivedInvoicesSeenKey(user?.company_id)) || "[]");
            if (
              !Array.isArray(notified) || notified.some((id) => typeof id !== "string")
              || !Array.isArray(seen) || seen.some((id) => typeof id !== "string")
            ) {
              throw new Error("Saved received invoice notification state is invalid.");
            }
            if (activeSectionRef.current === "receiving") {
              setNewReceivedInvoiceIds([]);
              markReceivedInvoicesSeen(result.map((receipt) => receipt.id));
            } else {
              const unseen = result.filter((receipt) => !seen.includes(receipt.id));
              setNewReceivedInvoiceIds(unseen.map((receipt) => receipt.id));
              const newInvoices = unseen.filter((receipt) => !notified.includes(receipt.id));
              if (newInvoices.length) {
                toast.info(`NEW INVOICE RECEIVED! (${newInvoices.length})`);
                localStorage.setItem(
                  receivedInvoicesNotifiedKey(user?.company_id),
                  JSON.stringify([...new Set([...notified, ...newInvoices.map((receipt) => receipt.id)])]),
                );
              }
            }
          } catch (error) {
            toast.error(`Could not update received invoice notification state: ${error.message}`);
          }
        }
      }).catch((error) => {
        if (!active) return;
        toast.error(`Could not load received invoices: ${apiError(error)}`);
      }).finally(() => {
        if (active) setReceivedLoading(false);
      });
    return () => {
      active = false;
    };
  }, [express, receivedReload, user?.company_id]);

  useEffect(() => {
    if (express) return;
    try {
      const saved = JSON.parse(localStorage.getItem(receivedInvoicesSeenKey(user?.company_id)) || "[]");
      if (!Array.isArray(saved) || saved.some((id) => typeof id !== "string")) {
        throw new Error("Saved received invoice notification state is invalid.");
      }
      setSeenReceivedInvoiceIds(saved);
    } catch (error) {
      setSeenReceivedInvoiceIds([]);
      toast.error(`Could not load received invoice notification state: ${error.message}`);
    }
  }, [express, user?.company_id]);

  const markReceivedInvoicesSeen = (receiptIds) => {
    try {
      const saved = JSON.parse(localStorage.getItem(receivedInvoicesSeenKey(user?.company_id)) || "[]");
      if (!Array.isArray(saved) || saved.some((id) => typeof id !== "string")) {
        throw new Error("Saved received invoice notification state is invalid.");
      }
      const next = [...new Set([...saved, ...seenReceivedInvoiceIds, ...receiptIds])];
      localStorage.setItem(receivedInvoicesSeenKey(user?.company_id), JSON.stringify(next));
      setSeenReceivedInvoiceIds(next);
    } catch (error) {
      toast.error(`Could not update received invoice notification state: ${error.message}`);
    }
  };
  const markReceivedInvoiceSeen = (receiptId) => markReceivedInvoicesSeen([receiptId]);

  useEffect(() => {
    if (express) return undefined;
    const refreshReceivedInvoices = () => {
      if (document.visibilityState === "visible") {
        setReceivedReload((current) => current + 1);
      }
    };
    const interval = window.setInterval(refreshReceivedInvoices, 30000);
    window.addEventListener("focus", refreshReceivedInvoices);
    document.addEventListener("visibilitychange", refreshReceivedInvoices);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshReceivedInvoices);
      document.removeEventListener("visibilitychange", refreshReceivedInvoices);
    };
  }, [express]);

  const sendInvoiceToCompany = async () => {
    if (!sendInvoiceRequest || !sendInvoiceRecipient || sendingInvoice) return;
    setSendingInvoice(true);
    try {
      await api.post("/intercompany/invoices/send", {
        invoice_id: sendInvoiceRequest.id,
        recipient_company_id: sendInvoiceRecipient,
      });
      toast.success(
        `Invoice ${sendInvoiceRequest.number || ""} sent to ${companyProfileName(sendInvoiceRecipient)}.`,
      );
      setSendInvoiceRequest(null);
      setSendInvoiceRecipient("");
    } catch (error) {
      const detail = error.response?.data?.detail;
      if (detail?.code === "INVOICE_DELIVERY_NOTIFICATIONS_FAILED") {
        toast.error(
          "Invoice delivery was recorded, but notifications could not all be created. Retry sending it to complete the notifications.",
        );
      } else {
        toast.error(`Could not send invoice: ${apiError(error)}`);
      }
    } finally {
      setSendingInvoice(false);
    }
  };

  const openReceivedInvoice = async (receipt, openGRV = false) => {
    setReceivedInvoiceReceipt(receipt);
    setReceivedInvoiceDetails(null);
    setReceivedGRVAssignments({});
    setReceivedGRVExpanded(openGRV);
    setReceivedInvoiceLoading(true);
    try {
      const details = await api.getUncached(
        `/intercompany/invoices/received/${encodeURIComponent(receipt.id)}`,
      );
      let printTemplate = null;
      try {
        printTemplate = await api.getUncached("/print-templates");
      } catch (error) {
        toast.error(`Invoice opened, but its approved print template could not be loaded: ${apiError(error)}`);
      }
      const invoiceId = details.invoice_details?.invoice?.id;
      setReceivedInvoiceDetails({
        ...details,
        receipt,
        printTemplate,
        items: receivedInvoiceItems(details.invoice_details?.invoice),
        existingGrvs: [],
      });
      markReceivedInvoiceSeen(receipt.id);
      try {
        const grvs = await api.getUncached("/grvs");
        if (!Array.isArray(grvs)) throw new Error("The GRV list response is not valid.");
        setReceivedInvoiceDetails((current) => current && ({
          ...current,
          existingGrvs: grvs.filter((grv) => grv.source_intercompany_invoice_id === invoiceId),
        }));
      } catch (error) {
        toast.error(`Invoice opened, but linked GRVs could not be loaded: ${apiError(error)}`);
      }
    } catch (error) {
      setReceivedInvoiceReceipt(null);
      toast.error(`Could not open received invoice: ${apiError(error)}`);
    } finally {
      setReceivedInvoiceLoading(false);
    }
  };

  const createReceivedInvoiceGRVs = async () => {
    const selected = receivedInvoiceDetails;
    const invoice = selected?.invoice_details?.invoice;
    const items = selected?.items || [];
    if (!selected || !invoice || !items.length) {
      toast.error("This invoice has no product lines to add to a GRV.");
      return;
    }
    if (items.some((item) => !receivedGRVAssignments[item.key])) {
      toast.error("Choose a destination for every invoice line.");
      return;
    }
    const groups = new Map();
    items.forEach((item, index) => {
      const category = receivedGRVAssignments[item.key];
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push({ item, index });
    });
    const existingCategories = new Set(
      (selected.existingGrvs || []).map((grv) => grv.source_intercompany_category),
    );
    const missingGroups = [...groups].filter(([category]) => !existingCategories.has(category));
    if (!missingGroups.length) {
      toast.info("A GRV already exists for each selected destination.");
      return;
    }

    setReceivedGRVBusy(true);
    const created = [];
    try {
      const needsSellingStock = missingGroups.some(([category]) => category === "selling_product");
      const stock = needsSellingStock ? await api.getUncached("/stock") : [];
      if (needsSellingStock && !Array.isArray(stock)) throw new Error("The stock list response is not valid.");
      const payloads = [];
      for (const [category, entries] of missingGroups) {
        const isChemical = category === "chemical";
        const lines = entries.map(({ item, index }) => {
          const product = receivedInvoiceItemName(item);
          const quantity = Number(item.qty);
          if (!product || !Number.isFinite(quantity) || quantity <= 0) {
            throw new Error(`Invoice line ${index + 1} needs a product name and a positive quantity.`);
          }
          const measure = receivedInvoiceItemMeasure(item);
          if (isChemical && (!Number.isFinite(measure.capacity) || measure.capacity <= 0 || !measure.unit)) {
            throw new Error(`Invoice line ${index + 1} needs a numeric chemical capacity and unit (for example 25 L).`);
          }
          const line = {
            product,
            size: isChemical ? String(measure.capacity) : String(item.size || "").trim(),
            actual_received_quantity: quantity,
            accepted_quantity: quantity,
            rejected_quantity: 0,
            damaged_quantity: 0,
            unit_cost: Number(item.unit_price) || 0,
          };

          if (category === "selling_product") {
            const existing = stock.find((candidate) =>
              String(candidate.product || "").trim().toLowerCase() === product.toLowerCase()
              && String(candidate.size || "").trim().toLowerCase() === line.size.toLowerCase(),
            );
            return existing
              ? { ...line, stock_id: existing.id, product_code: existing.code || existing.sku || existing.id }
              : { ...line, new_product: true };
          }
          return {
            ...line,
            category: isChemical ? "Chemical" : (item.category || "Other"),
            unit: measure.unit || String(item.unit || "pcs").trim(),
            container_type: item.container_type || "Barrel",
          };
        });
        payloads.push({
          purpose: category === "selling_product" ? "selling" : "raw_material",
          is_chemical: isChemical,
          source_intercompany_invoice_id: invoice.id,
          source_intercompany_category: category,
          supplier_name: selected.invoice_details.settings?.company_name
            || companyProfileName(selected.supplying_company_id),
          delivery_note_number: invoice.number || "",
          received_date: invoice.date || today(),
          received_by: user?.name || user?.email || "",
          notes: `Created from intercompany invoice ${invoice.number || ""}`.trim(),
          vat_rate: 0,
          items: lines,
        });
      }
      for (const payload of payloads) created.push(await api.post("/grvs", payload));
      setReceivedInvoiceDetails((current) => current && ({
        ...current,
        existingGrvs: [
          ...(current.existingGrvs || []),
          ...created.filter((grv) => !current.existingGrvs?.some((existing) => existing.id === grv.id)),
        ],
      }));
      toast.success(`${created.length} GRV draft${created.length === 1 ? "" : "s"} created.`);
      setReceivedGRVExpanded(false);
    } catch (error) {
      const detail = error.response?.data?.detail;
      const message = typeof detail === "string" ? detail : error.message || apiError(error);
      const partial = created.length
        ? ` ${created.length} GRV draft${created.length === 1 ? "" : "s"} were already created.`
        : "";
      toast.error(`${message}${partial}`);
    } finally {
      setReceivedGRVBusy(false);
    }
  };
  const downloadReceivedInvoicePdf = async () => {
    const invoice = receivedInvoiceDetails?.invoice_details?.invoice;
    if (!invoice || !receivedInvoiceDocumentRef.current) return;
    setReceivedInvoicePdfBusy(true);
    try {
      await elementToPdf(
        receivedInvoiceDocumentRef.current,
        `${documentFilename("Invoice", invoice.number, invoice.customer_name)}.pdf`,
      );
      toast.success("Invoice PDF downloaded.");
    } catch (error) {
      toast.error(error.message || "Could not download the received invoice.");
    } finally {
      setReceivedInvoicePdfBusy(false);
    }
  };
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(q);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setSel([]);
    setPrintSel([]);
    setPrintPreview([]);
    setPrintPreviewFailures([]);
    setBatchPrintResult(null);
    api.get("/invoices", {
      express,
      include_archived: showArchived && canAccessInvoiceArchive,
      document_type: showQuotations ? "quotation" : "invoice",
      page,
      page_size: 50,
      q: debouncedQ,
      status,
      zone: zone === "all" ? undefined : zone,
      invoice_date: invoiceDate || undefined,
    }).then((result) => {
      if (!active) return;
      setList(result.items);
      setTotal(result.total);
      const lastPage = Math.max(1, Math.ceil(result.total / 50));
      if (page > lastPage) setPage(lastPage);
    }).catch((error) => {
      if (active) toast.error(apiError(error));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [express, showArchived, showQuotations, canAccessInvoiceArchive, page, debouncedQ, status, zone, invoiceDate, user?.company_id, reload]);

  useEffect(() => {
    if (!invoiceSummaryOpen) return undefined;
    if (
      !invoiceSummaryStartDate
      || !invoiceSummaryEndDate
      || invoiceSummaryStartDate > invoiceSummaryEndDate
    ) {
      setInvoiceSummary(null);
      setInvoiceSummaryError(
        !invoiceSummaryStartDate || !invoiceSummaryEndDate
          ? "Select both start and end dates."
          : "Start date cannot be after end date.",
      );
      setInvoiceSummaryLoading(false);
      return undefined;
    }

    let active = true;
    setInvoiceSummary(null);
    setInvoiceSummaryLoading(true);
    setInvoiceSummaryError("");
    api.getUncached("/invoices/summary", {
      start_date: invoiceSummaryStartDate,
      end_date: invoiceSummaryEndDate,
      express,
    })
      .then((result) => {
        if (active) setInvoiceSummary(result);
      })
      .catch((error) => {
        if (!active) return;
        setInvoiceSummary(null);
        setInvoiceSummaryError(apiError(error));
      })
      .finally(() => {
        if (active) setInvoiceSummaryLoading(false);
      });
    return () => { active = false; };
  }, [
    express,
    invoiceSummaryOpen,
    invoiceSummaryStartDate,
    invoiceSummaryEndDate,
    user?.company_id,
  ]);

  useEffect(() => {
    if (!dailyItemsOpen) return undefined;
    let active = true;
    setDailyItems(null);
    setDailyItemsLoading(true);
    setDailyItemsError("");
    api.getUncached("/invoices/daily-items", { express, report_date: dailyItemsDate })
      .then((result) => {
        if (!Array.isArray(result.items)) throw new Error("The daily invoice items response is not valid.");
        if (active) setDailyItems(result);
      })
      .catch((error) => {
        if (!active) return;
        setDailyItems(null);
        setDailyItemsError(apiError(error));
      })
      .finally(() => {
        if (active) setDailyItemsLoading(false);
      });
    return () => { active = false; };
  }, [dailyItemsDate, dailyItemsOpen, express, user?.company_id]);

  useEffect(() => {
    setList([]);
    setTotal(0);
    setPage(1);
    setSel([]);
    setViewOpen(false);
    setViewInvoice(null);
    setViewCustomer(null);
    detailRequest.current += 1;
  }, [user?.company_id]);

  const load = () => setReload((current) => current + 1);

  const view = async (id) => {
    const requestId = ++detailRequest.current;
    setViewOpen(true);
    setViewLoading(true);
    setViewInvoice(null);
    setViewCustomer(null);
    let invoiceLoaded = false;
    try {
      const invoice = await api.get(`/invoices/${id}`);
      if (detailRequest.current !== requestId) return;
      setViewInvoice(invoice);
      invoiceLoaded = true;
      const customer = invoice.customer_deleted
        ? null
        : await api.get(`/customers/${invoice.customer_id}`);
      if (detailRequest.current !== requestId) return;
      setViewCustomer(customer);
    } catch (error) {
      if (detailRequest.current !== requestId) return;
      toast.error(invoiceLoaded ? `Invoice loaded, but customer details could not be loaded: ${apiError(error)}` : apiError(error));
      if (!invoiceLoaded) setViewOpen(false);
    } finally {
      if (detailRequest.current === requestId) setViewLoading(false);
    }
  };

  const downloadInvoicePdf = async (event, invoiceRow, allowExpiredQuotation = false) => {
    event?.stopPropagation();
    if (!allowExpiredQuotation
      && invoiceRow.document_type === "quotation"
      && quotationAvailabilityStatus(invoiceRow.due_date, invoiceRow.date, today()) === "expired") {
      setExpiredQuotationPdf(invoiceRow);
      return;
    }
    if (pdfBusyRef.current) return;
    pdfBusyRef.current = true;
    pdfDownloadStartedRef.current = "";
    setPdfBusyId(invoiceRow.id);
    try {
      const [invoice, settings, printTemplate] = await Promise.all([
        api.get(`/invoices/${invoiceRow.id}`),
        api.getUncached("/settings"),
        api.getUncached("/print-templates"),
      ]);
      let customer = {
        phone: invoice.customer_phone || "",
        city: invoice.customer_city || "",
        address: invoice.customer_address || "",
      };
      if (invoice.customer_id && !invoice.customer_deleted) {
        customer = { ...customer, ...await api.getUncached(`/customers/${invoice.customer_id}`) };
      }
      setPdfDownload({ invoice, settings, customer, printTemplate });
    } catch (error) {
      pdfBusyRef.current = false;
      setPdfBusyId("");
      toast.error(`Could not prepare invoice PDF: ${apiError(error)}`);
    }
  };
  const proceedWithExpiredQuotationPdf = () => {
    const pendingAction = pendingExpiredQuotationActionRef.current;
    if (pendingAction) {
      if (pendingAction.index + 1 < pendingAction.expired.length) {
        pendingAction.index += 1;
        setExpiredQuotationPdf(pendingAction.expired[pendingAction.index]);
        return;
      }
      pendingExpiredQuotationActionRef.current = null;
      setExpiredQuotationPdf(null);
      pendingAction.onProceed();
      return;
    }
    const invoice = expiredQuotationPdf;
    setExpiredQuotationPdf(null);
    if (invoice) downloadInvoicePdf(null, invoice, true);
  };
  const changeExpiredQuotationValidity = () => {
    const invoiceId = expiredQuotationPdf?.id;
    const pendingAction = pendingExpiredQuotationActionRef.current;
    pendingExpiredQuotationActionRef.current = null;
    setExpiredQuotationPdf(null);
    pendingAction?.onCancel();
    if (invoiceId) nav(`${listPath}/${invoiceId}?edit=1`);
  };
  const closeExpiredQuotationPrompt = () => {
    const pendingAction = pendingExpiredQuotationActionRef.current;
    pendingExpiredQuotationActionRef.current = null;
    setExpiredQuotationPdf(null);
    pendingAction?.onCancel();
  };

  useEffect(() => {
    if (!pdfDownload || !pdfDocumentRef.current) return;
    if (pdfDownloadStartedRef.current === pdfDownload.invoice.id) return;
    pdfDownloadStartedRef.current = pdfDownload.invoice.id;
    const download = async () => {
      try {
        const { invoice } = pdfDownload;
        await elementToPdf(
          pdfDocumentRef.current,
          `${documentFilename(
            invoice.document_type === "quotation" ? "Quotation" : "Invoice",
            invoice.customer_name || "Customer",
            invoice.number || (invoice.document_type === "quotation" ? "Quotation" : "Draft"),
          )}.pdf`,
        );
        setPdfDownload(null);
      } catch (error) {
        toast.error(`Could not generate the ${pdfDownload.invoice.document_type === "quotation" ? "quotation" : "invoice"} PDF: ${error.message}`);
        setPdfDownload(null);
      } finally {
        pdfBusyRef.current = false;
        setPdfBusyId("");
      }
    };
    download();
  }, [pdfDownload]);

  const toggle = (id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const togglePrintSelection = (id) => setPrintSel((selected) => (
    selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]
  ));
  const loadInvoiceDocuments = async (invoiceIds) => {
    const [settings, printTemplate] = await Promise.all([
      api.getUncached("/settings"),
      api.getUncached("/print-templates"),
    ]);
    const results = await Promise.all(invoiceIds.map(async (invoiceId) => {
      try {
        const invoice = await api.get(`/invoices/${invoiceId}`);
        let customer = {
          phone: invoice.customer_phone || "",
          city: invoice.customer_city || "",
          address: invoice.customer_address || "",
        };
        if (invoice.customer_id && !invoice.customer_deleted) {
          customer = { ...customer, ...await api.getUncached(`/customers/${invoice.customer_id}`) };
        }
        return { invoice, customer, settings, printTemplate };
      } catch (error) {
        return { failure: { id: invoiceId, error: apiError(error) } };
      }
    }));
    return {
      documents: results.filter((result) => !result.failure),
      failures: results.filter((result) => result.failure).map((result) => result.failure),
    };
  };
  const prepareBatchPrint = async () => {
    if (!printSel.length || printPreviewLoading) return;
    setPrintPreviewLoading(true);
    setPrintPreview([]);
    setPrintPreviewFailures([]);
    setBatchPrintResult(null);
    batchPrintRefs.current.clear();
    try {
      const { documents, failures } = await loadInvoiceDocuments(printSel);
      requestExpiredQuotationConfirmations(
        documents.map(({ invoice }) => invoice),
        () => {
          setPrintPreview(documents);
          setPrintPreviewFailures(failures);
          setBatchPrintResult({ printed: 0, failed: failures.length });
          setPrintPreviewOpen(true);
        },
      );
    } catch (error) {
      toast.error(`Could not prepare invoice batch: ${apiError(error)}`);
    } finally {
      setPrintPreviewLoading(false);
    }
  };
  const downloadSelectedInvoices = async () => {
    if (!printSel.length || batchDownloadBusy || printPreviewLoading) return;
    setBatchDownloadBusy(true);
    let downloadQueued = false;
    try {
      const { documents, failures } = await loadInvoiceDocuments(printSel);
      if (!documents.length) {
        const failureText = failures.map(({ id, error }) => `${id}: ${error}`).join("; ");
        toast.error(failureText
          ? `Could not prepare any selected invoices: ${failureText}`
          : "No selected invoices are ready to download.");
        return;
      }
      requestExpiredQuotationConfirmations(
        documents.map(({ invoice }) => invoice),
        () => {
          batchPdfRefs.current.clear();
          batchPdfDownloadStartedRef.current = 0;
          batchPdfDownloadIdRef.current += 1;
          setBatchPdfDownload({
            id: batchPdfDownloadIdRef.current,
            documents,
            failures,
          });
        },
        () => setBatchDownloadBusy(false),
      );
      downloadQueued = true;
    } catch (error) {
      toast.error(`Could not download the selected invoices: ${apiError(error)}`);
    } finally {
      if (!downloadQueued) setBatchDownloadBusy(false);
    }
  };
  useEffect(() => {
    if (!batchPdfDownload || batchPdfDownloadStartedRef.current === batchPdfDownload.id) return;
    batchPdfDownloadStartedRef.current = batchPdfDownload.id;
    const download = async () => {
      let downloaded = 0;
      const failures = [...batchPdfDownload.failures];
      for (let index = 0; index < batchPdfDownload.documents.length; index += 1) {
        const document = batchPdfDownload.documents[index];
        const element = batchPdfRefs.current.get(index);
        const { invoice } = document;
        if (!element) {
          failures.push({ id: invoice.number || invoice.id, error: "PDF document was not rendered." });
          continue;
        }
        const filename = `${documentFilename(
          invoice.document_type === "quotation" ? "Quotation" : "Invoice",
          invoice.customer_name || "Customer",
          invoice.number || (invoice.document_type === "quotation" ? "Quotation" : "Draft"),
        )}.pdf`;
        try {
          await elementToPdf(element, filename);
          downloaded += 1;
        } catch (error) {
          failures.push({
            id: invoice.number || invoice.id,
            error: error.message || "PDF generation failed",
          });
        }
      }

      if (failures.length) {
        toast.error(
          `Downloaded ${downloaded} separate PDF(s); ${failures.length} ${documentLabel}(s) failed: ${
            failures.map(({ id, error }) => `${id}: ${error}`).join("; ")
          }`,
        );
      } else {
        toast.success(`Downloaded ${downloaded} separate ${documentLabel} PDFs.`);
      }
      setBatchPdfDownload(null);
      setBatchDownloadBusy(false);
    };
    download();
  }, [batchPdfDownload]);

  const printSelectedInvoices = () => {
    if (!printPreview.length) return;
    if (!window.confirm(`Print ${printPreview.length} ${documentLabel}(s)? Check the preview to avoid accidental duplicate printing.`)) return;
    const elements = printPreview.map((_, index) => batchPrintRefs.current.get(index));
    const renderFailures = printPreview.flatMap((document, index) => elements[index] ? [] : [{
      id: document.invoice.id,
      error: `The ${documentLabel} preview could not be rendered.`,
    }]);
    const printableElements = elements.filter(Boolean);
    const previousPreparationFailures = printPreviewFailures.filter(
      (failure) => !failure.error.includes("browser blocked the print window"),
    );
    if (!printableElements.length || !printElements(printableElements, `${showQuotations ? "Quotation" : "Invoice"} batch (${printableElements.length})`)) {
      const errors = printPreview.map((document) => ({
        id: document.invoice.id,
        error: "The browser blocked the print window. Allow pop-ups and try again.",
      }));
      setPrintPreviewFailures([...previousPreparationFailures, ...errors]);
      setBatchPrintResult({ printed: 0, failed: previousPreparationFailures.length + errors.length });
      return;
    }
    const printed = printableElements.length;
    setPrintPreviewFailures([...previousPreparationFailures, ...renderFailures]);
    setBatchPrintResult({ printed, failed: previousPreparationFailures.length + renderFailures.length });
    toast.success(`${printed} ${documentLabel}(s) sent to the print dialog; ${previousPreparationFailures.length + renderFailures.length} failed to prepare.`);
  };
  const removeMany = async (ids) => {
    if (!window.confirm(`Delete ${ids.length} ${documentLabel}(s)?`)) return;
    const restoreStock = !showQuotations
      && window.confirm("Also re-add the invoiced quantities to stock? Choose Cancel to archive without changing stock.");
    try {
      const r = await api.post("/invoices/bulk-delete", { ids, restore_stock: restoreStock });
      toast.success(isInvoiceOwner
        ? `${r.archived} ${documentLabel}(s) moved to Archived${r.stock_restored ? " and stock returned" : ""}`
        : `${r.archived} ${documentLabel}(s) deleted${r.stock_restored ? " and stock returned" : ""}`);
      load();
    } catch (e) { toast.error(apiError(e)); }
  };
  const archiveMany = async (ids) => {
    if (!window.confirm(`Archive ${ids.length} ${documentLabel}(s)? They and their records will be retained and can be restored.`)) return;
    const restoreStock = !showQuotations
      && window.confirm("Also re-add the invoiced quantities to stock? Choose Cancel to archive without changing stock.");
    try {
      const r = await api.post("/invoices/bulk-delete", { ids, restore_stock: restoreStock });
      toast.success(isInvoiceOwner
        ? `${r.archived} ${documentLabel}(s) archived${r.stock_restored ? " and stock returned" : ""}`
        : `${r.archived} ${documentLabel}(s) deleted${r.stock_restored ? " and stock returned" : ""}`);
      load();
    } catch (e) { toast.error(apiError(e)); }
  };
  const restore = async (id) => {
    try {
      await api.post(`/invoices/${id}/restore`);
      toast.success("Invoice restored");
      load();
    } catch (e) { toast.error(apiError(e)); }
  };
  const permanentlyDelete = async (reversePayments) => {
    if (!permanentDeleteRequest || !isGlobalOwner || !showArchived) return;
    try {
      if (permanentDeleteRequest.ids.length === 1) {
        const [id] = permanentDeleteRequest.ids;
        const invoice = permanentDeleteRequest.invoices[0];
        const result = await api.del(`/invoices/${id}/permanent?reverse_payments=${reversePayments}`);
        toast.success(`Invoice ${invoice?.number || "DRAFT"} permanently deleted${result.payments_reversed ? ` and ${result.payments_reversed} payment(s) reversed` : ""}`);
        if (viewInvoice?.id === id) setViewOpen(false);
      } else {
        const result = await api.post("/invoices/bulk-permanent-delete", {
          ids: permanentDeleteRequest.ids,
          reverse_payments: reversePayments,
        });
        toast.success(`${result.deleted} archived invoice(s) permanently deleted${reversePayments ? ` and ${result.payments_reversed} payment(s) reversed` : ""}`);
        setSel([]);
      }
      setPermanentDeleteRequest(null);
      load();
    } catch (e) { toast.error(apiError(e)); }
  };
  const setDailyReportInclusion = async (invoice) => {
    const included = !invoice.include_on_daily_report;
    try {
      await api.post(`/invoices/${invoice.id}/daily-report`, { included });
      setList((current) => current.map((item) => item.id === invoice.id
        ? { ...item, include_on_daily_report: included }
        : item));
      toast.success(included ? "Invoice included on the daily report" : "Invoice removed from the daily report");
    } catch (error) {
      toast.error(apiError(error));
    }
  };
  const requestPermanentDeleteMany = (ids) => {
    if (!isGlobalOwner || !showArchived || ids.length === 0) return;
    const invoices = ids.map((id) => list.find((invoice) => invoice.id === id)).filter(Boolean);
    setPermanentDeleteRequest({
      ids,
      invoices,
      hasPaymentHistory: invoices.some((invoice) => invoice.has_payment_history),
    });
  };
  const sendInvoiceViaWhatsApp = async (event, invoice) => {
    event.stopPropagation();
    const requestId = ++detailRequest.current;
    try {
      let customer = null;
      if (invoice.customer_id && !invoice.customer_deleted) {
        try {
          customer = await api.getUncached(`/customers/${invoice.customer_id}`);
        } catch (error) {
          if (error.response?.status !== 404) throw error;
        }
      }
      if (detailRequest.current !== requestId) return;
      let phone = resolveWhatsAppPhone(
        customer?.phone,
        invoice.customer_phone,
        invoice.phone,
        customer?.client_number,
        invoice.client_number,
      );
      if (!phone && invoice.customer_name && !invoice.customer_deleted) {
        const result = await api.getUncached("/customers", {
          page: 1,
          page_size: 50,
          q: invoice.customer_name,
        });
        if (detailRequest.current !== requestId) return;
        const exactMatch = (result.items || []).find(
          (item) => item.name?.trim().toLowerCase() === invoice.customer_name.trim().toLowerCase(),
        );
        phone = resolveWhatsAppPhone(exactMatch?.phone, exactMatch?.client_number);
      }
      if (!phone) throw new Error("This customer does not have a valid phone number.");

      const { token } = await api.post(`/invoices/${invoice.id}/share-link`, {});
      const link = `${window.location.origin}/shared-invoice/${encodeURIComponent(token)}`;
      const message = `Hello Mr/Mrs,hope you're good!\nHeres your invoice,to view it please open the following link: *${link}*`;
      setWhatsappDraft({
        url: `https://wa.me/${phone}?text=${encodeURIComponent(message)}`,
        invoiceNumber: invoice.number || "DRAFT",
      });
    } catch (error) {
      toast.error(apiError(error));
    }
  };
  const revokeInvoiceShareLink = async (event, invoice) => {
    event.stopPropagation();
    if (!window.confirm(`Revoke the shared link for invoice ${invoice.number || "DRAFT"}? Anyone using the old link will lose access.`)) return;
    try {
      await api.del(`/invoices/${invoice.id}/share-link`);
      setList((current) => current.map((item) => item.id === invoice.id ? { ...item, has_share_link: false } : item));
      toast.success("Invoice share link revoked.");
    } catch (error) {
      toast.error(apiError(error));
    }
  };

  const pageCount = Math.max(1, Math.ceil(total / 50));
  const rangeStart = total === 0 ? 0 : (page - 1) * 50 + 1;
  const rangeEnd = Math.min(page * 50, total);
  const statusDate = today();
  const parseStockPastedLines = (text) => {
    const rows = String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (rows.length === 0) return [];
    const hasHeader = /^product\s*\t/i.test(rows[0]);
    const dataRows = hasHeader ? rows.slice(1) : rows;
    return dataRows.map((row) => {
      const columns = row.split("\t").map((value) => value.trim());
      return {
        product: columns[0] || "",
        size: columns[1] || "",
        category: columns[2] || "",
        sku: columns[3] || "",
        product_id: columns[4] || "",
        quantity: Number(columns[5]),
      };
    }).filter((line) => Number.isFinite(line.quantity) && line.quantity > 0);
  };
  const previewStockDeduction = async () => {
    const lines = parseStockPastedLines(stockFromText);
    if (lines.length === 0) {
      setStockPreviewError("Paste at least one valid TSV row with a quantity.");
      return;
    }
    setStockPreviewLoading(true);
    setStockPreviewError("");
    try {
      const preview = await api.post("/stock/outgoing-deduction/preview", {
        report_date: dailyItemsDate,
        lines,
      });
      setStockPreview(preview);
    } catch (error) {
      setStockPreview(null);
      setStockPreviewError(apiError(error));
    } finally {
      setStockPreviewLoading(false);
    }
  };
  const deductDailyItemsFromStock = async () => {
    if (!dailyItems?.items?.length || dailyItemsDeducting) return;
    const lines = dailyItems.items.map((item) => ({
      product: item.product || "",
      size: item.size || "",
      category: item.category || "",
      sku: item.sku || "",
      product_id: item.product_id || "",
      quantity: Number(item.quantity),
    })).filter((line) => Number.isFinite(line.quantity) && line.quantity > 0);
    if (lines.length === 0) return;

    setDailyItemsDeducting(true);
    setDailyItemsError("");
    try {
      const preview = await api.post("/stock/outgoing-deduction/preview", {
        report_date: dailyItems.report_date,
        lines,
      });
      if (preview.has_lower_cumulative) {
        toast.error("The daily outgoing total decreased. No stock was added back.");
        return;
      }
      if (preview.manual_resolution_required) {
        const tsvRows = [
          ["Product", "Size", "Category", "SKU", "Product ID", "Quantity PCS"].join("\t"),
          ...lines.map((line) => [
            line.product, line.size, line.category, line.sku, line.product_id, line.quantity,
          ].join("\t")),
        ];
        setDailyItemsDate(preview.report_date);
        setStockFromText(tsvRows.join("\n"));
        setStockPreview(preview);
        setStockPreviewError("");
        setStockFromOpen(true);
        return;
      }
      await api.post("/stock/outgoing-deduction/confirm", {
        report_date: dailyItems.report_date,
        confirm: true,
        lines,
      });
      toast.success("Outgoing pieces deducted from stock");
    } catch (error) {
      setDailyItemsError(apiError(error));
    } finally {
      setDailyItemsDeducting(false);
    }
  };
  const confirmStockDeduction = async () => {
    if (!stockPreview) return;
    const lines = parseStockPastedLines(stockFromText).map((line) => {
      const row = stockPreview.rows.find((previewRow) =>
        previewRow.product === line.product
        && previewRow.size === line.size
        && previewRow.category === line.category
        && previewRow.sku === line.sku
        && previewRow.product_id === line.product_id
      );
      return { ...line, stock_id: row?.stock_id || null };
    });
    if (stockPreview.manual_resolution_required || lines.some((line, index) =>
      stockPreview.rows[index]?.match_status !== "matched"
      && stockPreview.rows[index]?.additional_deduction > 0
    )) {
      setStockPreviewError("Resolve every unmatched or ambiguous product before confirming.");
      return;
    }
    setStockConfirming(true);
    setStockPreviewError("");
    try {
      await api.post("/stock/outgoing-deduction/confirm", {
        report_date: dailyItemsDate,
        confirm: true,
        lines,
      });
      toast.success("Stock deduction completed");
      setStockFromOpen(false);
      setStockPreview(null);
    } catch (error) {
      setStockPreviewError(apiError(error));
    } finally {
      setStockConfirming(false);
    }
  };
  return (
    <div>
      <PageHeader
        title={showQuotations ? "Quotations" : express ? "Express Website Invoices" : "Invoices"}
        subtitle={loading
          ? `Loading ${showQuotations ? "quotations" : "invoices"}...`
          : `Showing ${rangeStart}–${rangeEnd} of ${total} ${showQuotations ? "quotations" : "invoices"}`}
      >
        <div className="flex w-full flex-col items-end gap-2 sm:w-auto">
          <div className="flex w-full justify-end gap-2">
            <Btn className="whitespace-nowrap" onClick={() => nav(`${listPath}/new`)} data-testid="new-invoice-btn"><Plus size={16} /> Create Invoice</Btn>
            <Btn variant="outline" className="whitespace-nowrap shadow-sm" style={{ backgroundColor: "#7893A8", borderColor: "#607B91", color: "#FFFFFF" }} onClick={() => nav(`${listPath}/new?quotation=1`)} data-testid="new-quotation-btn"><Plus size={16} /> Create Quotation</Btn>
          </div>
          <div className="flex w-full flex-wrap justify-end gap-2">
            {!showQuotations && <Btn
              className="whitespace-nowrap"
              variant="outline"
              onClick={() => {
                setInvoiceSummaryStartDate(today());
                setInvoiceSummaryEndDate(today());
                setInvoiceSummary(null);
                setInvoiceSummaryError("");
                setInvoiceSummaryOpen(true);
              }}
              data-testid={express ? "express-invoice-summary-open" : "invoice-summary-open"}
            ><FileText size={16} /> Invoice Summary</Btn>}
            {!express && <Btn
              className="whitespace-nowrap"
              variant="outline"
              onClick={() => {
                setDailyItemsDate(today());
                setDailyItems(null);
                setDailyItemsError("");
                setDailyItemsOpen(true);
              }}
              data-testid={express ? "express-daily-items-open" : "invoice-daily-items-open"}
            ><Package size={16} /> Today's Outgoing Pieces</Btn>}
          </div>
        </div>
      </PageHeader>
      {!express && <div className="mb-4 flex gap-2 border-b border-border" role="tablist" aria-label="Invoice sections">
        <button
          type="button"
          role="tab"
          aria-selected={section === "invoices"}
          onClick={() => {
            selectSection("invoices");
            setReceivedReload((current) => current + 1);
          }}
          className={`border-b-2 px-3 py-2 text-sm font-semibold ${section === "invoices" ? "border-primary text-primary" : "border-transparent text-slate-500"}`}
          data-testid="invoices-section-tab"
        >{showQuotations ? "Quotations" : "Invoices"}</button>
        <button
          type="button"
          role="tab"
          aria-selected={section === "receiving"}
          onClick={() => {
            selectSection("receiving");
            setReceivedReload((current) => current + 1);
            setNewReceivedInvoiceIds([]);
            markReceivedInvoicesSeen(receivedInvoices.map((receipt) => receipt.id));
          }}
          className={`border-b-2 px-3 py-2 text-sm font-semibold ${section === "receiving" ? "border-primary text-primary" : "border-transparent text-slate-500"}`}
          data-testid="receiving-invoices-section-tab"
        >
          Receiving Invoices
          <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs" data-testid="received-invoice-count">
            {receivedInvoices.length}
          </span>
          {newReceivedInvoiceIds.length > 0 && <span
            className="ml-2 inline-flex items-center rounded-full border-2 border-red-300 bg-red-600 px-2.5 py-1 text-[10px] font-black tracking-wide text-white shadow-[0_0_6px_2px_rgba(239,68,68,0.85)] animate-pulse"
            role="status"
            data-testid="new-invoice-received-alert"
          >NEW INVOICE RECEIVED!</span>}
        </button>
      </div>}

      {!express && section === "receiving" ? <>
        <div className="mb-3 flex justify-end">
          <Btn variant="outline" onClick={() => setReceivedReload((current) => current + 1)} disabled={receivedLoading} data-testid="received-invoices-refresh">
            <RefreshCw size={15} /> Refresh
          </Btn>
        </div>
        <Card className="overflow-hidden" data-testid="received-invoices-list">
          {receivedLoading
            ? <p className="p-6 text-sm text-slate-500" role="status">Loading received invoices...</p>
            : receivedInvoices.length === 0
              ? <Empty icon={FileText} title="No received invoices" hint="Invoices sent to this company will appear here." />
              : <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-sm">
                  <thead><tr className="border-b border-border bg-slate-50 text-xs text-slate-500">
                    <th className="px-4 py-3">Invoice</th>
                    <th className="px-4 py-3">From</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3">Received</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr></thead>
                  <tbody>{receivedInvoices.map((receipt) => (
                    <tr key={receipt.id} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-3 font-semibold">{receipt.invoice_number || "Invoice"}</td>
                      <td className="px-4 py-3">{companyProfileName(receipt.supplying_company_id)}</td>
                      <td className="px-4 py-3">{receipt.source === "request" ? "Requested" : "Direct"}</td>
                      <td className="px-4 py-3 text-right">{fmtMoney(receipt.invoice_total || 0)}</td>
                      <td className="px-4 py-3 text-slate-500">{receipt.sent_at ? fmtDate(receipt.sent_at) : "—"}</td>
                      <td className="px-4 py-3 text-right">
                        <Btn
                          variant="outline"
                          onClick={() => openReceivedInvoice(receipt)}
                          disabled={receivedInvoiceLoading}
                          data-testid={`received-invoice-view-${receipt.id}`}
                        ><Eye size={14} /> View invoice</Btn>
                        <Btn
                          onClick={() => openReceivedInvoice(receipt, true)}
                          disabled={receivedInvoiceLoading}
                          data-testid={`received-invoice-add-grv-${receipt.id}`}
                        >Add on GRV</Btn>
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>}
        </Card>
      </> : <>
      <Card className={`p-4 mb-4 grid grid-cols-1 ${priceZonesEnabled ? "sm:grid-cols-5" : "sm:grid-cols-4"} gap-3`}>
        <div className="relative sm:col-span-2">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input data-testid="invoice-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number or customer..."
            className="w-full rounded-lg border border-input pl-9 pr-3 py-2.5 text-sm outline-none focus:border-primary" />
        </div>
        <Input label="Invoice date" type="date" value={invoiceDate} onChange={(e) => { setInvoiceDate(e.target.value); setPage(1); }} data-testid="invoice-date-filter" />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="rounded-lg border border-input px-3 py-2.5 text-sm" data-testid="invoice-status-filter">
          <option value="all">All Statuses</option>
          {Object.keys(STATUS_META).map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}
        </select>
        {priceZonesEnabled && <select value={zone} onChange={(e) => { setZone(e.target.value); setPage(1); }} className="rounded-lg border border-input px-3 py-2.5 text-sm">
          <option value="all">All Zones</option><option value="1">Zone 1</option><option value="2">Zone 2</option>
        </select>}
        {canAccessInvoiceArchive && <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={showArchived} onChange={(e) => { setShowArchived(e.target.checked); setPage(1); }} />
            Show archived invoices
        </label>}
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input
            type="checkbox"
            checked={showQuotations}
            onChange={(event) => {
              const checked = event.target.checked;
              setShowQuotations(checked);
              setStatus("all");
              setPage(1);
              setSp((current) => {
                const next = new URLSearchParams(current);
                if (checked) next.set("show_quotations", "1");
                else next.delete("show_quotations");
                return next;
              }, { replace: true });
            }}
            data-testid="show-quotations-toggle"
          />
          Show Quotations
        </label>
      </Card>
      <p className="mb-3 text-sm text-slate-600" data-testid="batch-print-instructions">
        To print multiple {showQuotations ? "quotations" : "invoices"} together, select the checkboxes in the first column, then click <strong>Print Selected</strong>.
      </p>

      {canSelectInvoicesForDeletion && (!showArchived || canAccessInvoiceArchive) && sel.length > 0 && <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-2" data-testid="bulk-bar">
        <span className="text-sm font-semibold text-amber-800">{sel.length} selected</span>
        <Btn variant="danger" onClick={() => showArchived ? requestPermanentDeleteMany(sel) : removeMany(sel)} data-testid="bulk-delete-btn">
          <Trash2 size={15} /> {showArchived ? "Permanently delete selected" : "Delete selected"}
        </Btn>
      </div>}
      {printSel.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2" data-testid="batch-print-bar">
        <span className="text-sm font-semibold text-blue-900">{printSel.length} {showQuotations ? "quotation(s)" : "invoice(s)"} selected</span>
        <div className="flex flex-wrap gap-2">
          <Btn variant="outline" onClick={downloadSelectedInvoices} disabled={printPreviewLoading || batchDownloadBusy} data-testid="download-selected-invoices">
            <Download size={15} /> {printPreviewLoading ? `Preparing ${showQuotations ? "quotations" : "invoices"}...` : batchDownloadBusy ? "Downloading..." : "Download PDFs separately"}
          </Btn>
          <Btn onClick={prepareBatchPrint} disabled={printPreviewLoading || batchDownloadBusy} data-testid="print-selected-invoices">
            <Printer size={15} /> {printPreviewLoading ? "Preparing preview..." : "Print Selected"}
          </Btn>
        </div>
      </div>}

      <Card className="overflow-hidden">
        {loading ? <p className="p-6 text-sm text-slate-400" role="status">Loading {showQuotations ? "quotations" : "invoices"}...</p> : list.length === 0 ? <Empty icon={FileText} title={`No ${showQuotations ? "quotations" : "invoices"} found`} hint={`Create your first ${showQuotations ? "quotation" : "invoice"} to get started.`} /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-400 bg-slate-50 border-b border-border">
                        <th className="px-3 py-3 w-8" title="Select for printing">
                          <input
                            type="checkbox"
                            className="h-5 w-5 accent-primary"
                            checked={list.length > 0 && list.every((invoice) => printSel.includes(invoice.id))}
                            onChange={(event) => setPrintSel((current) => event.target.checked
                              ? [...new Set([...current, ...list.map((invoice) => invoice.id)])]
                              : current.filter((id) => !list.some((invoice) => invoice.id === id)))}
                            aria-label={`Select all ${showQuotations ? "quotations" : "invoices"} on this page for printing`}
                            data-testid="select-all-invoices-for-print"
                          />
                        </th>
                        {canSelectInvoicesForDeletion && <th className="px-3 py-3 w-8">
                          <input
                            type="checkbox"
                            checked={sel.length > 0 && sel.length === list.filter((i) => showArchived ? i.archived : !i.archived && i.status === "draft").length}
                            onChange={(event) => setSel(event.target.checked
                              ? list.filter((i) => showArchived ? i.archived : !i.archived && i.status === "draft").map((i) => i.id)
                              : [])}
                            aria-label={`Select all ${showQuotations ? "quotations" : "invoices"}`}
                            data-testid="select-all-invoices"
                          />
                        </th>}
                        <th className="px-4 py-3 font-semibold">{showQuotations ? "Quotation" : "Invoice"}</th>
                        <th className="px-4 font-semibold">Customer</th>
                        <th className="px-4 font-semibold">Date</th>
                        <th className="px-4 font-semibold">{showQuotations ? "Valid Until" : "Due"}</th>
                        {priceZonesEnabled && <th className="px-4 font-semibold">Zone</th>}
                        <th className="px-4 font-semibold text-right">Total</th>
                        {!showQuotations && <>
                          <th className="px-4 font-semibold text-right">Paid</th>
                          <th className="px-4 font-semibold text-right">Balance</th>
                        </>}
                        <th className="px-4 font-semibold text-center">Status</th>
                        <th className="px-4 font-semibold text-right">Actions</th>
              </tr></thead>
              <tbody>{list.map((i) => (
                <tr key={i.id} className="border-b border-border/60 hover:bg-slate-50 cursor-pointer" onClick={() => i.archived ? view(i.id) : nav(`${listPath}/${i.id}`)} data-testid={`invoice-row-${i.id}`}>
                  <td className="px-3" onClick={(event) => event.stopPropagation()}><input type="checkbox" className="h-5 w-5 accent-primary" checked={printSel.includes(i.id)} onChange={() => togglePrintSelection(i.id)} aria-label={`Select ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")} for printing`} data-testid={`select-invoice-for-print-${i.id}`} /></td>
                  {canSelectInvoicesForDeletion && <td className="px-3" onClick={(e) => e.stopPropagation()}>{(showArchived ? i.archived : !i.archived && i.status === "draft") && <input type="checkbox" checked={sel.includes(i.id)} onChange={() => toggle(i.id)} data-testid={`select-invoice-${i.id}`} />}</td>}
                  <td className="px-4 py-3 font-mono font-semibold text-slate-700">{i.number || (i.document_type === "quotation" ? "Quotation" : "DRAFT")}{i.archived && <span className="ml-2 inline-block rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 font-sans">Archived</span>}{i.opening_balance && <span className="ml-2 inline-block rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-semibold text-violet-700 font-sans" data-testid={`opening-badge-${i.id}`}>Opening Balance</span>}</td>
                  <td className="px-4 text-slate-600">{i.customer_name}{i.customer_deleted && <Badge cls="ml-2 border-red-200 bg-red-50 text-red-700">Deleted customer</Badge>}</td>
                  <td className="px-4 text-slate-500">{fmtDate(i.date)}</td>
                  <td className="px-4 text-slate-500">{fmtDate(i.due_date)}</td>
                  {priceZonesEnabled && <td className="px-4"><Badge cls="bg-blue-50 text-blue-700 border-blue-200">Z{i.zone}</Badge></td>}
                  <td className="px-4 text-right font-mono text-slate-700">{fmtMoney(i.total)}</td>
                  {!showQuotations && <>
                    <td className="px-4 text-right font-mono text-emerald-600">{fmtMoney(i.amount_paid)}</td>
                    <td className="px-4 text-right font-mono text-red-600">{fmtMoney(i.outstanding)}</td>
                  </>}
                  <td className="px-4 text-center"><Badge cls={invoiceStatusMeta(i, statusDate)?.cls}>{invoiceStatusMeta(i, statusDate)?.label}</Badge></td>
                  <td className="px-4 text-right">
                    <button onClick={(e) => { e.stopPropagation(); view(i.id); }} data-testid={`view-invoice-row-${i.id}`} title={`View ${documentLabel}`} aria-label={`View ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")}`} className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-primary hover:text-primary transition-colors">
                      <Eye size={12} />
                    </button>
                    {i.archived ? (
                      <>
                        {canManageInvoices && canAccessInvoiceArchive && <>
                          <button onClick={(e) => { e.stopPropagation(); restore(i.id); }} data-testid={`restore-invoice-row-${i.id}`} title={`Restore ${documentLabel}`} aria-label={`Restore ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")}`} className="ml-2 inline-flex items-center rounded-lg border border-emerald-200 px-2 py-1 text-emerald-700 hover:bg-emerald-50"><RotateCcw size={12} /></button>
                          {showArchived && isGlobalOwner && <button onClick={(e) => { e.stopPropagation(); setPermanentDeleteRequest({ ids: [i.id], invoices: [i], hasPaymentHistory: i.has_payment_history }); }} data-testid={`permanently-delete-invoice-row-${i.id}`} title={`Permanently delete ${documentLabel}`} aria-label={`Permanently delete ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")}`} className="ml-2 inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50"><Trash2 size={12} /><span>Delete permanently</span></button>}
                        </>}
                      </>
                    ) : i.status !== "void" && (
                      <>
                      <button onClick={(e) => downloadInvoicePdf(e, i)} disabled={!!pdfBusyId} data-testid={`pdf-invoice-row-${i.id}`} title="Download PDF" aria-label={`Download ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")} PDF`} className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:border-primary hover:text-primary transition-colors disabled:opacity-50">
                        <Download size={12} />
                      </button>
                      {!showQuotations && i.status !== "draft" && i.status !== "void" && <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSendInvoiceRequest(i);
                          setSendInvoiceRecipient("");
                        }}
                        data-testid={`send-invoice-to-company-${i.id}`}
                        title="Send this invoice to another company (intercompany)"
                        aria-label={`Send invoice ${i.number || ""} to another company (intercompany)`}
                        className="group relative ml-2 inline-flex items-center justify-center rounded-lg border border-blue-200 bg-white p-1.5 text-blue-700 hover:bg-blue-50 transition-colors"
                      >
                        <span className="relative inline-flex items-center justify-center">
                          <Building2 size={12} />
                          <Send size={7} className="absolute -right-1 -top-1 rounded-full bg-white" />
                        </span>
                        <span className="pointer-events-none absolute bottom-full right-0 z-50 mb-1 hidden whitespace-nowrap rounded bg-slate-900 px-2 py-1 text-[10px] font-semibold text-white shadow-lg group-hover:block group-focus-visible:block">
                          Send to another company (intercompany)
                        </span>
                      </button>}
                      {i.status !== "draft" && i.status !== "void" && <button
                        onClick={(e) => sendInvoiceViaWhatsApp(e, i)}
                        data-testid={`whatsapp-invoice-row-${i.id}`}
                        title={`Send ${documentLabel} via WhatsApp`}
                        aria-label={`Send ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")} via WhatsApp`}
                        className="ml-2 inline-flex items-center justify-center rounded-lg border border-emerald-200 bg-white p-1.5 text-emerald-700 hover:bg-emerald-50 transition-colors"
                      >
                        <WhatsAppIcon size={12} />
                      </button>}
                      {i.has_share_link && <button
                        onClick={(e) => revokeInvoiceShareLink(e, i)}
                        data-testid={`revoke-whatsapp-invoice-row-${i.id}`}
                        title={`Revoke shared ${documentLabel} link`}
                        aria-label={`Revoke shared ${documentLabel} link for ${i.number || documentLabel}`}
                        className="ml-2 inline-flex items-center justify-center rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50 transition-colors"
                      >
                        <Link2Off size={12} />
                      </button>}
                      <button onClick={(e) => { e.stopPropagation(); nav(`${listPath}/${i.id}?edit=1`); }} data-testid={`edit-invoice-row-${i.id}`}
                        className="ml-2 inline-flex items-center gap-1 rounded-lg border border-primary/40 px-2.5 py-1 text-xs font-semibold text-primary hover:bg-blue-50 transition-colors">
                        <Pencil size={12} /> Edit
                      </button>
                      {express && i.number && i.status !== "void" && <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setDailyReportInclusion(i); }}
                        aria-pressed={!!i.include_on_daily_report}
                        data-testid={`daily-report-inclusion-${i.id}`}
                        className={`ml-2 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${i.include_on_daily_report ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-600 hover:border-primary hover:text-primary"}`}
                      >
                        {i.include_on_daily_report ? "Included in daily report" : "Include on daily report"}
                      </button>}
                    </>
                  )}
                    {canManageInvoices && !i.archived && <>
                      {isInvoiceOwner && <button onClick={(e) => { e.stopPropagation(); archiveMany([i.id]); }} data-testid={`archive-invoice-row-${i.id}`} title={`Archive ${documentLabel}`} aria-label={`Archive ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")}`} className="ml-2 inline-flex items-center gap-1 rounded-lg border border-amber-200 px-2 py-1 text-amber-700 hover:bg-amber-50"><Archive size={12} /><span>Archive</span></button>}
                      <button onClick={(e) => { e.stopPropagation(); removeMany([i.id]); }} data-testid={`delete-invoice-row-${i.id}`} title={`Delete ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")}`} aria-label={`Delete ${documentLabel} ${i.number || (showQuotations ? "quotation" : "draft")}`} className="ml-2 inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50"><Trash2 size={12} /><span>Delete</span></button>
                    </>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3" data-testid="invoice-pagination">
        <p className="text-sm text-slate-500">
          Showing {rangeStart}–{rangeEnd} of {total.toLocaleString()} {showQuotations ? "quotations" : "invoices"}
        </p>
        <div className="flex items-center gap-2">
          <Btn variant="outline" disabled={loading || page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))} data-testid="invoice-previous-page">Previous</Btn>
          <span className="min-w-24 text-center text-sm text-slate-600">Page {page} of {pageCount}</span>
          <Btn variant="outline" disabled={loading || page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))} data-testid="invoice-next-page">Next</Btn>
        </div>
      </div>
      </>}

      <Modal
        open={invoiceSummaryOpen}
        onClose={() => setInvoiceSummaryOpen(false)}
        title={express ? "Express Invoice Summary" : "Invoice Summary"}
        wide
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <Input
              label="From"
              type="date"
              value={invoiceSummaryStartDate}
              onChange={(event) => setInvoiceSummaryStartDate(event.target.value)}
              data-testid={express ? "express-invoice-summary-start-date" : "invoice-summary-start-date"}
            />
            <Input
              label="To"
              type="date"
              min={invoiceSummaryStartDate || undefined}
              value={invoiceSummaryEndDate}
              onChange={(event) => setInvoiceSummaryEndDate(event.target.value)}
              data-testid={express ? "express-invoice-summary-end-date" : "invoice-summary-end-date"}
            />
          </div>

          {invoiceSummaryError && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{invoiceSummaryError}</p>}
          {invoiceSummaryLoading ? (
            <p className="py-8 text-center text-sm text-slate-400" role="status">Loading invoice summary...</p>
          ) : invoiceSummary && (
            <>
              {invoiceSummary.status === "incomplete" && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">
                  The total is unavailable because {invoiceSummary.missing_total_count} invoice(s) do not have a valid recorded total.
                </p>
              )}
              <div className="flex flex-wrap gap-3">
                <div className="rounded-lg bg-slate-50 px-4 py-2">
                  <p className="text-xs text-slate-500">Issued invoices in period</p>
                  <p className="font-mono font-bold text-slate-800" data-testid={express ? "express-invoice-summary-count" : "invoice-summary-count"}>
                    {invoiceSummary.invoice_count.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-lg bg-emerald-50 px-4 py-2">
                  <p className="text-xs text-slate-500">Invoice value · ZAR</p>
                  <p className="font-mono font-bold text-emerald-700" data-testid={express ? "express-invoice-summary-total" : "invoice-summary-total"}>
                    {invoiceSummary.status === "incomplete" ? "Unavailable" : fmtMoney(invoiceSummary.total_value)}
                  </p>
                </div>
              </div>
              {invoiceSummary.invoices.length === 0 ? (
                <Empty title="No issued invoices in this period" />
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Invoice</th>
                        <th className="px-3 py-2">Customer</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2 text-right">Value · ZAR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoiceSummary.invoices.map((invoice) => (
                        <tr key={invoice.id} className="border-t border-border/60">
                          <td className="px-3 py-2 font-mono">{invoice.number || "Invoice"}{invoice.opening_balance && <span className="ml-2 text-xs text-violet-700">Opening balance</span>}</td>
                          <td className="px-3 py-2">{invoice.customer_name || "—"}</td>
                          <td className="px-3 py-2">{fmtDate(invoice.date)}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold">
                            {invoice.total == null ? "Unavailable" : fmtMoney(invoice.total)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </Modal>

      <Modal
        open={stockFromOpen}
        onClose={() => {
          if (!stockConfirming) setStockFromOpen(false);
        }}
        title="- from stock"
        wide
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Review the outgoing lines. Choose a stock item wherever the product could not be matched uniquely before confirming.
          </p>
          <textarea
            className="min-h-32 w-full rounded-md border border-border px-3 py-2 font-mono text-xs"
            value={stockFromText}
            onChange={(event) => {
              setStockFromText(event.target.value);
              setStockPreview(null);
              setStockPreviewError("");
            }}
            placeholder={"Product\tSize\tCategory\tSKU\tProduct ID\tQuantity PCS"}
            data-testid="from-stock-paste"
          />
          <div className="flex justify-end">
            <Btn type="button" onClick={previewStockDeduction} disabled={stockPreviewLoading}>
              {stockPreviewLoading ? "Checking..." : "Preview"}
            </Btn>
          </div>
          {stockPreviewError && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{stockPreviewError}</p>}
          {stockPreview?.has_lower_cumulative && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert">
              The pasted cumulative total is lower than previously deducted. No stock will be added back. Obtain a separate authorized correction.
            </p>
          )}
          {stockPreview?.has_shortage && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              Stock is insufficient. Missing pieces will be recorded as PCS OUT after explicit confirmation.
            </p>
          )}
          {stockPreview && (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm" data-testid="from-stock-preview">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Product</th>
                    <th className="px-3 py-2">Size</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2 text-right">Requested PCS</th>
                    <th className="px-3 py-2 text-right">Current Stock</th>
                    <th className="px-3 py-2 text-right">PCS to Deduct</th>
                    <th className="px-3 py-2 text-right">Shortage</th>
                    <th className="px-3 py-2 text-right">Resulting Stock</th>
                  </tr>
                </thead>
                <tbody>
                  {stockPreview.rows.map((row, index) => (
                    <tr key={`${row.identity}-${index}`} className="border-t border-border/60">
                      <td className="px-3 py-2">
                        {row.product}
                        {(row.match_status !== "matched"
                          || ["size_candidates", "missing_size_candidates", "conflicting_product_data"].includes(row.match_type))
                          && row.additional_deduction > 0 && (
                          <select
                            className="mt-1 block w-full rounded border border-border px-2 py-1 text-xs"
                            value={row.stock_id || ""}
                            onChange={(event) => {
                              const selectedStockId = event.target.value;
                              setStockPreview((current) => {
                                const rows = current.rows.map((item, itemIndex) => {
                                  if (itemIndex !== index) return item;
                                  return {
                                    ...item,
                                    stock_id: selectedStockId || null,
                                    match_status: selectedStockId
                                      ? "matched"
                                      : item.matches.length > 1 ? "ambiguous" : "not_found",
                                  };
                                });
                                return {
                                  ...current,
                                  manual_resolution_required: rows.some((item) =>
                                    item.match_status !== "matched" && item.additional_deduction > 0
                                  ),
                                  rows,
                                };
                              });
                            }}
                          >
                            <option value="">Choose a stock product</option>
                            {row.matches.map((match) => (
                              <option key={match.stock_id} value={match.stock_id}>
                                {match.product} · {match.size} · {match.category}
                              </option>
                            ))}
                          </select>
                        )}
                        {row.match_status !== "matched" && row.additional_deduction > 0 && !row.matches.length && (
                          <span className="mt-1 block text-xs text-red-700">No matching stock item is available to select.</span>
                        )}
                      </td>
                      <td className="px-3 py-2">{row.size}</td>
                      <td className="px-3 py-2">{row.category}</td>
                      <td className="px-3 py-2 text-right font-mono">{row.requested_pcs}</td>
                      <td className="px-3 py-2 text-right font-mono">{row.current_stock ?? "—"}</td>
                      <td className="px-3 py-2 text-right font-mono">{row.pcs_to_deduct ?? "—"}</td>
                      <td className="px-3 py-2 text-right font-mono text-red-700">{row.shortage ?? "—"}</td>
                      <td className="px-3 py-2 text-right font-mono">{row.resulting_stock ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {stockPreview && (
            <div className="flex justify-end gap-2">
              <Btn type="button" variant="outline" onClick={() => setStockFromOpen(false)} disabled={stockConfirming}>Cancel</Btn>
              <Btn
                type="button"
                onClick={confirmStockDeduction}
                disabled={stockConfirming || stockPreview.manual_resolution_required || stockPreview.has_lower_cumulative}
                data-testid="confirm-from-stock"
              >
                {stockConfirming ? "Applying..." : "Confirm deduction"}
              </Btn>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={dailyItemsOpen}
        onClose={() => setDailyItemsOpen(false)}
        title={express ? "Today's Express Outgoing Pieces" : "Today's Outgoing Pieces"}
        wide
      >
        <div className="space-y-4">
          <Input
            label="Date"
            type="date"
            value={dailyItemsDate}
            onChange={(event) => setDailyItemsDate(event.target.value)}
            data-testid={express ? "express-daily-items-date" : "invoice-daily-items-date"}
          />
          {dailyItemsError && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{dailyItemsError}</p>}
          {dailyItemsLoading ? (
            <p className="py-8 text-center text-sm text-slate-400" role="status">Loading today's outgoing pieces...</p>
          ) : dailyItems && (
            <>
              <div className="rounded-lg bg-slate-50 px-4 py-2">
                <p className="text-xs text-slate-500">Total pieces · {fmtDate(dailyItems.report_date)}</p>
                <p className="font-mono font-bold text-slate-800" data-testid={express ? "express-daily-items-total" : "invoice-daily-items-total"}>
                  {Number(dailyItems.total_quantity || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </p>
              </div>
              {dailyItems.items.length === 0 ? (
                <Empty title="No items issued on this date" />
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-sm" data-testid={express ? "express-daily-items-table" : "invoice-daily-items-table"}>
                    <thead className="bg-slate-50 text-left text-xs text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Product</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2">Measure</th>
                        <th className="px-3 py-2">SKU / ID</th>
                        <th className="px-3 py-2 text-right">Quantity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dailyItems.items.map((item) => (
                        <tr key={`${item.product}|${item.category}|${item.size}`} className="border-t border-border/60">
                          <td className="px-3 py-2">{item.product}</td>
                          <td className="px-3 py-2">{item.category}</td>
                          <td className="px-3 py-2">{item.size}</td>
                          <td className="px-3 py-2 font-mono">{item.sku || item.product_id || "—"}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold">
                            {Number(item.quantity).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
          {!express && dailyItems?.items?.length > 0 && (
            <div className="flex justify-end">
              <Btn
                type="button"
                variant="outline"
                disabled={dailyItemsDeducting}
                onClick={deductDailyItemsFromStock}
                data-testid="daily-items-from-stock"
              >
                <Package size={16} />
                {dailyItemsDeducting ? "Deducting..." : "- from stock these pcs"}
              </Btn>
            </div>
          )}
        </div>
      </Modal>

      <Modal open={viewOpen} onClose={() => setViewOpen(false)} title={`Invoice Details ${viewInvoice?.number || ""}`} wide>
        {viewLoading ? <p className="text-sm text-slate-500" role="status">Loading invoice details...</p> : viewInvoice && <div className="space-y-5 text-sm" data-testid={`invoice-details-${viewInvoice.id}`}>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
            {[
              ["Invoice Number", viewInvoice.number || "DRAFT"],
              ["Customer", `${viewInvoice.customer_name || ""}${viewInvoice.customer_deleted ? " (Deleted customer)" : ""}`],
              ["Address", viewCustomer?.address],
              ["City", viewCustomer?.city],
              ["Phone", viewCustomer?.phone],
              ["Email", viewCustomer?.email],
              ["Issue Date", fmtDate(viewInvoice.date)],
              ["Due Date", fmtDate(viewInvoice.due_date)],
              ...(priceZonesEnabled ? [["Price Zone", `Zone ${viewInvoice.zone}`]] : []),
              ["Payment Terms", viewInvoice.payment_terms],
              ...(viewInvoice.payment_terms === "Cash on Delivery" ? [
                ["Cash to collect", viewInvoice.cod_amount_due != null ? fmtMoney(viewInvoice.cod_amount_due) : "—"],
                ["Cash collected", viewInvoice.cod_amount_collected != null ? fmtMoney(viewInvoice.cod_amount_collected) : "—"],
              ] : []),
              ["Reference", viewInvoice.reference],
              ["Destination", viewInvoice.destination],
              ["Status", invoiceStatusMeta(viewInvoice, statusDate)?.label || viewInvoice.status],
              ["Tax Rate", viewInvoice.tax_enabled ? `${viewInvoice.tax_rate}%` : ""],
              ["Related Orders", viewInvoice.order_ids?.join(", ")],
              ["Invoice Type", viewInvoice.opening_balance ? "Opening Balance" : "Standard"],
              ["Created", viewInvoice.created_at ? fmtDateTime(viewInvoice.created_at) : ""],
            ].filter(([, value]) => value !== undefined && value !== null && value !== "").map(([label, value]) => (
              <div key={label}><dt className="text-xs font-semibold text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap text-slate-800">{value}</dd></div>
            ))}
          </dl>
          <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Items</h4>
            {(viewInvoice.items || []).length ? <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs text-slate-500"><th className="px-3 py-2">{freeformInvoiceItems ? "Product / Service" : "Product / Description"}</th>{!freeformInvoiceItems && <th className="px-3 py-2">Size</th>}<th className="px-3 py-2 text-right">Quantity</th><th className="px-3 py-2 text-right">Unit Price</th><th className="px-3 py-2 text-right">Line Total</th></tr></thead>
                <tbody>{viewInvoice.items.map((item, index) => <tr key={index} className="border-t border-border/70">
                  <td className="px-3 py-2">{item.category || item.description || "Item"}</td>{!freeformInvoiceItems && <td className="px-3 py-2">{item.size || "-"}</td>}
                  <td className="px-3 py-2 text-right">{item.qty}</td><td className="px-3 py-2 text-right">{fmtMoney(item.unit_price)}</td>
                  <td className="px-3 py-2 text-right">{fmtMoney(item.line_total ?? (Number(item.qty || 0) * Number(item.unit_price || 0)))}</td>
                </tr>)}</tbody>
              </table>
            </div> : <p className="text-slate-500">{viewInvoice.opening_balance ? "Opening balance invoice" : "No invoice items recorded."}</p>}
          </div>
          <div className="ml-auto max-w-sm space-y-2 rounded-lg bg-slate-50 p-4">
            {[["Subtotal", viewInvoice.subtotal], ["Discount", viewInvoice.discount], ...(Number(viewInvoice.delivery_fee) ? [["Delivery Fee", viewInvoice.delivery_fee]] : []), ["Additional Charges", viewInvoice.extra_charges], ...(viewInvoice.tax_enabled ? [["Tax", viewInvoice.tax_amount]] : []), ["Total", viewInvoice.total], ["Amount Paid", viewInvoice.amount_paid], ["Outstanding Balance", viewInvoice.outstanding]].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4"><span className="font-semibold text-slate-600">{label}</span><span className="font-mono">{fmtMoney(value)}</span></div>
            ))}
          </div>
          {(viewInvoice.made_by || viewInvoice.client_number || viewInvoice.assigned_driver_name) && <div className="grid gap-3 sm:grid-cols-3 text-sm">
            {viewInvoice.made_by && <p><span className="font-semibold text-slate-600">Made By:</span> {viewInvoice.made_by}</p>}
            {viewInvoice.client_number && <p><span className="font-semibold text-slate-600">Client Number:</span> {viewInvoice.client_number}</p>}
            {viewInvoice.assigned_driver_name && <p><span className="font-semibold text-slate-600">Assigned Driver:</span> {viewInvoice.assigned_driver_name}</p>}
          </div>}
          {viewInvoice.payment_records?.length > 0 && <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Payments</h4>
            <div className="space-y-2">{viewInvoice.payment_records.map((payment) => <div key={payment.id} className="flex flex-wrap justify-between gap-2 rounded-lg border border-border px-3 py-2">
              <span>{fmtDate(payment.date)}{payment.method ? ` · ${payment.method}` : ""}</span><span className="font-mono font-semibold">{fmtMoney(payment.amount)}</span>
              {(payment.reference || payment.notes) && <span className="w-full text-xs text-slate-500">{[payment.reference, payment.notes].filter(Boolean).join(" · ")}</span>}
            </div>)}</div>
          </div>}
          {viewInvoice.notes && <div><h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Notes</h4><p className="mt-1 whitespace-pre-wrap text-slate-800">{viewInvoice.notes}</p></div>}
          {viewInvoice.audit?.length > 0 && <p className="text-xs text-slate-500">Last updated: {fmtDateTime(viewInvoice.audit[viewInvoice.audit.length - 1].at)}</p>}
        </div>}
      </Modal>

      <Modal
        open={!!sendInvoiceRequest}
        onClose={() => {
          if (sendingInvoice) return;
          setSendInvoiceRequest(null);
          setSendInvoiceRecipient("");
        }}
        title={`Send Invoice ${sendInvoiceRequest?.number || ""} to another company`}
      >
        <div className="space-y-4">
          <label className="block space-y-1.5 text-sm font-medium text-slate-700">
            Recipient company
            <select
              value={sendInvoiceRecipient}
              onChange={(event) => setSendInvoiceRecipient(event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
              data-testid="send-invoice-recipient"
            >
              <option value="">Choose a company</option>
              {INTERCOMPANY_COMPANIES
                .filter((companyId) => companyId !== user?.company_id)
                .map((companyId) => (
                  <option key={companyId} value={companyId}>
                    {companyProfileName(companyId)}
                  </option>
                ))}
            </select>
          </label>
          <p className="text-sm text-slate-500">
            All active users assigned to the recipient profile will receive a notification.
          </p>
          <div className="flex justify-end gap-2">
            <Btn
              type="button"
              variant="outline"
              onClick={() => {
                setSendInvoiceRequest(null);
                setSendInvoiceRecipient("");
              }}
              disabled={sendingInvoice}
            >Cancel</Btn>
            <Btn
              type="button"
              onClick={sendInvoiceToCompany}
              disabled={!sendInvoiceRecipient || sendingInvoice}
              data-testid="confirm-send-invoice-to-company"
            >
              {sendingInvoice ? <LoaderCircle size={15} className="animate-spin" /> : <Send size={15} />}
              {sendingInvoice ? "Sending..." : "Send invoice"}
            </Btn>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!receivedInvoiceReceipt}
        onClose={() => {
          setReceivedInvoiceReceipt(null);
          setReceivedInvoiceDetails(null);
          setReceivedGRVExpanded(false);
          setReceivedGRVAssignments({});
        }}
        title={`${receivedGRVExpanded ? "Add on GRV · " : "Received Invoice "}${receivedInvoiceDetails?.invoice_details?.invoice?.number || receivedInvoiceReceipt?.invoice_number || ""}`}
        wide
      >
        {receivedInvoiceLoading
          ? <p className="flex items-center gap-2 text-sm text-slate-500" role="status"><LoaderCircle size={15} className="animate-spin" /> Loading invoice...</p>
          : receivedInvoiceDetails && (() => {
            const invoice = receivedInvoiceDetails.invoice_details.invoice;
            const { settings, customer } = receivedInvoiceDetails.invoice_details;
            const items = receivedInvoiceDetails.items || [];
            const existingGrvs = receivedInvoiceDetails.existingGrvs || [];
            const totals = {
              subtotal: invoice.subtotal || 0,
              tax: invoice.tax_amount || 0,
              total: invoice.total || 0,
              outstanding: invoice.outstanding || 0,
            };
            const selectedCategories = new Set(Object.values(receivedGRVAssignments).filter(Boolean));
            const allSelectedCategoriesExist = selectedCategories.size > 0
              && [...selectedCategories].every((category) => existingGrvs.some(
                (grv) => grv.source_intercompany_category === category,
              ));
            return <div className="space-y-4">
              {receivedGRVExpanded ? <>
                <div className="rounded-lg bg-emerald-50 p-4">
                  <h3 className="font-semibold">Choose a destination for each invoice product</h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Invoice {invoice.number} · {invoice.customer_name} · Total {fmtMoney(invoice.total || 0)}
                  </p>
                </div>
                {existingGrvs.length > 0 && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                  <p className="text-sm font-semibold text-blue-900">GRVs already linked to this invoice</p>
                  <div className="mt-2 space-y-1">
                    {existingGrvs.map((grv) => <p key={grv.id} className="text-sm text-blue-800">
                      {grv.grv_number} · {grv.source_intercompany_category?.replaceAll("_", " ") || "GRV"} · {grv.status?.replaceAll("_", " ")}
                    </p>)}
                  </div>
                </div>}
                <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3" data-testid="received-invoice-grv-assignment">
                  <p className="text-sm font-medium text-slate-700">Select whether each product is a selling product, raw material, or chemical.</p>
                  {items.map((item, index) => (
                    <fieldset key={item.key} className="rounded-lg border border-slate-200 bg-white p-3">
                      <legend className="px-1 text-sm font-semibold text-slate-800">
                        {receivedInvoiceItemName(item) || `Invoice line ${index + 1}`}
                        {item.size ? ` · ${item.size}` : ""}
                        <span className="ml-2 font-normal text-slate-500">Qty {item.qty}</span>
                      </legend>
                      <div className="mt-2 grid gap-2 sm:grid-cols-3">
                        {[
                          ["selling_product", "Selling product", "Stock"],
                          ["raw_material", "Raw material", "Company Inventory"],
                          ["chemical", "Chemical", "Chemical inventory"],
                        ].map(([value, label, destination]) => (
                          <label
                            key={value}
                            className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${receivedGRVAssignments[item.key] === value ? "border-emerald-500 bg-emerald-50" : "border-slate-200 hover:bg-slate-50"}`}
                          >
                            <input
                              type="radio"
                              name={`received-invoice-grv-category-${item.key}`}
                              value={value}
                              checked={receivedGRVAssignments[item.key] === value}
                              onChange={() => setReceivedGRVAssignments((current) => ({
                                ...current,
                                [item.key]: value,
                              }))}
                              className="mt-0.5 accent-emerald-700"
                              data-testid={`received-invoice-grv-category-${item.key}-${value}`}
                            />
                            <span>
                              <span className="block font-semibold text-slate-800">{label}</span>
                              <span className="text-xs text-slate-500">{destination}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ))}
                  {allSelectedCategoriesExist && <p className="text-sm text-blue-800" role="status">
                    A GRV already exists for each selected destination. Existing GRVs will not be duplicated.
                  </p>}
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Btn type="button" variant="outline" onClick={() => setReceivedGRVExpanded(false)}>
                    Back to invoice
                  </Btn>
                  <Btn
                    type="button"
                    onClick={createReceivedInvoiceGRVs}
                    disabled={receivedGRVBusy || !items.length || allSelectedCategoriesExist}
                    data-testid="received-invoice-create-grv-drafts"
                  >{receivedGRVBusy ? "Creating GRV drafts..." : "Create GRV drafts"}</Btn>
                </div>
              </> : <>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50 p-4">
                  <div className="text-sm">
                    <h3 className="font-semibold">Received invoice {invoice.number}</h3>
                    <p className="mt-1">{invoice.customer_name} · Total {fmtMoney(invoice.total || 0)}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Btn
                      type="button"
                      onClick={() => setReceivedGRVExpanded(true)}
                      disabled={!items.length}
                      data-testid="received-invoice-add-on-grv"
                    >Add on GRV</Btn>
                  <Btn
                    type="button"
                    onClick={downloadReceivedInvoicePdf}
                    disabled={receivedInvoicePdfBusy}
                    data-testid="received-invoice-download"
                  >
                    {receivedInvoicePdfBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Download size={16} />}
                    {receivedInvoicePdfBusy ? "Preparing PDF..." : "Download PDF"}
                  </Btn>
                  </div>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-100 p-3">
                  <InvoiceDocument
                    ref={receivedInvoiceDocumentRef}
                    inv={invoice}
                    totals={totals}
                    customer={customer}
                    settings={settings}
                    printTemplate={receivedInvoiceDetails.printTemplate}
                  />
                </div>
                {existingGrvs.length > 0 && <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                  <p className="text-sm font-semibold text-blue-900">GRVs already linked to this invoice</p>
                  <div className="mt-2 space-y-1">
                    {existingGrvs.map((grv) => <p key={grv.id} className="text-sm text-blue-800">
                      {grv.grv_number} · {grv.source_intercompany_category?.replaceAll("_", " ") || "GRV"} · {grv.status?.replaceAll("_", " ")}
                    </p>)}
                  </div>
                </div>}
                <div className="flex justify-end">
                  <Btn variant="outline" onClick={() => {
                    setReceivedInvoiceReceipt(null);
                    setReceivedInvoiceDetails(null);
                    setReceivedGRVExpanded(false);
                    setReceivedGRVAssignments({});
                  }}>Close</Btn>
                </div>
              </>}
            </div>;
          })()}
      </Modal>

      <Modal
        open={!!whatsappDraft}
        onClose={() => setWhatsappDraft(null)}
        title={`Invoice ${whatsappDraft?.invoiceNumber || ""} ready`}
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            The invoice link is ready. Open WhatsApp to review the message, then press Send.
          </p>
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setWhatsappDraft(null)}>Cancel</Btn>
            <a
              href={whatsappDraft?.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setWhatsappDraft(null)}
              data-testid="open-invoice-whatsapp"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
            >
              <WhatsAppIcon size={15} /> Open WhatsApp
            </a>
          </div>
        </div>
      </Modal>
      <Modal
        open={!!permanentDeleteRequest}
        onClose={() => setPermanentDeleteRequest(null)}
        title="Permanently delete archived invoice"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            This action cannot be undone. {permanentDeleteRequest?.ids.length > 1
              ? `${permanentDeleteRequest.ids.length} archived invoices will be permanently deleted.`
              : `Invoice ${permanentDeleteRequest?.invoices[0]?.number || "DRAFT"} will be permanently deleted.`}
          </p>
          {permanentDeleteRequest?.hasPaymentHistory && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            {permanentDeleteRequest.ids.length > 1
              ? "Deleting these invoices may also reverse the payments clients made for them."
              : "Deleting this invoice will also reverse the payment the client made for the invoice."}
          </p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Btn variant="outline" onClick={() => setPermanentDeleteRequest(null)}>Cancel</Btn>
            {permanentDeleteRequest?.hasPaymentHistory ? <>
              <Btn variant="danger" onClick={() => permanentlyDelete(false)} data-testid="delete-invoice-without-reversing-payment">
                Don&apos;t reverse {permanentDeleteRequest.ids.length > 1 ? "payments" : "payment"}
              </Btn>
              <Btn variant="danger" onClick={() => permanentlyDelete(true)} data-testid="delete-invoice-and-reverse-payment">
                Reverse {permanentDeleteRequest.ids.length > 1 ? "payments" : "payment"} &amp; delete
              </Btn>
            </> : <Btn variant="danger" onClick={() => permanentlyDelete(false)} data-testid="confirm-permanent-invoice-delete">
              Delete permanently
            </Btn>}
          </div>
        </div>
      </Modal>
      <Modal
        open={printPreviewOpen}
        onClose={() => setPrintPreviewOpen(false)}
        title={`Print preview · ${printPreview.length} ${documentLabel}(s)`}
        wide
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-600">Review the selected {documentLabelPlural} before opening one browser print dialog for the batch. Cancel here to leave every {documentLabel} unchanged.</p>
          {batchPrintResult && <p className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm font-semibold text-blue-900" role="status" data-testid="batch-print-result">
            Sent to print dialog: {batchPrintResult.printed} · Failed: {batchPrintResult.failed}
          </p>}
          {printPreviewFailures.length > 0 && <div className="rounded-md border border-amber-200 bg-amber-50 p-3" data-testid="batch-print-failures">
            <p className="text-sm font-semibold text-amber-900">{printPreviewFailures.length} {documentLabel}(s) could not be prepared:</p>
            <ul className="mt-1 list-inside list-disc text-sm text-amber-900">
              {printPreviewFailures.map((failure, index) => <li key={`${failure.id}-${index}`}>{failure.id}: {failure.error}</li>)}
            </ul>
          </div>}
          <div className="max-h-[65vh] space-y-5 overflow-auto rounded-lg bg-slate-100 p-3">
            {printPreview.map((document, index) => <section key={document.invoice.id} className="overflow-x-auto border border-slate-200 bg-white shadow-sm" data-testid={`batch-print-preview-${document.invoice.id}`}>
              <p className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
                {document.invoice.number || (document.invoice.document_type === "quotation" ? "Quotation" : "DRAFT")} · {document.invoice.customer_name || "Customer"}
              </p>
              {document.invoice.document_type === "quotation"
                ? <QuotationDocument
                  ref={(element) => {
                    if (element) batchPrintRefs.current.set(index, element);
                    else batchPrintRefs.current.delete(index);
                  }}
                  inv={document.invoice}
                  totals={{
                    subtotal: Number(document.invoice.subtotal) || 0,
                    tax: Number(document.invoice.tax_amount) || 0,
                    total: Number(document.invoice.total) || 0,
                    outstanding: Number(document.invoice.outstanding) || 0,
                  }}
                  customer={document.customer}
                  settings={document.settings}
                  profileName={companyProfileName(user?.company_id)}
                />
                : <InvoiceDocument
                  ref={(element) => {
                    if (element) batchPrintRefs.current.set(index, element);
                    else batchPrintRefs.current.delete(index);
                  }}
                  inv={document.invoice}
                  totals={{
                    subtotal: Number(document.invoice.subtotal) || 0,
                    tax: Number(document.invoice.tax_amount) || 0,
                    total: Number(document.invoice.total) || 0,
                    outstanding: Number(document.invoice.outstanding) || 0,
                  }}
                  customer={document.customer}
                  settings={document.settings}
                  previousInvoices={document.invoice.previous_invoices_pending || []}
                  customerBalanceBeforeInvoice={Number(document.invoice.customer_balance_before_invoice) || 0}
                  showCustomerBalance={document.invoice.include_previous_balance !== false
                    && document.invoice.customer_balance_before_invoice != null}
                  printTemplate={document.printTemplate}
                />}
            </section>)}
            {!printPreview.length && <p className="p-5 text-sm text-slate-500">No invoice previews are available.</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Btn variant="outline" onClick={() => setPrintPreviewOpen(false)}>Close</Btn>
            <Btn onClick={printSelectedInvoices} disabled={!printPreview.length} data-testid="confirm-print-selected">
              <Printer size={15} /> Print Selected
            </Btn>
          </div>
        </div>
      </Modal>
      {pdfDownload && <div className="invoice-pdf-renderer" aria-hidden="true">
        {pdfDownload.invoice.document_type === "quotation"
          ? <QuotationDocument
            ref={pdfDocumentRef}
            inv={pdfDownload.invoice}
            totals={{
              subtotal: Number(pdfDownload.invoice.subtotal) || 0,
              tax: Number(pdfDownload.invoice.tax_amount) || 0,
              total: Number(pdfDownload.invoice.total) || 0,
              outstanding: Number(pdfDownload.invoice.outstanding) || 0,
            }}
            customer={pdfDownload.customer}
            settings={pdfDownload.settings}
            profileName={companyProfileName(user?.company_id)}
          />
          : <InvoiceDocument
            ref={pdfDocumentRef}
            inv={pdfDownload.invoice}
            totals={{
              subtotal: Number(pdfDownload.invoice.subtotal) || 0,
              tax: Number(pdfDownload.invoice.tax_amount) || 0,
              total: Number(pdfDownload.invoice.total) || 0,
              outstanding: Number(pdfDownload.invoice.outstanding) || 0,
            }}
            customer={pdfDownload.customer}
            settings={pdfDownload.settings}
            printTemplate={pdfDownload.printTemplate}
            previousInvoices={pdfDownload.invoice.previous_invoices_pending || []}
            customerBalanceBeforeInvoice={Number(pdfDownload.invoice.customer_balance_before_invoice) || 0}
            showCustomerBalance={pdfDownload.invoice.include_previous_balance !== false
              && pdfDownload.invoice.customer_balance_before_invoice != null}
          />}
      </div>}
      {batchPdfDownload && <div className="invoice-pdf-renderer" aria-hidden="true">
        {batchPdfDownload.documents.map((document, index) => (
          document.invoice.document_type === "quotation"
            ? <QuotationDocument
              key={`${batchPdfDownload.id}-${document.invoice.id}`}
              ref={(element) => {
                if (element) batchPdfRefs.current.set(index, element);
                else batchPdfRefs.current.delete(index);
              }}
              inv={document.invoice}
              totals={{
                subtotal: Number(document.invoice.subtotal) || 0,
                tax: Number(document.invoice.tax_amount) || 0,
                total: Number(document.invoice.total) || 0,
                outstanding: Number(document.invoice.outstanding) || 0,
              }}
              customer={document.customer}
              settings={document.settings}
              profileName={companyProfileName(user?.company_id)}
            />
            : <InvoiceDocument
              key={`${batchPdfDownload.id}-${document.invoice.id}`}
              ref={(element) => {
                if (element) batchPdfRefs.current.set(index, element);
                else batchPdfRefs.current.delete(index);
              }}
              inv={document.invoice}
              totals={{
                subtotal: Number(document.invoice.subtotal) || 0,
                tax: Number(document.invoice.tax_amount) || 0,
                total: Number(document.invoice.total) || 0,
                outstanding: Number(document.invoice.outstanding) || 0,
              }}
              customer={document.customer}
              settings={document.settings}
              printTemplate={document.printTemplate}
              previousInvoices={document.invoice.previous_invoices_pending || []}
              customerBalanceBeforeInvoice={Number(document.invoice.customer_balance_before_invoice) || 0}
              showCustomerBalance={document.invoice.include_previous_balance !== false
                && document.invoice.customer_balance_before_invoice != null}
            />
        ))}
      </div>}
      <ExpiredQuotationModal
        key={expiredQuotationPdf?.id || "none"}
        open={!!expiredQuotationPdf}
        validUntil={expiredQuotationPdf?.due_date || quotationValidUntil(expiredQuotationPdf?.date)}
        onProceed={proceedWithExpiredQuotationPdf}
        onChangeDate={changeExpiredQuotationValidity}
        onClose={closeExpiredQuotationPrompt}
      />
    </div>
  );
}
