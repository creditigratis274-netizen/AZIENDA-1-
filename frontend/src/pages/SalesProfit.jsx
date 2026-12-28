import { useEffect, useMemo, useState } from "react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { motion, useReducedMotion } from "framer-motion";
import {
  BadgeDollarSign, BarChart3, Building2, Calculator, ChevronDown, CircleDollarSign,
  FlaskConical, Landmark, PackageCheck, ReceiptText, RefreshCw, Save, Sparkles,
  TrendingDown, TrendingUp, Users, WalletCards,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { api, apiError } from "@/lib/api";
import { fmtMoney } from "@/lib/format";
import { salesProfitChartData } from "@/lib/salesProfitChart.mjs";

const SECTION_ITEMS = [
  ["overview", "Financial Overview", BarChart3],
  ["sales", "Sales Analytics", BadgeDollarSign],
  ["expenses", "Expenses Analysis", ReceiptText],
  ["payroll", "Salaries & Payroll", Users],
  ["grv", "GRV Analysis", PackageCheck],
  ["calculator", "Profit Calculator", Calculator],
  ["simulation", "Profit Simulation", FlaskConical],
  ["ai", "Profit Intelligence AI", Sparkles],
];

const money = (value) => value === null || value === undefined
  ? "Unavailable"
  : fmtMoney(value);

function periodParams(period, customStart, customEnd) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  if (period === "current") return { period: "monthly", value: `${year}-${String(month + 1).padStart(2, "0")}` };
  if (period === "previous") {
    const previous = new Date(year, month - 1, 1);
    return { period: "monthly", value: `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}` };
  }
  if (period === "quarter") {
    const quarter = Math.floor(month / 3) + 1;
    return { period: "quarterly", value: `${year}-Q${quarter}` };
  }
  if (period === "year") return { period: "yearly", value: String(year) };
  return { period: "custom", start_date: customStart, end_date: customEnd };
}

function groupBy(rows, keyName) {
  const totals = new Map();
  for (const row of rows || []) {
    const key = row[keyName] || "Unassigned";
    totals.set(key, (totals.get(key) || 0) + Number(row.amount || 0));
  }
  return [...totals.entries()].map(([name, amount]) => ({ name, amount }));
}

function AnimatedValue({ value, loading }) {
  const reduceMotion = useReducedMotion();
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    if (loading || reduceMotion || !Number.isFinite(value)) {
      setDisplay(value);
      return undefined;
    }
    const start = 0;
    const duration = 650;
    const started = performance.now();
    let frame;
    const tick = (time) => {
      const progress = Math.min(1, (time - started) / duration);
      setDisplay(start + (value - start) * (1 - Math.pow(1 - progress, 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, loading, reduceMotion]);
  if (loading) return <span className="inline-block h-8 w-28 animate-pulse rounded-lg bg-white/10" />;
  return <>{money(Number.isFinite(display) ? display : null)}</>;
}

function MetricCard({ icon: Icon, label, value, loading, accent = "violet", detail, onClick }) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ y: -3 }}
      className={`sales-profit-metric sales-profit-accent-${accent}`}
    >
      <span className="sales-profit-metric-icon"><Icon size={18} /></span>
      <span className="sales-profit-metric-label">{label}</span>
      <strong><AnimatedValue value={value} loading={loading} /></strong>
      <small>{detail}</small>
    </motion.button>
  );
}

function DataState({ loading, error, empty, children }) {
  if (loading) return <div className="sales-profit-skeleton" aria-label="Loading financial data" />;
  if (error) return <div className="sales-profit-empty sales-profit-error" role="alert">{error}</div>;
  if (empty) return <div className="sales-profit-empty">No verified records are available for this period.</div>;
  return children;
}

export default function SalesProfit() {
  const reduceMotion = useReducedMotion();
  const { user } = useAuth();
  const companyId = user?._active_company_id || user?.company_id;
  const [section, setSection] = useState("overview");
  const [period, setPeriod] = useState("current");
  const [customStart, setCustomStart] = useState(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-01`);
  const [customEnd, setCustomEnd] = useState(new Date().toISOString().slice(0, 10));
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detailRows, setDetailRows] = useState(null);
  const [formulaName, setFormulaName] = useState("Custom Profit 1");
  const [formula, setFormula] = useState(["sales", "subtract", "expenses", "subtract", "salaries"]);
  const [savedFormulas, setSavedFormulas] = useState(() => {
    try { return JSON.parse(localStorage.getItem("nexus:sales-profit:formulas:v1") || "[]"); }
    catch { return []; }
  });
  const [salesIncrease, setSalesIncrease] = useState(10);
  const [transportDecrease, setTransportDecrease] = useState(15);
  const [salaryIncrease, setSalaryIncrease] = useState(5);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api.getUncached("/reports/financial", {
      ...periodParams(period, customStart, customEnd),
      mode: "expenses_only",
      company_id: companyId,
    }).then((data) => {
      if (active) setReport(data);
    }).catch((requestError) => {
      if (active) setError(apiError(requestError));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [period, customStart, customEnd, companyId]);

  const summary = report?.summary || {};
  const transactions = report?.transactions || {};
  const previousSummary = report?.previous_period?.summary || {};
  const chartData = useMemo(
    () => salesProfitChartData(report?.daily, period),
    [period, report],
  );

  const salesByCustomer = useMemo(() => groupBy(transactions.invoices, "customer_name"), [transactions.invoices]);
  const salesByProduct = useMemo(() => {
    const totals = new Map();
    (transactions.invoices || []).forEach((invoice) => {
      (invoice.items || []).forEach((item) => {
        const name = item.product || item.category || item.size || "Unassigned";
        totals.set(name, (totals.get(name) || 0) + Number(item.qty || item.quantity || 0));
      });
    });
    return [...totals.entries()].map(([name, quantity]) => ({ name, quantity }));
  }, [transactions.invoices]);
  const expenseByCategory = useMemo(() => groupBy(transactions.expenses, "category"), [transactions.expenses]);

  const variables = {
    sales: Number(summary.total_invoices || 0),
    expenses: Number(summary.expenses || 0),
    salaries: Number(summary.salaries || 0),
    grv: Number(summary.grv || 0),
  };
  const formulaValue = variables[formula[0]] || 0;
  let calculated = formulaValue;
  for (let index = 1; index < formula.length; index += 2) {
    const operation = formula[index];
    const value = variables[formula[index + 1]] || 0;
    calculated = operation === "subtract" ? calculated - value : calculated + value;
  }
  const formulaMargin = calculated && summary.total_invoices
    ? (calculated / Number(summary.total_invoices)) * 100
    : null;
  const saveFormula = () => {
    const next = { id: crypto.randomUUID(), name: formulaName.trim(), formula: [...formula], version: 1, period, result: calculated };
    if (!next.name) return;
    setSavedFormulas((current) => {
      const updated = [next, ...current].slice(0, 20);
      localStorage.setItem("nexus:sales-profit:formulas:v1", JSON.stringify(updated));
      return updated;
    });
  };

  const transportCost = expenseByCategory.find((row) => /transport|fleet|diesel|fuel/i.test(row.name))?.amount || 0;
  const simulatedSales = Number(summary.total_invoices || 0) * (1 + salesIncrease / 100);
  const simulatedTransport = transportCost * (1 - transportDecrease / 100);
  const simulatedSalaries = Number(summary.salaries || 0) * (1 + salaryIncrease / 100);
  const baselineProfit = Number(summary.actual_profit || 0);
  const simulatedProfit = baselineProfit + (simulatedSales - Number(summary.total_invoices || 0))
    - (transportCost - simulatedTransport) - (simulatedSalaries - Number(summary.salaries || 0));
  const simulatedDifference = simulatedProfit - baselineProfit;

  const openTransactions = (kind, rows) => setDetailRows({ kind, rows: rows || [] });

  const renderMetricGrid = () => (
    <motion.section
      initial={reduceMotion ? false : "hidden"}
      animate="visible"
      variants={{ visible: { transition: { staggerChildren: 0.07 } } }}
      className="sales-profit-metric-grid"
    >
      {[
        ["Total Sales", summary.total_invoices, "blue", BadgeDollarSign, "Verified invoice sales", () => openTransactions("Invoices", transactions.invoices)],
        ["Total Expenses", summary.expenses, "orange", WalletCards, "Recorded operating expenses", () => openTransactions("Expenses", transactions.expenses)],
        ["Salaries", summary.salaries, "cyan", Landmark, "Calculated payroll cost", () => openTransactions("Salaries", transactions.salaries)],
        ["GRV Value", summary.grv, "violet", PackageCheck, "Confirmed, valid GRVs", () => openTransactions("GRVs", transactions.grvs)],
        ["Estimated Profit", summary.actual_profit, "green", CircleDollarSign, summary.profit_status || "Owner-defined estimate", null],
        ["Profit Margin", summary.owner_profit_margin, "green", TrendingUp, "Owner-defined margin", null],
      ].map(([label, value, accent, Icon, detail, onClick], index) => (
        <motion.div key={label} variants={{ hidden: { opacity: 0, y: 12 }, visible: { opacity: 1, y: 0 } }}>
          <MetricCard icon={Icon} label={label} value={value} loading={loading} accent={accent} detail={detail} onClick={onClick} />
        </motion.div>
      ))}
    </motion.section>
  );

  const trendChart = (
    <div className="sales-profit-panel sales-profit-chart-panel">
      <div className="sales-profit-panel-heading">
        <div><h2>Payments, Expenses &amp; Invoiced</h2><p>{period === "year" ? "Monthly totals with activity" : "Daily payments received, expenses and invoiced totals"}</p></div>
        <div className="sales-profit-legend"><span className="sales-profit-payment" />Payments<span className="sales-profit-expense" />Expenses<span className="sales-profit-invoiced" />Invoiced</div>
      </div>
      <DataState loading={loading} error={error} empty={!chartData.length}>
        <div className="h-[260px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="salesProfitPayments" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#39ff88" stopOpacity={0.3}/><stop offset="95%" stopColor="#39ff88" stopOpacity={0}/></linearGradient>
                <linearGradient id="salesProfitExpenses" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#ff365e" stopOpacity={0.24}/><stop offset="95%" stopColor="#ff365e" stopOpacity={0}/></linearGradient>
                <linearGradient id="salesProfitInvoiced" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#315bff" stopOpacity={0.25}/><stop offset="95%" stopColor="#315bff" stopOpacity={0}/></linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(148,163,184,.09)" strokeDasharray="3 5" />
              <XAxis dataKey="date" tick={{ fill: "#7f899f", fontSize: 10 }} />
              <YAxis tick={{ fill: "#7f899f", fontSize: 10 }} tickFormatter={(value) => value >= 1000 ? `R${Math.round(value / 1000)}k` : `R${value}`} />
              <Tooltip contentStyle={{ background: "#151b2d", border: "1px solid rgba(139,126,255,.24)", borderRadius: 10, color: "#fff" }} formatter={(value) => money(value)} />
              <Area type="monotone" dataKey="payments" name="Payments" stroke="#39ff88" fill="url(#salesProfitPayments)" strokeWidth={2.5} />
              <Area type="monotone" dataKey="expenses" name="Expenses" stroke="#ff365e" fill="url(#salesProfitExpenses)" strokeWidth={2.5} />
              <Area type="monotone" dataKey="invoiced" name="Invoiced" stroke="#315bff" fill="url(#salesProfitInvoiced)" strokeWidth={2.5} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </DataState>
    </div>
  );

  const renderSection = () => {
    if (section === "sales") return (
      <div className="sales-profit-grid-two">
        <div className="sales-profit-panel">
          <div className="sales-profit-panel-heading"><div><h2>Sales by Customer</h2><p>Top revenue contributors</p></div></div>
          <DataState loading={loading} error={error} empty={!salesByCustomer.length}>
            <ResponsiveContainer width="100%" height={260}><BarChart data={salesByCustomer.slice(0, 8)} layout="vertical"><CartesianGrid stroke="rgba(148,163,184,.08)" /><XAxis type="number" tick={{ fill:"#7f899f", fontSize:9 }} /><YAxis type="category" dataKey="name" width={110} tick={{ fill:"#aab2c3", fontSize:9 }} /><Tooltip formatter={(value)=>money(value)} contentStyle={{ background:"#151b2d",border:"1px solid rgba(139,126,255,.24)",borderRadius:10 }}/><Bar dataKey="amount" fill="#6f91ff" radius={[0,6,6,0]} onClick={(entry)=>openTransactions("Customer", (transactions.invoices||[]).filter((row)=>row.customer_name===entry.name))}/></BarChart></ResponsiveContainer>
          </DataState>
        </div>
        <div className="sales-profit-panel">
          <div className="sales-profit-panel-heading"><div><h2>Sales by Product / Item</h2><p>Quantity sold in invoiced lines</p></div></div>
          <DataState loading={loading} error={error} empty={!salesByProduct.length}>
            <ResponsiveContainer width="100%" height={260}><BarChart data={salesByProduct.slice(0, 8)}><CartesianGrid stroke="rgba(148,163,184,.08)" /><XAxis dataKey="name" tick={{ fill:"#7f899f", fontSize:8 }} /><YAxis tick={{ fill:"#7f899f", fontSize:9 }} /><Tooltip contentStyle={{ background:"#151b2d",border:"1px solid rgba(139,126,255,.24)",borderRadius:10 }}/><Bar dataKey="quantity" fill="#29d6ae" radius={[6,6,0,0]}/></BarChart></ResponsiveContainer>
          </DataState>
        </div>
        <div className="sales-profit-panel sales-profit-span-two">
          <div className="sales-profit-panel-heading"><div><h2>Invoice Intelligence</h2><p>Available ERP measures</p></div></div>
          <div className="sales-profit-detail-grid">
            <button type="button" onClick={()=>openTransactions("Invoices", transactions.invoices)}><span>Invoice count</span><strong>{summary.invoice_count ?? "Unavailable"}</strong></button>
            <button type="button" onClick={()=>openTransactions("Outstanding invoices", transactions.pending_payments)}><span>Outstanding balance</span><strong>{money(summary.pending_payments)}</strong></button>
            <button type="button" onClick={()=>openTransactions("Payments", transactions.payments)}><span>Average payment</span><strong>{summary.payment_count ? money(Number(summary.payments_received || 0) / summary.payment_count) : "Unavailable"}</strong></button>
          </div>
        </div>
      </div>
    );
    if (section === "expenses") return (
      <div className="sales-profit-grid-two">
        <div className="sales-profit-panel"><div className="sales-profit-panel-heading"><div><h2>Expenses by Category</h2><p>Record categories in the selected period</p></div></div><DataState loading={loading} error={error} empty={!expenseByCategory.length}><ResponsiveContainer width="100%" height={280}><BarChart data={expenseByCategory.slice(0,10)}><CartesianGrid stroke="rgba(148,163,184,.08)" /><XAxis dataKey="name" tick={{fill:"#7f899f",fontSize:8}} /><YAxis tick={{fill:"#7f899f",fontSize:9}} /><Tooltip formatter={(value)=>money(value)} contentStyle={{background:"#151b2d",border:"1px solid rgba(139,126,255,.24)",borderRadius:10}}/><Bar dataKey="amount" fill="#f29a67" radius={[6,6,0,0]} onClick={(entry)=>openTransactions("Expense category", (transactions.expenses||[]).filter((row)=>row.category===entry.name))}/></BarChart></ResponsiveContainer></DataState></div>
        <div className="sales-profit-panel"><div className="sales-profit-panel-heading"><div><h2>Largest Expense Categories</h2><p>Largest amounts are ranked from ERP records</p></div></div><div className="sales-profit-ranking">{[...expenseByCategory].sort((a,b)=>b.amount-a.amount).slice(0,8).map((row,index)=><button type="button" key={row.name} onClick={()=>openTransactions(row.name,(transactions.expenses||[]).filter((item)=>item.category===row.name))}><span>{index+1}</span><strong>{row.name}</strong><b>{money(row.amount)}</b></button>)}</div></div>
      </div>
    );
    if (section === "payroll") return (
      <div className="sales-profit-grid-two">
        <div className="sales-profit-panel"><div className="sales-profit-panel-heading"><div><h2>Payroll Cost</h2><p>Calculated by existing ERP payroll rules</p></div></div><div className="sales-profit-detail-grid"><div><span>Total payroll cost</span><strong>{money(summary.salaries)}</strong></div><div><span>Payroll rows</span><strong>{summary.salary_count ?? "Unavailable"}</strong></div></div></div>
        <div className="sales-profit-panel"><div className="sales-profit-panel-heading"><div><h2>Payroll Records</h2><p>Underlying calculations</p></div></div><DataState loading={loading} error={error} empty={!transactions.salaries?.length}><div className="sales-profit-record-list">{transactions.salaries?.map((row)=><button type="button" key={row.id} onClick={()=>openTransactions("Payroll record",[row])}><span>{row.description || "Employee"}</span><strong>{money(row.amount)}</strong></button>)}</div></DataState></div>
      </div>
    );
    if (section === "grv") return (
      <div className="sales-profit-grid-two">
        <div className="sales-profit-panel"><div className="sales-profit-panel-heading"><div><h2>Confirmed GRV Value</h2><p>VAT-inclusive where officially recorded</p></div></div><div className="sales-profit-detail-grid"><div><span>Total GRV value</span><strong>{money(summary.grv)}</strong></div><div><span>Confirmed GRVs</span><strong>{summary.grv_count ?? "Unavailable"}</strong></div><div><span>Manual review</span><strong>{summary.grv_manual_review_count ?? 0}</strong></div></div></div>
        <div className="sales-profit-panel"><div className="sales-profit-panel-heading"><div><h2>GRV Records</h2><p>Inventory purchases, separate from expenses</p></div></div><DataState loading={loading} error={error} empty={!transactions.grvs?.length && !transactions.grvs_manual_review?.length}><div className="sales-profit-record-list">{[...(transactions.grvs||[]),...(transactions.grvs_manual_review||[])].map((row)=><button type="button" key={row.id} onClick={()=>openTransactions("GRV",[row])}><span>{row.grv_number || row.description || "GRV"}</span><strong>{row.amount === null ? "Manual review" : money(row.amount)}</strong></button>)}</div></DataState></div>
      </div>
    );
    if (section === "calculator") return (
      <div className="sales-profit-grid-two">
        <div className="sales-profit-panel">
          <div className="sales-profit-panel-heading"><div><h2>Custom Profit Formula</h2><p>Hypothetical formula; ERP records remain unchanged</p></div></div>
          <input className="sales-profit-input" value={formulaName} onChange={(event)=>setFormulaName(event.target.value)} aria-label="Formula name"/>
          <div className="sales-profit-formula">
            {formula.map((token,index)=>index%2===0
              ? <select key={index} value={token} onChange={(event)=>setFormula((current)=>current.map((item,itemIndex)=>itemIndex===index?event.target.value:item))}><option value="sales">Sales</option><option value="expenses">Expenses</option><option value="salaries">Salaries</option><option value="grv">GRV</option></select>
              : <select key={index} value={token} onChange={(event)=>setFormula((current)=>current.map((item,itemIndex)=>itemIndex===index?event.target.value:item))}><option value="subtract">Subtract</option><option value="add">Add</option></select>)}
          </div>
          <button type="button" className="sales-profit-primary" onClick={()=>setFormula((current)=>[...current,"subtract","grv"])}>Add variable</button>
          <button type="button" className="sales-profit-primary mt-2" onClick={saveFormula}><Save size={14}/>Save formula</button>
          {savedFormulas.length>0&&<div className="sales-profit-record-list mt-3">{savedFormulas.slice(0,5).map((item)=><div key={item.id} className="grid grid-cols-[1fr_auto] gap-2 border-b border-white/5 py-2"><button type="button" className="text-left" onClick={()=>{setFormulaName(item.name);setFormula([...item.formula]);}}><strong>{item.name}</strong><small className="block text-slate-500">Version {item.version}</small></button><button type="button" className="text-xs text-violet-300" onClick={()=>setSavedFormulas((current)=>{const copy={...item,id:crypto.randomUUID(),name:`${item.name} Copy`,version:item.version+1};const updated=[copy,...current].slice(0,20);localStorage.setItem("nexus:sales-profit:formulas:v1",JSON.stringify(updated));return updated;})}>Duplicate</button></div>)}</div>}
        </div>
        <div className="sales-profit-panel sales-profit-ai">
          <div className="sales-profit-panel-heading"><div><h2>Calculation Result</h2><p>Custom estimate, not accounting profit</p></div></div>
          <motion.strong key={calculated} initial={reduceMotion?false:{opacity:0,y:8}} animate={{opacity:1,y:0}}>{money(calculated)}</motion.strong>
          <p>Margin: {formulaMargin === null ? "Unavailable" : `${formulaMargin.toFixed(2)}%`}</p>
          {savedFormulas[0] && <small>Latest saved: {savedFormulas[0].name} · version {savedFormulas[0].version}</small>}
        </div>
      </div>
    );
    if (section === "simulation") return (
      <div className="sales-profit-panel">
        <div className="sales-profit-panel-heading"><div><h2>Profit Scenario</h2><p>All values are assumptions and never modify ERP data</p></div></div>
        <div className="sales-profit-sliders">
          <label>Sales increase <input type="range" min="-30" max="50" value={salesIncrease} onChange={(e)=>setSalesIncrease(Number(e.target.value))}/><b>{salesIncrease}%</b></label>
          <label>Transport decrease <input type="range" min="-50" max="50" value={transportDecrease} onChange={(e)=>setTransportDecrease(Number(e.target.value))}/><b>{transportDecrease}%</b></label>
          <label>Salary increase <input type="range" min="-30" max="50" value={salaryIncrease} onChange={(e)=>setSalaryIncrease(Number(e.target.value))}/><b>{salaryIncrease}%</b></label>
        </div>
        <div className="sales-profit-detail-grid">
          <div><span>Baseline profit</span><strong>{money(baselineProfit)}</strong></div>
          <div><span>Simulated profit</span><strong>{money(simulatedProfit)}</strong></div>
          <div><span>Difference</span><strong className={simulatedDifference>=0?"text-emerald-300":"text-rose-300"}>{simulatedDifference>=0?"+":""}{money(simulatedDifference)}</strong></div>
        </div>
      </div>
    );
    if (section === "ai") return (
      <motion.div initial={reduceMotion?false:{opacity:0,y:12}} animate={{opacity:1,y:0}} className="sales-profit-panel sales-profit-ai-panel">
        <div className="sales-profit-panel-heading"><div><h2>Profit Intelligence AI</h2><p>Evidence-based analysis status</p></div><Sparkles size={18}/></div>
        <div className="sales-profit-empty">
          <Sparkles size={22}/>
          <strong>AI provider unavailable</strong>
          <p>No AI provider is configured for this module. The current report is not an AI-generated conclusion. Verified evidence is available through the underlying transactions below.</p>
        </div>
        <div className="sales-profit-detail-grid">
          <button type="button" onClick={()=>openTransactions("Sales evidence",transactions.invoices)}><span>Sales evidence</span><strong>{transactions.invoices?.length || 0} invoices</strong></button>
          <button type="button" onClick={()=>openTransactions("Expense evidence",transactions.expenses)}><span>Expense evidence</span><strong>{transactions.expenses?.length || 0} records</strong></button>
          <button type="button" onClick={()=>openTransactions("GRV evidence",transactions.grvs)}><span>Inventory evidence</span><strong>{transactions.grvs?.length || 0} GRVs</strong></button>
        </div>
      </motion.div>
    );
    return (
      <div className="sales-profit-grid-overview">
        {renderMetricGrid()}
        {trendChart}
      </div>
    );
  };

  return (
    <motion.main initial={reduceMotion?false:{opacity:0}} animate={{opacity:1}} className="sales-profit-page">
      <header className="sales-profit-header">
        <div className="sales-profit-title-icon"><TrendingUp size={22}/></div>
        <div><h1>Sales &amp; Profit</h1><p>Financial command center · NEXUS Business Intelligence</p></div>
        <div className="sales-profit-periods">
          <select value={period} onChange={(event)=>setPeriod(event.target.value)} aria-label="Reporting period">
            <option value="current">Current month</option><option value="previous">Previous month</option><option value="quarter">Quarter</option><option value="year">Year</option><option value="custom">Custom range</option>
          </select>
          {period==="custom"&&<><input type="date" value={customStart} onChange={(e)=>setCustomStart(e.target.value)} aria-label="Start date"/><input type="date" value={customEnd} onChange={(e)=>setCustomEnd(e.target.value)} aria-label="End date"/></>}
        </div>
      </header>
      <nav className="sales-profit-subnav" aria-label="Sales and profit sections">
        {SECTION_ITEMS.map(([id,label,Icon])=><button type="button" key={id} className={section===id?"is-active":""} onClick={()=>setSection(id)}><Icon size={14}/><span>{label}</span></button>)}
      </nav>
      <div className="sales-profit-freshness"><span className={error?"is-warning":"is-live"} />{loading?"Loading verified ERP data":error?"Data unavailable":`Refreshed from ERP · ${report?.generated_at ? new Date(report.generated_at).toLocaleTimeString("en-ZA") : "Just now"}`}<b>ZAR</b></div>
      {renderSection()}
      {detailRows&&<motion.aside initial={reduceMotion?false:{x:30,opacity:0}} animate={{x:0,opacity:1}} className="sales-profit-drawer" aria-label={`${detailRows.kind} underlying records`}><div className="sales-profit-drawer-heading"><div><h2>{detailRows.kind}</h2><p>Underlying authorized ERP records</p></div><button type="button" onClick={()=>setDetailRows(null)}>Close</button></div><div className="sales-profit-drawer-list">{detailRows.rows.length?detailRows.rows.map((row,index)=><button type="button" key={row.id||row.number||index} onClick={()=>row.id&&window.open(`/invoices/${row.id}`,"_blank","noopener,noreferrer")}><span>{row.number||row.reference||row.description||row.category||row.grv_number||row.name||row.id||"Record"}</span><b>{row.amount===null?"Manual review":money(row.amount)}</b><small>{row.date||row.received_date||row.customer_name||row.status||""}</small></button>):<p>No underlying records are available.</p>}</div></motion.aside>}
    </motion.main>
  );
}
