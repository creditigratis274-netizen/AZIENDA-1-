import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { fmtDateTime, fmtMoney, newKey, today } from "@/lib/format";
import { companyProfileName, usesPriceZones, usesUnifiedPriceList } from "@/lib/company";
import { useAuth } from "@/context/AuthContext";
import { Card, Btn, Input, Select, Badge, Modal, Empty } from "@/components/common";
import { Boxes, Plus, ArrowUpDown, History, Undo2, Trash2, Search, X, ChevronDown, Download, Pencil } from "lucide-react";
import { listViewState, loadListRequest } from "@/lib/listRequest.mjs";
import { REPORT_PRODUCT_NAMES } from "@/lib/stockRangeReport.mjs";
import { drawStockRangeReportPdf } from "@/lib/stockRangeReportPdf.mjs";
import { canonicalStockProduct, deduplicateStockRows, normalizeStockLabel, uniqueStockCategories } from "@/lib/stockCatalog.mjs";
import {
  DAILY_STOCK_CARD_TABLES,
  DAILY_STOCK_ENTRY_LEFT_ROWS,
  DAILY_STOCK_ENTRY_RIGHT_ROWS,
} from "@/lib/dailyStockEntry.mjs";
import { drawStockCardPdf } from "@/lib/stockCardPdf.mjs";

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

const CHECKED_STOCK_CARD_PRODUCTS = {
  SIMPLE: "Simple",
  RIBBON: "Ribbon Pink",
  "STRONG BOY": "Strong Boy",
  UNCOVERED: "Uncovered",
  CANDY: "Candy",
  BLACK: "Ribbon Black",
};
const normalizeCardSize = (value) => String(value || "").replace(/[^0-9x]/gi, "").toLowerCase();
const STOCK_SIZE_COST_DEFAULTS = [
  { size: "910 × 100", fabric: 16, otherMaterials: 2, total: 18 },
  { size: "760 × 100", fabric: 16, otherMaterials: 2, total: 18 },
  { size: "1070 × 100", fabric: 20, otherMaterials: 2, total: 22 },
  { size: "1370 × 100", fabric: 24, otherMaterials: 2, total: 26 },
];

function DailyStockJobOrderArtwork() {
  return (
    <svg
      viewBox="0 0 768 823"
      role="img"
      aria-label="SUPER IQ FOAM - JOB ORDER CARD / DAILY REPORT"
      className="absolute inset-0 h-full w-full select-none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="768" height="823" fill="#fff" />
      <g fontFamily="Arial, Helvetica, sans-serif" fill="#263d66">
        <text x="27" y="31" fontSize="23" fontWeight="700">SUPER IQ FOAM</text>
        <text x="27" y="51" fontSize="16" fontWeight="700" fill="#505b6c">JOB ORDER CARD / DAILY REPORT</text>
        <rect x="528" y="23" width="212" height="22" fill="#fff" stroke="#cbd3df" />
        <rect x="528" y="23" width="58" height="22" fill="#eef2f6" stroke="#cbd3df" />
        <text x="538" y="38" fontSize="12" fontWeight="700">DATE:</text>
      </g>
      <line x1="27" y1="58" x2="741" y2="58" stroke="#263d66" strokeWidth="2" />
      {DAILY_STOCK_CARD_TABLES.map(({ rows, x, columns }, tableIndex) => {
        const rowPitch = 668 / rows.length;
        const tableWidth = columns[columns.length - 1];
        return (
          <g key={tableIndex} fontFamily="Arial, Helvetica, sans-serif">
            <rect x={x} y="64" width={tableWidth} height="21" fill="#263d66" />
            {["S.NO", "SIZES", "DESCRIPTION", "QTY"].map((heading, index) => (
              <text
                key={heading}
                x={x + (columns[index] + columns[index + 1]) / 2}
                y="79"
                fill="#fff"
                fontSize="12"
                fontWeight="700"
                textAnchor="middle"
              >
                {heading}
              </text>
            ))}
            {rows.map(([number, size, description], rowIndex) => {
              const rowTop = 85 + rowIndex * rowPitch;
              const textY = rowTop + rowPitch * 0.68;
              return (
                <g key={`${tableIndex}-${number ?? `blank-${rowIndex}`}`}>
                  <rect
                    x={x}
                    y={rowTop}
                    width={tableWidth}
                    height={rowPitch}
                    fill={rowIndex % 2 === 0 ? "#fff" : "#f7f8fa"}
                  />
                  <line x1={x} y1={rowTop} x2={x + tableWidth} y2={rowTop} stroke="#cbd3df" />
                  {number && (
                    <>
                      <text x={x + 19} y={textY} fill="#344054" fontSize="12" fontWeight="700" textAnchor="middle">{number}</text>
                      <text x={x + 42} y={textY} fill="#344054" fontSize="12" fontWeight="700">{size}</text>
                      <text x={x + 150} y={textY} fill="#263d66" fontSize="12" fontWeight="700">{description}</text>
                    </>
                  )}
                </g>
              );
            })}
            <line x1={x} y1="753" x2={x + tableWidth} y2="753" stroke="#cbd3df" />
            {columns.map((column) => (
              <line
                key={column}
                x1={x + column}
                y1="64"
                x2={x + column}
                y2="753"
                stroke="#cbd3df"
              />
            ))}
          </g>
        );
      })}
      <rect x="27" y="758" width="714" height="42" rx="4" fill="#fafbfc" stroke="#cbd3df" />
      <g fontFamily="Arial, Helvetica, sans-serif" fill="#374151" fontSize="12" fontWeight="700">
        <text x="38" y="776">PREPARED BY:</text>
        <text x="269" y="776">CHECKED BY:</text>
        <text x="500" y="776">APPROVED BY:</text>
      </g>
      <g stroke="#9ba6b5">
        <line x1="38" y1="793" x2="232" y2="793" />
        <line x1="269" y1="793" x2="464" y2="793" />
        <line x1="500" y1="793" x2="695" y2="793" />
      </g>
    </svg>
  );
}

export default function Stock() {
  const { user } = useAuth();
  const selectedCompanyId = user?._active_company_id || user?.company_id;
  const canViewStockCosts = user?.is_owner || user?.is_company_owner || user?.role === "owner";
  const canEditSellingPrices = (user?.is_primary_owner || user?.is_global_worker) && user?.is_owner && !user?.is_worker;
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
  const [pcsOutModalOpen, setPcsOutModalOpen] = useState(false);
  const [savingPcsOut, setSavingPcsOut] = useState(false);
  const [loadingPcsOut, setLoadingPcsOut] = useState(false);
  const [pcsOutLoadError, setPcsOutLoadError] = useState("");
  const [downloadingRangeReport, setDownloadingRangeReport] = useState(false);
  const [stockValueZone, setStockValueZone] = useState(2);
  const [reportsMenu, setReportsMenu] = useState(null);
  const reportsTriggerRef = useRef(null);
  const reportsMenuRef = useRef(null);
  const [checkedStockModalOpen, setCheckedStockModalOpen] = useState(false);
  const [checkedStockTab, setCheckedStockTab] = useState("update");
  const [checkedStockLines, setCheckedStockLines] = useState([]);
  const [checkedStockReview, setCheckedStockReview] = useState(false);
  const [checkedStockSaving, setCheckedStockSaving] = useState(false);
  const [checkedStockHistory, setCheckedStockHistory] = useState([]);
  const [checkedStockHistoryLoading, setCheckedStockHistoryLoading] = useState(false);
  const [checkedStockHistoryDate, setCheckedStockHistoryDate] = useState("");
  const [checkedStockSelectedReport, setCheckedStockSelectedReport] = useState(null);
  const [checkedStockDeleting, setCheckedStockDeleting] = useState(false);
  const [checkedStockAdmins, setCheckedStockAdmins] = useState([]);
  const [checkedStockAccessLoading, setCheckedStockAccessLoading] = useState(false);
  const canManagePcsOut = (user?.is_primary_owner || user?.is_global_worker) && user?.is_owner;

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
    if (!canViewStockCosts || !selectedCompanyId) return undefined;
    let active = true;
    api.post("/stock/apply-size-cost-defaults", {})
      .then((result) => {
        if (active && result.updated_count > 0) {
          api.get("/stock")
            .then((items) => { if (active) setList(items); })
            .catch((error) => {
              if (active) toast.error(`Could not reload stock costs: ${apiError(error)}`);
            });
        }
      })
      .catch((error) => {
        if (active) toast.error(`Could not apply predefined stock costs: ${apiError(error)}`);
      });
    return () => { active = false; };
  }, [canViewStockCosts, selectedCompanyId]);
  useEffect(() => {
    if (!reportsMenu) return undefined;
    const closeMenus = (event) => {
      if (reportsTriggerRef.current && !reportsTriggerRef.current.contains(event.target)
        && reportsMenuRef.current && !reportsMenuRef.current.contains(event.target)) setReportsMenu(null);
    };
    const closeMenusForViewportChange = () => setReportsMenu(null);
    document.addEventListener("pointerdown", closeMenus);
    window.addEventListener("resize", closeMenusForViewportChange);
    window.addEventListener("scroll", closeMenusForViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", closeMenus);
      window.removeEventListener("resize", closeMenusForViewportChange);
      window.removeEventListener("scroll", closeMenusForViewportChange, true);
    };
  }, [reportsMenu]);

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
  const openCheckedStock = () => {
    setCheckedStockTab("update");
    setCheckedStockReview(false);
    setCheckedStockLines(DAILY_STOCK_CARD_TABLES.flatMap(({ rows }) => rows)
      .filter(([number]) => number)
      .map(([, size, description]) => {
        const product = CHECKED_STOCK_CARD_PRODUCTS[description];
        const stock = canonicalStock.find((item) =>
          normalizeStockLabel(canonicalStockProduct(item.product)) === normalizeStockLabel(product)
          && normalizeCardSize(item.size) === normalizeCardSize(size)
        );
        return {
          id: newKey(),
          product: stock?.product || product,
          size: stock?.size || size,
          verified_quantity: "",
        };
      })
    );
    setCheckedStockSelectedReport(null);
    setCheckedStockModalOpen(true);
  };
  const loadCheckedStockHistory = async (checkedDate = checkedStockHistoryDate) => {
    setCheckedStockHistoryLoading(true);
    try {
      const params = checkedDate ? { checked_date: checkedDate } : undefined;
      const result = await api.getUncached("/stock/yassine-uncle/history", params);
      setCheckedStockHistory(result.reports || []);
    } catch (error) {
      toast.error(`Could not load checked stock history: ${apiError(error)}`);
    } finally {
      setCheckedStockHistoryLoading(false);
    }
  };
  const deleteCheckedStockReport = async () => {
    if (!checkedStockSelectedReport || checkedStockDeleting) return;
    if (!window.confirm(
      "Delete this checked stock report and remove the stock movements created by it? This cannot be undone.",
    )) return;
    setCheckedStockDeleting(true);
    try {
      await api.del(`/stock/yassine-uncle/history/${checkedStockSelectedReport.id}`);
      toast.success("Stock update report deleted");
      setCheckedStockSelectedReport(null);
      await loadCheckedStockHistory();
    } catch (error) {
      toast.error(`Could not delete stock update report: ${apiError(error)}`);
    } finally {
      setCheckedStockDeleting(false);
    }
  };
  const loadCheckedStockAccess = async () => {
    setCheckedStockAccessLoading(true);
    try {
      const result = await api.get("/stock/yassine-uncle/access");
      setCheckedStockAdmins(result.admins || []);
    } catch (error) {
      toast.error(`Could not load Yassine Uncle access: ${apiError(error)}`);
    } finally {
      setCheckedStockAccessLoading(false);
    }
  };
  const setCheckedStockTabAndLoad = (tab) => {
    setCheckedStockTab(tab);
    if (tab === "history") void loadCheckedStockHistory();
    if (tab === "access") void loadCheckedStockAccess();
  };
  const updateCheckedStockLine = (id, field, value) => {
    setCheckedStockLines((current) => current.map((line) => {
      if (line.id !== id) return line;
      if (field === "product") return { ...line, product: value, size: "" };
      if (field === "verified_quantity") return { ...line, verified_quantity: value };
      return { ...line, [field]: value };
    }));
  };
  const checkedStockLinePreview = (line) => canonicalStock.find((item) =>
    normalizeStockLabel(canonicalStockProduct(item.product)) === normalizeStockLabel(canonicalStockProduct(line.product))
    && normalizeStockLabel(item.size) === normalizeStockLabel(line.size)
  );
  const checkedStockCardLine = (description, size) => {
    const product = CHECKED_STOCK_CARD_PRODUCTS[description];
    return checkedStockLines.find((line) =>
      normalizeStockLabel(canonicalStockProduct(line.product)) === normalizeStockLabel(product)
      && normalizeCardSize(line.size) === normalizeCardSize(size)
    );
  };
  const downloadCheckedStockReportPdf = async (report) => {
    if (!report) return;
    try {
      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const reportItems = report.items || [];
      drawStockCardPdf(pdf, {
        date: String(report.checked_at || "").slice(0, 10),
        preparedBy: report.submitted_by_name || "",
        checkedBy: report.verifier_name || "Yassine Uncle",
        approvedBy: "",
        getQuantity: (description, size) => {
          const product = CHECKED_STOCK_CARD_PRODUCTS[description];
          const item = reportItems.find((row) =>
            normalizeStockLabel(canonicalStockProduct(row.product)) === normalizeStockLabel(product)
            && normalizeCardSize(row.size) === normalizeCardSize(size)
          );
          return item ? item.verified_quantity : "";
        },
      });
      pdf.save(`yassine-uncle-stock-update-${String(report.checked_at || today()).slice(0, 10)}-${report.id}.pdf`);
      toast.success("Checked stock update PDF downloaded");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not download the checked stock PDF");
    }
  };
  const submitCheckedStockUpdate = async () => {
    if (checkedStockSaving) return;
    const linesToUpdate = checkedStockLines.filter((line) => line.verified_quantity !== "");
    if (linesToUpdate.length === 0) {
      toast.error("Enter at least one verified quantity before reviewing the update.");
      return;
    }
    const invalid = linesToUpdate.some((line) =>
      !line.product
      || !line.size
      || !Number.isFinite(Number(line.verified_quantity))
      || Number(line.verified_quantity) < 0
      || !Number.isInteger(Number(line.verified_quantity))
    );
    if (invalid) {
      toast.error("Enter a product, size and whole non-negative verified quantity for every row.");
      return;
    }
    const identities = linesToUpdate.map((line) =>
      `${normalizeStockLabel(canonicalStockProduct(line.product))}|${normalizeStockLabel(line.size)}`
    );
    if (new Set(identities).size !== identities.length) {
      toast.error("A product and size can only appear once in this update.");
      return;
    }
    if (!window.confirm("CONFIRM STOCK UPDATE? This will replace only the entered product and size quantities.")) return;
    setCheckedStockSaving(true);
    try {
      const result = await api.post("/stock/yassine-uncle/update", {
        idempotency_key: newKey(),
        items: linesToUpdate.map((line) => ({
          product: line.product,
          size: line.size,
          verified_quantity: Number(line.verified_quantity),
        })),
      });
      toast.success("Checked stock update confirmed successfully");
      setCheckedStockReview(false);
      setCheckedStockLines([]);
      setCheckedStockSelectedReport(result);
      setCheckedStockTab("history");
      await loadCheckedStockHistory();
      load();
    } catch (error) {
      toast.error(`Could not update checked stock: ${apiError(error)}`);
    } finally {
      setCheckedStockSaving(false);
    }
  };
  const getStockCardQuantity = (description, size) => {
    const product = CHECKED_STOCK_CARD_PRODUCTS[description];
    if (!product) return "";
    const stock = canonicalStock.find((item) =>
      normalizeStockLabel(canonicalStockProduct(item.product)) === normalizeStockLabel(product)
      && normalizeCardSize(item.size) === normalizeCardSize(size)
    );
    if (!stock) return "";
    return Number(stock.current || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
  };
  const downloadRangeReport = async ({ blank = false } = {}) => {
    if (downloadingRangeReport) return;
    setDownloadingRangeReport(true);
    try {
      const { jsPDF } = await import("jspdf");
      const sheetWidth = 210;
      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: [sheetWidth, sheetWidth * 823 / 768],
      });
      drawStockRangeReportPdf(pdf, {
        blank,
        getQuantity: getStockCardQuantity,
      });
      pdf.save(blank ? "superiqfoam-stock-calculation-sheet.pdf" : "superiqfoam-current-stock.pdf");
      toast.success(blank ? "Stock calculation sheet downloaded" : "Current stock PDF downloaded");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not download the stock PDF");
    } finally {
      setDownloadingRangeReport(false);
    }
  };

  const openDailyCountSheet = async (reportDate = today()) => {
    if (busy || updatingRightStock) return;
    setUpdatingRightStock(true);
    setLoadingDailyCount(true);
    try {
      const report = await api.getUncached("/stock/daily-reconciliation", { report_date: reportDate });
      setDailyCountCategory("");
      setDailyCountSheet({
        ...report,
        rows: report.rows.map((row) => ({
          ...row,
          made_today_input: row.daily_entry_quantity == null
            ? ""
            : String(row.daily_entry_quantity),
        })),
      });
    } catch (error) {
      toast.error(`Could not load daily stock entry: ${apiError(error)}`);
    } finally {
      setUpdatingRightStock(false);
      setLoadingDailyCount(false);
    }
  };

  const downloadDailyStockReport = async () => {
    if (downloadingRangeReport || updatingRightStock) return;
    setDownloadingRangeReport(true);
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
      pdf.text("TOTAL PRODUCTION - STOCK RECEIVED + PCS OUT", margin + 5, y + 9);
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
      made_today: row.made_today_input === "" ? null : Number(row.made_today_input),
      quantity: null,
    }));
    if (counts.some((line) =>
      (line.made_today !== null && (!Number.isInteger(line.made_today) || line.made_today < 0))
      || (line.quantity !== null && (!Number.isFinite(line.quantity) || line.quantity < 0))
    )) {
      toast.error("Enter valid whole, non-negative quantities. Empty fields are ignored.");
      return;
    }
    if (dailyCountSheet.already_submitted
      && !window.confirm("This production date is already submitted. Apply only the quantity differences?")) {
      return;
    }
    const confirmed = window.confirm(
      "Add the entered finished pieces to physical stock for the selected production date?",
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
          made_today_input: row.daily_entry_quantity == null
            ? ""
            : String(row.daily_entry_quantity),
        })),
      });
      toast.success(`Stock Received saved for ${dailyCountSheet.report_date}`);
      load();
    } catch (error) {
      toast.error(`Could not save daily stock entry: ${apiError(error)}`);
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
  const cardProductName = (description) => ({
    SIMPLE: "Simple",
    RIBBON: "Ribbon Pink",
    "STRONG BOY": "Strong Boy",
    UNCOVERED: "Uncovered",
    CANDY: "Candy",
    BLACK: "Ribbon Black",
  })[description];
  const findCardRow = (description, size) => (dailyCountSheet?.rows || []).find((row) =>
    row.product === cardProductName(description)
    && normalizeCardSize(row.size) === normalizeCardSize(size));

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
  const getTotalStockValue = (zone) => canonicalStock.reduce((total, stock) => {
    const price = findSellingPrice(stock, zone);
    if (price?.price == null || !price.confirmed) return total;
    return total + Number(stock.current || 0) * Number(price.price);
  }, 0);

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
      setPcsOutDraft((current) => ({ ...current, quantity: String(record.quantity) }));
      setPcsOutModalOpen(false);
      toast.success(`PCS OUT saved for ${record.production_date} production`);
    } catch (error) {
      toast.error(`Could not save PCS OUT: ${apiError(error)}`);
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
            {addProductAction}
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
            {isSuperIqFoam && (user?.is_primary_owner || user?.is_global_worker) && user?.is_owner && (
              <button
                type="button"
                onClick={() => openDailyCountSheet()}
                disabled={updatingRightStock || busy || list === null}
                className="inline-flex h-11 w-full items-center justify-start gap-2 rounded-lg border border-white/20 bg-white/10 px-3.5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50 disabled:opacity-50"
                aria-haspopup="dialog"
                data-testid="daily-entry-pieces-shortcut"
              >
                <Download size={16} /> {loadingDailyCount ? "Loading..." : "DAILY STOCK ENTRY"}
              </button>
            )}
            {isSuperIqFoam && (
              (user?.is_primary_owner || user?.is_global_worker) && user?.is_owner
              || (
                user?.is_admin
                && !user?.is_worker
                && user?.yassine_uncle_checked_stock_authorized
              )
            ) && (
              <button
                type="button"
                onClick={openCheckedStock}
                disabled={list === null}
                className="sm:col-span-2 inline-flex h-11 w-full items-center justify-start gap-2 rounded-lg border border-emerald-300/30 bg-emerald-400/15 px-3.5 py-2.5 text-left text-sm font-semibold text-emerald-50 transition-colors hover:bg-emerald-400/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200/60 disabled:opacity-50"
                aria-haspopup="dialog"
                data-testid="yassine-uncle-checked-stock-button"
              >
                <Boxes size={16} /> YASSINE UNCLE – CHECKED STOCK UPDATE &amp; HISTORY
              </button>
            )}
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
          <div className="flex items-start justify-between gap-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Stock value</p>
            {priceZonesEnabled && (
              <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" data-testid="stock-value-zone-toggle">
                {[1, 2].map((zone) => (
                  <button
                    key={zone}
                    type="button"
                    onClick={() => setStockValueZone(zone)}
                    aria-pressed={stockValueZone === zone}
                    data-testid={`stock-value-zone-${zone}`}
                    className={`rounded-md px-2 py-1 text-xs font-bold transition-colors ${
                      stockValueZone === zone
                        ? "bg-slate-900 text-white"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    Zone {zone}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="mt-2 text-3xl font-bold tracking-tight text-slate-900" data-testid="stock-value-summary">
            {list === null
              ? "—"
              : fmtMoney(getTotalStockValue(priceZonesEnabled ? stockValueZone : 1))}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {priceZonesEnabled ? `Current zone ${stockValueZone} selling value` : "At current selling prices"}
          </p>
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
        title="DAILY STOCK ENTRY"
        wide="xl"
      >
        {dailyCountSheet && (
          <div className="flex min-h-0 flex-col gap-3">
            <div className="no-print flex flex-wrap items-center justify-between gap-3">
              {dailyCountSheet.already_submitted && (
                <span className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-800">
                  Already submitted - edits apply the difference only
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <div className="relative mx-auto h-[823px] w-[768px] overflow-hidden" data-testid="daily-job-order-card">
                <DailyStockJobOrderArtwork />
                <input
                  type="date"
                  max={today()}
                  value={dailyCountSheet.report_date}
                  onChange={(event) => {
                    if (event.target.value) void openDailyCountSheet(event.target.value);
                  }}
                  className="absolute z-10 border-0 bg-transparent px-1 text-[10px] font-semibold text-slate-800 outline-none focus:ring-1 focus:ring-blue-500"
                  style={{ left: "76.95%", top: "2.79%", width: "19.4%", height: "2.67%" }}
                  aria-label="Production date"
                  data-testid="daily-stock-entry-date"
                />
                {[DAILY_STOCK_ENTRY_LEFT_ROWS, DAILY_STOCK_ENTRY_RIGHT_ROWS].map((rows, tableIndex) =>
                  rows.map(([number, size, description], rowIndex) => {
                    const cardRow = number ? findCardRow(description, size) : null;
                    if (!number || !cardRow) return null;
                    const rowPitch = 668 / rows.length;
                    return (
                      <input
                        key={`${tableIndex}-${number}`}
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={cardRow.made_today_input}
                        onChange={(event) => setDailyCountSheet((current) => ({
                          ...current,
                          rows: current.rows.map((item) => item.key === cardRow.key
                            ? { ...item, made_today_input: event.target.value.replace(/\D/g, "") }
                            : item),
                        }))}
                        className="absolute z-10 border-0 bg-transparent px-1 text-right text-[11px] font-semibold leading-none text-slate-900 outline-none focus:bg-white/80 focus:ring-1 focus:ring-inset focus:ring-primary"
                        style={{
                          left: `${(tableIndex === 0 ? 327 : 681) / 768 * 100}%`,
                          top: `${(85 + rowIndex * rowPitch + 1) / 823 * 100}%`,
                          width: `${48 / 768 * 100}%`,
                          height: `${(rowPitch - 2) / 823 * 100}%`,
                        }}
                        aria-label={`${description} ${size} quantity`}
                        data-testid={`daily-card-qty-${number}`}
                      />
                    );
                  })
                )}
              </div>
            </div>

            <div className="no-print flex shrink-0 justify-end gap-2 border-t border-border/70 pt-3">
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
                variant="success"
                className="!bg-emerald-600 !text-white hover:!bg-emerald-700"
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
        open={checkedStockModalOpen}
        onClose={() => {
          if (!checkedStockSaving) setCheckedStockModalOpen(false);
        }}
        title="YASSINE UNCLE – CHECKED STOCK UPDATE & HISTORY"
        wide="xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
            {[
              ["update", "Checked update"],
              ["history", "STOCK UPDATE HISTORY"],
              ...((user?.is_primary_owner || user?.is_global_worker) && user?.is_owner ? [["access", "Administrator access"]] : []),
            ].map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCheckedStockTabAndLoad(tab)}
                className={`rounded-md px-3 py-2 text-sm font-semibold transition-colors ${
                  checkedStockTab === tab
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {checkedStockTab === "update" && (
            checkedStockReview ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  Review the physically verified quantities before confirmation. Unlisted product and size combinations will remain unchanged.
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Product</th>
                        <th className="px-3 py-2">Size</th>
                        <th className="px-3 py-2 text-right">Previous quantity</th>
                        <th className="px-3 py-2 text-right">Verified quantity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {checkedStockLines.filter((line) => line.verified_quantity !== "").map((line) => {
                        const preview = checkedStockLinePreview(line);
                        return (
                          <tr key={line.id} className="border-t border-slate-100">
                            <td className="px-3 py-2 font-semibold text-slate-800">{line.product}</td>
                            <td className="px-3 py-2">{line.size}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{preview ? Number(preview.current || 0).toLocaleString() : "—"}</td>
                            <td className="px-3 py-2 text-right font-bold tabular-nums">{Number(line.verified_quantity).toLocaleString()}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex justify-end gap-2">
                  <Btn type="button" variant="outline" disabled={checkedStockSaving} onClick={() => setCheckedStockReview(false)}>
                    Back to edit
                  </Btn>
                  <Btn type="button" variant="success" disabled={checkedStockSaving} onClick={submitCheckedStockUpdate} data-testid="confirm-yassine-uncle-stock-update">
                    {checkedStockSaving ? "Updating..." : "CONFIRM STOCK UPDATE"}
                  </Btn>
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-col gap-3">
                <p className="text-sm leading-5 text-slate-600">
                  Enter the physically verified quantities in the job order card. Leave unchecked items blank; 0 sets that stock quantity to zero.
                </p>
                <div className="overflow-x-auto">
                  <div className="relative mx-auto h-[823px] w-[768px] overflow-hidden" data-testid="checked-stock-job-order-card">
                    <DailyStockJobOrderArtwork />
                    <input
                      type="date"
                      value={today()}
                      disabled
                      className="absolute z-10 border-0 bg-transparent px-1 text-[10px] font-semibold text-slate-800 outline-none"
                      style={{ left: "76.95%", top: "2.79%", width: "19.4%", height: "2.67%" }}
                      aria-label="Checked stock date"
                    />
                    {DAILY_STOCK_CARD_TABLES.map(({ rows }, tableIndex) =>
                      rows.map(([number, size, description], rowIndex) => {
                        const line = number ? checkedStockCardLine(description, size) : null;
                        if (!line) return null;
                        const rowPitch = 668 / rows.length;
                        return (
                          <input
                            key={`${tableIndex}-${number}`}
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={line.verified_quantity}
                            onChange={(event) => updateCheckedStockLine(
                              line.id,
                              "verified_quantity",
                              event.target.value.replace(/\D/g, ""),
                            )}
                            className="absolute z-10 border-0 bg-transparent px-1 text-right text-[11px] font-semibold leading-none text-slate-900 outline-none focus:bg-white/80 focus:ring-1 focus:ring-inset focus:ring-primary"
                            style={{
                              left: `${(tableIndex === 0 ? 327 : 681) / 768 * 100}%`,
                              top: `${(85 + rowIndex * rowPitch + 1) / 823 * 100}%`,
                              width: `${48 / 768 * 100}%`,
                              height: `${(rowPitch - 2) / 823 * 100}%`,
                            }}
                            aria-label={`${description} ${size} verified quantity`}
                            data-testid={`checked-card-qty-${number}`}
                          />
                        );
                      })
                    )}
                  </div>
                </div>
                <div className="flex justify-end border-t border-border/70 pt-3">
                  <Btn
                    type="button"
                    variant="success"
                    disabled={!checkedStockLines.some((line) => line.verified_quantity !== "")}
                    onClick={() => setCheckedStockReview(true)}
                    data-testid="review-yassine-uncle-stock-update"
                  >
                    Review update
                  </Btn>
                </div>
              </div>
            )
          )}

          {checkedStockTab === "history" && (
            <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
              <div className="space-y-3">
                <Input
                  label="Search / select date"
                  type="date"
                  value={checkedStockHistoryDate}
                  onChange={(event) => {
                    setCheckedStockHistoryDate(event.target.value);
                    void loadCheckedStockHistory(event.target.value);
                  }}
                />
                {checkedStockHistoryLoading ? (
                  <p className="text-sm text-slate-500">Loading history...</p>
                ) : checkedStockHistory.length === 0 ? (
                  <Empty title="No stock update reports" />
                ) : (
                  <div className="space-y-2">
                    {checkedStockHistory.map((report) => (
                      <button
                        key={report.id}
                        type="button"
                        onClick={async () => {
                          try {
                            setCheckedStockSelectedReport(await api.get(`/stock/yassine-uncle/history/${report.id}`));
                          } catch (error) {
                            toast.error(`Could not open report: ${apiError(error)}`);
                          }
                        }}
                        className={`w-full rounded-lg border p-3 text-left transition-colors ${
                          checkedStockSelectedReport?.id === report.id
                            ? "border-primary/40 bg-primary/5"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <span className="block text-sm font-bold text-slate-800">{fmtDateTime(report.checked_at)}</span>
                        <span className="mt-1 block text-xs text-slate-500">{report.items?.length || 0} items checked</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="min-w-0">
                {!checkedStockSelectedReport ? (
                  <Empty title="Select a report" />
                ) : (
                  <div className="space-y-4">
                    <div className="flex justify-end gap-2">
                      <Btn
                        type="button"
                        variant="danger"
                        disabled={checkedStockDeleting}
                        onClick={deleteCheckedStockReport}
                        data-testid="delete-yassine-uncle-stock-report"
                      >
                        <Trash2 size={15} /> {checkedStockDeleting ? "Deleting..." : "Delete report"}
                      </Btn>
                      <Btn
                        type="button"
                        variant="outline"
                        onClick={() => downloadCheckedStockReportPdf(checkedStockSelectedReport)}
                        data-testid="download-yassine-uncle-stock-pdf"
                      >
                        <Download size={15} /> Download PDF
                      </Btn>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
                      <div className="grid gap-2 sm:grid-cols-2">
                        <p><span className="text-slate-500">Date and time:</span> <strong>{fmtDateTime(checkedStockSelectedReport.checked_at)}</strong></p>
                        <p><span className="text-slate-500">Verifier:</span> <strong>{checkedStockSelectedReport.verifier_name}</strong></p>
                        <p><span className="text-slate-500">ERP user:</span> <strong>{checkedStockSelectedReport.submitted_by_name}</strong></p>
                        <p><span className="text-slate-500">Company:</span> <strong>{checkedStockSelectedReport.company_name}</strong></p>
                      </div>
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-sm">
                        <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                          <tr>
                            <th className="px-3 py-2">Product</th>
                            <th className="px-3 py-2">Size</th>
                            <th className="px-3 py-2 text-right">Previous quantity</th>
                            <th className="px-3 py-2 text-right">Verified quantity</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(checkedStockSelectedReport.items || []).map((item, index) => (
                            <tr key={`${item.product}-${item.size}-${index}`} className="border-t border-slate-100">
                              <td className="px-3 py-2 font-semibold">{item.product}</td>
                              <td className="px-3 py-2">{item.size}</td>
                              <td className="px-3 py-2 text-right tabular-nums">{Number(item.previous_quantity || 0).toLocaleString()}</td>
                              <td className="px-3 py-2 text-right font-bold tabular-nums">{Number(item.verified_quantity || 0).toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div>
                      <h4 className="mb-2 text-sm font-bold text-slate-800">Resulting stock after this control</h4>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {(checkedStockSelectedReport.resulting_stock || []).map((item, index) => (
                          <div key={`${item.product}-${item.size}-${index}`} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                            <span className="font-semibold text-slate-800">{item.product} · {item.size}</span>
                            <span className="float-right font-bold tabular-nums">{Number(item.quantity || 0).toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {checkedStockTab === "access" && (user?.is_primary_owner || user?.is_global_worker) && user?.is_owner && (
            <div className="space-y-3">
              <p className="text-sm text-slate-600">
                Only the Global Owner can grant or revoke administrator access to Yassine Uncle checked stock updates.
              </p>
              {checkedStockAccessLoading ? (
                <p className="text-sm text-slate-500">Loading administrators...</p>
              ) : checkedStockAdmins.length === 0 ? (
                <Empty title="No SuperIQFoam administrators found" />
              ) : (
                checkedStockAdmins.map((admin) => (
                  <div key={admin.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
                    <span className="text-sm font-semibold text-slate-800">{admin.name}</span>
                    <Btn
                      type="button"
                      variant={admin.authorized ? "danger" : "success"}
                      disabled={checkedStockAccessLoading}
                      onClick={async () => {
                        setCheckedStockAccessLoading(true);
                        try {
                          await api.put(`/stock/yassine-uncle/access/${admin.id}`, { authorized: !admin.authorized });
                          await loadCheckedStockAccess();
                          toast.success(admin.authorized ? "Authorization revoked" : "Authorization granted");
                        } catch (error) {
                          toast.error(`Could not update authorization: ${apiError(error)}`);
                        } finally {
                          setCheckedStockAccessLoading(false);
                        }
                      }}
                    >
                      {admin.authorized ? "Revoke access" : "Grant access"}
                    </Btn>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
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

      {canViewStockCosts && <Card className="overflow-hidden" data-testid="stock-size-cost-defaults">
        <div className="border-b border-border p-4">
          <h2 className="font-semibold text-slate-800">Predefined product costs</h2>
          <p className="mt-1 text-xs text-slate-500">Applied to every stock product with the matching size; the Total is used as its unit cost.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border bg-slate-50 text-left text-xs text-slate-500">
              <th className="px-4 py-3">Size</th>
              <th className="px-4 py-3 text-right">Fabric (R)</th>
              <th className="px-4 py-3 text-right">Other materials (R)</th>
              <th className="px-4 py-3 text-right">Total (R)</th>
            </tr></thead>
            <tbody>{STOCK_SIZE_COST_DEFAULTS.map((item) => (
              <tr key={item.size} className="border-b border-border/60 last:border-0" data-testid={`stock-size-cost-${item.size.replace(/\D/g, "")}`}>
                <td className="px-4 py-3 font-medium">{item.size}</td>
                <td className="px-4 py-3 text-right font-mono">{item.fabric.toFixed(2)}</td>
                <td className="px-4 py-3 text-right font-mono">{item.otherMaterials.toFixed(2)}</td>
                <td className="px-4 py-3 text-right font-mono font-semibold">{item.total.toFixed(2)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>}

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
                  <td className="px-4 py-3 font-mono text-xs font-bold text-black">{s.size}</td>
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
