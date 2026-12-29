import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, Banknote,
  ArrowLeft, BarChart3, Boxes, Building2, CalendarDays, ChartNoAxesCombined, ChevronDown, FileSpreadsheet,
  CircleCheck, ClipboardList, Download, HandCoins, Landmark,
  Menu, Package, PackageCheck, Receipt, RefreshCw, Settings, ShieldCheck, Upload,
  TrendingUp, Users, WalletCards, X,
} from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { fmtDate, fmtMoney, today } from "@/lib/format";
import {
  conventionalOperatingProfit, ownerDefinedMargin, ownerDefinedProfit,
  ownerDefinedProfitWithoutStock,
  percentChange, periodReportParams, recentMonthKeys,
} from "@/lib/financialIntelligence.mjs";
import "./FinancialIntelligence.css";

const NAV_ITEMS = [
  ["dashboard", "Dashboard", ChartNoAxesCombined],
  ["stock", "Stock Valuation", Boxes],
  ["sales", "Sales", Banknote],
  ["outstanding", "Outstanding Balances", WalletCards],
  ["payments", "Payments Received", HandCoins],
  ["grv", "GRV Register", PackageCheck],
  ["expenses", "Expenses", Receipt],
  ["salaries", "Salaries", Users],
  ["profit", "Profit Analysis", BarChart3],
  ["monthly", "Monthly Reports", CalendarDays],
  ["audit", "Audit & Reconciliation", ShieldCheck],
  ["excel-import", "Excel Import", FileSpreadsheet],
  ["settings", "Settings", Settings],
];

const PALETTE = {
  stock: "#148fff",
  sales: "#1edc86",
  outstanding: "#ffa621",
  payments: "#a046f4",
  expenses: "#f33356",
  salaries: "#13c6db",
  profit: "#28df7e",
};

const amountIsAvailable = (value) => value !== null
  && value !== undefined
  && value !== ""
  && Number.isFinite(Number(value));

const displayMoney = (value) => amountIsAvailable(value) ? fmtMoney(value) : "Unavailable";
const dateText = (value) => value ? fmtDate(String(value).slice(0, 10)) : "Not recorded";

function profitForFormula(summary, formula = summary.profit_formula_key) {
  const inputs = [
    summary.pending_payments,
    summary.payments_received,
    summary.total_invoices,
    summary.expenses,
    summary.grv,
    summary.salaries,
  ];
  return formula === "zuny"
    ? ownerDefinedProfitWithoutStock(...inputs)
    : ownerDefinedProfit(inputs[0], inputs[1], summary.stock_value_zone2, ...inputs.slice(2));
}

function companyName(profiles, companyId) {
  return profiles.find((profile) => profile.id === companyId)?.name || companyId || "Company";
}

function formatMonth(value) {
  const [year, month] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 15)).toLocaleDateString("en-ZA", {
    month: "short",
    timeZone: "UTC",
  });
}

function TrendLabel({ current, previous, inverse = false }) {
  const change = percentChange(current, previous);
  if (change === null) return <small className="fi-metric-trend is-neutral">No comparison</small>;
  const positive = inverse ? change <= 0 : change >= 0;
  const Icon = change >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <small className={`fi-metric-trend ${positive ? "is-positive" : "is-negative"}`}>
      <Icon size={15} /> {change > 0 ? "+" : ""}{change.toFixed(1)}%
    </small>
  );
}

function MetricCard({ label, value, icon: Icon, color, detail, onClick, trend }) {
  return (
    <button
      type="button"
      className="fi-metric-card"
      style={{ "--fi-accent": color }}
      onClick={onClick}
      title={`View ${label} transactions`}
    >
      <span className="fi-metric-heading"><span className="fi-metric-icon"><Icon size={23} /></span><span>{label}</span></span>
      <strong className="fi-metric-value">{displayMoney(value)}</strong>
      <span className="fi-metric-detail">{trend || detail}</span>
    </button>
  );
}

function PanelHeading({ icon: Icon, title, action }) {
  return (
    <div className="fi-panel-heading">
      <span className="fi-panel-icon"><Icon size={19} /></span>
      <h2>{title}</h2>
      {action && <div className="fi-panel-action">{action}</div>}
    </div>
  );
}

function RecordTable({ rows, kind, onSelect }) {
  if (!rows?.length) return <p className="fi-empty">No verified {kind.toLowerCase()} records in this period.</p>;
  return (
    <div className="fi-table-scroll">
      <table className="fi-table">
        <thead><tr><th>Date</th><th>Reference</th><th>Customer / Supplier</th><th>Category</th><th className="is-number">Amount</th></tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id || `${kind}-${index}`} onClick={() => onSelect(row, kind)} tabIndex={0} onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect(row, kind);
              }
            }}>
              <td>{dateText(row.date || row.received_date)}</td>
              <td>{row.number || row.grv_number || row.reference || "—"}</td>
              <td>{row.customer_name || row.supplier || row.supplier_name || row.description || "—"}</td>
              <td>{row.category || kind}</td>
              <td className="is-number">{displayMoney(row.amount ?? row.total_including_vat)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SectionView({ view, report, suppliers, supplierBalance, supplierError, grvError, openRecord, navigate }) {
  const transactions = report?.transactions || {};
  const summary = report?.summary || {};
  const accountingProfit = conventionalOperatingProfit(
    summary.total_invoices,
    summary.cogs,
    summary.expenses,
    summary.salaries,
  );
  if (view === "stock") {
    return (
      <section className="fi-panel fi-detail-panel">
        <PanelHeading icon={Boxes} title="Stock Valuation" />
        <p className="fi-explanation">ERP valuation uses current ledger quantities and the selected company’s active, confirmed selling-price list. Historical stock cost is reconciled separately and is not substituted with selling prices.</p>
        <div className="fi-detail-figures">
          <div><span>Current stock value</span><strong>{displayMoney(report?.summary?.stock_value_zone2)}</strong></div>
          <div><span>Unpriced stock records</span><strong>{report?.summary?.stock_value_zone2_unpriced_count ?? "Unavailable"}</strong></div>
          <div><span>Inventory at cost</span><strong>Not available</strong></div>
          <div><span>Supplier balances</span><strong>{displayMoney(supplierBalance)}</strong></div>
        </div>
        <button type="button" className="fi-secondary-button" onClick={() => navigate("/stock")}><Package size={16} /> Open ERP stock register</button>
        {!!suppliers?.length && <p className="fi-muted">{suppliers.length} suppliers belong to the active company.</p>}
      </section>
    );
  }
  if (view === "outstanding") {
    return (
      <section className="fi-panel fi-detail-panel">
        <PanelHeading icon={WalletCards} title="Outstanding Balances" />
        <p className="fi-explanation">Invoice balances are reconstructed as of {dateText(report?.end)}. This is the ERP’s receivables balance; it may overlap with invoiced sales by design in the owner-defined profit formula.</p>
        <p className="fi-detail-total">{displayMoney(report?.summary?.pending_payments)}</p>
        <RecordTable rows={transactions.pending_payments} kind="Outstanding balance" onSelect={openRecord} />
      </section>
    );
  }
  if (view === "profit") {
    return (
      <section className="fi-panel fi-detail-panel">
        <PanelHeading icon={ChartNoAxesCombined} title="Profit Analysis" />
        <p className="fi-explanation">{summary.profit_formula_label} is intentionally separate from conventional accounting profit. It does not add or subtract COGS.</p>
        <div className="fi-detail-figures">
          <div><span>OWNER PROFIT</span><strong>{displayMoney(report?.summary?.actual_profit)}</strong></div>
          <div><span>OWNER PROFIT Margin</span><strong>{amountIsAvailable(report?.summary?.owner_profit_margin) ? `${Number(report.summary.owner_profit_margin).toFixed(1)}%` : "Unavailable"}</strong></div>
          <div><span>Verified COGS</span><strong>{displayMoney(report?.summary?.cogs)}</strong></div>
          <div><span>Conventional Operating Profit</span><strong>{displayMoney(accountingProfit)}</strong></div>
          <div><span>Inventory at cost</span><strong>Not available</strong></div>
          <div><span>GRV Purchases</span><strong>{displayMoney(report?.summary?.grv)}</strong></div>
          <div><span>Operating Expenses</span><strong>{displayMoney(report?.summary?.expenses)}</strong></div>
          <div><span>Historical COGS unavailable</span><strong>{report?.summary?.historical_cost_unavailable_count ?? "Unavailable"}</strong></div>
        </div>
        <div className="fi-formula">{summary.profit_formula}</div>
        <p className="fi-explanation">Conventional Operating Profit remains separate and is informational only. It is not used in the exact OWNER PROFIT formula.</p>
      </section>
    );
  }
  if (view === "monthly") {
    const previous = report?.previous_period?.summary || {};
    return (
      <section className="fi-panel fi-detail-panel">
        <PanelHeading icon={CalendarDays} title="Monthly Reports" />
        <MonthlyTable current={report?.summary} previous={previous} />
      </section>
    );
  }
  if (view === "audit") {
    return (
      <section className="fi-panel fi-detail-panel">
        <PanelHeading icon={ShieldCheck} title="Audit & Reconciliation" />
        <VerificationPanel report={report} supplierError={supplierError || !suppliers} grvError={grvError} />
      </section>
    );
  }
  const kindByView = {
    sales: ["Sales", transactions.invoices],
    payments: ["Payments", transactions.payments],
    expenses: ["Expenses", [...(transactions.expenses || []), ...(transactions.buyings || []), ...(transactions.grvs || [])]],
    salaries: ["Salaries", transactions.salaries],
  };
  const [kind, rows] = kindByView[view] || ["Transactions", []];
  return (
    <section className="fi-panel fi-detail-panel">
      <PanelHeading
        icon={view === "payments" ? HandCoins : view === "salaries" ? Landmark : view === "expenses" ? Receipt : Banknote}
        title={kind}
      />
      <RecordTable rows={rows} kind={kind} onSelect={openRecord} />
    </section>
  );
}

function ImportPreviewPanel({ preview, error, importing, fileInputRef, onFileChange }) {
  return (
    <section className="fi-panel fi-detail-panel">
      <PanelHeading icon={Settings} title="Excel Import Preview" />
      <p className="fi-explanation">
        Select a Financial Intelligence workbook to validate its structure and preview its contents.
        This is read-only: it never changes ERP records. The workbook must use this module’s exported
        Summary, Transactions, Reconciliation, and Supplier Balances sheets.
      </p>
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="fi-import-input"
        onChange={onFileChange}
        aria-label="Choose financial workbook"
      />
      <button type="button" className="fi-secondary-button" disabled={importing} onClick={() => fileInputRef.current?.click()}>
        <Upload size={16} /> {importing ? "Validating workbook…" : "Choose workbook"}
      </button>
      {error && <p className="fi-error" role="alert">{error}</p>}
      {preview && (
        <div className="fi-import-preview">
          <div className="fi-import-summary">
            <strong>{preview.company_name || preview.company_id}</strong>
            <span>{preview.period_start} — {preview.period_end}</span>
            <span>Preview only · No ERP data changed</span>
          </div>
          {preview.sheets.map((sheet) => (
            <section className="fi-import-sheet" key={sheet.name}>
              <h3>{sheet.name}<small>{sheet.rows_previewed} rows previewed{sheet.truncated ? " · more rows omitted" : ""}</small></h3>
              <div className="fi-table-scroll">
                <table className="fi-table">
                  <thead><tr>{sheet.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
                  <tbody>
                    {sheet.preview_rows.map((row, rowIndex) => (
                      <tr key={`${sheet.name}-${rowIndex}`}>
                        {sheet.columns.map((column, columnIndex) => (
                          <td key={`${column}-${columnIndex}`}>{row[columnIndex] === null || row[columnIndex] === undefined ? "—" : String(row[columnIndex])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

function MonthlyTable({ current, previous }) {
  const rows = [
    ["Sales", "total_invoices"],
    ["Payments", "payments_received"],
    ["Outstanding", "pending_payments"],
    ["Stock Value", "stock_value_zone2"],
    ["Expenses", "expenses"],
    ["GRV", "grv"],
    ["Salaries", "salaries"],
    ["OWNER PROFIT", "owner_profit"],
  ];
  return (
    <div className="fi-table-scroll">
      <table className="fi-table fi-comparison-table">
        <thead><tr><th>Figure</th><th>This Period</th><th>Previous Period</th><th>Change</th></tr></thead>
        <tbody>{rows.map(([label, key]) => {
          const change = percentChange(current?.[key], previous?.[key]);
          return (
            <tr key={key}>
              <td>{label}</td><td className="is-number">{displayMoney(current?.[key])}</td>
              <td className="is-number">{displayMoney(previous?.[key])}</td>
              <td className={`is-number ${change === null ? "" : (key === "total_expenses" || key === "salaries" ? change <= 0 : change >= 0) ? "fi-positive" : "fi-negative"}`}>
                {change === null ? "—" : `${change > 0 ? "+" : ""}${change.toFixed(1)}%`}
              </td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

function VerificationPanel({ report, supplierError, grvError }) {
  const summary = report?.summary || {};
  const expected = profitForFormula(summary);
  const profitMatches = amountIsAvailable(expected)
    && amountIsAvailable(summary.actual_profit)
    && Math.abs(expected - Number(summary.actual_profit)) <= 0.02;
  const accountingProfit = conventionalOperatingProfit(
    summary.total_invoices,
    summary.cogs,
    summary.expenses,
    summary.salaries,
  );
  const expectedMargin = ownerDefinedMargin(expected, summary.total_invoices);
  const marginMatches = amountIsAvailable(expectedMargin)
    && amountIsAvailable(summary.owner_profit_margin)
    && Math.abs(expectedMargin - Number(summary.owner_profit_margin)) <= 0.02;
  const grvPaymentLedgerTracked = Array.isArray(report?.transactions?.grv_payments);
  const checks = [
    ["Company-scoped ERP report", Boolean(report?.company_id)],
    ["Invoice history", summary.sales_status === "available"],
    ["Outstanding balance history", summary.historical_outstanding_status === "available"],
    ["Formula-required valuation", summary.profit_formula_key === "zuny" || summary.stock_value_zone2_status === "available"],
    ["Owner-defined profit and margin", profitMatches && marginMatches],
    ["Conventional operating profit", amountIsAvailable(accountingProfit)],
    ["Confirmed GRV totals", Number(summary.grv_manual_review_count || 0) === 0 && Number(summary.linked_grv_manual_review_count || 0) === 0],
    ["Historical COGS", amountIsAvailable(summary.cogs)],
    ["Inventory cost-basis valuation", false],
    ["Supplier balances", !supplierError],
    ["Recent GRV register", !grvError],
    ["GRV supplier-payment ledger", grvPaymentLedgerTracked],
  ];
  const passed = checks.filter(([, result]) => result).length;
  return (
    <div className="fi-verification-list">
      <p className={`fi-verification-summary ${passed === checks.length ? "is-complete" : "is-incomplete"}`}>
        {passed === checks.length ? <CircleCheck size={18} /> : <AlertTriangle size={18} />}
        {passed === checks.length ? "Financial data verified — all checks passed" : `${passed} of ${checks.length} reconciliation checks passed`}
      </p>
      {checks.map(([label, result]) => (
        <div className="fi-verification-row" key={label}>
          {result ? <CircleCheck size={15} className="fi-positive" /> : <AlertTriangle size={15} className="fi-warning" />}
          <span>{label}</span><strong>{result ? "Verified" : "Review required"}</strong>
        </div>
      ))}
      <p className="fi-explanation">GRV payments are not stored as a separate ERP ledger. Supplier balance adjustments are not treated as payment records.</p>
    </div>
  );
}

function RecordDrawer({ selected, onClose }) {
  if (!selected) return null;
  const { record, kind } = selected;
  const fields = [
    ["Date", record.date || record.received_date],
    ["Reference", record.number || record.grv_number || record.reference],
    ["Customer", record.customer_name],
    ["Supplier", record.supplier || record.supplier_name],
    ["Category", record.category],
    ["Amount", amountIsAvailable(record.amount) ? displayMoney(record.amount) : null],
    ["Status", record.status],
    ["Payment method", record.method],
    ["Notes", record.notes],
  ].filter(([, value]) => value !== null && value !== undefined && value !== "");
  return (
    <div className="fi-drawer-backdrop" onClick={onClose}>
      <section className="fi-record-drawer" role="dialog" aria-modal="true" aria-label={`${kind} details`} onClick={(event) => event.stopPropagation()}>
        <header><div><small>Financial transaction</small><h2>{kind} details</h2></div><button type="button" onClick={onClose} aria-label="Close details"><X size={18} /></button></header>
        <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{label === "Date" ? dateText(value) : value}</dd></div>)}</dl>
        {record.manual_review_required && <p className="fi-warning-copy">This record needs manual review and is excluded from verified monetary totals.</p>}
      </section>
    </div>
  );
}

export default function FinancialIntelligence({
  companyId,
  companyProfiles = [],
  onCompanyChange,
  switchingCompany = false,
}) {
  const navigate = useNavigate();
  const [view, setView] = useState("dashboard");
  const [period, setPeriod] = useState("this-month");
  const [profitFormula, setProfitFormula] = useState("papa");
  const [customStart, setCustomStart] = useState(`${today().slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(today());
  const [report, setReport] = useState(null);
  const [suppliers, setSuppliers] = useState(null);
  const [grvSummary, setGrvSummary] = useState(null);
  const [reportError, setReportError] = useState("");
  const [supplierError, setSupplierError] = useState("");
  const [grvError, setGrvError] = useState("");
  const [loading, setLoading] = useState(true);
  const [trend, setTrend] = useState([]);
  const [trendLoading, setTrendLoading] = useState(false);
  const [trendError, setTrendError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [importError, setImportError] = useState("");
  const [importing, setImporting] = useState(false);
  const importFileInput = useRef(null);
  const trendCache = useRef(new Map());

  const reportParams = useMemo(
    () => periodReportParams(period, customStart, customEnd, today()),
    [period, customStart, customEnd],
  );
  const invalidRange = reportParams.period === "custom"
    && (!reportParams.start_date || !reportParams.end_date || reportParams.start_date > reportParams.end_date);
  const reportKey = `${companyId}|${JSON.stringify(reportParams)}|${profitFormula}|${refreshKey}`;

  const refresh = useCallback(() => {
    trendCache.current.clear();
    setRefreshKey((current) => current + 1);
  }, []);

  useEffect(() => {
    if (invalidRange) {
      setLoading(false);
      setReportError("Choose a valid date range with the start date on or before the end date.");
      return undefined;
    }
    let active = true;
    setLoading(true);
    setReport(null);
    setSuppliers(null);
    setGrvSummary(null);
    setReportError("");
    setSupplierError("");
    setGrvError("");
    const query = {
      ...reportParams,
      mode: "full_production_cost",
      company_id: companyId,
      profit_formula: profitFormula,
    };
    const load = async () => {
      const [reportResult, supplierResult, grvResult] = await Promise.allSettled([
        api.getUncached("/reports/financial", query),
        api.getUncached("/suppliers"),
        api.getUncached("/grvs/dashboard"),
      ]);
      if (!active) return;
      if (reportResult.status === "fulfilled") setReport(reportResult.value);
      else setReportError(apiError(reportResult.reason));
      if (supplierResult.status === "fulfilled" && Array.isArray(supplierResult.value)) setSuppliers(supplierResult.value);
      else setSupplierError(supplierResult.status === "rejected" ? apiError(supplierResult.reason) : "Supplier records are unavailable.");
      if (grvResult.status === "fulfilled") setGrvSummary(grvResult.value);
      else setGrvError(apiError(grvResult.reason));
      setLoading(false);
    };
    void load();
    return () => { active = false; };
  }, [companyId, reportKey, invalidRange, reportParams, profitFormula]);

  const reportEnd = report?.end || (reportParams.period === "custom" ? reportParams.end_date : today());
  const trendMonths = useMemo(() => recentMonthKeys(reportEnd, 5), [reportEnd]);
  useEffect(() => {
    if (!report || !trendMonths.length) return undefined;
    let active = true;
    setTrendLoading(true);
    setTrendError("");
    const currentMonthReport = report.period === "monthly" && report.value === trendMonths.at(-1);
    const requests = trendMonths.map((month) => {
      const key = `${companyId}:${month}:${profitFormula}`;
      if (currentMonthReport && month === trendMonths.at(-1)) return Promise.resolve(report);
      if (trendCache.current.has(key)) return trendCache.current.get(key);
      const pending = api.getUncached("/reports/financial", {
        period: "monthly",
        value: month,
        mode: "full_production_cost",
        company_id: companyId,
        profit_formula: profitFormula,
      }).then((result) => {
        trendCache.current.set(key, Promise.resolve(result));
        return result;
      });
      trendCache.current.set(key, pending);
      return pending;
    });
    Promise.allSettled(requests).then((results) => {
      if (!active) return;
      const valid = results.flatMap((result, index) => (
        result.status === "fulfilled"
          ? [{
            month: trendMonths[index],
            sales: result.value.summary?.total_invoices,
            profit: result.value.summary?.owner_profit ?? result.value.summary?.actual_profit,
            grv: result.value.summary?.grv,
          }]
          : []
      ));
      setTrend(valid);
      if (valid.length !== results.length) {
        setTrendError("Some monthly trend data could not be loaded.");
        trendMonths.forEach((month) => trendCache.current.delete(`${companyId}:${month}:${profitFormula}`));
      }
      setTrendLoading(false);
    });
    return () => { active = false; };
  }, [companyId, report, trendMonths, refreshKey, profitFormula]);

  const summary = report?.summary || {};
  const previous = report?.previous_period?.summary || {};
  const transactions = report?.transactions || {};
  const supplierBalance = useMemo(() => {
    if (!suppliers) return null;
    return suppliers.reduce((total, supplier) => total + Number(supplier.balance || 0), 0);
  }, [suppliers]);
  const computedProfit = profitForFormula(summary, profitFormula);
  const computedMargin = ownerDefinedMargin(computedProfit, summary.total_invoices);
  const company = companyName(companyProfiles, companyId);
  const lastGrv = grvSummary?.recent_grvs?.[0];
  const paymentRows = transactions.payments || [];
  const lastPayment = [...paymentRows].sort((left, right) => String(right.date || "").localeCompare(String(left.date || "")))[0];
  const supplierCount = suppliers?.length;
  const verificationPassed = Boolean(
    report
    && summary.sales_status === "available"
    && summary.historical_outstanding_status === "available"
    && (profitFormula === "zuny" || summary.stock_value_zone2_status === "available")
    && amountIsAvailable(summary.actual_profit)
    && amountIsAvailable(computedProfit)
    && Math.abs(Number(summary.actual_profit) - computedProfit) <= 0.02
    && Number(summary.grv_manual_review_count || 0) === 0
    && Number(summary.linked_grv_manual_review_count || 0) === 0
    && amountIsAvailable(summary.cogs)
    && amountIsAvailable(computedMargin)
    && amountIsAvailable(summary.owner_profit_margin)
    && Math.abs(computedMargin - Number(summary.owner_profit_margin)) <= 0.02
    && amountIsAvailable(supplierBalance)
    && !supplierError
    && !grvError
    && Array.isArray(transactions.grv_payments),
  );
  const openRecord = (record, kind) => setSelectedRecord({ record, kind });
  const selectNavigation = (id) => {
    setMobileNavOpen(false);
    if (id === "grv") {
      navigate("/grv");
      return;
    }
    if (id === "settings") {
      navigate("/settings");
      return;
    }
    if (id === "excel-import") {
      setView(id);
      return;
    }
    setView(id);
  };
  const exportCurrentReport = async () => {
    if (!report) {
      toast.error("Financial data is not available to export.");
      return;
    }
    const params = new URLSearchParams({
      ...reportParams,
      mode: "full_production_cost",
      company_id: companyId || "",
      profit_formula: profitFormula,
    });
    try {
      const workbook = await api.getBlob(`/reports/financial/export.xlsx?${params.toString()}`);
      const href = URL.createObjectURL(workbook);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = `NEXUS-Financial-Intelligence-${companyId}-${report.start}-${report.end}.xlsx`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (error) {
      toast.error(`Could not export the financial workbook: ${apiError(error)}`);
    }
  };
  const previewImportFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImportPreview(null);
    setImportError("");
    if (file.size > 10 * 1024 * 1024) {
      setImportError("Workbook exceeds the 10 MB preview limit.");
      return;
    }
    setImporting(true);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const result = await api.postUncached(
        "/reports/financial/import-preview",
        formData,
        { params: { company_id: companyId } },
      );
      setImportPreview(result);
    } catch (error) {
      setImportError(apiError(error));
    } finally {
      setImporting(false);
    }
  };
  const trendData = trend.map((item) => ({ ...item, label: formatMonth(item.month) }));
  const distribution = [
    { name: "Expenses", value: amountIsAvailable(summary.total_expenses) ? Math.max(0, Number(summary.total_expenses)) : 0, color: PALETTE.expenses },
    { name: "Owner Profit", value: amountIsAvailable(summary.actual_profit) ? Math.max(0, Number(summary.actual_profit)) : 0, color: PALETTE.profit },
  ].filter((item) => item.value > 0);

  const renderDashboard = () => (
    <>
      <section className="fi-kpi-grid" aria-label="Financial key performance indicators">
        <MetricCard label="Stock Value" value={summary.stock_value_zone2} icon={Boxes} color={PALETTE.stock} detail="At current confirmed selling prices" onClick={() => setView("stock")} />
        <MetricCard label="Total Sales" value={summary.total_invoices} icon={Banknote} color={PALETTE.sales} trend={<TrendLabel current={summary.total_invoices} previous={previous.total_invoices} />} onClick={() => setView("sales")} />
        <MetricCard label="Outstanding Balances" value={summary.pending_payments} icon={WalletCards} color={PALETTE.outstanding} trend={<TrendLabel current={summary.pending_payments} previous={previous.pending_payments} inverse />} onClick={() => setView("outstanding")} />
        <MetricCard label="Payments Received" value={summary.payments_received} icon={HandCoins} color={PALETTE.payments} trend={<TrendLabel current={summary.payments_received} previous={previous.payments_received} />} onClick={() => setView("payments")} />
        <MetricCard label="Total Expenses" value={summary.total_expenses} icon={Receipt} color={PALETTE.expenses} trend={<TrendLabel current={summary.total_expenses} previous={previous.total_expenses} inverse />} onClick={() => setView("expenses")} />
        <MetricCard label="Total GRV Value" value={summary.grv} icon={PackageCheck} color="#a046f4" trend={<TrendLabel current={summary.grv} previous={previous.grv} inverse />} onClick={() => setView("grv")} />
        <MetricCard label="Salaries" value={summary.salaries} icon={Users} color={PALETTE.salaries} trend={<TrendLabel current={summary.salaries} previous={previous.salaries} inverse />} onClick={() => setView("salaries")} />
        <MetricCard label="OWNER PROFIT" value={summary.owner_profit ?? summary.actual_profit} icon={ChartNoAxesCombined} color={PALETTE.profit} trend={<TrendLabel current={summary.owner_profit ?? summary.actual_profit} previous={previous.owner_profit ?? previous.actual_profit} />} onClick={() => setView("profit")} />
      </section>

      <section className="fi-primary-grid">
        <article className="fi-panel fi-profit-panel">
          <PanelHeading icon={Banknote} title="Profit Overview" />
          <div className="fi-profit-headline">
            <div><strong>{displayMoney(summary.owner_profit ?? summary.actual_profit)}</strong><span>OWNER PROFIT</span></div>
            <div><strong>{amountIsAvailable(summary.owner_profit_margin) ? `${Number(summary.owner_profit_margin).toFixed(1)}%` : "Unavailable"}</strong><span>Profit Margin</span></div>
          </div>
          <p className="fi-profit-equation">{summary.profit_formula_label}: Outstanding + Payments{profitFormula === "papa" ? " + Stock" : ""} − Sales − Expenses − GRV − Salaries</p>
          <div className="fi-equation-list">
            <div><i style={{ background: PALETTE.outstanding }} /><span>Outstanding Balances</span><strong>{displayMoney(summary.pending_payments)}</strong></div>
            <div><i style={{ background: PALETTE.payments }} /><span>Payments Received</span><strong>{displayMoney(summary.payments_received)}</strong></div>
            {profitFormula === "papa" && <div><i style={{ background: PALETTE.stock }} /><span>Stock Value</span><strong>{displayMoney(summary.stock_value_zone2)}</strong></div>}
            <div><i style={{ background: PALETTE.sales }} /><span>Less: Sales</span><strong>{displayMoney(summary.total_invoices)}</strong></div>
            <div><i style={{ background: PALETTE.expenses }} /><span>Less: Expenses</span><strong>{displayMoney(summary.expenses)}</strong></div>
            <div><i style={{ background: "#a046f4" }} /><span>Less: GRV</span><strong>{displayMoney(summary.grv)}</strong></div>
            <div><i style={{ background: PALETTE.salaries }} /><span>Less: Salaries</span><strong>{displayMoney(summary.salaries)}</strong></div>
          </div>
          <div className="fi-profit-total"><span>OWNER PROFIT</span><strong>{displayMoney(summary.owner_profit ?? summary.actual_profit)}</strong></div>
          {amountIsAvailable(computedProfit) && amountIsAvailable(summary.actual_profit) && Math.abs(computedProfit - Number(summary.actual_profit)) > 0.02 && <p className="fi-warning-copy">The reported profit does not match the owner-defined formula. Reconciliation is required.</p>}
        </article>

        <article className="fi-panel fi-trend-panel">
          <PanelHeading icon={BarChart3} title="Sales vs Profit Trend" />
          <div className="fi-chart-legend"><span><i className="fi-legend-sales" />Sales</span><span><i className="fi-legend-profit" />OWNER PROFIT</span></div>
          {trendLoading ? <div className="fi-chart-empty">Loading verified monthly figures…</div>
            : trendData.length ? (
              <div className="fi-trend-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trendData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(121,157,203,.15)" vertical={false} />
                    <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: "#c4cee0", fontSize: 11 }} />
                    <YAxis axisLine={false} tickLine={false} width={56} tick={{ fill: "#c4cee0", fontSize: 10 }} tickFormatter={(value) => value >= 1_000_000 ? `R ${(value / 1_000_000).toFixed(1)}M` : value >= 1_000 ? `R ${Math.round(value / 1_000)}k` : `R ${value}`} />
                    <Tooltip contentStyle={{ background: "#07162b", border: "1px solid #164275", borderRadius: 8, color: "#fff" }} formatter={(value) => displayMoney(value)} />
                    <Bar dataKey="sales" name="Sales" fill={PALETTE.stock} radius={[3, 3, 0, 0]} />
                    <Bar dataKey="profit" name="OWNER PROFIT" fill={PALETTE.profit} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : <div className="fi-chart-empty">{trendError || "No verified monthly records are available."}</div>}
          {trendError && trendData.length > 0 && <p className="fi-subtle-warning">{trendError}</p>}
        </article>

        <article className="fi-panel fi-distribution-panel">
          <PanelHeading icon={Activity} title="Financial Distribution" />
          {distribution.length ? (
            <div className="fi-distribution-chart">
              <div className="fi-donut">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={distribution} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="91%" paddingAngle={2} stroke="none">
                      {distribution.map((item) => <Cell key={item.name} fill={item.color} />)}
                    </Pie>
                    <Tooltip formatter={(value) => displayMoney(value)} contentStyle={{ background: "#07162b", border: "1px solid #164275", borderRadius: 8, color: "#fff" }} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="fi-donut-center"><strong>{displayMoney(summary.total_expenses)}</strong><span>Total Expenses</span></div>
              </div>
              <div className="fi-distribution-legend">
                {distribution.map((item) => <div key={item.name}><i style={{ background: item.color }} /><span>{item.name}</span><strong>{displayMoney(item.value)}</strong></div>)}
                <p>Owner profit is shown separately from expenses; salary and GRV costs remain included once in Total Expenses.</p>
              </div>
            </div>
          ) : <div className="fi-chart-empty">Distribution is unavailable until verified expenses are loaded.</div>}
        </article>
      </section>

      <section className="fi-lower-grid">
        <article className="fi-panel fi-grv-panel">
          <PanelHeading icon={PackageCheck} title="GRV Summary" />
          <div className="fi-grv-highlight"><strong>{displayMoney(summary.grv)}</strong><span>GRV Value for Period</span></div>
          <div className="fi-grv-highlight is-green"><strong>{displayMoney(trend.at(-1)?.grv)}</strong><span>Monthly GRV Value</span></div>
          <div className="fi-grv-row"><span>Total Suppliers</span><strong>{supplierCount ?? "Unavailable"}</strong></div>
          <div className="fi-grv-row"><span>Supplier Outstanding</span><strong>{displayMoney(supplierBalance)}</strong></div>
          <div className="fi-grv-row"><span>GRV Payments</span><strong className="fi-untracked">Not tracked</strong></div>
          {supplierError && <p className="fi-subtle-warning">{supplierError}</p>}
          {grvError && <p className="fi-subtle-warning">{grvError}</p>}
          <button type="button" className="fi-register-button" onClick={() => navigate("/grv")}>View GRV Register <ArrowUpRight size={15} /></button>
        </article>

        <article className="fi-panel fi-figures-panel">
          <PanelHeading icon={ClipboardList} title="Key Financial Figures" />
          <div className="fi-figure-row"><span>Total Sales</span><strong>{displayMoney(summary.total_invoices)}</strong></div>
          <div className="fi-figure-row"><span>Total Expenses</span><strong>{displayMoney(summary.total_expenses)}</strong></div>
          <div className="fi-figure-row"><span>Total Salaries</span><strong>{displayMoney(summary.salaries)}</strong></div>
          <div className="fi-figure-row is-profit"><span>{summary.profit_formula_label}</span><strong>{displayMoney(summary.owner_profit ?? summary.actual_profit)}</strong></div>
          <div className="fi-figure-row"><span>Profit Margin</span><strong>{amountIsAvailable(summary.owner_profit_margin) ? `${Number(summary.owner_profit_margin).toFixed(1)}%` : "Unavailable"}</strong></div>
          <p className="fi-accounting-note">Verified COGS: {displayMoney(summary.cogs)} · GRV purchases are not deducted a second time as COGS. Cost-basis inventory value: not available.</p>
        </article>

        <article className="fi-panel fi-comparison-panel">
          <PanelHeading icon={TrendingUp} title="Monthly Comparison" />
          <MonthlyTable current={summary} previous={previous} />
        </article>
      </section>
    </>
  );

  return (
    <div className={`fi-shell ${mobileNavOpen ? "is-mobile-nav-open" : ""}`}>
      {mobileNavOpen && <button type="button" className="fi-mobile-scrim" aria-label="Close financial navigation" onClick={() => setMobileNavOpen(false)} />}
      <aside className="fi-sidebar">
        <button type="button" className="fi-brand" onClick={() => setView("dashboard")} aria-label="Return to NEXUS dashboard">
          <span className="fi-brand-symbol"><ChartNoAxesCombined size={34} /></span>
          <span><strong>NEXUS</strong><small>FINANCIAL INTELLIGENCE</small></span>
        </button>
        <nav className="fi-nav" aria-label="NEXUS sections">
          {NAV_ITEMS.map(([id, label, Icon]) => (
            <button type="button" key={id} title={label} aria-current={view === id ? "page" : undefined} className={`fi-nav-link ${view === id ? "is-active" : ""}`} onClick={() => selectNavigation(id)}>
              <Icon size={18} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <label className="fi-company-select">
          <span>Company</span>
          <span className="fi-company-control"><Building2 size={17} /><select aria-label="Company" value={companyId || ""} disabled={switchingCompany} onChange={(event) => onCompanyChange?.(event.target.value)}>
            {companyProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name || profile.id}</option>)}
          </select><ChevronDown size={14} /></span>
        </label>
        <div className={`fi-system-status ${verificationPassed ? "is-online" : "is-review"}`}>
          {verificationPassed ? <CircleCheck size={15} /> : <AlertTriangle size={15} />}
          <span>{verificationPassed ? "System Online" : "Review Required"}<small>Last update: {report?.generated_at ? new Date(report.generated_at).toLocaleString("en-ZA") : "Pending"}</small></span>
        </div>
      </aside>

      <main className="fi-main">
        <header className="fi-header">
          <button type="button" className="fi-mobile-menu" onClick={() => setMobileNavOpen(true)} aria-label="Open NEXUS navigation"><Menu size={21} /></button>
          <span className="fi-page-icon"><ChartNoAxesCombined size={34} /></span>
          <div className="fi-title"><h1>{view === "dashboard" ? "NEXUS" : NAV_ITEMS.find(([id]) => id === view)?.[1] || "NEXUS"}</h1><p>Financial Intelligence <i /> {company} ERP</p></div>
          <div className="fi-filters">
            <label className="fi-filter"><CalendarDays size={17} /><select aria-label="Date range" value={period} onChange={(event) => setPeriod(event.target.value)}>
              <option value="this-month">This Month</option><option value="last-month">Last Month</option><option value="this-year">This Year</option><option value="custom">Custom Range</option>
            </select><ChevronDown size={14} /></label>
            {period === "custom" && <div className="fi-custom-range"><input aria-label="Start date" type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /><span>to</span><input aria-label="End date" type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></div>}
            <label className="fi-filter"><ChartNoAxesCombined size={17} /><select aria-label="Profit formula" data-testid="financial-profit-formula" value={profitFormula} onChange={(event) => setProfitFormula(event.target.value)}>
              <option value="papa">Formula Papa (with stock value)</option>
              <option value="zuny">Formula Zuny (without stock value)</option>
            </select><ChevronDown size={14} /></label>
            <label className="fi-filter fi-company-filter"><Building2 size={17} /><select aria-label="Active company" value={companyId || ""} disabled={switchingCompany} onChange={(event) => onCompanyChange?.(event.target.value)}>
              {companyProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name || profile.id}</option>)}
            </select><ChevronDown size={14} /></label>
          </div>
          <button type="button" className="fi-icon-button" onClick={refresh} disabled={loading || invalidRange} aria-label="Refresh financial data" title="Refresh financial data"><RefreshCw size={17} className={loading ? "is-spinning" : ""} /></button>
          <button type="button" className="fi-export-button" onClick={exportCurrentReport} disabled={!report}><Download size={16} /> <span>Export</span></button>
          <button type="button" className="fi-exit-button" onClick={() => navigate("/")} aria-label="Exit NEXUS and return to ERP" title="Exit NEXUS"><ArrowLeft size={16} /> <span>Exit NEXUS</span></button>
        </header>

        {invalidRange && <p className="fi-error" role="alert">Choose a valid date range with the start date on or before the end date.</p>}
        {reportError && <p className="fi-error" role="alert">{reportError}<button type="button" onClick={refresh}>Retry</button></p>}
        {loading && <div className="fi-loading" role="status">Loading company financial records…</div>}
        {!loading && !reportError && report && (
          <div className={`fi-content ${view === "dashboard" ? "" : "is-detail-view"}`}>
            {view === "dashboard" ? renderDashboard() : (
              view === "excel-import" ? (
                <ImportPreviewPanel
                  preview={importPreview}
                  error={importError}
                  importing={importing}
                  fileInputRef={importFileInput}
                  onFileChange={previewImportFile}
                />
              ) : <SectionView
                view={view}
                report={report}
                suppliers={suppliers}
                supplierBalance={supplierBalance}
                supplierError={Boolean(supplierError)}
                grvError={Boolean(grvError)}
                openRecord={openRecord}
                navigate={navigate}
              />
            )}
            <footer className="fi-verification-footer">
              <span className={verificationPassed ? "is-complete" : "is-incomplete"}>
                {verificationPassed ? <CircleCheck size={21} /> : <AlertTriangle size={21} />}
                <strong>{verificationPassed ? "Financial Data Verified — ERP checks passed" : "Financial Data Requires Reconciliation"}</strong>
              </span>
              <i />
              <span>Last GRV: {lastGrv?.grv_number || dateText(lastGrv?.received_date)}</span>
              <i />
              <span>Last Payment: {dateText(lastPayment?.date)}</span>
              <i />
              <span>Last Update: {report.generated_at ? new Date(report.generated_at).toLocaleString("en-ZA") : "Not recorded"}</span>
            </footer>
          </div>
        )}
        {!loading && !reportError && !report && <div className="fi-loading">No financial report is available.</div>}
      </main>
      <RecordDrawer selected={selectedRecord} onClose={() => setSelectedRecord(null)} />
    </div>
  );
}
