import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { fmtDateTime, fmtMoney, today } from "@/lib/format";
import { companyProfileName, usesPriceZones, usesUnifiedPriceList } from "@/lib/company";
import { useAuth } from "@/context/AuthContext";
import { Card, Btn, Input, Select, Badge, Modal, Empty } from "@/components/common";
import { Boxes, Plus, ArrowUpDown, History, Undo2, Trash2, Search, X, ChevronDown, Download, Pencil } from "lucide-react";
import { listViewState, loadListRequest } from "@/lib/listRequest.mjs";
import { PRODUCT_RANGE_SECTIONS, REPORT_PRODUCT_NAMES, normalizeReportValue } from "@/lib/stockRangeReport.mjs";
import { drawStockRangeReportPdf } from "@/lib/stockRangeReportPdf.mjs";
import { canonicalStockProduct, deduplicateStockRows, normalizeStockLabel, uniqueStockCategories } from "@/lib/stockCatalog.mjs";

const ProductIdentificationManager = lazy(() => import("@/components/ProductIdentificationManager"));

const MOVE_TYPES = [
  { v: "adjustment_in", l: "Manual Adjustment In (+)" },
  { v: "return", l: "Return (+)" },
  { v: "adjustment_out", l: "Manual Adjustment Out (-)" },
  { v: "damage", l: "Damage / Waste (-)" },
];
const TYPE_LABEL = { production: "Production Received", production_consumption: "Production Material Used", purchase: "Purchase Received", dispatch: "Delivery Dispatched", invoice: "Invoice Submitted", adjustment_in: "Adjustment In", adjustment_out: "Adjustment Out", return: "Return", damage: "Damage/Waste", reversal: "Reversal" };
const sign = (m) => (m.direction ? m.direction : ["production", "purchase", "adjustment_in", "return"].includes(m.type) ? 1 : -1);
const STOCK_CATEGORY = {
  "Ribbon Black": ["Ribbon Black", "Ribbon Balck", "Black"],
  "Ribbon Balck": ["Ribbon Black", "Black"],
  "Ribbon Pink": ["Ribbon Pink", "Ribbon"],
};
export default function Stock() {
  const { user } = useAuth();
  const selectedCompanyId = user?._active_company_id || user?.company_id;
  const canViewStockCosts = user?.is_owner || user?.is_company_owner || user?.role === "owner";
  const canEditSellingPrices = user?.is_primary_owner && user?.is_owner && !user?.is_worker;
  const isSuperIqFoam = selectedCompanyId === "superiqfoam";
  const isImraanPlastics = selectedCompanyId === "imraan-plastics";
  const unifiedPriceList = usesUnifiedPriceList(selectedCompanyId);
  const priceZonesEnabled = usesPriceZones(selectedCompanyId);
  const [list, setList] = useState(null);
  const [prices, setPrices] = useState([]);
  const [costDrafts, setCostDrafts] = useState({});
  const [priceModal, setPriceModal] = useState(null);
  const [category, setCategory] = useState("");
  const [stockSearch, setStockSearch] = useState("");
  const [showStockSearch, setShowStockSearch] = useState(false);
  const [movementRequest, setMovementRequest] = useState({ items: [], loading: true, error: "" });
  const [addModal, setAddModal] = useState(null);
  const [moveModal, setMoveModal] = useState(null);
  const [showHist, setShowHist] = useState(false);
  const [showProductIds, setShowProductIds] = useState(false);
  const [busy, setBusy] = useState(false);
  const [updatingRightStock, setUpdatingRightStock] = useState(false);
  const [dailyCountSheet, setDailyCountSheet] = useState(null);
  const [dailyCountCategory, setDailyCountCategory] = useState("");
  const [loadingDailyCount, setLoadingDailyCount] = useState(false);
  const [pcsOutDraft, setPcsOutDraft] = useState({ production_date: today(), quantity: "" });
  const [pcsOutRecords, setPcsOutRecords] = useState([]);
  const [pcsOutModalOpen, setPcsOutModalOpen] = useState(false);
  const [savingPcsOut, setSavingPcsOut] = useState(false);
  const [loadingPcsOut, setLoadingPcsOut] = useState(false);
  const [pcsOutLoadError, setPcsOutLoadError] = useState("");
  const [downloadingRangeReport, setDownloadingRangeReport] = useState(false);
  const [stockUpdatesMenu, setStockUpdatesMenu] = useState(null);
  const [reportsMenu, setReportsMenu] = useState(null);
  const stockUpdatesTriggerRef = useRef(null);
  const reportsTriggerRef = useRef(null);
  const stockUpdatesMenuRef = useRef(null);
  const reportsMenuRef = useRef(null);
  const canManagePcsOut = user?.is_primary_owner && user?.is_owner;

  const loadMovements = () => loadListRequest({
    request: () => api.get("/stock/movements"),
    setState: setMovementRequest,
    errorMessage: apiError,
  });

  const load = () => {
    api.get("/stock").then(setList).catch((e) => { toast.error(apiError(e)); setList([]); });
    api.get("/prices").then(setPrices).catch((e) => toast.error(apiError(e)));
    if (showHist) void loadMovements();
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!stockUpdatesMenu && !reportsMenu) return undefined;
    const closeMenus = (event) => {
      if (stockUpdatesTriggerRef.current && !stockUpdatesTriggerRef.current.contains(event.target)
        && stockUpdatesMenuRef.current && !stockUpdatesMenuRef.current.contains(event.target)) setStockUpdatesMenu(null);
      if (reportsTriggerRef.current && !reportsTriggerRef.current.contains(event.target)
        && reportsMenuRef.current && !reportsMenuRef.current.contains(event.target)) setReportsMenu(null);
    };
    const closeMenusForViewportChange = () => { setStockUpdatesMenu(null); setReportsMenu(null); };
    document.addEventListener("pointerdown", closeMenus);
    window.addEventListener("resize", closeMenusForViewportChange);
    window.addEventListener("scroll", closeMenusForViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", closeMenus);
      window.removeEventListener("resize", closeMenusForViewportChange);
      window.removeEventListener("scroll", closeMenusForViewportChange, true);
    };
  }, [stockUpdatesMenu, reportsMenu]);

  const openFixedMenu = (event, setMenu) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 256;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    setMenu((current) => current ? null : { left, top: rect.bottom + 8 });
  };

  useEffect(() => {
    if (!canManagePcsOut || !pcsOutModalOpen || !pcsOutDraft.production_date) return undefined;
    let active = true;
    setLoadingPcsOut(true);
    setPcsOutLoadError("");
    api.getUncached("/stock/pcs-out", { production_date: pcsOutDraft.production_date })
      .then((record) => {
        if (active) {
          setPcsOutRecords(Array.isArray(record.records) ? record.records.filter((item) => item.record_type !== "daily_aggregate") : []);
          setPcsOutDraft((current) => current.production_date === record.production_date
            ? { ...current, quantity: record.quantity ? String(record.quantity) : "" }
            : current);
        }
      })
      .catch((error) => {
        if (active) {
          setPcsOutLoadError(apiError(error));
          toast.error(`Could not load PCS OUT for the selected date: ${apiError(error)}`);
        }
      })
      .finally(() => { if (active) setLoadingPcsOut(false); });
    return () => { active = false; };
  }, [canManagePcsOut, selectedCompanyId, pcsOutModalOpen, pcsOutDraft.production_date]);

  const run = async (fn, ok) => {
    if (busy) return; setBusy(true);
    try { await fn(); toast.success(ok); load(); return true; } catch (e) { toast.error(apiError(e)); return false; } finally { setBusy(false); }
  };

  // One row per product+size (latest record), so duplicate legacy rows are not counted twice.
  const canonicalStock = deduplicateStockRows(list || [], STOCK_CATEGORY);
  const stockCategories = isImraanPlastics
    ? [...new Set((list || []).map((item) => String(item.catalog_category || "").trim()).filter(Boolean))].sort()
    : uniqueStockCategories(list || [], STOCK_CATEGORY);
  const getCanonicalStock = () => canonicalStock;
  const filteredList = canonicalStock.filter((item) =>
    (!category || (isImraanPlastics
      ? item.catalog_category === category
      : normalizeStockLabel(canonicalStockProduct(item.product)) === normalizeStockLabel(canonicalStockProduct(category))))
    && (!stockSearch.trim() || `${item.product} ${item.size}`.toLowerCase().includes(stockSearch.trim().toLowerCase()))
  );
  const getRangeReportQuantity = (group, size) => {
    const names = REPORT_PRODUCT_NAMES[group];
    const matches = canonicalStock.filter((item) =>
      names.has(normalizeReportValue(item.product))
      && normalizeReportValue(item.size) === normalizeReportValue(size)
    );
    if (!matches.length) return "";
    const quantity = matches.reduce((total, item) => total + Number(item.current || 0), 0);
    return quantity.toLocaleString(undefined, { maximumFractionDigits: 2 });
  };
  const downloadRangeReport = async ({ blank = false } = {}) => {
    if (downloadingRangeReport) return;
    setDownloadingRangeReport(true);
    try {
      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      drawStockRangeReportPdf(pdf, PRODUCT_RANGE_SECTIONS, {
        blank,
        getQuantity: getRangeReportQuantity,
      });
      pdf.save(blank ? "superiqfoam-stock-calculation-sheet.pdf" : "superiqfoam-current-stock.pdf");
      toast.success(blank ? "Stock calculation sheet downloaded" : "Current stock PDF downloaded");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not download the stock PDF");
    } finally {
      setDownloadingRangeReport(false);
    }
  };

  const openDailyCountSheet = async () => {
    if (busy || updatingRightStock) return;
    setUpdatingRightStock(true);
    setLoadingDailyCount(true);
    try {
      const report = await api.get("/stock/daily-reconciliation");
      setDailyCountCategory("");
      setDailyCountSheet({
        ...report,
        rows: report.rows.map((row) => ({
          ...row,
          made_today_input: row.compile_made_today == null ? "" : String(row.compile_made_today),
          physical_count: row.quantity == null ? "" : String(row.quantity),
        })),
      });
    } catch (error) {
      toast.error(`Could not load today's stock count: ${apiError(error)}`);
    } finally {
      setUpdatingRightStock(false);
      setLoadingDailyCount(false);
    }
  };

  const downloadDailyStockReport = async () => {
    if (downloadingRangeReport || updatingRightStock) return;
    setDownloadingRangeReport(true);
    setStockUpdatesMenu(null);
    setReportsMenu(null);
    try {
      const report = await api.get("/stock/daily-reconciliation");
      const rows = report.rows
        .map((row) => ({
          ...row,
          made_today_value: Number(row.made_today || 0),
        }))
        .sort((first, second) => {
          const productDifference = String(first.product).localeCompare(String(second.product));
          return productDifference || compareStockSize(first.size, second.size);
        });
      const aggregateRows = (sourceRows, valueKey) => {
        const aggregated = new Map();
        sourceRows.forEach((row) => {
          const quantity = Number(row[valueKey] || 0);
          if (quantity <= 0) return;
          const product = String(row.product || "Uncategorized").trim() || "Uncategorized";
          const size = String(row.size || "—").trim() || "—";
          const key = `${product.toLocaleLowerCase()}|${size.toLocaleLowerCase()}`;
          const existing = aggregated.get(key);
          aggregated.set(key, {
            product,
            size,
            [valueKey]: (existing?.[valueKey] || 0) + quantity,
          });
        });
        return [...aggregated.values()].sort((first, second) => {
          const productDifference = first.product.localeCompare(second.product);
          return productDifference || compareStockSize(first.size, second.size);
        });
      };
      const madeRows = aggregateRows(rows, "made_today_value");
      const madeTotal = madeRows.reduce((sum, row) => sum + row.made_today_value, 0);
      const pcsOutTotal = Number(report.activity.pcs_out || 0);
      const pcsOutRows = pcsOutTotal > 0
        ? [{ product: "PCS OUT", size: "—", pcs_out_value: pcsOutTotal }]
        : [];

      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const navy = [16, 38, 62];
      const red = [185, 28, 28];
      const pageWidth = 210;
      const margin = 12;
      let y = 14;

      pdf.setFillColor(...navy);
      pdf.rect(margin, y, pageWidth - margin * 2, 24, "F");
      pdf.setTextColor(255, 255, 255);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(18);
      pdf.text("SUPER IQ-FOAM", margin + 6, y + 10);
      pdf.setFontSize(14);
      pdf.text("DAILY STOCK REPORT", pageWidth - margin - 6, y + 10, { align: "right" });
      pdf.setFontSize(9);
      pdf.text(`Date: ${report.report_date}`, pageWidth - margin - 6, y + 18, { align: "right" });

      const drawTable = (title, tableRows, valueKey, total, addGrandTotal = false) => {
        y += 31;
        pdf.setTextColor(...navy);
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(11);
        pdf.text(title, margin, y);
        y += 5;

        const x = margin;
        const categoryWidth = 70;
        const sizeWidth = 55;
        const quantityWidth = pageWidth - margin * 2 - categoryWidth - sizeWidth;
        pdf.setFillColor(226, 232, 240);
        pdf.setDrawColor(148, 163, 184);
        pdf.setTextColor(15, 23, 42);
        pdf.rect(x, y, categoryWidth, 8, "FD");
        pdf.rect(x + categoryWidth, y, sizeWidth, 8, "FD");
        pdf.rect(x + categoryWidth + sizeWidth, y, quantityWidth, 8, "FD");
        pdf.setFontSize(8);
        pdf.text("CATEGORY", x + 3, y + 5.2);
        pdf.text("SIZE", x + categoryWidth + 3, y + 5.2);
        pdf.text("QUANTITY", x + categoryWidth + sizeWidth + quantityWidth - 3, y + 5.2, { align: "right" });
        y += 8;

        pdf.setFont("helvetica", "normal");
        if (!tableRows.length) {
          pdf.rect(x, y, pageWidth - margin * 2, 10, "FD");
          pdf.setTextColor(100, 116, 139);
          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(8);
          pdf.text("No entries", x + 3, y + 6.5);
          y += 10;
        } else {
          tableRows.forEach((row) => {
            const rowHeight = 11;
            pdf.setDrawColor(148, 163, 184);
            pdf.setFillColor(255, 255, 255);
            pdf.rect(x, y, categoryWidth, rowHeight, "FD");
            pdf.rect(x + categoryWidth, y, sizeWidth, rowHeight, "FD");
            pdf.rect(x + categoryWidth + sizeWidth, y, quantityWidth, rowHeight, "FD");
            pdf.setTextColor(15, 23, 42);
            pdf.setFont("helvetica", "normal");
            pdf.setFontSize(9);
            pdf.text(String(row.product), x + 3, y + 7);
            pdf.text(String(row.size), x + categoryWidth + 3, y + 7);
            pdf.setFont("helvetica", "bold");
            pdf.text(String(Number(row[valueKey] || 0)), x + categoryWidth + sizeWidth + quantityWidth - 3, y + 7, { align: "right" });
            y += rowHeight;
          });
        }

        pdf.setFillColor(241, 245, 249);
        pdf.setFont("helvetica", "bold");
        pdf.rect(x, y, categoryWidth + sizeWidth, 9, "FD");
        pdf.rect(x + categoryWidth + sizeWidth, y, quantityWidth, 9, "FD");
        pdf.text("TOTAL", x + 3, y + 6);
        pdf.text(String(total), x + categoryWidth + sizeWidth + quantityWidth - 3, y + 6, { align: "right" });

        if (addGrandTotal) {
          y += 15;
          pdf.setFillColor(254, 242, 242);
          pdf.setDrawColor(...red);
          pdf.rect(margin, y, pageWidth - margin * 2, 12, "FD");
          pdf.setTextColor(...red);
          pdf.setFontSize(12);
          pdf.text("GRAND TOTAL", margin + 4, y + 8);
          pdf.text(String(total), pageWidth - margin - 4, y + 8, { align: "right" });
        }
      };

      drawTable("1. STOCK RECEIVED TODAY", madeRows, "made_today_value", madeTotal);
      drawTable("2. PCS OUT TODAY", pcsOutRows, "pcs_out_value", pcsOutTotal);
      y += 3;
      pdf.setFillColor(254, 242, 242);
      pdf.setDrawColor(...red);
      pdf.rect(margin, y, pageWidth - margin * 2, 14, "FD");
      pdf.setTextColor(...red);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(13);
      pdf.text("GRAND TOTAL - STOCK + PCS OUT", margin + 5, y + 9);
      pdf.text(String(madeTotal + pcsOutTotal), pageWidth - margin - 5, y + 9, { align: "right" });

      pdf.save(`daily-stock-report-${report.report_date}.pdf`);
      toast.success("Daily Stock Report PDF downloaded");
    } catch (error) {
      toast.error(`Could not download today's stock report: ${apiError(error)}`);
    } finally {
      setDownloadingRangeReport(false);
    }
  };

  const submitDailyCountSheet = async () => {
    if (!dailyCountSheet || updatingRightStock) return;
    const counts = dailyCountSheet.rows.map((row) => ({
      product: row.product,
      size: row.size,
      made_today: row.made_today_input === "" ? 0 : Number(row.made_today_input),
      quantity: row.physical_count === "" ? null : Number(row.physical_count),
    }));
    if (counts.some((line) =>
      !Number.isFinite(line.made_today) || line.made_today < 0
      || (line.quantity !== null && (!Number.isFinite(line.quantity) || line.quantity < 0))
    )) {
      toast.error("Enter valid non-negative quantities for today's production and any physical counts");
      return;
    }
    const confirmed = window.confirm(
      "Compile today's production quantities? Production will be recorded in the stock ledger. Physical counts are optional; if entered, differences will be recorded as audited adjustments.",
    );
    if (!confirmed) return;
    setUpdatingRightStock(true);
    try {
      const report = await api.post("/stock/daily-reconciliation", {
        report_date: dailyCountSheet.report_date,
        counts,
      });
      setDailyCountSheet({
        ...report,
        rows: report.rows.map((row) => ({
          ...row,
          made_today_input: row.compile_made_today == null ? "" : String(row.compile_made_today),
          physical_count: row.quantity == null ? "" : String(row.quantity),
        })),
      });
      toast.success("Today's production and stock update were compiled");
      load();
    } catch (error) {
      toast.error(`Could not reconcile today's stock: ${apiError(error)}`);
    }
    finally { setUpdatingRightStock(false); }
  };

  const getTotalStock = () => getCanonicalStock().reduce((sum, s) => sum + Number(s.current || 0), 0);

  const compareStockSize = (first, second) => {
    const firstParts = String(first).toLowerCase().match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
    const secondParts = String(second).toLowerCase().match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
    const length = Math.max(firstParts.length, secondParts.length);
    for (let index = 0; index < length; index += 1) {
      const difference = (firstParts[index] ?? 0) - (secondParts[index] ?? 0);
      if (difference) return difference;
    }
    return String(first).localeCompare(String(second));
  };

  const dailyCountCategories = [...new Set((dailyCountSheet?.rows || []).map((row) => row.product).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const visibleDailyCountRows = (dailyCountSheet?.rows || [])
    .filter((row) => !dailyCountCategory || row.product === dailyCountCategory)
    .sort((first, second) => {
      const productDifference = String(first.product).localeCompare(String(second.product));
      return productDifference || compareStockSize(first.size, second.size);
    });

  const saveStock = async () => {
    if (!addModal.product.trim() || !addModal.size.trim()) return toast.error("Product and size are required");
    const price = addModal.selling_price;
    if (price === "" || price == null || !Number.isFinite(Number(price)) || Number(price) < 0) {
      return toast.error("Selling price is required");
    }
    const payload = { ...addModal, product: addModal.product.trim(), size: addModal.size.trim(), selling_price: Number(price) };
    if (await run(() => api.post("/stock", payload), "Product and price saved")) setAddModal(null);
  };

  const findSellingPrice = (stock, zone) => {
    let priceCategory = stock.product;
    if (stock.product === "Simple") priceCategory = unifiedPriceList ? "Simple" : "Standard";
    if (stock.product === "Candy") priceCategory = "Ribbon Black";
    return prices.find((item) =>
      item.zone === (priceZonesEnabled ? zone : 1)
      && normalizeStockLabel(item.category) === normalizeStockLabel(priceCategory)
      && normalizeStockLabel(item.size) === normalizeStockLabel(stock.size)
      && item.active
    );
  };

  const getSellingPrice = (stock, zone) => {
    const price = findSellingPrice(stock, zone);
    return price?.price != null && price.confirmed ? fmtMoney(price.price) : "Not set";
  };
  const renderSellingPrice = (stock, zone) => {
    const label = getSellingPrice(stock, zone);
    if (!canEditSellingPrices || !findSellingPrice(stock, zone)) return label;
    return (
      <button
        type="button"
        onClick={() => openSellingPriceEditor(stock, zone)}
        className="inline-flex items-center gap-1.5 hover:text-primary"
        aria-label={`Edit ${zone === 1 ? "zone 1 " : zone === 2 ? "zone 2 " : ""}selling price for ${stock.product} ${stock.size}`}
        title="Edit selling price"
        data-testid={`edit-stock-price-${stock.id}-zone-${zone}`}
      >
        {label} <Pencil size={13} />
      </button>
    );
  };
  const openSellingPriceEditor = (stock, zone) => {
    const price = findSellingPrice(stock, zone);
    if (!price) return toast.error("No active selling price is configured for this item.");
    setPriceModal({
      id: price.id,
      product: stock.product,
      size: stock.size,
      zone,
      category: price.category,
      price: price.price == null ? "" : String(price.price),
    });
  };
  const saveSellingPrice = async () => {
    if (!priceModal) return;
    const value = String(priceModal.price).trim();
    const price = Number(value);
    if (!value || !Number.isFinite(price) || price < 0) {
      return toast.error("Enter a valid selling price of zero or more.");
    }
    if (busy) return;
    setBusy(true);
    try {
      const updated = await api.put(`/prices/${priceModal.id}`, {
        zone: priceModal.zone,
        category: priceModal.category,
        size: priceModal.size,
        price,
        active: true,
        confirmed: true,
      });
      setPrices((current) => current.map((item) => item.id === updated.id ? updated : item));
      setPriceModal(null);
      toast.success("Selling price updated");
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy(false);
    }
  };
  const getStockValue = (stock, zone) => {
    const price = findSellingPrice(stock, zone);
    return price?.price != null && price.confirmed
      ? fmtMoney(Number(stock.current || 0) * Number(price.price))
      : "Not set";
  };

  const saveCost = async (stock) => {
    const draft = costDrafts[stock.id] ?? (stock.unit_cost ?? "");
    const unitCost = draft === "" ? null : Number(draft);
    if (unitCost !== null && (!Number.isFinite(unitCost) || unitCost < 0)) {
      return toast.error("Cost must be a finite non-negative amount");
    }
    if (await run(() => api.put(`/stock/${stock.id}`, {
      product: stock.product,
      size: stock.size,
      opening: stock.opening || 0,
      threshold: stock.threshold || 0,
      unit_cost: unitCost,
    }), "Cost saved")) {
      setCostDrafts((current) => ({ ...current, [stock.id]: unitCost ?? "" }));
    }
  };

  const saveAutomaticPcsOut = async (record) => {
    try {
      await api.put(`/stock/pcs-out/${encodeURIComponent(record.id)}`, {
        quantity: Number(record.quantity),
        product: record.product || "",
        size: record.size || "",
        category: record.category || "",
        stock_id: record.stock_id || null,
      });
      toast.success("Automatic PCS OUT updated");
      setPcsOutRecords((current) => current.map((item) => item.id === record.id ? record : item));
    } catch (error) {
      toast.error(`Could not update PCS OUT: ${apiError(error)}`);
    }
  };

  const savePcsOut = async () => {
    if (pcsOutLoadError) return toast.error("Reload PCS OUT for the selected date before saving.");
    const quantity = Number(pcsOutDraft.quantity);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return toast.error("Enter a whole number of pieces greater than zero");
    }
    setSavingPcsOut(true);
    try {
      const record = await api.post("/stock/pcs-out", {
        production_date: pcsOutDraft.production_date,
        quantity,
      });
      setPcsOutDraft((current) => ({
        ...current,
        quantity: String(record.quantity),
      }));
      setPcsOutModalOpen(false);
      toast.success(`PCS OUT saved for ${record.production_date} production`);
    } catch (error) {
      toast.error(`Could not save Pcs Out: ${apiError(error)}`);
    } finally {
      setSavingPcsOut(false);
    }
  };

  const deleteStock = async (stock) => {
    if (!window.confirm(`Permanently delete ${stock.product} ${stock.size} and all its stock movements? This cannot be undone.`)) return;
    if (busy) return;
    setBusy(true);
    try {
      await api.del(`/stock/${stock.id}`);
      setList((current) => current.filter((item) => item.id !== stock.id));
      setMovementRequest((current) => ({
        ...current,
        items: current.items.filter((movement) => movement.stock_id !== stock.id),
      }));
      toast.success("Stock product and its movements permanently deleted");
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy(false);
    }
  };

  const deleteStockCategory = async () => {
    const product = addModal?.category;
    if (!product || busy) return;
    const categoryStocks = (list || []).filter((stock) => stock.product === product);
    if (!categoryStocks.length) return toast.error("This category has no stock records to delete");
    const quantity = categoryStocks.reduce((total, stock) => total + Number(stock.current || 0), 0);
    if (!window.confirm(
      `Permanently delete "${product}" and all ${categoryStocks.length} stock record(s) across its sizes? `
      + `${quantity} current units and all related stock movements will be deleted. This cannot be undone.`,
    )) return;

    setBusy(true);
    let deletedCount = 0;
    try {
      for (const stock of categoryStocks) {
        await api.del(`/stock/${stock.id}`);
        deletedCount += 1;
      }
      toast.success(`Category "${product}" and its stock records permanently deleted`);
      setAddModal(null);
    } catch (error) {
      const progress = deletedCount
        ? `${deletedCount} of ${categoryStocks.length} records were deleted before the error. `
        : "";
      toast.error(`${progress}${apiError(error)}`);
    } finally {
      setBusy(false);
      load();
    }
  };

  const saveMove = async () => {
    if (!Number.isFinite(Number(moveModal.quantity)) || Number(moveModal.quantity) < 0) {
      return toast.error("Quantity cannot be negative");
    }
    if (await run(() => api.post(`/stock/${moveModal.stock_id}/movements`, moveModal), "Movement recorded")) setMoveModal(null);
  };

  const reverse = async (m) => {
    const reason = window.prompt(`Reverse ${TYPE_LABEL[m.type] || m.type} of ${m.quantity} (${m.product} ${m.size})? Enter a reason:`);
    if (reason === null) return;
    if (!reason.trim()) return toast.error("A reason is required");
    await run(() => api.post(`/stock/movements/${m.id}/reverse`, { reason }), "Movement reversed");
  };

  const movementState = listViewState(movementRequest);
  const searchAction = (
    <Btn
      variant="outline"
      onClick={() => {
        setShowStockSearch((visible) => !visible);
        setStockSearch("");
      }}
      aria-expanded={showStockSearch}
      aria-controls="stock-search-input"
      data-testid="stock-search-toggle"
    >
      {showStockSearch ? <X size={16} /> : <Search size={16} />}
      {showStockSearch ? "Close search" : "Search stock"}
    </Btn>
  );
  const productIdsAction = <Btn variant="outline" onClick={() => setShowProductIds(true)} data-testid="product-identification-btn"><Boxes size={16} /> Product IDs</Btn>;
  const ledgerAction = <Btn variant="outline" onClick={() => { setShowHist(true); void loadMovements(); }} data-testid="stock-history-btn"><History size={16} /> Ledger</Btn>;
  const addProductAction = <Btn className="h-11 w-full justify-start" onClick={() => setAddModal({ product: "", category: "", size: "", opening: 0, threshold: 5, selling_price: "", zone: 1 })} data-testid="add-stock-btn"><Plus size={16} /> Add Product</Btn>;
  const lowStockCount = canonicalStock.filter((item) => Number(item.current || 0) < Number(item.threshold || 0)).length;
  return (
    <div className="space-y-5">
      <section className="relative isolate overflow-visible rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 p-5 text-white shadow-sm sm:p-7">
        <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-2xl">
          <div className="absolute -right-16 -top-28 h-72 w-72 rounded-full bg-emerald-400/10 blur-3xl" />
          <div className="absolute -bottom-32 right-1/3 h-56 w-56 rounded-full bg-blue-400/10 blur-3xl" />
        </div>
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div className="max-w-2xl">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-100/80">
              <Boxes size={13} /> Inventory overview
            </div>
            <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">Finished Stock</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-300">
              One clear view of finished products, quantities, pricing and stock activity.
            </p>
          </div>
          <div className="no-print grid w-full grid-cols-1 gap-2 sm:grid-cols-2 md:w-[360px] md:flex-none" data-testid="stock-update-actions">
            <div className="flex flex-col gap-2">
              {addProductAction}
              {isSuperIqFoam && user?.is_primary_owner && user?.is_owner && (
                <button
                  ref={stockUpdatesTriggerRef}
                  type="button"
                  onClick={(event) => openFixedMenu(event, setStockUpdatesMenu)}
                  className="inline-flex h-11 w-full items-center justify-start gap-2 rounded-lg border border-white/20 bg-white/10 px-3.5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                  aria-expanded={!!stockUpdatesMenu}
                >
                  <ArrowUpDown size={16} /> Stock updates <ChevronDown size={15} />
                </button>
              )}
            </div>
            <div className="flex flex-col gap-2">
              {canManagePcsOut && (
                <button
                  type="button"
                  onClick={() => {
                    setPcsOutDraft({ production_date: today(), quantity: "" });
                    setPcsOutModalOpen(true);
                  }}
                  className="inline-flex h-11 w-full items-center justify-start gap-2 rounded-lg border border-emerald-300/30 bg-emerald-400/15 px-3.5 py-2.5 text-left text-sm font-semibold text-emerald-50 transition-colors hover:bg-emerald-400/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200/60"
                  aria-haspopup="dialog"
                  data-testid="pcs-out-shortcut"
                >
                  <Boxes size={16} /> PCS OUT
                </button>
              )}
              {isSuperIqFoam && (
                <button
                  ref={reportsTriggerRef}
                  type="button"
                  onClick={(event) => openFixedMenu(event, setReportsMenu)}
                  className="inline-flex h-11 w-full items-center justify-start gap-2 rounded-lg border border-white/20 bg-white/10 px-3.5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
                  aria-expanded={!!reportsMenu}
                >
                  <Download size={16} /> Reports <ChevronDown size={15} />
                </button>
              )}
            </div>
            {isSuperIqFoam && user?.is_primary_owner && user?.is_owner && stockUpdatesMenu && createPortal(
              <div ref={stockUpdatesMenuRef} style={{ left: stockUpdatesMenu.left, top: stockUpdatesMenu.top, width: 256, zIndex: 1000 }} className="fixed flex flex-col gap-2 rounded-lg border border-border bg-white p-2 text-slate-800 shadow-xl">
                <Btn
                  type="button"
                  variant="outline"
                  className="w-full justify-start whitespace-normal text-left"
                  onClick={openDailyCountSheet}
                  disabled={updatingRightStock || busy || list === null}
                  data-testid="update-daily-stock"
                >
                  {loadingDailyCount ? "Loading..." : "COMPILE STOCK UPDATE"}
                </Btn>
              </div>, document.body)}
            {isSuperIqFoam && reportsMenu && createPortal(
              <div ref={reportsMenuRef} style={{ left: reportsMenu.left, top: reportsMenu.top, width: 256, zIndex: 1000 }} className="fixed flex flex-col gap-2 rounded-lg border border-border bg-white p-2 text-slate-800 shadow-xl">
                <Btn
                  type="button"
                  variant="outline"
                  className="w-full justify-start whitespace-normal text-left"
                  onClick={() => downloadRangeReport({ blank: true })}
                  disabled={downloadingRangeReport}
                  data-testid="download-stock-count-sheet"
                >
                  <Download size={16} /> {downloadingRangeReport ? "Preparing..." : "Stock Calculating Sheet"}
                </Btn>
                <Btn
                  type="button"
                  variant="outline"
                  className="w-full justify-start whitespace-normal text-left"
                  onClick={downloadDailyStockReport}
                  disabled={downloadingRangeReport || updatingRightStock || list === null}
                  data-testid="open-daily-stock-report"
                >
                  <Download size={16} /> {downloadingRangeReport ? "Preparing..." : "Daily Stock Report PDF"}
                </Btn>
                <Btn
                  type="button"
                  variant="outline"
                  className="w-full justify-start whitespace-normal text-left"
                  onClick={() => downloadRangeReport()}
                  disabled={downloadingRangeReport}
                  data-testid="download-product-range-report"
                >
                  <Download size={16} /> {downloadingRangeReport ? "Preparing..." : "Current Stock PDF"}
                </Btn>
              </div>, document.body)}
          </div>
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Stock summary">
        <Card className="border-slate-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Total units</p>
          <p className="mt-2 text-3xl font-bold tracking-tight text-slate-900">{list === null ? "—" : getTotalStock().toLocaleString()}</p>
          <p className="mt-1 text-xs text-slate-500">Across all finished products</p>
        </Card>
        <Card className="border-slate-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Products & sizes</p>
          <p className="mt-2 text-3xl font-bold tracking-tight text-slate-900">{list === null ? "—" : canonicalStock.length.toLocaleString()}</p>
          <p className="mt-1 text-xs text-slate-500">Unique stock records</p>
        </Card>
        <Card className="border-slate-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Categories</p>
          <p className="mt-2 text-3xl font-bold tracking-tight text-slate-900">{list === null ? "—" : stockCategories.length.toLocaleString()}</p>
          <p className="mt-1 text-xs text-slate-500">Available product groups</p>
        </Card>
        <Card className={`p-4 ${lowStockCount ? "border-amber-200 bg-amber-50/70" : "border-slate-200"}`}>
          <p className={`text-[11px] font-bold uppercase tracking-wider ${lowStockCount ? "text-amber-700" : "text-slate-500"}`}>Below minimum</p>
          <p className={`mt-2 text-3xl font-bold tracking-tight ${lowStockCount ? "text-amber-800" : "text-slate-900"}`}>{list === null ? "—" : lowStockCount.toLocaleString()}</p>
          <p className={`mt-1 text-xs ${lowStockCount ? "text-amber-700" : "text-slate-500"}`}>Products to review</p>
        </Card>
      </section>

      <section className="no-print rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
          <div className="grid flex-1 gap-3 sm:grid-cols-2">
            {showStockSearch && (
              <Input
                id="stock-search-input"
                label="Search products"
                type="search"
                placeholder="Product or size"
                value={stockSearch}
                onChange={(event) => setStockSearch(event.target.value)}
                data-testid="stock-search-input"
              />
            )}
            <Select label="Category" value={category} onChange={(event) => setCategory(event.target.value)} data-testid="stock-category-filter">
              <option value="">All categories</option>
              {stockCategories.map((item) => <option key={item} value={item}>{item}</option>)}
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {searchAction}
            {productIdsAction}
            {ledgerAction}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
          <span>{list === null ? "Loading inventory…" : `Showing ${filteredList.length} of ${canonicalStock.length} products`}</span>
          {(category || stockSearch.trim()) && (
            <button
              type="button"
              onClick={() => { setCategory(""); setStockSearch(""); }}
              className="font-semibold text-slate-700 hover:text-slate-950"
            >
              Clear filters
            </button>
          )}
        </div>
      </section>

      <Modal
        open={!!dailyCountSheet}
        onClose={() => {
          if (!updatingRightStock) setDailyCountSheet(null);
        }}
        title={`Compile Stock Update — ${dailyCountSheet?.report_date || ""}`}
        wide
      >
        {dailyCountSheet && (
          <div className="flex min-h-0 flex-col">
            <div className="shrink-0 space-y-3 border-b border-border/70 px-4 py-4 sm:px-6">
              <p className="text-sm text-slate-600">
                Enter Stock Received separately from PCS OUT. PCS OUT is production shipped directly and never changes warehouse stock.
              </p>
              <Select
                label="Product category"
                value={dailyCountCategory}
                onChange={(event) => setDailyCountCategory(event.target.value)}
                data-testid="daily-count-category-filter"
              >
                <option value="">All categories</option>
                {dailyCountCategories.map((item) => <option key={item} value={item}>{item}</option>)}
              </Select>
              {dailyCountSheet.already_submitted && (
                <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
                  A production update has already been saved today. Saving again adjusts the production entry to the new total instead of double-counting it.
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-md bg-slate-50 p-2">Invoice out: <strong>{dailyCountSheet.activity.invoice_out}</strong></div>
                <div className="rounded-md bg-slate-50 p-2">Dispatched: <strong>{dailyCountSheet.activity.dispatch_out}</strong></div>
                <div className="rounded-md bg-slate-50 p-2">Other out: <strong>{dailyCountSheet.activity.other_out}</strong></div>
                <div className="rounded-md bg-slate-50 p-2">Received in: <strong>{dailyCountSheet.activity.received_in}</strong></div>
                <div className="rounded-md bg-slate-50 p-2">Stock Received: <strong>{dailyCountSheet.rows.reduce((sum, row) => sum + Number(row.made_today_input || 0), 0)}</strong></div>
                <div className="rounded-md bg-slate-50 p-2">PCS OUT: <strong>{dailyCountSheet.activity.pcs_out}</strong></div>
                <div className="rounded-md bg-slate-50 p-2">Total Production: <strong>{dailyCountSheet.rows.reduce((sum, row) => sum + Number(row.made_today_input || 0), 0) + dailyCountSheet.activity.pcs_out}</strong></div>
              </div>
            </div>
            <div className="min-h-0 overflow-auto px-4 py-3 sm:px-6">
              <table className="w-full min-w-[650px] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600">
                  <tr>
                    <th className="p-2">Category</th>
                    <th className="p-2">Size</th>
                    <th className="p-2">Stock Received today (PCS)</th>
                    <th className="p-2">Physical count (optional)</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleDailyCountRows.map((row) => (
                    <tr key={row.key} className="border-b border-slate-100">
                      <td className="p-2 font-medium">{row.product}</td>
                      <td className="p-2">{row.size}</td>
                      <td className="p-2">
                        <Input
                          type="number"
                          min="0"
                          step="1"
                          value={row.made_today_input}
                          onChange={(event) => setDailyCountSheet((current) => ({
                            ...current,
                            rows: current.rows.map((item) => item.key === row.key
                              ? { ...item, made_today_input: event.target.value }
                              : item),
                          }))}
                          aria-label={`Stock received today for ${row.product} ${row.size}`}
                          data-testid={`made-today-${row.key}`}
                          className="min-w-24 px-2 py-1.5 text-right"
                        />
                      </td>
                      <td className="p-2">
                        <Input
                          type="number"
                          min="0"
                          step="any"
                          value={row.physical_count}
                          onChange={(event) => setDailyCountSheet((current) => ({
                            ...current,
                            rows: current.rows.map((item) => item.key === row.key
                              ? { ...item, physical_count: event.target.value }
                              : item),
                          }))}
                          aria-label={`Optional physical count for ${row.product} ${row.size}`}
                          data-testid={`physical-count-${row.key}`}
                          className="min-w-24 px-2 py-1.5 text-right"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex shrink-0 justify-end gap-2 border-t border-border/70 px-4 py-3 sm:px-6">
              <Btn
                type="button"
                variant="outline"
                disabled={updatingRightStock}
                onClick={() => setDailyCountSheet(null)}
              >
                Cancel
              </Btn>
              <Btn
                type="button"
                variant="outline"
                disabled={updatingRightStock || dailyCountSheet.rows.length === 0}
                onClick={submitDailyCountSheet}
                data-testid="save-daily-stock-count"
              >
                {updatingRightStock ? "Saving..." : "Save & Update Stock"}
              </Btn>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={canManagePcsOut && pcsOutModalOpen}
        onClose={() => {
          if (!savingPcsOut) setPcsOutModalOpen(false);
        }}
        title="PCS OUT"
      >
        <div className="space-y-4">
          <p className="text-sm leading-5 text-slate-600">
            Record finished pieces shipped directly from production. This daily quantity is included in production reports, but never changes warehouse stock.
          </p>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <Input
              label="Production date"
              type="date"
              max={today()}
              value={pcsOutDraft.production_date}
              onChange={(event) => setPcsOutDraft((current) => ({
                ...current,
                production_date: event.target.value,
                quantity: "",
              }))}
              data-testid="pcs-out-production-date"
            />
            <Input
              label="Quantity (PCS)"
              type="number"
              min="1"
              step="1"
              value={pcsOutDraft.quantity}
              onChange={(event) => setPcsOutDraft((current) => ({ ...current, quantity: event.target.value }))}
              disabled={loadingPcsOut}
              data-testid="pcs-out-quantity"
            />
          </div>
          {pcsOutRecords.length > 0 && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-semibold text-amber-800">Automatically generated from stock shortage</p>
              {pcsOutRecords.map((record) => (
                <div key={record.id} className="grid gap-2 rounded-md border border-amber-100 bg-white p-2 sm:grid-cols-5">
                  <Input
                    label="PCS"
                    type="number"
                    min="1"
                    value={record.quantity}
                    onChange={(event) => setPcsOutRecords((current) => current.map((item) =>
                      item.id === record.id ? { ...item, quantity: Number(event.target.value) } : item
                    ))}
                  />
                  <Input
                    label="Size"
                    value={record.size || ""}
                    onChange={(event) => setPcsOutRecords((current) => current.map((item) =>
                      item.id === record.id ? { ...item, size: event.target.value } : item
                    ))}
                  />
                  <Input
                    label="Category"
                    value={record.category || ""}
                    onChange={(event) => setPcsOutRecords((current) => current.map((item) =>
                      item.id === record.id ? { ...item, category: event.target.value } : item
                    ))}
                  />
                  <Input
                    label="Product"
                    value={record.product || ""}
                    onChange={(event) => setPcsOutRecords((current) => current.map((item) =>
                      item.id === record.id ? { ...item, product: event.target.value } : item
                    ))}
                  />
                  <Btn type="button" variant="outline" onClick={() => saveAutomaticPcsOut(record)}>
                    Update
                  </Btn>
                </div>
              ))}
            </div>
          )}
          {pcsOutLoadError && <p className="text-sm text-red-700" role="alert">
            Could not load the saved daily amount. Close and reopen this form before saving: {pcsOutLoadError}
          </p>}
          <div className="flex justify-end gap-2">
            <Btn type="button" variant="outline" onClick={() => setPcsOutModalOpen(false)} disabled={savingPcsOut}>
              Cancel
            </Btn>
            <Btn type="button" onClick={savePcsOut} disabled={savingPcsOut || loadingPcsOut || !!pcsOutLoadError} data-testid="save-pcs-out">
              <Plus size={16} /> {savingPcsOut ? "Saving..." : "Save PCS OUT"}
            </Btn>
          </div>
        </div>
      </Modal>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Product catalogue</h2>
            <p className="mt-0.5 text-xs text-slate-500">Stock levels, movement totals and pricing</p>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
            {list === null ? "Loading…" : `${filteredList.length} products`}
          </span>
        </div>
        <div className="overflow-hidden">
        {list === null ? <p className="p-8 text-center text-sm text-slate-400">Loading stock…</p> : filteredList.length === 0 ? <div className="p-8"><Empty icon={Boxes} title={stockSearch.trim() ? "No stock matches your search" : category ? "No stock items in this category" : "No stock records"} /></div> : (
          <div className="overflow-x-auto">
            <table className={`w-full text-sm ${canViewStockCosts ? "min-w-[1180px]" : "min-w-[900px]"}`}>
              <thead><tr className="border-b border-slate-200 bg-slate-50 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">Product</th>{isImraanPlastics && <th className="px-4 py-3">Category</th>}<th className="px-4 py-3">Size</th><th className="px-4 py-3 text-right">Other movement</th><th className="px-4 py-3 text-right">Invoiced</th><th className="px-4 py-3 text-right">Current stock</th>{canViewStockCosts && <th className="px-4 py-3 text-right">Unit cost (R)</th>}{unifiedPriceList || !priceZonesEnabled ? <><th className="px-4 py-3 text-right">Selling price</th>{canViewStockCosts && <th className="px-4 py-3 text-right">Stock value</th>}</> : <><th className="px-4 py-3 text-right">Sell zone 1</th>{canViewStockCosts && <th className="px-4 py-3 text-right">Value zone 1</th>}<th className="px-4 py-3 text-right">Sell zone 2</th>{canViewStockCosts && <th className="px-4 py-3 text-right">Value zone 2</th>}</>}<th className="sticky right-0 z-20 bg-slate-50 px-4 py-3 text-right">Manage</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{filteredList.map((s) => (
                <tr key={s.id} className="group transition-colors hover:bg-slate-50/80" data-testid={`stock-row-${s.id}`}>
                  <td className="px-4 py-3 font-semibold text-slate-800">
                    <div className="flex min-w-36 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"><Boxes size={17} /></span>
                      <span>{s.product}</span>
                    </div>
                  </td>
                  {isImraanPlastics && <td className="px-4 py-3 text-xs font-semibold text-slate-600">{s.catalog_category || "—"}</td>}
                  <td className="px-4 py-3 font-mono text-xs text-slate-500">{s.size}</td>
                  <td className="px-4 py-3 text-right font-mono text-slate-500">{s.adjustments || 0}</td>
                  <td className="px-4 py-3 text-right font-mono text-rose-600">{s.invoiced ? `-${s.invoiced}` : 0}</td>
                  <td className="px-4 py-3 text-right"><span className={`font-mono text-base font-bold tabular-nums ${s.current < s.threshold ? "text-rose-700" : "text-slate-900"}`} data-testid={`stock-current-${s.id}`}>{s.current}</span>{s.current < s.threshold && <Badge cls="ml-2 border-amber-200 bg-amber-50 text-amber-700">Below minimum</Badge>}</td>
                  {canViewStockCosts && <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <Input aria-label={`Cost for ${s.product} ${s.size}`} type="number" min="0" step="0.01" value={costDrafts[s.id] ?? (s.unit_cost ?? "")} onChange={(e) => setCostDrafts((current) => ({ ...current, [s.id]: e.target.value }))} className="w-32 min-w-[8rem] max-w-none shrink-0 px-2 py-1.5 text-right tabular-nums" data-testid={`stock-cost-${s.id}`} />
                      <button type="button" onClick={() => saveCost(s)} disabled={busy} className="text-xs font-semibold text-slate-600 hover:text-slate-900 hover:underline disabled:opacity-50" data-testid={`save-stock-cost-${s.id}`}>Save</button>
                    </div>
                  </td>}
                  {unifiedPriceList || !priceZonesEnabled
                    ? <><td className="px-4 py-3 text-right font-mono text-xs">{renderSellingPrice(s, 1)}</td>{canViewStockCosts && <td className="px-4 py-3 text-right font-mono text-xs text-slate-600" data-testid={`stock-value-${s.id}`}>{getStockValue(s, 1)}</td>}</>
                    : <><td className="px-4 py-3 text-right font-mono text-xs">{renderSellingPrice(s, 1)}</td>{canViewStockCosts && <td className="px-4 py-3 text-right font-mono text-xs text-slate-600" data-testid={`stock-value-zone-1-${s.id}`}>{getStockValue(s, 1)}</td>}<td className="px-4 py-3 text-right font-mono text-xs">{renderSellingPrice(s, 2)}</td>{canViewStockCosts && <td className="px-4 py-3 text-right font-mono text-xs text-slate-600" data-testid={`stock-value-zone-2-${s.id}`}>{getStockValue(s, 2)}</td>}</>}
                  <td className="sticky right-0 whitespace-nowrap bg-white px-4 py-3 text-right group-hover:bg-slate-50">
                    <div className="flex items-center justify-end gap-1">
                      <button type="button" onClick={() => setMoveModal({ stock_id: s.id, label: `${s.product} ${s.size}`, current: s.current, type: "adjustment_in", quantity: 1, reason: "", reference: "", notes: "" })} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300 focus-visible:ring-offset-1" aria-label={`Adjust ${s.product} ${s.size}`} data-testid={`move-stock-${s.id}`}><ArrowUpDown size={13} /> Adjust</button>
                      {!user?.is_stock_only_worker && <button type="button" onClick={() => deleteStock(s)} disabled={busy} title="Permanently delete stock and movements" aria-label={`Permanently delete ${s.product} ${s.size}`} className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50" data-testid={`delete-stock-${s.id}`}><Trash2 size={15} /></button>}
                    </div>
                  </td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
        </div>
      </section>
      <p className="px-1 text-xs leading-5 text-slate-500">Purchases and production material use are posted from their source workflows. Correct discrepancies with a documented stock adjustment; manual movements can be reversed in the ledger.</p>

      <Modal open={!!addModal} onClose={() => setAddModal(null)} title="Add Stock Product">
        {addModal && <div className="space-y-4">
          <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Select
              label="Category (optional)"
              value={addModal.category || ""}
              onChange={(event) => {
                const selectedCategory = event.target.value;
                setAddModal({ ...addModal, category: selectedCategory, product: selectedCategory || addModal.product });
              }}
              data-testid="stock-category-input"
            >
              <option value="">No category — enter a product manually</option>
              {stockCategories.map((item) => <option key={item} value={item}>{item}</option>)}
            </Select>
            {addModal.category && !user?.is_stock_only_worker && (
              <Btn
                type="button"
                variant="outline"
                onClick={deleteStockCategory}
                disabled={busy || list === null}
                data-testid="delete-stock-category-btn"
              >
                <Trash2 size={15} /> Delete category
              </Btn>
            )}
          </div>
          <Input label="Product *" value={addModal.product} onChange={(e) => setAddModal({ ...addModal, product: e.target.value, category: "" })} data-testid="stock-product-input" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Size / measurement *" value={addModal.size} onChange={(e) => setAddModal({ ...addModal, size: e.target.value })} placeholder="910x100" data-testid="stock-size-input" />
            <Input label="Opening Balance" type="number" value={addModal.opening} onChange={(e) => setAddModal({ ...addModal, opening: Number(e.target.value) })} data-testid="stock-opening-input" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Minimum Stock" type="number" value={addModal.threshold} onChange={(e) => setAddModal({ ...addModal, threshold: Number(e.target.value) })} data-testid="stock-threshold-input" />
            <Input label="Selling Price (R) *" type="number" min="0" step="0.01" value={addModal.selling_price} onChange={(e) => setAddModal({ ...addModal, selling_price: e.target.value })} data-testid="stock-price-input" />
          </div>
          {priceZonesEnabled && <Select label="Price zone" value={addModal.zone} onChange={(e) => setAddModal({ ...addModal, zone: Number(e.target.value) })}><option value={1}>Zone 1</option><option value={2}>Zone 2</option></Select>}
          <div className="flex justify-end gap-2"><Btn variant="outline" onClick={() => setAddModal(null)}>Cancel</Btn><Btn variant="outline" disabled={busy} onClick={saveStock} data-testid="save-stock-btn">Add</Btn></div>
        </div>}
      </Modal>

      <Modal
        open={!!priceModal}
        onClose={() => !busy && setPriceModal(null)}
        title={`Edit Selling Price — ${priceModal?.product || ""} ${priceModal?.size || ""}`}
      >
        {priceModal && <div className="space-y-4">
          <p className="text-sm text-slate-500">
            {priceZonesEnabled ? `Price Zone ${priceModal.zone}` : "Selling price"} · {priceModal.category}
          </p>
          <Input
            label="Selling Price (R)"
            type="number"
            min="0"
            step="0.01"
            value={priceModal.price}
            onChange={(event) => setPriceModal((current) => ({ ...current, price: event.target.value }))}
            data-testid="stock-price-edit-input"
          />
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setPriceModal(null)} disabled={busy}>Cancel</Btn>
            <Btn onClick={saveSellingPrice} disabled={busy} data-testid="save-stock-price-btn">
              {busy ? "Saving..." : "Save price"}
            </Btn>
          </div>
        </div>}
      </Modal>

      <Modal open={!!moveModal} onClose={() => setMoveModal(null)} title={`Stock Adjustment — ${moveModal?.label || ""}`}>
        {moveModal && <div className="space-y-4">
          <p className="text-xs text-slate-500">Current stock: <span className="font-mono font-bold">{moveModal.current}</span></p>
          <Select label="Movement Type" value={moveModal.type} onChange={(e) => setMoveModal({ ...moveModal, type: e.target.value })} data-testid="move-type-select">
            {MOVE_TYPES.map((m) => <option key={m.v} value={m.v}>{m.l}</option>)}
          </Select>
          <Input label="Quantity" type="number" min="0" step="any" value={moveModal.quantity} onChange={(e) => setMoveModal({ ...moveModal, quantity: Number(e.target.value) })} data-testid="move-qty-input" />
          <Input label="Reason (optional)" value={moveModal.reason} onChange={(e) => setMoveModal({ ...moveModal, reason: e.target.value })} data-testid="move-reason-input" />
          <Input label="Reference (optional)" value={moveModal.reference} onChange={(e) => setMoveModal({ ...moveModal, reference: e.target.value })} />
          <div className="flex justify-end gap-2"><Btn variant="outline" onClick={() => setMoveModal(null)}>Cancel</Btn><Btn variant="outline" disabled={busy} onClick={saveMove} data-testid="save-move-btn">Record</Btn></div>
        </div>}
      </Modal>

      <Modal open={showHist} onClose={() => setShowHist(false)} title="Stock Movement Ledger" wide>
        {movementState === "loading" && (
          <p className="py-8 text-center text-sm text-slate-400" role="status">Loading stock movements...</p>
        )}
        {movementState === "error" && (
          <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4" role="alert">
            <p className="text-sm text-red-700">Stock movements could not be loaded: {movementRequest.error}</p>
            <Btn variant="outline" onClick={() => { void loadMovements(); }} data-testid="stock-movements-retry">
              Retry
            </Btn>
          </div>
        )}
        {movementState === "empty" && (
          <p className="text-sm text-slate-400" data-testid="stock-movements-empty">No movements yet.</p>
        )}
        {(movementState === "items" || (movementState === "error" && movementRequest.items.length > 0)) && (
          <div className="space-y-1.5 max-h-[28rem] overflow-y-auto">{movementRequest.items.map((m) => (
            <div key={m.id} className={`grid grid-cols-12 items-center gap-2 text-sm border border-border rounded-lg px-3 py-2 ${m.reversed ? "opacity-50" : ""}`} data-testid={`movement-row-${m.id}`}>
              <span className="col-span-3 font-semibold text-slate-700">{m.product} <span className="font-mono text-xs text-slate-400">{m.size}</span></span>
              <span className="col-span-2 text-xs"><Badge>{TYPE_LABEL[m.type] || m.type}</Badge></span>
              <span className="col-span-3 text-slate-400 text-xs truncate">{m.reason || m.reference}</span>
              <span className={`col-span-1 text-right font-mono font-semibold ${sign(m) > 0 ? "text-emerald-600" : "text-red-600"}`}>{sign(m) > 0 ? "+" : "-"}{m.quantity}</span>
              <span className="col-span-2 text-slate-400 text-xs">{fmtDateTime(m.created_at)}</span>
              <span className="col-span-1 text-right">{!user?.is_stock_only_worker && !m.reversed && ["adjustment_in", "adjustment_out", "return", "damage"].includes(m.type) && <button onClick={() => reverse(m)} title="Reverse" className="text-slate-400 hover:text-red-600" data-testid={`reverse-movement-${m.id}`}><Undo2 size={15} /></button>}</span>
            </div>))}</div>
        )}
      </Modal>
      {showProductIds && <Suspense fallback={<p className="text-sm text-slate-400">Loading product identification...</p>}>
        <ProductIdentificationManager
          stock={list || []}
          companyName={companyProfileName(user?.company_id)}
          onProductUpdated={load}
          onCreateProduct={() => {
            setShowProductIds(false);
            setAddModal({ product: "", category: "", size: "", opening: 0, threshold: 5, selling_price: "", zone: 1 });
          }}
          onClose={() => setShowProductIds(false)}
          onStockMovement={(product) => setMoveModal({
            stock_id: product.stock_id,
            label: `${product.product} ${product.dimensions}`,
            current: product.current_stock,
            type: "adjustment_in",
            quantity: 1,
            reason: "",
            reference: "",
            notes: "",
          })}
        />
      </Suspense>}
    </div>
  );
}
