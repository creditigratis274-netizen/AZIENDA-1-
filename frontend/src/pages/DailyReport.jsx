import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CalendarDays, Download, FileSpreadsheet, History, Printer, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { today } from "@/lib/format";
import { createDailyReportPdf, downloadDailyReportPdf } from "@/lib/dailyReportPdf";
import { downloadFinancialReportPdf } from "@/lib/financialReportPdf";
import { downloadPerformanceReportPdf } from "@/lib/performanceReportPdf.mjs";
import { downloadPerformanceReportCsv } from "@/lib/performanceReportCsv.mjs";
import {
  calculateOwnerProfitFormula,
  DEFAULT_OWNER_PROFIT_FORMULA_ID,
} from "@/lib/ownerProfitFormula.mjs";
import { companyDailyReportName, companyProfileName } from "@/lib/company";
import { useAuth } from "@/context/AuthContext";
import { Btn } from "@/components/common";

function formatMoney(value) {
  return `R ${Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPerformanceMoney(value) {
  if (value == null || !Number.isFinite(Number(value))) return "Unavailable";
  return `R ${Number(value).toLocaleString("it-IT", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPerformanceQuantity(value) {
  if (value == null || !Number.isFinite(Number(value))) return "Unavailable";
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function monthStart(value) {
  return `${value.slice(0, 7)}-01`;
}

function performancePreExportChecks(report) {
  const expenses = report.expenses || {};
  const expenseStatus = !expenses.complete || expenses.total == null
    ? "missing"
    : Number(expenses.total) === 0 ? "warning" : "ok";
  const grvValue = report.kpis?.grv_value;
  const grvStatus = grvValue == null
    ? "missing"
    : Number(grvValue) === 0 ? "warning" : "ok";
  const chemicalRows = report.chemicals?.available || [];
  const glueRow = chemicalRows.find((item) => item.name === "GLUE");
  const chemicalStatus = (name) => {
    const row = chemicalRows.find((item) => item.name === name);
    if (!row || row.quantity_kg == null || row.value == null) return "missing";
    return Number(row.quantity_kg) === 0 ? "warning" : "ok";
  };
  const comparison = report.snapshot_comparison || {};
  const differenceLabels = {
    company_capital: "Capital",
    remaining_material: "Company Inventory",
    grv_value: "GRV",
    operating_expenses: "Expenses",
  };
  const changedSnapshotMetrics = Object.entries(comparison.differences || {})
    .filter(([, difference]) => difference != null)
    .map(([key, difference]) => `${differenceLabels[key] || key}: ${formatPerformanceMoney(difference)}`);
  const snapshotDetail = comparison.status === "missing"
    ? comparison.message || "No same-period snapshot"
    : comparison.reference_cost_changed
      ? `Reference costs changed from ${comparison.reference_cost_version || "unknown"} to ${comparison.current_reference_cost_version || "unknown"}`
      : changedSnapshotMetrics.length
        ? changedSnapshotMetrics.join(" · ")
        : comparison.message;
  return [
    {
      label: "Operating expenses",
      status: expenseStatus,
      detail: expenseStatus === "ok"
        ? formatPerformanceMoney(expenses.total)
        : expenseStatus === "warning"
          ? "R 0,00 for the selected range"
          : "Incomplete or unavailable",
    },
    {
      label: "GRV VALUE",
      status: grvStatus,
      detail: grvStatus === "ok"
        ? formatPerformanceMoney(grvValue)
        : grvStatus === "warning" ? "R 0,00 for the selected range" : "Unavailable",
    },
    ...["AMINE", "T9"].map((name) => {
      const row = chemicalRows.find((item) => item.name === name);
      return {
        label: `${name} live balance`,
        status: chemicalStatus(name),
        detail: !row || row.quantity_kg == null
          ? "Inventory record missing"
          : `${formatPerformanceQuantity(row.quantity_kg)} Kg`,
      };
    }),
    {
      label: "GLUE Company Inventory balance",
      status: chemicalStatus("GLUE"),
      detail: !glueRow || glueRow.quantity_kg == null
        ? "Company Inventory record missing or not valued in kg"
        : `${formatPerformanceQuantity(glueRow.quantity_kg)} Kg`,
    },
    {
      label: "Latest saved snapshot",
      status: comparison.status || "missing",
      detail: snapshotDetail,
    },
  ];
}

function preExportStatusClass(status) {
  if (status === "ok" || status === "pass") return "border-emerald-200 bg-emerald-50 text-emerald-900";
  if (status === "warning") return "border-amber-300 bg-amber-50 text-amber-950";
  return "border-slate-300 bg-slate-50 text-slate-700";
}

function ReportTable({ number, columns, rows, totalLabel, total, mainInvoiceNo }) {
  const amountColumnIndex = columns.findIndex((column) => column.key === "amount");
  const trailingColumnCount = columns.length - amountColumnIndex - 1;
  return (
    <div className="overflow-x-auto">
      <table className={`daily-report-table${number === "01" ? " daily-report-invoices-table" : ""}`}>
        <thead>
          <tr>{columns.map((column) => <th key={column.key} className={column.align === "right" ? "text-right" : ""}>{column.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id || `${number}-row-${index}`}>
              {columns.map((column) => (
                <td key={column.key} className={column.align === "right" ? "text-right" : ""}>
                  {column.render(row, index)}
                </td>
              ))}
            </tr>
          ))}
          {Array.from({ length: Math.max(0, 12 - rows.length) }, (_, index) => (
            <tr className="daily-report-blank-row" key={`${number}-blank-${index}`}>
              {columns.map((column, columnIndex) => (
                <td key={column.key}>{columnIndex === 0 ? rows.length + index + 1 : ""}</td>
              ))}
            </tr>
          ))}
          {totalLabel && <tr className="daily-report-total">
            <td colSpan={amountColumnIndex}>{totalLabel}</td>
            <td className="text-right">{formatMoney(total)}</td>
            {trailingColumnCount > 0 && <td colSpan={trailingColumnCount} />}
          </tr>}
          {number === "01" && (
            <tr className="daily-report-main-invoice">
              <td colSpan={columns.length - 1}>
                <span>Main Invoice No.</span>
                <strong>{mainInvoiceNo || "—"}</strong>
              </td>
              <td />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function ReportSection({ number, title, columns, rows, totalLabel, total, mainInvoiceNo }) {
  return (
    <section className="daily-report-section" aria-label={title}>
      <div className="daily-report-section-title">
        <span className="daily-report-number">{number}</span>
        <span>{title}</span>
      </div>
      <ReportTable number={number} columns={columns} rows={rows} totalLabel={totalLabel} total={total} mainInvoiceNo={mainInvoiceNo} />
    </section>
  );
}

function ExpenseReportSection({ rows, total }) {
  return (
    <section className="daily-report-section daily-report-expenses-section" aria-label="Expenses by category">
      <div className="daily-report-section-title">
        <span className="daily-report-number">03</span>
        <span>EXPENSES BREAKDOWN</span>
      </div>
      <ReportTable
        number="03"
        columns={[
          { key: "no", label: "NO", render: (_row, index) => index + 1 },
          { key: "category", label: "CATEGORY", render: (row) => row.category || "General" },
          { key: "description", label: "DESCRIPTION", render: (row) => row.description || "—" },
          { key: "amount", label: "AMOUNT", align: "right", render: (row) => formatMoney(row.amount) },
        ]}
        rows={rows}
        totalLabel="Total Expenses"
        total={total}
      />
    </section>
  );
}

function ReportTables({ report, onExcludePayment, excludingPaymentId, onVoidBankDeposit, voidingDepositId }) {
  return (
    <div className="daily-report-grid">
      <ReportSection
        number="01"
        title="DAILY SENDING INVOICES"
        columns={[
          { key: "no", label: "NO", render: (_row, index) => index + 1 },
          { key: "number", label: "INVOICE NO.", render: (row) => row.number },
          { key: "client", label: "CLIENT DESCRIPTION", render: (row) => row.client_name },
          { key: "amount", label: "AMOUNT", align: "right", render: (row) => formatMoney(row.amount) },
        ]}
        rows={report.invoices || []}
        totalLabel="Total Sending"
        total={report.totals?.sending}
        mainInvoiceNo={report.main_invoice_no}
      />
      <ReportSection
        number="02"
        title="DAILY RECEIVING / CLIENT PAYMENTS"
        columns={[
          { key: "no", label: "NO", render: (_row, index) => index + 1 },
          { key: "client", label: "CLIENT NAME", render: (row) => row.client_name },
          { key: "invoice", label: "INV. NO.", render: (row) => row.invoice_number },
          { key: "amount", label: "AMOUNT", align: "right", render: (row) => formatMoney(row.amount) },
          { key: "notes", label: "NOTES", render: (row) => row.notes },
          ...(report.can_exclude_payments && report.date === today() ? [{
            key: "actions",
            label: "",
            align: "right",
            render: (row) => <button
              type="button"
              onClick={() => onExcludePayment(row)}
              disabled={excludingPaymentId === row.id}
              className="rounded border border-red-200 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              aria-label={`Remove payment for ${row.client_name || "customer"} from today's daily report`}
            >{excludingPaymentId === row.id ? "Removing..." : "Remove"}</button>,
          }] : []),
        ]}
        rows={report.payments || []}
        totalLabel="Total Received"
        total={report.totals?.received}
      />
      <ExpenseReportSection rows={report.expenses || []} total={report.totals?.expenses} />
      <ReportSection
        number="04"
        title="DIESEL USAGE (BY VEHICLE)"
        columns={[
          { key: "vehicle", label: "VEHICLE", render: (row, index) => `${index + 1}. ${row.vehicle}` },
          { key: "amount", label: "AMOUNT", align: "right", render: (row) => formatMoney(row.amount) },
          { key: "notes", label: "NOTES", render: (row) => row.notes },
        ]}
        rows={report.diesel_usage || []}
        totalLabel="Total Diesel"
        total={report.totals?.diesel}
      />
      <ReportSection
        number="05"
        title="CASH DEPOSITED INTO BANK (INTERNAL TRANSFERS)"
        columns={[
          { key: "no", label: "NO", render: (_row, index) => index + 1 },
          { key: "bank", label: "BANK / ACCOUNT", render: (row) => row.bank_name },
          { key: "reference", label: "BANK REFERENCE", render: (row) => row.reference },
          { key: "notes", label: "NOTES", render: (row) => row.notes },
          { key: "amount", label: "AMOUNT", align: "right", render: (row) => formatMoney(row.amount) },
          ...(report.can_void_bank_deposits ? [{
            key: "actions",
            label: "",
            align: "right",
            render: (row) => <button
              type="button"
              onClick={() => onVoidBankDeposit(row)}
              disabled={voidingDepositId === row.id}
              className="rounded border border-red-200 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              aria-label={`Remove bank deposit at ${row.bank_name || "bank"} from the daily report`}
            >{voidingDepositId === row.id ? "Removing..." : "Remove"}</button>,
          }] : []),
        ]}
        rows={report.bank_deposits || []}
        totalLabel="Total Deposited"
        total={report.totals?.bank_deposits}
      />
    </div>
  );
}

const FINANCIAL_SECTIONS = [
  ["invoices", "Invoices", "Invoices by issue date"],
  ["payments", "Payments received", "Collections by payment date"],
  ["pending_payments", "Outstanding balances", "Total outstanding balance across all issued invoices"],
  ["cogs", "Cost of goods sold", "Verified historical batch cost"],
  ["historical_cost_unavailable", "Historical cost unavailable", "Sales not linked to verified batch costs"],
  ["expenses", "Expenses", "Recorded expenses and completed fleet costs"],
  ["salaries", "Salaries", "Calculated gross payroll for each complete calendar month touched by the period"],
  ["buyings", "Buyings", "Purchases included in Total Expenses under existing report rules"],
  ["grvs", "GRV", "Accepted stock receipt value included in Total Expenses under existing report rules"],
];

const MONEY_LABELS = [
  ["total_invoices", "Sales · standard + Express invoices", "invoice_count", "invoices"],
  ["payments_received", "Payments Received", "payment_count", "payments"],
  ["pending_payments", "Outstanding BLN", null, "pending_payments"],
  ["stock_value_zone2", "Zone 2 stock value", null, "profit_reconciliation"],
  ["chemical_stock_value", "Chemical inventory value · ZAR", null, "profit_reconciliation"],
  ["cogs", "COGS", null, "cogs"],
  ["gross_profit", "Gross profit", null, "profit_reconciliation"],
  ["buyings", "Buyings", "buying_count", "buyings"],
  ["expenses", "Expenses", "expense_count", "expenses"],
  ["salaries", "Calculated salaries", "salary_count", "salaries"],
  ["grv", "GRV received", "grv_count", "grvs"],
  ["profit_margin", "OWNER PROFIT Margin", null, "profit_reconciliation"],
  ["final_profit", "OWNER PROFIT", null, "profit_reconciliation"],
];

function InvoicePaymentsDetails({ invoice }) {
  const paymentRecords = invoice.payment_records || [];
  return (
    <details>
      <summary className="cursor-pointer text-xs font-semibold text-sky-700">
        {paymentRecords.length ? `Payment history (${paymentRecords.length})` : "Payment history"}
      </summary>
      {paymentRecords.length ? (
        <div className="mt-2 min-w-72 rounded bg-slate-50 p-2">
          <div className="grid grid-cols-4 gap-2 text-[10px] font-semibold uppercase text-slate-500">
            <span>Date</span><span>Method</span><span className="text-right">Paid</span><span className="text-right">BLN (Balance Remaining)</span>
          </div>
          {paymentRecords.map((payment) => (
            <div key={payment.id || `${payment.date}-${payment.amount}`} className="mt-1 grid grid-cols-4 gap-2 text-xs">
              <span>{String(payment.date || "").slice(0, 10) || "—"}</span>
              <span>{payment.method || "—"}</span>
              <span className="text-right">{formatMoney(payment.amount)}</span>
              <span className="text-right">{payment.balance_remaining == null ? "Unavailable" : formatMoney(payment.balance_remaining)}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-500">
          No dated payment records are available for this invoice.
        </p>
      )}
    </details>
  );
}

function FinancialReport({ report, mode, onModeChange, category, onCategoryChange, companies, selectedCompany, onCompanyChange, loading }) {
  const [openedSection, setOpenedSection] = useState("");
  const [printing, setPrinting] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const summary = report?.summary || {};
  const transactions = report?.transactions || {};
  const sectionFilter = category.startsWith("section:") ? category.slice("section:".length) : "";
  const visibleSections = FINANCIAL_SECTIONS.filter(([key]) => (
    category === "all" || sectionFilter === key
    || (!sectionFilter && (transactions[key] || []).some((row) => row.category === category))
  ));
  const transactionCategories = [...new Set(
    Object.values(transactions).flatMap((rows) => (rows || []).map((row) => row.category).filter(Boolean)),
  )].sort();
  const money = (value) => value === null || value === undefined
    ? "Unavailable"
    : formatMoney(value);
  const metricValue = (key) => {
    if (key === "profit_margin") {
      return summary.profit_margin == null ? "Unavailable" : `${Number(summary.profit_margin).toLocaleString("en-ZA", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })}%`;
    }
    if (key === "stock_value_zone2" && summary.stock_value_zone2_status === "restricted") return "Restricted";
    if (key === "chemical_stock_value" && summary.chemical_stock_value_status === "restricted") return "Restricted";
    if (key === "chemical_stock_value" && summary.chemical_stock_value_status === "not_configured") return "Not configured";
    return money(summary[key]);
  };
  const profitClass = summary.final_profit === null || summary.final_profit === undefined
    ? "text-amber-700"
    : summary.final_profit < 0 ? "text-red-700" : "text-emerald-700";

  const openMetric = (section) => {
    onCategoryChange(section === "profit_reconciliation" ? "all" : `section:${section}`);
    setOpenedSection(section);
    window.setTimeout(() => {
      document.getElementById(`financial-section-${section}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  };
  const printReport = () => {
    setPrinting(true);
    window.setTimeout(() => window.print(), 100);
  };
  const downloadReport = async () => {
    if (!report || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      await downloadFinancialReportPdf(report);
    } catch (pdfError) {
      toast.error(apiError(pdfError));
    } finally {
      setDownloadingPdf(false);
    }
  };
  useEffect(() => {
    const finishPrinting = () => setPrinting(false);
    window.addEventListener("afterprint", finishPrinting);
    return () => window.removeEventListener("afterprint", finishPrinting);
  }, []);

  return (
    <div className="space-y-4" aria-busy={loading}>
      <div className="flex flex-wrap items-end justify-between gap-3" data-report-controls>
        {companies.length > 1 && <label className="block min-w-52">
          <span className="mb-1.5 block text-xs font-semibold text-slate-500">Company</span>
          <select value={selectedCompany} onChange={(event) => onCompanyChange(event.target.value)} className="w-full rounded-md border border-input bg-white px-3 py-2.5 text-sm" aria-label="Report company" data-testid="financial-report-company">
            {companies.map((companyId) => <option value={companyId} key={companyId}>{companyProfileName(companyId)}</option>)}
          </select>
        </label>}
        <label className="block min-w-56">
          <span className="mb-1.5 block text-xs font-semibold text-slate-500">COGS details</span>
          <select value={mode} onChange={(event) => onModeChange(event.target.value)} className="w-full rounded-md border border-input bg-white px-3 py-2.5 text-sm">
            <option value="expenses_only">Hide historical COGS</option>
            <option value="full_production_cost">Show verified historical COGS</option>
          </select>
        </label>
        <label className="block min-w-52">
          <span className="mb-1.5 block text-xs font-semibold text-slate-500">Transaction category</span>
          <select value={category} onChange={(event) => onCategoryChange(event.target.value)} className="w-full rounded-md border border-input bg-white px-3 py-2.5 text-sm">
            <option value="all">All categories</option>
            {FINANCIAL_SECTIONS.map(([key, title]) => <option value={`section:${key}`} key={`section:${key}`}>{title}</option>)}
            {transactionCategories.map((value) => <option value={value} key={`category:${value}`}>{value}</option>)}
          </select>
        </label>
        <div className="flex gap-2">
          <button type="button" onClick={printReport} className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50" data-testid="financial-report-print">
            <Printer size={16} /> Print
          </button>
          <button type="button" onClick={downloadReport} disabled={!report || loading || downloadingPdf} className="inline-flex items-center gap-2 rounded-md bg-slate-800 px-3 py-2.5 text-sm font-semibold text-white hover:bg-slate-700 disabled:cursor-wait disabled:opacity-60" data-testid="financial-report-pdf">
            <Download size={16} /> {downloadingPdf ? "Preparing PDF..." : "Download PDF"}
          </button>
        </div>
      </div>
      <p className="text-xs text-slate-500">Downloads a formatted financial summary for the selected company and period. Use Print to open the print dialog.</p>

      {report && (
        <div className="financial-report-paper space-y-5">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-sky-700">{report.company_name}</p>
              <h2 className="mt-1 text-xl font-bold text-slate-900">Financial Report</h2>
              <p className="mt-1 text-sm text-slate-500">{report.start} — {report.end}</p>
            </div>
            <p className="text-xs text-slate-500">Generated {report.generated_at ? new Date(report.generated_at).toLocaleString() : ""}</p>
          </header>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {MONEY_LABELS.map(([key, label, countKey, section]) => (
              <button type="button" key={key} onClick={() => openMetric(section)} className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-sky-300 hover:shadow" data-testid={`financial-metric-${key}`}>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
                <span className={`mt-2 block text-xl font-bold tabular-nums ${key === "final_profit" ? profitClass : "text-slate-900"}`}>{metricValue(key)}</span>
                {countKey && <span className="mt-1 block text-xs text-slate-500">{summary[countKey] || 0} records</span>}
                {key === "final_profit" && <span className="mt-1 block text-xs text-slate-500">{summary.profit_status}</span>}
                {key === "stock_value_zone2" && summary.stock_value_zone2_unpriced_count > 0 && <span className="mt-1 block text-xs text-amber-700">{summary.stock_value_zone2_unpriced_count} stock items lack confirmed active prices</span>}
                {key === "chemical_stock_value" && summary.chemical_stock_value_unvalued_count > 0 && <span className="mt-1 block text-xs text-amber-700">Chemical unit cost is not configured</span>}
              </button>
            ))}
          </div>

          {mode === "full_production_cost" && summary.historical_cost_unavailable_count > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">
              Historical cost is unavailable for {summary.historical_cost_unavailable_count} invoice(s). Their cost is excluded from verified COGS; estimated profit uses the formula shown in the reconciliation below.
            </div>
          )}
          <div className="rounded-lg border border-sky-100 bg-sky-50 p-3 text-xs leading-5 text-sky-900">
            {report.accounting_notes?.map((note) => <p key={note}>{note}</p>)}
          </div>

          {visibleSections.map(([key, title, description]) => {
            const rows = transactions[key] || [];
            const visibleRows = category === "all" || sectionFilter === key
              ? rows
              : rows.filter((row) => row.category === category);
            const isOpened = openedSection === key;
            const valueKey = key === "invoices" ? "total_invoices"
              : key === "payments" ? "payments_received"
                : key === "pending_payments" ? "pending_payments"
                  : key === "cogs" ? "cogs"
                    : key === "expenses" ? "expenses"
                      : key === "salaries" ? "salaries"
                      : key === "buyings" ? "buyings"
                        : key === "grvs" ? "grv" : null;
            return (
              <section id={`financial-section-${key}`} className="overflow-hidden rounded-xl border border-slate-200 bg-white" key={key}>
                <button type="button" onClick={() => setOpenedSection(isOpened ? "" : key)} className="flex w-full flex-wrap items-center justify-between gap-2 bg-slate-50 px-4 py-3 text-left hover:bg-slate-100">
                  <span><span className="font-semibold text-slate-800">{title}</span><span className="ml-2 text-xs text-slate-500">{description}</span></span>
                  <span className="font-semibold tabular-nums text-slate-800">{valueKey ? money(summary[valueKey]) : `${rows.length} records`}</span>
                </button>
                {(isOpened || printing) && <div className="overflow-x-auto">
                  <table className="w-full min-w-[700px] text-left text-sm">
                    <thead className="border-y border-slate-200 bg-white text-xs uppercase text-slate-500">
                      {key === "invoices" ? (
                        <tr>
                          <th className="px-3 py-2">Invoice date</th><th className="px-3 py-2">Client</th>
                          <th className="px-3 py-2">Invoice no.</th><th className="px-3 py-2 text-right">Total invoice</th>
                          <th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2 text-right">BLN (Balance Remaining)</th>
                          <th className="px-3 py-2">Invoice / payments</th>
                        </tr>
                      ) : key === "payments" ? (
                        <tr>
                          <th className="px-3 py-2">Payment date</th><th className="px-3 py-2">Client</th>
                          <th className="px-3 py-2">Invoice no.</th><th className="px-3 py-2">Method</th>
                          <th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2 text-right">BLN (Balance Remaining)</th>
                          <th className="px-3 py-2">Invoice preview</th>
                        </tr>
                      ) : key === "pending_payments" ? (
                        <tr>
                          <th className="px-3 py-2">Invoice date</th><th className="px-3 py-2">Client</th>
                          <th className="px-3 py-2">Invoice no.</th><th className="px-3 py-2">Due date</th>
                          <th className="px-3 py-2 text-right">Outstanding balance</th><th className="px-3 py-2">Invoice</th>
                        </tr>
                      ) : (
                        <tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Description / party</th><th className="px-3 py-2">Category / status</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Record</th></tr>
                      )}
                    </thead>
                    <tbody>
                      {visibleRows.length === 0 ? <tr><td colSpan={key === "pending_payments" ? 6 : 7} className="px-3 py-5 text-center text-slate-400">{key === "pending_payments" ? "No outstanding balances." : "No records in this period."}</td></tr> : visibleRows.map((row, index) => {
                        if (key === "invoices") {
                          return (
                            <tr className="border-b border-slate-100 align-top" key={row.id || `${key}-${index}`}>
                              <td className="whitespace-nowrap px-3 py-2">{String(row.date || "").slice(0, 10)}</td>
                              <td className="px-3 py-2">{row.customer_name || "—"}</td>
                              <td className="px-3 py-2 font-semibold">{row.number || "—"}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{formatMoney(row.amount)}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{formatMoney(row.amount_paid)}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{formatMoney(row.balance_remaining)}</td>
                              <td className="space-y-2 px-3 py-2">
                                {row.id && <Link className="block text-xs font-semibold text-sky-700 hover:underline" to={`/invoices/${row.id}`}>Preview invoice</Link>}
                                <InvoicePaymentsDetails invoice={row} />
                              </td>
                            </tr>
                          );
                        }
                        if (key === "payments") {
                          return (
                            <tr className="border-b border-slate-100 align-top" key={row.id || `${key}-${index}`}>
                              <td className="whitespace-nowrap px-3 py-2">{String(row.date || "").slice(0, 10)}</td>
                              <td className="px-3 py-2">{row.customer_name || row.description || "—"}</td>
                              <td className="px-3 py-2 font-semibold">{row.invoice_number || "—"}</td>
                              <td className="px-3 py-2">{row.method || "—"}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{formatMoney(row.amount)}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{row.balance_remaining == null ? "Unavailable" : formatMoney(row.balance_remaining)}</td>
                              <td className="px-3 py-2">
                                {row.invoice_id
                                  ? <Link className="text-xs font-semibold text-sky-700 hover:underline" to={`/invoices/${row.invoice_id}`}>Preview invoice</Link>
                                  : <span className="text-xs text-slate-500">Invoice link unavailable</span>}
                              </td>
                            </tr>
                          );
                        }
                        if (key === "pending_payments") {
                          return (
                            <tr className="border-b border-slate-100 align-top" key={row.id || `${key}-${index}`}>
                              <td className="whitespace-nowrap px-3 py-2">{String(row.date || "").slice(0, 10) || "—"}</td>
                              <td className="px-3 py-2">{row.customer_name || "—"}</td>
                              <td className="px-3 py-2 font-semibold">{row.number || "—"}</td>
                              <td className="whitespace-nowrap px-3 py-2">{String(row.due_date || "").slice(0, 10) || "—"}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono font-semibold">{formatMoney(row.amount)}</td>
                              <td className="px-3 py-2">
                                {row.id
                                  ? <Link className="text-xs font-semibold text-sky-700 hover:underline" to={`/invoices/${row.id}`}>Preview invoice</Link>
                                  : <span className="text-xs text-slate-500">Invoice link unavailable</span>}
                              </td>
                            </tr>
                          );
                        }
                        return (
                          <tr className="border-b border-slate-100 align-top" key={row.id || `${key}-${index}`}>
                            <td className="whitespace-nowrap px-3 py-2">{String(row.date || "").slice(0, 10)}</td>
                            <td className="px-3 py-2">{row.description || row.customer_name || row.supplier || row.number || row.grv_number || "—"}{row.supplier && row.description ? <span className="block text-xs text-slate-500">{row.supplier}</span> : null}</td>
                            <td className="px-3 py-2">{row.status || row.category || row.method || "—"}</td>
                            <td className="px-3 py-2">{row.reference || row.number || row.invoice_number || "—"}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-mono">{row.amount === undefined ? "—" : formatMoney(row.amount)}</td>
                            <td className="px-3 py-2"><details><summary className="cursor-pointer text-xs font-semibold text-sky-700">Details</summary><pre className="mt-2 max-h-64 max-w-xl overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-2 text-[10px]">{JSON.stringify(row.source_record || row, null, 2)}</pre></details></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>}
              </section>
            );
          })}
          <section id="financial-section-profit_reconciliation" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <button type="button" onClick={() => setOpenedSection(openedSection === "profit_reconciliation" ? "" : "profit_reconciliation")} className="w-full bg-slate-50 px-4 py-3 text-left font-semibold text-slate-800 hover:bg-slate-100">Profit reconciliation · {money(summary.final_profit)}</button>
            {(openedSection === "profit_reconciliation" || printing) && <div className="divide-y divide-slate-100 px-4 text-sm">
              <div className="flex justify-between py-2"><span>Total Sales · standard + Express invoices</span><span>{money(summary.sales_revenue)}</span></div>
              <div className="flex justify-between py-2"><span>Outstanding Balance · period-end balance</span><span>{money(summary.pending_payments)}</span></div>
              <div className="flex justify-between py-2"><span>Current Zone 2 stock value at selling price</span><span>{summary.stock_value_zone2_status === "restricted" ? "Restricted" : money(summary.stock_value_zone2)}</span></div>
              {summary.stock_value_zone2_unpriced_count > 0 && <p className="py-2 text-xs text-amber-700">{summary.stock_value_zone2_unpriced_count} stock items lack confirmed active prices; Actual Profit is unavailable.</p>}
              <div className="flex justify-between py-2"><span>Recorded business and fleet expenses</span><span>− {money(summary.expenses)}</span></div>
              <div className="flex justify-between py-2"><span>Buyings</span><span>− {formatMoney(summary.buyings)}</span></div>
              <div className="flex justify-between py-2"><span>Calculated gross salaries</span><span>− {formatMoney(summary.salaries)}</span></div>
              <div className="flex justify-between py-2"><span>Accepted GRV costs</span><span>− {formatMoney(summary.grv)}</span></div>
              <div className="flex justify-between py-2"><span>Chemical inventory value · ZAR (separate)</span><span>{summary.chemical_stock_value_status === "restricted" ? "Restricted" : summary.chemical_stock_value_status === "not_configured" ? "Not configured" : money(summary.chemical_stock_value)}</span></div>
              <div className="flex justify-between py-2"><span>Total Expenses</span><span>− {money(summary.total_expenses)}</span></div>
              <div className="flex justify-between py-2"><span>Profit Margin · Actual Profit / Total Sales</span><span>{metricValue("profit_margin")}</span></div>
              <p className="py-2 text-xs text-slate-500">Payments received and verified historical COGS are shown separately for reference and are not added or deducted again.</p>
              <div className="flex justify-between py-3 font-bold"><span>Owner-defined Actual Profit</span><span className={profitClass}>{money(summary.final_profit)}</span></div>
              <p className="pb-3 text-xs text-slate-500">{summary.profit_status}</p>
            </div>}
          </section>

          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <h3 className="px-4 py-3 font-semibold text-slate-800">Daily breakdown</h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2 text-right">Invoices</th><th className="px-3 py-2 text-right">Payments received</th><th className="px-3 py-2 text-right">Expenses</th><th className="px-3 py-2 text-right">Buyings</th><th className="px-3 py-2 text-right">GRV</th></tr></thead>
                <tbody>{(report.daily || []).map((day) => <tr key={day.date} className="border-t border-slate-100"><td className="px-3 py-2">{day.date}</td><td className="px-3 py-2 text-right">{formatMoney(day.sales_revenue)} <span className="text-xs text-slate-400">({day.invoice_count})</span></td><td className="px-3 py-2 text-right">{formatMoney(day.payments_received)} <span className="text-xs text-slate-400">({day.payment_count})</span></td><td className="px-3 py-2 text-right">{formatMoney(day.expenses)}</td><td className="px-3 py-2 text-right">{formatMoney(day.buyings)}</td><td className="px-3 py-2 text-right">{formatMoney(day.grv)}</td></tr>)}</tbody>
              </table>
            </div>
          </section>
          {report.previous_period && <p className="text-xs text-slate-500">Previous period ({report.previous_period.start} — {report.previous_period.end}): sales {money(report.previous_period.summary.sales_revenue)}, payments {money(report.previous_period.summary.payments_received)}, expenses {money(report.previous_period.summary.total_expenses)}, Actual Profit {money(report.previous_period.summary.actual_profit)}.</p>}
        </div>
      )}
    </div>
  );
}

export default function DailyReport() {
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState("daily");
  const [reportDate, setReportDate] = useState(today());
  const [report, setReport] = useState(null);
  const [performanceReport, setPerformanceReport] = useState(null);
  const [performanceCurrentReport, setPerformanceCurrentReport] = useState(null);
  const [performanceSnapshots, setPerformanceSnapshots] = useState([]);
  const [performanceSelectedSnapshotId, setPerformanceSelectedSnapshotId] = useState("");
  const [performanceStart, setPerformanceStart] = useState(monthStart(today()));
  const [performanceEnd, setPerformanceEnd] = useState(today());
  const [performanceLoading, setPerformanceLoading] = useState(false);
  const [performancePdfLoading, setPerformancePdfLoading] = useState(false);
  const [performanceSnapshotLoading, setPerformanceSnapshotLoading] = useState(false);
  const [performanceSnapshotsLoading, setPerformanceSnapshotsLoading] = useState(false);
  const [performanceSnapshotError, setPerformanceSnapshotError] = useState("");
  const [performanceError, setPerformanceError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [excludingPaymentId, setExcludingPaymentId] = useState("");
  const [voidingDepositId, setVoidingDepositId] = useState("");

  const reportRequestId = useRef(0);
  const reportInFlight = useRef(false);
  const reportAbortController = useRef(null);
  const previousReportDate = useRef(reportDate);
  const companyName = report?.company_name || companyDailyReportName(user?.company_id);
  const accessibleCompanies = Array.isArray(user?.company_ids) && user.company_ids.length
    ? user.company_ids
    : [user?.company_id].filter(Boolean);
  const canViewPerformanceReport = accessibleCompanies.includes("superiqfoam");
  const activeOwnerProfitFormula = performanceReport
    ? performanceReport.owner_profit_formula || calculateOwnerProfitFormula(
      performanceReport,
      performanceReport.owner_profit_setting?.owner_profit_formula_id
        || DEFAULT_OWNER_PROFIT_FORMULA_ID,
    )
    : null;

  useEffect(() => () => {
    reportRequestId.current += 1;
    reportAbortController.current?.abort();
  }, []);

  useEffect(() => {
    if (previousReportDate.current === reportDate) return;
    previousReportDate.current = reportDate;
    reportRequestId.current += 1;
    reportAbortController.current?.abort();
    reportInFlight.current = false;
    setLoading(false);
  }, [reportDate]);

  const generateDailyReport = useCallback(async () => {
    if (reportInFlight.current) return;
    reportInFlight.current = true;
    const requestId = ++reportRequestId.current;
    reportAbortController.current?.abort();
    reportAbortController.current = new AbortController();
    setLoading(true);
    setReport(null);
    setError("");
    try {
      const data = await api.getUncached(
        "/daily-report",
        { report_date: reportDate },
        { signal: reportAbortController.current.signal, timeout: 30000 },
      );
      if (requestId === reportRequestId.current) {
        setReport(data);
      }
    } catch (requestError) {
      if (!reportAbortController.current?.signal.aborted && requestId === reportRequestId.current) {
        const message = reportRequestId.current === requestId
          ? apiError(requestError)
          : "The report request was cancelled.";
        setError(message);
        toast.error(message);
      }
    } finally {
      reportInFlight.current = false;
      if (requestId === reportRequestId.current) {
        setLoading(false);
      }
    }
  }, [reportDate]);

  useEffect(() => {
    if (viewMode !== "daily") return undefined;
    const refreshDailyReport = () => {
      if (reportRequestId.current > 0) void generateDailyReport();
    };
    window.addEventListener("erp:data-changed", refreshDailyReport);
    return () => window.removeEventListener("erp:data-changed", refreshDailyReport);
  }, [viewMode, generateDailyReport]);

  useEffect(() => {
    if (viewMode !== "performance") return undefined;
    let active = true;
    setPerformanceLoading(true);
    setPerformanceReport(null);
    setPerformanceCurrentReport(null);
    setPerformanceSelectedSnapshotId("");
    setPerformanceError("");
    api.getUncached("/reports/performance", {
      start_date: performanceStart,
      end_date: performanceEnd,
      company_id: "superiqfoam",
    }).then((data) => {
      if (active) {
        setPerformanceReport(data);
        setPerformanceCurrentReport(data);
      }
    }).catch((requestError) => {
      if (active) setPerformanceError(apiError(requestError));
    }).finally(() => {
      if (active) setPerformanceLoading(false);
    });
    setPerformanceSnapshotError("");
    setPerformanceSnapshotsLoading(true);
    api.getUncached("/reports/performance/snapshots", { company_id: "superiqfoam" })
      .then((data) => {
        if (active) setPerformanceSnapshots(data);
      }).catch((requestError) => {
        if (active) setPerformanceSnapshotError(apiError(requestError));
      }).finally(() => {
        if (active) setPerformanceSnapshotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [viewMode, performanceStart, performanceEnd]);

  const downloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadDailyReportPdf(report, report.main_invoice_no);
    } catch (pdfError) {
      toast.error(apiError(pdfError));
    } finally {
      setDownloading(false);
    }
  };

  const downloadPerformancePdf = async () => {
    if (!performanceReport || performancePdfLoading) return;
    setPerformancePdfLoading(true);
    try {
      let reportToExport = performanceReport;
      if (!performanceSelectedSnapshotId) {
        const snapshot = await api.post("/reports/performance/snapshots", {
          start_date: performanceStart,
          end_date: performanceEnd,
          company_id: "superiqfoam",
        });
        reportToExport = snapshot.report;
        setPerformanceReport(reportToExport);
        setPerformanceCurrentReport(reportToExport);
        setPerformanceSnapshots((current) => [
          snapshot,
          ...current.filter((item) => item.id !== snapshot.id),
        ].slice(0, 50));
        setPerformanceSelectedSnapshotId(snapshot.id);
      }
      await downloadPerformanceReportPdf(reportToExport);
    } catch (pdfError) {
      toast.error(apiError(pdfError));
    } finally {
      setPerformancePdfLoading(false);
    }
  };

  const openPerformanceSnapshot = async (snapshotId) => {
    if (performanceSnapshotLoading) return;
    setPerformanceSnapshotLoading(true);
    setPerformanceSnapshotError("");
    try {
      const snapshot = await api.getUncached(
        `/reports/performance/snapshots/${encodeURIComponent(snapshotId)}`,
        { company_id: "superiqfoam" },
      );
      setPerformanceReport(snapshot.report);
      setPerformanceSelectedSnapshotId(snapshot.id);
    } catch (requestError) {
      setPerformanceSnapshotError(apiError(requestError));
    } finally {
      setPerformanceSnapshotLoading(false);
    }
  };

  const returnToCurrentPerformanceReport = () => {
    setPerformanceReport(performanceCurrentReport);
    setPerformanceSelectedSnapshotId("");
  };

  const excludePaymentFromDailyReport = async (payment) => {
    if (!report?.can_exclude_payments || report.date !== today() || !payment?.id) return;
    if (!window.confirm(
      `Remove ${payment.client_name || "this customer's payment"} from today's Daily Report? The payment will remain in the customer payment records.`,
    )) return;
    setExcludingPaymentId(payment.id);
    try {
      await api.post(`/daily-report/payments/${encodeURIComponent(payment.id)}/exclude`, {});
      toast.success("Payment removed from today's Daily Report. It remains in the payment records.");
    } catch (requestError) {
      toast.error(apiError(requestError));
    } finally {
      setExcludingPaymentId("");
    }
  };

  const voidBankDepositFromDailyReport = async (deposit) => {
    if (!report?.can_void_bank_deposits || !deposit?.id || voidingDepositId) return;
    if (!window.confirm(
      `Remove the ${formatMoney(deposit.amount)} bank deposit at ${deposit.bank_name || "this bank"} from the Daily Report? The deposit will be voided and retained in the audit history.`,
    )) return;
    setVoidingDepositId(deposit.id);
    try {
      await api.post(`/bank-deposits/${encodeURIComponent(deposit.id)}/void`, {});
      toast.success("Bank deposit removed from the Daily Report.");
      await generateDailyReport();
    } catch (requestError) {
      toast.error(apiError(requestError));
    } finally {
      setVoidingDepositId("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 sm:text-4xl">{viewMode === "daily"
            ? "Daily Report"
            : "Performance Report, Stock Inventory and Profit Calculation"}</h1>
          <p className="mt-1 text-base text-slate-600">{viewMode === "daily"
            ? `${companyName} daily transaction summary`
            : "SUPER IQ-FOAM · three-page reference-cost report"}</p>
        </div>
      </div>
      <nav className="flex gap-2 border-b border-slate-200 pb-2" aria-label="Report period">
        {[
          { id: "daily", label: "Daily" },
          ...(canViewPerformanceReport
            ? [{ id: "performance", label: "Performance Report" }]
            : []),
        ].map(({ id: period, label }) => <button type="button" key={period} onClick={() => {
          if (period !== viewMode) {
            reportRequestId.current += 1;
            setReport(null);
            setLoading(false);
            setError("");
            setViewMode(period);
          }
        }} className={`rounded-lg px-5 py-3 text-base font-semibold ${viewMode === period ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`} data-testid={`report-period-${period}`}>{label}</button>)}
      </nav>
      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" data-report-controls>
        {viewMode === "performance" ? <>
          <label className="block min-w-[220px]">
            <span className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-700"><CalendarDays size={17} className="text-primary" /> Period start</span>
            <input type="date" aria-label="Performance report start date" value={performanceStart} onChange={(event) => setPerformanceStart(event.target.value || monthStart(today()))} className="w-full rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-base font-semibold text-slate-800 shadow-inner outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/20" data-testid="performance-report-start" />
          </label>
          <label className="block min-w-[220px]">
            <span className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-700"><CalendarDays size={17} className="text-primary" /> Period end</span>
            <input type="date" aria-label="Performance report end date" value={performanceEnd} onChange={(event) => setPerformanceEnd(event.target.value || today())} className="w-full rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-base font-semibold text-slate-800 shadow-inner outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/20" data-testid="performance-report-end" />
          </label>
          <button type="button" onClick={downloadPerformancePdf} disabled={!performanceReport || performanceLoading || performancePdfLoading} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-slate-800 px-5 text-base font-semibold text-white shadow-sm transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-50" data-testid="performance-report-download">
            <Download size={16} /> {performancePdfLoading ? "Preparing PDF..." : performanceSelectedSnapshotId ? "REPRINT SAVED PDF" : "EXPORT 3-PAGE PDF"}
          </button>
          <button type="button" onClick={() => {
            try {
              downloadPerformanceReportCsv(performanceReport);
            } catch (exportError) {
              toast.error(apiError(exportError));
            }
          }} disabled={!performanceReport || performanceLoading} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-5 text-base font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50" data-testid="performance-report-download-csv">
            <FileSpreadsheet size={16} /> Export Excel/CSV
          </button>
          {performanceSelectedSnapshotId && <button type="button" onClick={returnToCurrentPerformanceReport} disabled={!performanceCurrentReport} className="inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50" data-testid="performance-report-return-current">
            <RefreshCw size={15} /> Current selected-period preview
          </button>}
        </> : <>
          <label className="block min-w-[220px]">
            <span className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-700"><CalendarDays size={17} className="text-primary" /> Report Date</span>
            <input
              type="date"
              aria-label="Report date"
              data-testid="daily-report-date"
              value={reportDate}
              onChange={(event) => {
                const selected = event.target.value || today();
                reportRequestId.current += 1;
                setReport(null);
                setLoading(false);
                setError("");
                setReportDate(selected);
              }}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-base font-semibold text-slate-800 shadow-inner outline-none transition focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/20"
            />
          </label>
          {viewMode === "daily" && <button
            type="button"
            onClick={() => {
              reportRequestId.current += 1;
              setReport(null);
              setLoading(false);
              setError("");
              setReportDate(today());
            }}
            disabled={reportDate === today()}
            className="inline-flex h-12 items-center justify-center rounded-lg border border-slate-300 bg-white px-5 text-base font-semibold text-slate-700 shadow-sm transition hover:border-primary/50 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-default disabled:bg-slate-100 disabled:text-slate-400"
            data-testid="daily-report-date-today"
          >Today</button>}
          {viewMode === "daily" && <Btn className="min-h-12 px-5 text-base" onClick={generateDailyReport} disabled={loading || downloading} data-testid="daily-report-generate">
            {loading ? <RefreshCw size={16} className="animate-spin" /> : <CalendarDays size={16} />}
            {loading ? "Generating report..." : "GENERATE DAILY REPORT"}
          </Btn>}
          {viewMode === "daily" && <Btn className="min-h-12 px-5 text-base" onClick={downloadPdf} disabled={!report || loading || downloading} data-testid="daily-report-download-pdf">
            {downloading ? <RefreshCw size={16} className="animate-spin" /> : <Download size={16} />}
            {downloading ? "Preparing PDF..." : "DOWNLOAD COMPANY PDF"}
          </Btn>}
        </>}
      </div>
      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {viewMode === "performance" && performanceLoading && (
        <div role="status" className="rounded-md border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          Loading ERP records and checking report calculations...
        </div>
      )}
      {viewMode === "performance" && performanceError && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <span>{performanceError}</span>
        </div>
      )}
      {viewMode === "performance" && performanceReport && <>
        {performanceSelectedSnapshotId && (
          <div role="status" className="rounded-lg border border-sky-300 bg-sky-50 px-4 py-3 text-sm text-sky-950" data-testid="performance-report-archived-banner">
            <strong>Archived report snapshot.</strong> Showing saved values from {performanceReport.generated_at
              ? new Date(performanceReport.generated_at).toLocaleString("en-ZA")
              : performanceReport.as_at_date || "the recorded date"}; future inventory or cost updates do not alter this report.
          </div>
        )}
        <section aria-label="Performance report key values" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["SENDING INVOICE", performanceReport.kpis.invoiced],
            ["PAYMENTS RECEIVED", performanceReport.kpis.payments_received],
            ["CUSTOMER OUTSTANDING", performanceReport.kpis.customer_outstanding],
            ["GRV VALUE", performanceReport.kpis.grv_value],
            ["STOCK READY TO SELL", performanceReport.kpis.stock_ready_to_sell],
            ["REMAINING CHEMICAL", performanceReport.kpis.remaining_chemical],
            ["COMPANY INVENTORY (REMAINING MATERIAL)", performanceReport.kpis.company_inventory ?? performanceReport.kpis.remaining_material],
            ["COMPANY CAPITAL (NET / RECONCILED)", performanceReport.kpis.company_capital],
            ["OWNER PROFIT", activeOwnerProfitFormula?.value],
          ].map(([label, value]) => {
            const cardContent = <>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
              <p className="mt-2 text-xl font-bold tabular-nums text-slate-900">{formatPerformanceMoney(value)}</p>
              {label === "STOCK READY TO SELL" && (
                <p className="mt-1 text-xs text-slate-500">{formatPerformanceQuantity(performanceReport.kpis.stock_ready_pcs)} Pcs ready</p>
              )}
              {label === "COMPANY INVENTORY (REMAINING MATERIAL)" && performanceReport.material_status === "partial" && (
                <p className="mt-1 text-xs text-amber-700">Partial subtotal; see audit warnings</p>
              )}
              {label === "REMAINING CHEMICAL" && performanceReport.chemical_status === "partial" && (
                <p className="mt-1 text-xs text-amber-700">Partial subtotal; see audit warnings</p>
              )}
              {label === "OWNER PROFIT" && (
                <>
                  <p className="mt-1 text-xs font-semibold text-sky-700">
                    {activeOwnerProfitFormula?.name || "Select formula"} · {activeOwnerProfitFormula?.id}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {performanceSelectedSnapshotId
                      ? "Archived snapshot — formula locked"
                      : "Formula selection is available from the Dashboard"}
                  </p>
                </>
              )}
            </>;
            return label === "OWNER PROFIT" ? (
              <div
                key={label}
                aria-label={`OWNER PROFIT ${formatPerformanceMoney(value)}; active formula ${activeOwnerProfitFormula?.name || "unknown"}`}
                className="rounded-xl border border-sky-200 bg-white p-4 text-left shadow-sm"
                data-testid="performance-report-owner-profit-card"
              >
                {cardContent}
              </div>
            ) : (
              <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                {cardContent}
              </div>
            );
          })}
        </section>
        <section aria-label="Owner Profit calculation" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="performance-report-owner-profit">
          <h2 className="font-bold text-slate-900">
            OWNER PROFIT · {activeOwnerProfitFormula?.name || "Custom Owner Formula"}
          </h2>
          <p className="mt-1 text-xs text-slate-600">{activeOwnerProfitFormula?.expression}</p>
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
            {(activeOwnerProfitFormula?.components || []).map((component, index) => (
              <div key={`${component.label}-${index}`} className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-3 py-2">
                <span>{component.sign} {component.label}</span>
                <strong className="tabular-nums">{formatPerformanceMoney(component.value)}</strong>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 rounded-md bg-emerald-50 px-3 py-2 font-bold text-emerald-900 sm:col-span-2 xl:col-span-4">
              <span>OWNER PROFIT</span>
              <strong className="tabular-nums">{formatPerformanceMoney(activeOwnerProfitFormula?.value)}</strong>
            </div>
          </div>
        </section>
        <section aria-label="Pre-export reconciliation dashboard" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" data-testid="performance-report-reconciliation-dashboard">
          <div className="mb-3 flex items-center gap-2">
            <History size={17} className="text-primary" />
            <h2 className="font-bold text-slate-900">Pre-export reconciliation</h2>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {performancePreExportChecks(performanceReport).map((check) => (
              <div key={check.label} className={`rounded-lg border p-3 text-sm ${preExportStatusClass(check.status)}`}>
                <p className="flex items-center justify-between gap-2 font-bold">
                  <span>{check.label}</span>
                  <span className="text-xs uppercase">{check.status === "ok" || check.status === "pass" ? "OK" : check.status === "warning" ? "Warning" : "Missing"}</span>
                </p>
                <p className="mt-1 text-xs">{check.detail}</p>
              </div>
            ))}
          </div>
        </section>
        {performanceReport.audit.warnings.length > 0 ? (
          <section role="alert" aria-label="Performance report audit warnings" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" data-testid="performance-report-audit-warning">
            <h2 className="font-bold">Pre-export data checks — review warnings before exporting</h2>
            <ul className="mt-2 list-inside list-disc space-y-1">
              {performanceReport.audit.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </section>
        ) : (
          <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900" data-testid="performance-report-audit-ok">
            Audit checks pass; report formulas reconcile.
          </p>
        )}
        {performanceReport.reconciliation && (
          <section
            role={performanceReport.reconciliation.status === "warning" ? "alert" : "status"}
            aria-label="Company Inventory base snapshot reconciliation"
            className={`rounded-lg border p-3 text-sm ${
              performanceReport.reconciliation.status === "warning"
                ? "border-amber-300 bg-amber-50 text-amber-950"
                : performanceReport.reconciliation.status === "pass"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-slate-200 bg-slate-50 text-slate-700"
            }`}
            data-testid="performance-report-inventory-reconciliation"
          >
            <p className="font-bold">
              {performanceReport.reconciliation.status === "warning"
                ? "Company Inventory differs from the base snapshot"
                : performanceReport.reconciliation.status === "pass"
                  ? "Company Inventory matches the base snapshot"
                  : "Company Inventory reconciliation unavailable"}
            </p>
            <p className="mt-1">
              Available fabric: {formatPerformanceMoney(performanceReport.reconciliation.live_fabric_value)}
              {" · "}Base snapshot: {formatPerformanceMoney(performanceReport.reconciliation.snapshot_fabric_value)}
              {" · "}Difference: {formatPerformanceMoney(performanceReport.reconciliation.difference)}
            </p>
            <p className="mt-1 text-xs">Snapshot reference is R 52.900,00 for 26 fabric rolls. This flag does not block PDF export.</p>
          </section>
        )}
        <section aria-label="Reference-cost and calculation notes" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700">
          <p className="font-semibold text-slate-900">
            Reference costs: {performanceReport.reference_unit_costs.version} · effective {performanceReport.reference_unit_costs.valid_from}
            {" · "}unit basis: {performanceReport.reference_unit_costs.unit_basis?.fabric_per_roll || "roll"} / {performanceReport.reference_unit_costs.unit_basis?.chemicals_per_kg || "kg"}
          </p>
          <p className="mt-1"><strong>Date-range flows:</strong> invoices, payments received, GRV and operating expenses are filtered from {performanceReport.period.start} to {performanceReport.period.end}. Customer Outstanding is a historical balance as at {performanceReport.period.end}.</p>
          <p className="mt-1"><strong>Live balances:</strong> Stock Ready to Sell, chemicals, glue, fabric and plastic are current ERP quantities valued as at {performanceReport.as_at_date || performanceReport.period.end}. Historical snapshots preserve those balances as recorded when the PDF was generated.</p>
          <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-slate-600">
            {performanceReport.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </section>
        <section aria-label="Saved performance report snapshots" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm" data-testid="performance-report-snapshot-history">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="font-bold text-slate-900">Saved report history</h2>
              <p className="text-xs text-slate-500">Each PDF export stores an immutable copy of its totals, reference costs and live balances.</p>
            </div>
            <History size={18} className="text-slate-500" />
          </div>
          {performanceSnapshotError && <p role="alert" className="m-3 rounded border border-red-200 bg-red-50 p-2 text-sm text-red-700">{performanceSnapshotError}</p>}
          {performanceSnapshots.length ? (
            <div className="divide-y divide-slate-100">
              {performanceSnapshots.slice(0, 20).map((snapshot) => (
                <div key={snapshot.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-sm">
                    <p className="font-semibold text-slate-800">{snapshot.period_start} to {snapshot.period_end}</p>
                    <p className="text-xs text-slate-500">
                      Generated {snapshot.generated_at ? new Date(snapshot.generated_at).toLocaleString("en-ZA") : "—"}
                      {" · "}As at {snapshot.as_at_date || "—"}
                      {" · "}Costs {snapshot.reference_cost_version}
                      {" · "}Capital {formatPerformanceMoney(snapshot.company_capital ?? snapshot.report?.kpis?.company_capital)}
                    </p>
                  </div>
                  <button type="button" onClick={() => openPerformanceSnapshot(snapshot.id)} disabled={performanceSnapshotLoading} className="inline-flex min-h-9 items-center justify-center gap-2 self-start rounded-md border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:self-auto" data-testid={`performance-report-open-snapshot-${snapshot.id}`}>
                    {performanceSnapshotLoading ? <RefreshCw size={14} className="animate-spin" /> : <History size={14} />}
                    {performanceSelectedSnapshotId === snapshot.id ? "Opened" : "Open saved report"}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="px-4 py-5 text-sm text-slate-500">{performanceSnapshotsLoading || performanceSnapshotLoading ? "Loading saved reports..." : "No PDF snapshots have been saved yet."}</p>
          )}
        </section>
      </>}
      {viewMode === "daily" && report?.unassigned_fuel_expenses?.length > 0 && (
        <div role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {report.unassigned_fuel_expenses.length} fuel/diesel expense{report.unassigned_fuel_expenses.length === 1 ? "" : "s"} ha{report.unassigned_fuel_expenses.length === 1 ? "s" : "n"} no vehicle assigned. Their amounts are included in Diesel Usage and Total Diesel; assign the correct vehicle in <Link className="font-semibold underline" to="/expenses">Expenses</Link>.
          <ul className="mt-1 list-inside list-disc text-xs">
            {report.unassigned_fuel_expenses.map((expense, index) => (
              <li key={`${expense.description}-${index}`}>{expense.description || "Fuel expense"} — {formatMoney(expense.amount)}</li>
            ))}
          </ul>
        </div>
      )}
      {viewMode === "daily" && report?.pending_invoices?.length > 0 && (
        <div role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {report.pending_invoices.length} invoice draft{report.pending_invoices.length === 1 ? "" : "s"} recorded on this date do not yet have an invoice number, so they are not counted as sent invoices.
          <ul className="mt-1 list-inside list-disc text-xs">
            {report.pending_invoices.map((invoice) => (
              <li key={invoice.id}>{invoice.client_name || "Client not set"} — {formatMoney(invoice.amount)}</li>
            ))}
          </ul>
        </div>
      )}

      {viewMode === "daily" && loading && <div role="status" className="daily-report-loading">Generating daily report...</div>}
      {viewMode === "daily" && !loading && !report && !error && <div role="status" className="daily-report-loading">Select a date and generate the daily report to view or download it.</div>}
      {viewMode === "daily" && report?.can_exclude_payments && report.date === today() && (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Global Owner · SuperIQFoam · today only. Removing a payment here hides it from this report; it does not delete the payment record.
        </p>
      )}
      {viewMode === "daily" && report && <div className="daily-report-paper">
        <header className="daily-report-heading">
          <div className="daily-report-company">{companyName}</div>
          <div className="daily-report-title">DAILY REPORT</div>
          <div className="daily-report-meta">
            <span><strong>Date:</strong> {reportDate}</span>
            <span><strong>Day:</strong> {report?.day || ""}</span>
            <span><strong>Company:</strong> {companyName}</span>
          </div>
        </header>
        <ReportTables
          report={report}
          onExcludePayment={excludePaymentFromDailyReport}
          excludingPaymentId={excludingPaymentId}
          onVoidBankDeposit={voidBankDepositFromDailyReport}
          voidingDepositId={voidingDepositId}
        />
      </div>}
    </div>
  );
}
