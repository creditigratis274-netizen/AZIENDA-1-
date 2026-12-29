import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CalendarDays, Download, Printer, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { today, TZ } from "@/lib/format";
import { createDailyReportPdf, downloadDailyReportPdf } from "@/lib/dailyReportPdf";
import { downloadFinancialReportPdf } from "@/lib/financialReportPdf";
import { buildSuperIqFoamPerformanceReport } from "@/lib/superIqFoamPerformanceReport.mjs";
import { downloadSuperIqFoamPerformanceReportPdf } from "@/lib/superIqFoamPerformanceReportPdf.mjs";
import { companyDailyReportName, companyProfileName } from "@/lib/company";
import { useAuth } from "@/context/AuthContext";
import { Btn } from "@/components/common";

function getNextFinancialRefreshDelay(now = new Date()) {
  const getZonedParts = (date) => Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date).map(({ type, value }) => [type, value]),
  );
  const localNow = getZonedParts(now);
  const nextLocalDate = new Date(Date.UTC(
    Number(localNow.year),
    Number(localNow.month) - 1,
    Number(localNow.day),
  ));
  if (Number(localNow.hour) >= 18) nextLocalDate.setUTCDate(nextLocalDate.getUTCDate() + 1);
  nextLocalDate.setUTCHours(18, 0, 0, 0);

  const getOffset = (date) => {
    const parts = getZonedParts(date);
    return Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    ) - date.getTime();
  };
  let refreshAt = nextLocalDate.getTime();
  refreshAt -= getOffset(new Date(refreshAt));
  refreshAt = nextLocalDate.getTime() - getOffset(new Date(refreshAt));
  return Math.max(0, refreshAt - now.getTime());
}

function formatMoney(value) {
  return `R ${Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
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
  ["salaries", "Salaries", "Calculated gross payroll; monthly fixed pay is prorated to the period"],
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
              <h2 className="mt-1 text-xl font-bold text-slate-900">{report.period === "weekly" ? "Weekly" : "Monthly"} Financial Report</h2>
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

function PerformanceReport({ report, loading, onDownload, downloading }) {
  const summary = report?.summary || {};
  const amount = (value) => value == null ? "Unavailable" : formatMoney(value);
  const metricCards = [
    ["SENDING INVOICE", summary.invoices],
    ["PAYMENTS RECEIVED", summary.payments],
    ["CUSTOMER OUTSTANDING", summary.outstanding],
    ["GRV VALUE", summary.grv],
    ["STOCK VALUE (READY TO SELL)", summary.finishedStockValue],
    ["REMAINING CHEMICAL", summary.chemicalValue],
    ["REMAINING MATERIAL", summary.remainingMaterialValue],
    ["COMPANY CAPITAL", summary.companyCapital],
  ];
  const profitRows = [
    ["A. Sending Invoice Value (Sold)", "Sending Invoice", summary.invoices],
    ["B. Payments Received (Collected)", "Payments Received", summary.payments],
    ["C. Cost of Goods Received (GRV)", "− GRV", summary.grv == null ? null : -summary.grv],
    ["D. Total Expenses", "− Operating Expenses", summary.operatingTotal == null ? null : -summary.operatingTotal],
    ["PROFIT 1 — On Invoiced Sales", "Sending Invoice − GRV − Expenses", summary.profit1],
    ["PROFIT 1B — On Collected Payments", "Payments Received − GRV − Expenses", summary.profit1b],
    ["E. Stock Value (Ready to Sell)", "+ Stock value", summary.finishedStockValue],
    ["F. Total Remaining Material", "+ Remaining material", summary.remainingMaterialValue],
    ["PROFIT 2 — Comprehensive Method (Invoiced)", "Invoice + Stock Value + Remaining Material − GRV − Expenses", summary.profit2],
    ["PROFIT 2B — Comprehensive Method (Collected)", "Payments + Stock Value + Remaining Material − GRV − Expenses", summary.profit2b],
  ];
  return (
    <div className="space-y-4" aria-busy={loading} data-testid="superiqfoam-performance-report">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">Performance Report, Stock Inventory and Profit Calculation · {report?.start} — {report?.end}</p>
        <Btn type="button" onClick={onDownload} disabled={!report || loading || downloading} data-testid="performance-report-download-pdf">
          {downloading ? <RefreshCw size={16} className="animate-spin" /> : <Download size={16} />}
          {downloading ? "Preparing PDF..." : "DOWNLOAD PERFORMANCE PDF"}
        </Btn>
      </div>
      {loading && <div role="status" className="daily-report-loading">Generating SUPERIQFOAM performance report...</div>}
      {!loading && !report && <div role="status" className="daily-report-loading">Select an end date to generate the report.</div>}
      {report && <>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
          {metricCards.map(([label, value]) => (
            <div className="rounded border border-slate-200 bg-white p-3" key={label}>
              <span className="block text-[10px] font-bold text-slate-500">{label}</span>
              <strong className="mt-1 block text-sm text-slate-900">{amount(value)}</strong>
            </div>
          ))}
        </div>
        <section className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-bold text-slate-800">1. KEY VALUES SUMMARY (PERFORMANCE OVERVIEW)</h2>
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="bg-slate-800 text-white"><tr><th className="p-2">Summary Item</th><th className="p-2">Details / Source Note</th><th className="p-2 text-right">Value (R)</th></tr></thead>
            <tbody>
              {[
                ["Sending Invoice", "Total sales invoices issued", summary.invoices],
                ["Payments Received", "Payments actually collected", summary.payments],
                ["Customer Outstanding Balance", "Outstanding balance at report date", summary.outstanding],
                ["GRV Value", "Goods Received Voucher (accepted goods / supplies)", summary.grv],
                ["Stock Value (Ready to Sell)", `Confirmed Zone 2 selling-price value · ${summary.finishedStockPieces ?? "Unavailable"} Pcs`, summary.finishedStockValue],
                ["Remaining Chemical Value (Available)", "Available chemical stock × most-used confirmed GRV price per kg", summary.chemicalValue],
                ["Total Remaining Material Value", "Remaining chemical, glue, fabric and plastic valued from GRV prices", summary.remainingMaterialValue],
                ["Company Capital", "Stock Value + Remaining Chemical + Remaining Material", summary.companyCapital],
              ].map(([label, details, value]) => <tr className="border-b border-slate-200 even:bg-slate-50" key={label}><td className="p-2 font-semibold">{label}</td><td className="p-2">{details}</td><td className="p-2 text-right">{amount(value)}</td></tr>)}
            </tbody>
          </table>
        </section>
        <section className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-bold text-slate-800">2. OPERATING EXPENSES</h2>
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="bg-slate-800 text-white"><tr><th className="p-2">Expense Item</th><th className="p-2">Transcription Notes</th><th className="p-2 text-right">Amount (R)</th></tr></thead>
            <tbody>
              {report.expenseRows.map((row) => <tr className="border-b border-slate-200 even:bg-slate-50" key={row.label}><td className="p-2">{row.label}</td><td className="p-2">{row.label}</td><td className="p-2 text-right">{amount(row.amount)}</td></tr>)}
              <tr className="bg-amber-50 font-bold"><td className="p-2">Total Expenses</td><td className="p-2">Business / fleet expenses + wages</td><td className="p-2 text-right">{amount(summary.operatingTotal)}</td></tr>
            </tbody>
          </table>
        </section>
        <section className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-bold text-slate-800">3. RAW MATERIALS — FABRIC AND PLASTIC</h2>
          <table className="w-full min-w-[650px] text-left text-xs">
            <thead className="bg-slate-800 text-white"><tr><th className="p-2">Material</th><th className="p-2">Unit</th><th className="p-2 text-right">Received</th><th className="p-2 text-right">Available</th><th className="p-2 text-right">Unit Cost</th><th className="p-2 text-right">Available Value</th></tr></thead>
            <tbody>
              {report.materialRows.map((row) => <tr className="border-b border-slate-200 even:bg-slate-50" key={`${row.name}-${row.unit}`}><td className="p-2">{row.name}</td><td className="p-2">{row.unit}</td><td className="p-2 text-right">{row.received}</td><td className="p-2 text-right">{row.available ?? "Unavailable"}</td><td className="p-2 text-right">{amount(row.unitCost)}{row.unitCostGrvCount > 0 && <span className="block text-[10px] text-slate-500">Most-used · {row.unitCostGrvCount} GRVs</span>}</td><td className="p-2 text-right">{amount(row.availableValue)}</td></tr>)}
              {!report.materialRows.length && <tr><td className="p-2" colSpan={6}>No recorded fabric or plastic items.</td></tr>}
            </tbody>
          </table>
        </section>
        <section className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-bold text-slate-800">4. CHEMICAL CALCULATION</h2>
          <table className="mb-4 w-full min-w-[650px] text-left text-xs">
            <thead className="bg-slate-800 text-white"><tr><th className="p-2">Chemical</th><th className="p-2">Packaging</th><th className="p-2 text-right">Total Kg</th><th className="p-2 text-right">Unit Cost (/Kg)</th><th className="p-2 text-right">Total Cost (R)</th></tr></thead>
            <tbody>{report.chemicalGrvRows.map((row, index) => <tr className="border-b border-slate-200 even:bg-slate-50" key={`${row.chemical}-${index}`}><td className="p-2">{row.chemical}</td><td className="p-2">{row.packaging || "—"}</td><td className="p-2 text-right">{row.totalKg ?? "Unavailable"}</td><td className="p-2 text-right">{row.unitCost == null ? "Unavailable" : `${amount(row.unitCost)} / Kg`}<span className="block text-[10px] text-slate-500">{row.unitCostSource}</span></td><td className="p-2 text-right">{amount(row.totalCost)}</td></tr>)}
              {!report.chemicalGrvRows.length && <tr><td className="p-2" colSpan={5}>No confirmed chemical GRVs.</td></tr>}</tbody>
          </table>
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="bg-slate-800 text-white"><tr><th className="p-2">Substance</th><th className="p-2 text-right">Available (Kg)</th><th className="p-2 text-right">Reference Unit Cost</th><th className="p-2 text-right">Estimated Value (R)</th></tr></thead>
            <tbody>{report.chemicalRows.map((row) => <tr className="border-b border-slate-200 even:bg-slate-50" key={row.substance}><td className="p-2">{row.substance}</td><td className="p-2 text-right">{row.availableKg ?? "Unavailable"}</td><td className="p-2 text-right">{row.unitCost == null ? "Unavailable" : `${amount(row.unitCost)} / Kg`}{row.unitCostGrvCount > 0 && <span className="block text-[10px] text-slate-500">Most-used · {row.unitCostGrvCount} GRVs</span>}</td><td className="p-2 text-right">{amount(row.estimatedValue)}</td></tr>)}</tbody>
          </table>
        </section>
        <section className="overflow-x-auto rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-bold text-slate-800">5. PROFIT CALCULATION (TWO COMPARISON METHODS)</h2>
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="bg-slate-800 text-white"><tr><th className="p-2">Calculation Component</th><th className="p-2">Formula / Applied Logic</th><th className="p-2 text-right">Amount (R)</th></tr></thead>
            <tbody>{profitRows.map(([label, formula, value]) => <tr className={`border-b border-slate-200 ${label.startsWith("PROFIT") ? "bg-amber-50 font-bold" : "even:bg-slate-50"}`} key={label}><td className="p-2">{label}</td><td className="p-2">{formula}</td><td className="p-2 text-right">{amount(value)}</td></tr>)}</tbody>
          </table>
        </section>
        <section className="rounded-lg border border-slate-300 bg-slate-50 p-4 text-xs leading-5 text-slate-700">
          <h2 className="mb-1 font-bold">Final arithmetic check</h2>
          <p>Sending Invoice {amount(summary.invoices)}; Payments Received {amount(summary.payments)}; Customer Outstanding Balance {amount(summary.outstanding)}; GRV {amount(summary.grv)}; Stock Value {amount(summary.finishedStockValue)}; Remaining Material {amount(summary.remainingMaterialValue)}.</p>
          {report.notes.map((note) => <p key={note}>{note}</p>)}
        </section>
      </>}
    </div>
  );
}

export default function DailyReport() {
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState("daily");
  const [reportDate, setReportDate] = useState(today());
  const [weekDate, setWeekDate] = useState(today());
  const [monthValue, setMonthValue] = useState(today().slice(0, 7));
  const [performanceEndDate, setPerformanceEndDate] = useState(today());
  const [accountingMode, setAccountingMode] = useState("expenses_only");
  const [transactionCategory, setTransactionCategory] = useState("all");
  const [reportCompany, setReportCompany] = useState(user?.company_id || "");
  const [report, setReport] = useState(null);
  const [financialReport, setFinancialReport] = useState(null);
  const [performanceReport, setPerformanceReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [financialLoading, setFinancialLoading] = useState(false);
  const [performanceLoading, setPerformanceLoading] = useState(false);
  const [performanceDownloading, setPerformanceDownloading] = useState(false);
  const [error, setError] = useState("");
  const [performanceError, setPerformanceError] = useState("");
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
  const canViewSuperIqFoamReport = accessibleCompanies.includes("superiqfoam");

  useEffect(() => {
    if (!accessibleCompanies.includes(reportCompany)) {
      setReportCompany(user?.company_id || accessibleCompanies[0] || "");
    }
  }, [reportCompany, user?.company_id, user?.company_ids]);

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

  const financialValue = viewMode === "monthly" ? monthValue : weekDate;
  useEffect(() => {
    if (viewMode !== "weekly" && viewMode !== "monthly") return undefined;
    let active = true;
    let requestInFlight = false;
    let refreshQueued = false;
    const loadFinancialReport = async (clearReport = false) => {
      if (!active) return;
      if (requestInFlight) {
        refreshQueued = true;
        return;
      }
      requestInFlight = true;
      setFinancialLoading(true);
      if (clearReport) {
        setFinancialReport(null);
        setError("");
      }
      try {
        const data = await api.getUncached("/reports/financial", {
          period: viewMode, value: financialValue, mode: accountingMode,
          company_id: reportCompany,
        });
        if (active) {
          setFinancialReport(data);
          setError("");
        }
      } catch (requestError) {
        if (active) setError(apiError(requestError));
      } finally {
        if (active) setFinancialLoading(false);
        requestInFlight = false;
        if (active && refreshQueued && document.visibilityState === "visible") {
          refreshQueued = false;
          void loadFinancialReport();
        }
      }
    };
    loadFinancialReport(true);
    const refresh = () => loadFinancialReport();
    let refreshTimeout;
    const scheduleDailyRefresh = () => {
      refreshTimeout = window.setTimeout(() => {
        void loadFinancialReport();
        if (active) scheduleDailyRefresh();
      }, getNextFinancialRefreshDelay());
    };
    scheduleDailyRefresh();
    window.addEventListener("erp:data-changed", refresh);
    return () => {
      active = false;
      window.clearTimeout(refreshTimeout);
      window.removeEventListener("erp:data-changed", refresh);
    };
  }, [viewMode, financialValue, accountingMode, reportCompany]);

  useEffect(() => {
    if (viewMode !== "performance") return undefined;
    let active = true;
    setPerformanceLoading(true);
    setPerformanceReport(null);
    setPerformanceError("");
    api.getUncached("/reports/superiqfoam-performance", {
      end_date: performanceEndDate,
      company_id: "superiqfoam",
    }, { timeout: 90000 }).then((data) => {
      if (!active) return;
      const reportData = buildSuperIqFoamPerformanceReport({
        financial: data.financial,
        stock: data.stock,
        prices: data.prices,
        companyInventory: data.company_inventory,
        grvs: data.grvs,
        chemicalSheet: data.chemical_sheet,
        chemicalGrvs: data.chemical_grvs,
        endDate: data.end_date,
      });
      setPerformanceReport(reportData);
    }).catch((requestError) => {
      if (active) setPerformanceError(apiError(requestError));
    }).finally(() => {
      if (active) setPerformanceLoading(false);
    });
    return () => { active = false; };
  }, [viewMode, performanceEndDate]);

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
    setPerformanceDownloading(true);
    try {
      await downloadSuperIqFoamPerformanceReportPdf(performanceReport);
    } catch (pdfError) {
      toast.error(apiError(pdfError));
    } finally {
      setPerformanceDownloading(false);
    }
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
          <h1 className="text-3xl font-bold text-slate-900 sm:text-4xl">{viewMode === "daily" ? "Daily Report" : viewMode === "performance" ? "SUPERIQFOAM Performance Report" : `${viewMode === "weekly" ? "Weekly" : "Monthly"} Financial Report`}</h1>
          <p className="mt-1 text-base text-slate-600">{viewMode === "daily" ? companyName : viewMode === "performance" ? "SUPERIQFOAM · Performance, stock inventory and profit calculation" : `${companyProfileName(reportCompany)} · company-scoped financial summary`}</p>
        </div>
      </div>
      <nav className="flex gap-2 border-b border-slate-200 pb-2" aria-label="Report period">
        {["daily", "weekly", "monthly"].map((period) => <button type="button" key={period} onClick={() => {
          if (period !== viewMode) {
            reportRequestId.current += 1;
            setReport(null);
            setLoading(false);
            setError("");
            setViewMode(period);
          }
        }} className={`rounded-lg px-5 py-3 text-base font-semibold capitalize ${viewMode === period ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`} data-testid={`report-period-${period}`}>{period}</button>)}
        {canViewSuperIqFoamReport && <button type="button" onClick={() => {
          if (viewMode !== "performance") {
            setReport(null);
            setFinancialReport(null);
            setReportCompany("superiqfoam");
            setError("");
            setPerformanceError("");
            setViewMode("performance");
          }
        }} className={`rounded-lg px-5 py-3 text-base font-semibold ${viewMode === "performance" ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`} data-testid="report-period-performance">SUPERIQFOAM</button>}
      </nav>
      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" data-report-controls>
        <label className="block min-w-[220px]">
          <span className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-700"><CalendarDays size={17} className="text-primary" /> {viewMode === "daily" ? "Report Date" : viewMode === "weekly" ? "Select a date in the week" : viewMode === "performance" ? "Report end date" : "Report month"}</span>
          <input
            type={viewMode === "monthly" ? "month" : "date"}
            aria-label={viewMode === "monthly" ? "Report month" : viewMode === "performance" ? "Performance report end date" : "Report date"}
            data-testid={viewMode === "performance" ? "performance-report-date" : "daily-report-date"}
            value={viewMode === "daily" ? reportDate : viewMode === "weekly" ? weekDate : viewMode === "performance" ? performanceEndDate : monthValue}
            onChange={(event) => {
              const selected = event.target.value || (viewMode === "monthly" ? today().slice(0, 7) : today());
              if (viewMode === "daily") {
                reportRequestId.current += 1;
                setReport(null);
                setLoading(false);
                setError("");
                setReportDate(selected);
              } else if (viewMode === "weekly") setWeekDate(selected);
              else if (viewMode === "performance") setPerformanceEndDate(selected);
              else setMonthValue(selected);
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
      </div>
      {(viewMode === "weekly" || viewMode === "monthly") && (
        <p role="status" className="text-lg font-bold text-red-600" data-testid="financial-report-refresh-info">
          This report loads when opened and automatically refreshes every day at 6:00 PM (South Africa time) while this page is open.
        </p>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {viewMode === "performance" && performanceError && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <span>{performanceError}</span>
        </div>
      )}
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
      {viewMode === "performance" && <PerformanceReport
        report={performanceReport}
        loading={performanceLoading}
        onDownload={downloadPerformancePdf}
        downloading={performanceDownloading}
      />}
      {(viewMode === "weekly" || viewMode === "monthly") && <FinancialReport
        report={financialReport}
        mode={accountingMode}
        onModeChange={setAccountingMode}
        category={transactionCategory}
        onCategoryChange={setTransactionCategory}
        companies={accessibleCompanies}
        selectedCompany={reportCompany}
        onCompanyChange={setReportCompany}
        loading={financialLoading}
      />}
    </div>
  );
}
