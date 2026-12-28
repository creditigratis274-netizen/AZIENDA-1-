import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Activity, ArrowLeft, ArrowUpRight, BadgeDollarSign, Bell, BellRing, BookOpen, Building2,
  CalendarDays, Check, CheckCircle2, Circle, ClipboardList, Clock3, Copy, ExternalLink, Files,
  Factory, FilePlus2, Gauge, LayoutDashboard, Lightbulb, Package, Plus, RefreshCw,
  Search, Settings2, Sparkles, Target, Trash2, Users, X, ChartNoAxesCombined,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { api, apiError } from "@/lib/api";
import { companyProfileName } from "@/lib/company";
import { fmtDate, fmtMoney, newKey, today, TZ } from "@/lib/format";
import { nexusBusinessAccess } from "@/lib/nexusPermissions.mjs";
import { hasFinancialActivity, salesProfitChartData } from "@/lib/salesProfitChart.mjs";
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  NEXUS_PROMPT_CATEGORIES,
  NEXUS_QUICK_ACTIONS,
  readNexusState,
  writeNexusState,
} from "@/lib/nexusWorkspace.mjs";
import "./Nexus.css";
import SalesProfit from "@/pages/SalesProfit";
import Projects from "@/pages/Projects";
const Calendar = lazy(() => import("@/pages/Calendar"));
const DocumentVault = lazy(() => import("@/pages/DocumentVault"));
const FinancialIntelligence = lazy(() => import("@/pages/FinancialIntelligence"));
const NEXUS_TABS = new Set(["financial-intelligence"]);

const PERIODS = [
  ["today", "Today"],
  ["week", "This week"],
  ["month", "This month"],
  ["year", "This year"],
  ["custom", "Custom"],
];
const FINANCIAL_SERIES = [
  { key: "payments", label: "Payments", color: "#39ff88", fill: 0.3 },
  { key: "expenses", label: "Expenses", color: "#ff456b", fill: 0.24 },
  { key: "invoiced", label: "Invoiced", color: "#4b78ff", fill: 0.25 },
  { key: "grv", label: "GRV purchases", color: "#b194ff", fill: 0.22 },
];
const INPUT_CLASS = "w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-sm text-slate-100 outline-none transition placeholder:text-slate-500 focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/10";
const PANEL_CLASS = "rounded-2xl border border-white/[0.08] bg-[#111522]/90 shadow-[0_16px_50px_rgba(0,0,0,0.18)]";

function getUserId(user) {
  return user?.id || user?._id || user?.user_id || user?.email || user?.username;
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function rangeForPeriod(period, customStart, customEnd) {
  const end = today();
  if (period === "custom") return { start_date: customStart, end_date: customEnd };
  const endDate = new Date(`${end}T12:00:00`);
  const startDate = new Date(endDate);
  if (period === "today") return { start_date: end, end_date: end };
  if (period === "week") {
    startDate.setDate(startDate.getDate() - ((startDate.getDay() + 6) % 7));
  } else if (period === "year") {
    startDate.setMonth(0, 1);
  } else {
    startDate.setDate(1);
  }
  return { start_date: isoDate(startDate), end_date: end };
}

function greetingFor(hour) {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function dateLabel(date) {
  if (!date) return "No date";
  return fmtDate(date);
}

function timeLabel(value) {
  if (!value) return "Not yet refreshed";
  return new Date(value).toLocaleTimeString("en-ZA", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
  });
}

function amountOrUnavailable(value) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return null;
  return fmtMoney(value);
}

function updateBusinessMetrics(business, update) {
  return Object.fromEntries(Object.entries(business).map(([key, value]) => [
    key,
    value && typeof value === "object" && !Array.isArray(value) ? update(value) : value,
  ]));
}

function SectionHeading({ eyebrow, title, action }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        {eyebrow && <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.22em] text-violet-300/70">{eyebrow}</p>}
        <h2 className="text-lg font-semibold tracking-tight text-white">{title}</h2>
      </div>
      {action}
    </div>
  );
}

function SmallButton({ children, onClick, title, className = "", disabled = false, type = "button" }) {
  return (
    <button
      type={type}
      onClick={onClick}
      title={title}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-violet-300/30 hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      {children}
    </button>
  );
}

function TextInput({ value, onChange, placeholder, type = "text", required = false, ...props }) {
  return (
    <input
      {...props}
      type={type}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      required={required}
      className={INPUT_CLASS}
    />
  );
}

function MetricCard({ metric, onRefresh, refreshing }) {
  const Icon = metric.icon || Circle;
  return (
    <article className={`${PANEL_CLASS} group min-w-0 p-4`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-violet-300/15 bg-violet-400/[0.09] text-violet-200">
            <Icon size={16} />
          </span>
          <h3 className="truncate text-sm font-medium text-slate-300">{metric.label}</h3>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label={`Refresh ${metric.label}`}
          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
        </button>
      </div>
      {metric.error && metric.value == null ? (
        <p className="mt-4 text-sm text-rose-300">Unavailable · {metric.error}</p>
      ) : (
        <p className={`mt-4 truncate text-2xl font-semibold tracking-tight ${metric.warning ? "text-amber-200" : "text-white"}`}>
          {metric.loading && metric.value == null ? <span className="inline-block h-7 w-20 animate-pulse rounded-md bg-white/10" /> : metric.value ?? "—"}
        </p>
      )}
      <p className="mt-1 text-xs text-slate-500">{metric.detail || "Verified ERP data"}</p>
      <p className="mt-3 text-[10px] text-slate-600">
        {metric.error && metric.value != null ? `Refresh failed · showing last successful data · ${timeLabel(metric.updatedAt)}` : `Fetched ${timeLabel(metric.updatedAt)}`}
      </p>
    </article>
  );
}

function compactMoney(value) {
  const amount = Number(value);
  const absolute = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (absolute >= 1_000_000) return `${sign}R${(absolute / 1_000_000).toFixed(1)}m`;
  if (absolute >= 10_000) return `${sign}R${Math.round(absolute / 1_000)}k`;
  if (absolute >= 1_000) return `${sign}R${(absolute / 1_000).toFixed(1)}k`;
  return `${sign}R${Math.round(absolute)}`;
}

function FinancialChartTooltip({ active, payload, label }) {
  if (!active || !Array.isArray(payload) || !payload.length) return null;
  const values = payload.filter((entry) => (
    entry.value !== null
    && entry.value !== undefined
    && Number.isFinite(Number(entry.value))
  ));
  if (!values.length) return null;
  return (
    <div className="nexus-chart-tooltip">
      <p className="nexus-chart-tooltip-date">{label}</p>
      <div className="nexus-chart-tooltip-values">
        {values.map((entry) => (
          <div className="nexus-chart-tooltip-row" key={entry.dataKey}>
            <span className="nexus-chart-tooltip-label"><i style={{ "--chart-color": entry.color }} />{entry.name}</span>
            <strong>{fmtMoney(Number(entry.value))}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function FinancialTrendChart({ data, compact = false }) {
  const chartId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const totals = data.reduce((result, row) => {
    FINANCIAL_SERIES.forEach(({ key }) => { result[key] += Number(row[key]) || 0; });
    return result;
  }, Object.fromEntries(FINANCIAL_SERIES.map(({ key }) => [key, 0])));

  return (
    <div className={`nexus-financial-chart ${compact ? "is-compact" : ""}`}>
      <div className="nexus-chart-series-summary" role="group" aria-label="Financial totals for selected period">
        {FINANCIAL_SERIES.map((series) => (
          <div className="nexus-chart-series-card" key={series.key} style={{ "--chart-color": series.color }}>
            <i aria-hidden="true" />
            <span><small>{series.label}</small><strong>{fmtMoney(totals[series.key])}</strong></span>
          </div>
        ))}
      </div>
      <div className="nexus-financial-plot">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 18, right: 12, left: -13, bottom: 4 }}>
          <defs>
            {FINANCIAL_SERIES.map((series) => (
              <linearGradient key={series.key} id={`${chartId}-${series.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={series.color} stopOpacity={series.fill} />
                <stop offset="78%" stopColor={series.color} stopOpacity={series.fill * 0.28} />
                <stop offset="100%" stopColor={series.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke="rgba(148,163,184,.11)" strokeDasharray="3 7" vertical={false} />
          <XAxis
            dataKey="date"
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#8e9ab1", fontSize: 10, fontWeight: 500 }}
            tickMargin={12}
            minTickGap={24}
            interval="preserveStartEnd"
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#8792a9", fontSize: 10 }}
            tickFormatter={compactMoney}
            tickMargin={10}
            width={58}
          />
          <Tooltip content={<FinancialChartTooltip />} cursor={{ stroke: "rgba(201,211,235,.42)", strokeDasharray: "4 5", strokeWidth: 1 }} />
          {FINANCIAL_SERIES.map((series) => (
            <Area
              key={series.key}
              type="monotone"
              dataKey={series.key}
              name={series.label}
              stroke={series.color}
              fill={`url(#${chartId}-${series.key})`}
              strokeWidth={2.4}
              strokeLinecap="round"
              activeDot={{ r: 5, stroke: "#080b14", strokeWidth: 2, fill: series.color }}
              dot={data.length === 1 ? { r: 3, stroke: "#080b14", strokeWidth: 1.5, fill: series.color } : false}
              isAnimationActive
              animationDuration={850}
              animationEasing="ease-out"
              connectNulls={false}
            />
          ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export default function Nexus() {
  const { user, switchCompany } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const userId = getUserId(user);
  const companyId = user?._active_company_id || user?.company_id;
  const access = useMemo(() => nexusBusinessAccess(user), [user]);
  const [prefs, setPrefs] = useState(() => readNexusState(userId));
  const [prefsOwnerId, setPrefsOwnerId] = useState(userId);
  const [dashboardProjects, setDashboardProjects] = useState([]);
  const [dashboardProjectsError, setDashboardProjectsError] = useState("");
  const [activeTab, setActiveTab] = useState(() => {
    const requestedTab = new URLSearchParams(window.location.search).get("tab");
    return NEXUS_TABS.has(requestedTab) ? requestedTab : "financial-intelligence";
  });
  const [query, setQuery] = useState("");
  const [clock, setClock] = useState(() => new Date());
  const [period, setPeriod] = useState("month");
  const [customStart, setCustomStart] = useState(() => `${today().slice(0, 4)}-${today().slice(5, 7)}-01`);
  const [customEnd, setCustomEnd] = useState(today);
  const [business, setBusiness] = useState({});
  const [businessError, setBusinessError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [lastRefreshAttempt, setLastRefreshAttempt] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [switchingCompany, setSwitchingCompany] = useState(false);
  const [preferenceError, setPreferenceError] = useState("");
  const [taskDraft, setTaskDraft] = useState("");
  const [goalDraft, setGoalDraft] = useState("");
  const [habitDraft, setHabitDraft] = useState("");
  const [eventDraft, setEventDraft] = useState({ title: "", date: today() });
  const [projectDraft, setProjectDraft] = useState({ name: "", status: "", priority: "", milestone: "", progress: "" });
  const [projectFormOpen, setProjectFormOpen] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState(null);
  const [promptDraft, setPromptDraft] = useState({ title: "", category: NEXUS_PROMPT_CATEGORIES[0], provider: "General", content: "" });
  const [promptFormOpen, setPromptFormOpen] = useState(false);
  const [editingPromptId, setEditingPromptId] = useState(null);
  const [promptSearch, setPromptSearch] = useState("");
  const [promptCategory, setPromptCategory] = useState("All");
  const [quickActionChoice, setQuickActionChoice] = useState("");
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const inFlight = useRef(false);
  const refreshQueued = useRef(false);
  const latestRefresh = useRef(null);
  const lastRefreshAt = useRef(0);

  const goToTab = useCallback((tab) => {
    const nextTab = NEXUS_TABS.has(tab) ? tab : "financial-intelligence";
    setActiveTab(nextTab);
    setSearchParams({ tab: nextTab }, { replace: true });
  }, [setSearchParams]);
  useEffect(() => {
    const requestedTab = searchParams.get("tab");
    const nextTab = NEXUS_TABS.has(requestedTab) ? requestedTab : "financial-intelligence";
    setActiveTab((current) => current === nextTab ? current : nextTab);
  }, [searchParams]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    const refreshNotificationCount = () => {
      if (document.visibilityState === "hidden") return;
      api.getUncached("/notifications")
        .then((response) => { if (active) setUnreadNotifications(response.unread || 0); })
        .catch((error) => { if (active) toast.error(`Could not load notification count: ${apiError(error)}`); });
    };
    refreshNotificationCount();
    const timer = window.setInterval(refreshNotificationCount, 30_000);
    window.addEventListener("focus", refreshNotificationCount);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshNotificationCount);
    };
  }, [userId]);

  useEffect(() => {
    if (!userId || prefsOwnerId === userId) return;
    setPrefs(readNexusState(userId));
    setPrefsOwnerId(userId);
    setPreferenceError("");
  }, [prefsOwnerId, userId]);

  useEffect(() => {
    if (!userId || prefsOwnerId !== userId) return;
    try {
      writeNexusState(userId, prefs);
      setPreferenceError("");
    } catch (error) {
      setPreferenceError(error instanceof Error ? error.message : "Could not save your NEXUS preferences.");
    }
  }, [prefs, prefsOwnerId, userId]);

  useEffect(() => {
    if (!user?.can_switch_company || user?.is_worker) return undefined;
    let active = true;
    api.getUncached("/companies/profiles")
      .then((result) => {
        if (!active) return;
        const allowed = new Set(user.company_ids || []);
        setProfiles((result || []).filter((profile) => allowed.has(profile.id)));
      })
      .catch((error) => {
        if (active) toast.error(`Could not load available companies: ${apiError(error)}`);
      });
    return () => { active = false; };
  }, [user?.can_switch_company, user?.company_ids, user?.is_worker]);

  const updatePrefs = useCallback((updater) => {
    setPrefs((current) => typeof updater === "function" ? updater(current) : { ...current, ...updater });
  }, []);

  const dateRange = useMemo(
    () => rangeForPeriod(period, customStart, customEnd),
    [period, customStart, customEnd],
  );
  const invalidCustomRange = period === "custom" && (
    !dateRange.start_date
    || !dateRange.end_date
    || dateRange.start_date > dateRange.end_date
  );

  const refreshBusiness = useCallback(async () => {
    if (inFlight.current) {
      refreshQueued.current = true;
      return;
    }
    inFlight.current = true;
    setRefreshing(true);
    setLastRefreshAttempt(new Date().toISOString());
    const fulfilled = [];
    const rejected = [];
    const decorate = (label, value, detail, icon, updatedAt, error, extra = {}) => ({
      label, value, detail, icon, updatedAt, error: error || "", loading: false, ...extra,
    });

    if (invalidCustomRange) {
      inFlight.current = false;
      setRefreshing(false);
      return;
    }

    setBusiness((current) => updateBusinessMetrics(
      current,
      (metric) => ({ ...metric, loading: true, error: "" }),
    ));

    try {
      if (access.owner) {
        const params = period === "custom"
          ? { period, ...dateRange }
          : { period };
        const [dashboardResult, financialReport, productionResult, grvResult] = await Promise.all([
          api.getUncached("/dashboard", params)
            .then((value) => ({ value }), (error) => ({ error })),
          api.getUncached("/reports/financial", {
            period: "custom",
            ...dateRange,
            mode: "expenses_only",
            company_id: companyId,
          }),
          api.getUncached("/production/daily", { page: 1, page_size: 1 })
            .then((value) => ({ value }), (error) => ({ error })),
          api.getUncached("/grvs/dashboard", { date_from: dateRange.start_date, date_to: dateRange.end_date })
            .then((value) => ({ value }), (error) => ({ error })),
        ]);
        const dashboard = dashboardResult.value || {};
        const finance = financialReport?.summary;
        if (!finance || typeof finance !== "object") {
          throw new Error("The financial report returned no summary for this company and date range.");
        }
        const updatedAt = new Date().toISOString();
        fulfilled.push("owner-financial-report");
        const nextBusiness = {
          sales: decorate("Total invoiced", amountOrUnavailable(finance.total_invoices), PERIODS.find(([id]) => id === period)?.[1], undefined, updatedAt),
          revenue: decorate("Payments received", amountOrUnavailable(finance.payments_received), PERIODS.find(([id]) => id === period)?.[1], undefined, updatedAt),
          expenses: decorate("Expenses", amountOrUnavailable(finance.expenses), PERIODS.find(([id]) => id === period)?.[1], undefined, updatedAt),
          grvPurchases: decorate("GRV purchases", amountOrUnavailable(finance.grv), PERIODS.find(([id]) => id === period)?.[1], undefined, updatedAt),
          outstanding: dashboardResult.error
            ? decorate("Outstanding balance", null, "Current balance", undefined, null, apiError(dashboardResult.error))
            : decorate("Outstanding balance", amountOrUnavailable(dashboard.outstanding), "Current balance", undefined, updatedAt),
          stock: dashboardResult.error
            ? decorate("Finished stock", null, "Current quantity", undefined, null, apiError(dashboardResult.error))
            : decorate("Finished stock", dashboard.finished_stock, "Current quantity", undefined, updatedAt),
          lowStock: dashboardResult.error
            ? decorate("Low stock alerts", null, "Items requiring attention", undefined, null, apiError(dashboardResult.error))
            : decorate("Low stock alerts", Array.isArray(dashboard.low_stock) ? dashboard.low_stock.length : null, "Items requiring attention", undefined, updatedAt, "", { warning: Boolean(dashboard.low_stock?.length) }),
          production: productionResult.error
            ? decorate("Production this month", null, "Reported production blocks", undefined, null, apiError(productionResult.error))
            : decorate(
              "Production this month",
              Number(productionResult.value.month?.total_blocks ?? 0).toLocaleString(),
              `Reported blocks · ${Number(productionResult.value.pieces?.month?.total_production || 0).toLocaleString()} finished PCS (${Number(productionResult.value.pieces?.month?.stock_received || 0).toLocaleString()} Stock Received + ${Number(productionResult.value.pieces?.month?.pcs_out || 0).toLocaleString()} PCS OUT)`,
              undefined,
              updatedAt,
            ),
          grvs: grvResult.error
            ? decorate("Goods received", null, PERIODS.find(([id]) => id === period)?.[1], undefined, null, apiError(grvResult.error))
            : decorate("Goods received", grvResult.value.total_grvs ?? null, PERIODS.find(([id]) => id === period)?.[1], undefined, updatedAt),
          recentInvoices: Array.isArray(dashboard.recent_invoices)
            ? dashboard.recent_invoices.slice(0, 5).map((invoice) => ({
              id: invoice.id,
              number: invoice.number,
              customer: invoice.customer_name,
              date: invoice.date,
              status: invoice.status,
            }))
            : [],
          trendChart: salesProfitChartData(financialReport.daily, period),
        };
        setBusiness((current) => {
          if (productionResult.error && current.production) {
            nextBusiness.production = { ...current.production, error: apiError(productionResult.error) };
          }
          if (grvResult.error && current.grvs) {
            nextBusiness.grvs = { ...current.grvs, error: apiError(grvResult.error) };
          }
          return nextBusiness;
        });
        setBusinessError("");
      } else {
        const requests = [];
        const args = { start_date: dateRange.start_date, end_date: dateRange.end_date };
        const addRequest = (key, endpoint, params) => requests.push({
          key,
          request: api.getUncached(endpoint, params),
        });
        if (access.stock) addRequest("stock", "/stock");
        if (access.production) addRequest("production", "/production/daily", { page: 1, page_size: 1 });
        if (access.grvs) addRequest("grvs", "/grvs/dashboard", { date_from: args.start_date, date_to: args.end_date });

        const results = await Promise.allSettled(requests.map(({ request }) => request));
        const next = {};
        results.forEach((result, index) => {
          const { key } = requests[index];
          if (result.status === "rejected") {
            rejected.push(key);
            next[key] = decorate(
              key,
              null,
              "Verified ERP data",
              undefined,
              null,
              apiError(result.reason),
            );
            return;
          }
          fulfilled.push(key);
          const resultData = result.value;
          const updatedAt = new Date().toISOString();
          if (key === "stock") {
            const rows = Array.isArray(resultData) ? resultData : resultData.items || [];
            const lowStock = rows.filter((item) => item.low_stock === true || item.is_low_stock === true).length;
            next.stock = decorate("Stock items", rows.length.toLocaleString(), `${lowStock} low-stock items`, undefined, updatedAt, "", { warning: lowStock > 0 });
            next.lowStock = decorate("Low stock alerts", lowStock, "Items requiring attention", undefined, updatedAt, "", { warning: lowStock > 0 });
          } else if (key === "production") {
            const month = resultData.month || {};
            const pieces = resultData.pieces?.month || {};
            next.production = decorate(
              "Production this month",
              Number(month.total_blocks ?? month.blocks ?? 0).toLocaleString(),
              `Reported blocks · ${Number(pieces.total_production || 0).toLocaleString()} finished PCS (${Number(pieces.stock_received || 0).toLocaleString()} Stock Received + ${Number(pieces.pcs_out || 0).toLocaleString()} PCS OUT)`,
              undefined,
              updatedAt,
            );
          } else if (key === "grvs") {
            next.grvs = decorate("Goods received", resultData.total_grvs ?? 0, PERIODS.find(([id]) => id === period)?.[1], undefined, updatedAt);
          }
        });
        setBusiness((current) => {
          const merged = { ...current, ...next };
          results.forEach((result, index) => {
            if (result.status !== "rejected") return;
            const key = requests[index].key;
            if (current[key]) merged[key] = { ...current[key], loading: false, error: apiError(result.reason) };
          });
          return merged;
        });
        setBusinessError("");
      }
      if (fulfilled.length) {
        const updatedAt = new Date().toISOString();
        setLastRefresh(updatedAt);
        lastRefreshAt.current = Date.now();
      }
      if (!fulfilled.length && rejected.length) {
        toast.error("NEXUS could not refresh any business data. Check your access or connection.");
      }
    } catch (error) {
      const message = apiError(error);
      setBusinessError(message);
      setBusiness((current) => updateBusinessMetrics(
        current,
        (metric) => ({ ...metric, loading: false, error: message }),
      ));
      toast.error(`Business data refresh failed: ${message}`);
    } finally {
      setBusiness((current) => updateBusinessMetrics(
        current,
        (metric) => ({ ...metric, loading: false }),
      ));
      setRefreshing(false);
      inFlight.current = false;
      if (refreshQueued.current) {
        refreshQueued.current = false;
        window.setTimeout(() => latestRefresh.current?.(), 0);
      }
    }
  }, [access, companyId, dateRange, invalidCustomRange, period]);
  latestRefresh.current = refreshBusiness;

  useEffect(() => {
    if (invalidCustomRange) return;
    void refreshBusiness();
  }, [refreshBusiness, companyId, invalidCustomRange]);

  useEffect(() => {
    if (!userId || activeTab !== "overview") return undefined;
    let active = true;
    setDashboardProjects([]);
    setDashboardProjectsError("");
    api.getUncached("/nexus/projects", { scope: "personal" })
      .then((projects) => {
        if (active) setDashboardProjects(Array.isArray(projects) ? projects : []);
      })
      .catch((requestError) => {
        if (active) setDashboardProjectsError(apiError(requestError));
      });
    return () => { active = false; };
  }, [activeTab, userId]);

  useEffect(() => {
    const minutes = prefs.refreshMinutes;
    const timer = minutes ? window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshBusiness();
    }, minutes * 60_000) : null;
    const refreshIfDue = () => {
      if (
        document.visibilityState === "visible"
        && Date.now() - lastRefreshAt.current >= Math.max(60_000, minutes * 60_000)
      ) void refreshBusiness();
    };
    document.addEventListener("visibilitychange", refreshIfDue);
    window.addEventListener("focus", refreshIfDue);
    return () => {
      if (timer) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfDue);
      window.removeEventListener("focus", refreshIfDue);
    };
  }, [prefs.refreshMinutes, refreshBusiness]);

  const saveTask = (event) => {
    event.preventDefault();
    const title = taskDraft.trim();
    if (!title) return;
    updatePrefs((current) => ({
      ...current,
      tasks: [{ id: newKey(), title, done: false, dueDate: today(), createdAt: new Date().toISOString() }, ...current.tasks],
    }));
    setTaskDraft("");
  };

  const saveProject = (event) => {
    event.preventDefault();
    const name = projectDraft.name.trim();
    if (!name) return;
    updatePrefs((current) => ({
      ...current,
      projects: editingProjectId
        ? current.projects.map((project) => project.id === editingProjectId ? {
          ...project,
          name,
          status: projectDraft.status,
          priority: projectDraft.priority,
          milestone: projectDraft.milestone.trim(),
          progress: projectDraft.progress === "" ? null : Number(projectDraft.progress),
          updatedAt: new Date().toISOString(),
        } : project)
        : [{
        id: newKey(),
        name,
        status: projectDraft.status,
        priority: projectDraft.priority,
        milestone: projectDraft.milestone.trim(),
        progress: projectDraft.progress === "" ? null : Number(projectDraft.progress),
        updatedAt: new Date().toISOString(),
      }, ...current.projects],
    }));
    setProjectDraft({ name: "", status: "", priority: "", milestone: "", progress: "" });
    setEditingProjectId(null);
    setProjectFormOpen(false);
  };

  const savePrompt = (event) => {
    event.preventDefault();
    if (!promptDraft.title.trim() || !promptDraft.content.trim()) return;
    updatePrefs((current) => ({
      ...current,
      prompts: editingPromptId
        ? current.prompts.map((prompt) => prompt.id === editingPromptId
          ? { ...prompt, ...promptDraft, title: promptDraft.title.trim(), content: promptDraft.content.trim() }
          : prompt)
        : [{ ...promptDraft, id: newKey(), title: promptDraft.title.trim(), content: promptDraft.content.trim() }, ...current.prompts],
    }));
    setPromptDraft({ title: "", category: NEXUS_PROMPT_CATEGORIES[0], provider: "General", content: "" });
    setEditingPromptId(null);
    setPromptFormOpen(false);
  };

  const saveEvent = (event) => {
    event.preventDefault();
    if (!eventDraft.title.trim() || !eventDraft.date) return;
    updatePrefs((current) => ({
      ...current,
      events: [...current.events, { id: newKey(), title: eventDraft.title.trim(), date: eventDraft.date }]
        .sort((a, b) => a.date.localeCompare(b.date)),
    }));
    setEventDraft({ title: "", date: today() });
  };

  const visibleWidgets = prefs.widgetOrder.filter((widget) => !prefs.hiddenWidgets.includes(widget));
  const searchResults = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return [];
    return [
      ...dashboardProjects.filter((item) => item.name.toLowerCase().includes(term)).map((item) => ({ label: item.name, type: "Project", tab: "projects" })),
      ...prefs.tasks.filter((item) => item.title.toLowerCase().includes(term)).map((item) => ({ label: item.title, type: "Task", tab: "personal" })),
      ...prefs.prompts.filter((item) => `${item.title} ${item.content}`.toLowerCase().includes(term)).map((item) => ({ label: item.title, type: "Prompt", tab: "ai" })),
    ].slice(0, 8);
  }, [dashboardProjects, prefs.prompts, prefs.tasks, query]);

  const matchingPrompts = prefs.prompts.filter((prompt) => {
    const matchesText = `${prompt.title} ${prompt.content}`.toLowerCase().includes(promptSearch.toLowerCase());
    return matchesText && (promptCategory === "All" || prompt.category === promptCategory);
  });
  const greetingName = user?.name?.split(" ")[0] || user?.username?.split("@")[0] || "there";
  const dateText = clock.toLocaleDateString("en-ZA", {
    timeZone: TZ,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const clockText = clock.toLocaleTimeString("en-ZA", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const greetingHour = Number(new Intl.DateTimeFormat("en-ZA", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(clock));
  const dueTasks = prefs.tasks.filter((task) => !task.done && task.dueDate && task.dueDate <= today()).length;
  const authorizedProfiles = [...new Set(user?.company_ids?.length ? user.company_ids : [companyId])]
    .filter(Boolean)
    .map((id) => profiles.find((profile) => profile.id === id) || {
      id,
      name: companyProfileName(id),
    });

  const toggleTask = (taskId) => updatePrefs((current) => ({
    ...current,
    tasks: current.tasks.map((task) => task.id === taskId ? { ...task, done: !task.done } : task),
  }));
  const toggleHabit = (habitId) => updatePrefs((current) => ({
    ...current,
    habits: current.habits.map((habit) => {
      if (habit.id !== habitId) return habit;
      const completedDates = new Set(habit.completedDates || []);
      if (completedDates.has(today())) completedDates.delete(today());
      else completedDates.add(today());
      return { ...habit, completedDates: [...completedDates].slice(-60) };
    }),
  }));
  const changeCompany = async (nextCompany) => {
    if (nextCompany === companyId || !user?.company_ids?.includes(nextCompany)) return;
    setSwitchingCompany(true);
    try {
      await switchCompany(nextCompany, activeTab === "overview" ? "/nexus" : `/nexus?tab=${encodeURIComponent(activeTab)}`);
    } catch (error) {
      toast.error(`Could not switch company: ${apiError(error)}`);
      setSwitchingCompany(false);
    }
  };
  const addHabit = (event) => {
    event.preventDefault();
    const title = habitDraft.trim();
    if (!title) return;
    updatePrefs((current) => ({ ...current, habits: [...current.habits, { id: newKey(), title, completedDates: [] }] }));
    setHabitDraft("");
  };
  const addGoal = (event) => {
    event.preventDefault();
    const title = goalDraft.trim();
    if (!title) return;
    updatePrefs((current) => ({ ...current, goals: [...current.goals, { id: newKey(), title, progress: 0 }] }));
    setGoalDraft("");
  };
  const canUseQuickAction = (action) => action.section === "assistant"
    ? Boolean(user?.is_primary_owner && user?.is_owner && !user?.is_worker && companyId === "superiqfoam")
    : !user?.is_worker || (user.allowed_sections || []).includes(action.section);
  const addQuickAction = () => {
    const action = NEXUS_QUICK_ACTIONS.find((item) => item.id === quickActionChoice);
    if (!action || !canUseQuickAction(action) || prefs.quickActions.some((item) => item.id === action.id)) return;
    updatePrefs((current) => ({ ...current, quickActions: [...current.quickActions, { ...action }] }));
    setQuickActionChoice("");
  };
  const copyPrompt = async (prompt) => {
    try {
      await navigator.clipboard.writeText(prompt.content);
      toast.success("Prompt copied");
    } catch (error) {
      toast.error(`Could not copy prompt: ${error instanceof Error ? error.message : "clipboard unavailable"}`);
    }
  };
  const goToSearchResult = (result) => {
    goToTab(result.tab);
    setQuery("");
  };

  const ownerMetrics = ["sales", "revenue", "expenses", "grvPurchases", "outstanding", "stock", "lowStock", "production", "grvs"];
  const accessibleKeys = Object.entries(access).filter(([key, allowed]) => key !== "owner" && allowed).map(([key]) => key);
  const nonOwnerMetrics = [
    "stock", "lowStock", "production", "grvs",
  ];
  const metrics = access.owner ? ownerMetrics : nonOwnerMetrics;
  const availableMetrics = metrics.filter((key) => business[key]);
  const allBusinessDenied = !access.owner && accessibleKeys.length === 0;
  const invalidTrendChartData = business.trendChart !== undefined && !Array.isArray(business.trendChart);

  const renderBusiness = () => (
    <section className="space-y-5">
      <SectionHeading
        eyebrow="Live business intelligence"
        title="Business pulse"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {access.owner && (
              <>
                <select
                  aria-label="Business reporting period"
                  value={period}
                  onChange={(event) => setPeriod(event.target.value)}
                  className="rounded-xl border border-white/10 bg-[#151a29] px-3 py-2 text-xs text-slate-200 outline-none focus:border-violet-400/60"
                >
                  {PERIODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
                {period === "custom" && <>
                  <input aria-label="Period start date" type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} className="rounded-xl border border-white/10 bg-[#151a29] px-2 py-2 text-xs text-slate-200" />
                  <input aria-label="Period end date" type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} className="rounded-xl border border-white/10 bg-[#151a29] px-2 py-2 text-xs text-slate-200" />
                </>}
              </>
            )}
            <SmallButton onClick={() => void refreshBusiness()} disabled={refreshing || invalidCustomRange}>
              <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} /> Refresh
            </SmallButton>
          </div>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5 text-xs text-slate-400">
        <span className="inline-flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />{companyProfileName(companyId)} · read-only ERP data</span>
        <span>Last successful refresh: {timeLabel(lastRefresh)}</span>
      </div>
      {allBusinessDenied ? (
        <div className={`${PANEL_CLASS} p-6 text-sm text-slate-400`}>No aggregate business data is available for your assigned sections. Financial summaries are restricted to company owners.</div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {invalidCustomRange ? (
              <div className={`${PANEL_CLASS} col-span-full p-6 text-sm text-amber-200`} role="alert">
                The end date must be on or after the start date.
              </div>
            ) : availableMetrics.map((key) => (
              <MetricCard key={key} metric={business[key]} refreshing={refreshing} onRefresh={() => void refreshBusiness()} />
            ))}
            {!invalidCustomRange && !availableMetrics.length && (
              <div className={`${PANEL_CLASS} col-span-full p-6 text-sm text-slate-400`} role="status">
                {refreshing ? "Loading authorized business data…" : businessError ? `Business data unavailable: ${businessError}` : lastRefreshAttempt ? "Business data is currently unavailable." : "Select a period and refresh to load business data."}
              </div>
            )}
          </div>
          {access.owner && invalidTrendChartData && (
            <div className={`${PANEL_CLASS} p-4 text-sm text-rose-200`} role="alert">
              The financial report returned an unsupported chart format. Refresh or try another period.
            </div>
          )}
          {access.owner && !invalidCustomRange && hasFinancialActivity(business.trendChart) && (
            <div className={`${PANEL_CLASS} p-4 sm:p-5`}>
              <div className="mb-4 flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-200">Financial overview</h3>
                  <p className="mt-1 text-xs text-slate-500">{PERIODS.find(([id]) => id === period)?.[1]} · {dateRange.start_date} – {dateRange.end_date}</p>
                </div>
                <span className="text-[10px] text-slate-500">South African rand</span>
              </div>
              <FinancialTrendChart data={business.trendChart} compact />
            </div>
          )}
          {access.owner && business.recentInvoices?.length > 0 && (
            <div className={`${PANEL_CLASS} p-4 sm:p-5`}>
              <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-slate-200">Recent invoices</h3><Link to="/invoices" className="text-xs text-violet-200 hover:text-white">View invoices <ArrowUpRight size={12} className="ml-1 inline" /></Link></div>
              <div className="divide-y divide-white/[0.06]">
                {business.recentInvoices.map((invoice, index) => (
                  <div key={invoice.id || `${invoice.number}-${index}`} className="grid grid-cols-[1fr_auto] gap-3 py-3 text-xs sm:grid-cols-[1fr_1fr_auto_auto]">
                    <span className="truncate font-medium text-slate-200">{invoice.number || "Invoice"}</span>
                    <span className="hidden truncate text-slate-400 sm:block">{invoice.customer || "Customer not recorded"}</span>
                    <span className="text-slate-500">{dateLabel(invoice.date)}</span>
                    <span className="text-right text-slate-400">{invoice.status || "Issued"}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      <div className="text-[11px] text-slate-600">
        Business information is fetched from the existing ERP using your active company and permissions. {prefs.refreshMinutes ? `Automatic refresh every ${prefs.refreshMinutes} min.` : "Automatic refresh is off."}
      </div>
    </section>
  );

  const renderPersonal = () => (
    <section className="grid gap-4 xl:grid-cols-[1.05fr_.95fr]">
      <div className={`${PANEL_CLASS} p-4 sm:p-5`}>
        <SectionHeading eyebrow="Today" title="Tasks & focus" />
        <form onSubmit={saveTask} className="mb-4 flex gap-2">
          <TextInput value={taskDraft} onChange={(event) => setTaskDraft(event.target.value)} placeholder="Add a task for today…" aria-label="New daily task" />
          <button type="submit" className="grid w-11 shrink-0 place-items-center rounded-xl bg-violet-500 text-white transition hover:bg-violet-400" aria-label="Add task"><Plus size={18} /></button>
        </form>
        <div className="space-y-1">
          {prefs.tasks.map((task) => (
            <div key={task.id} className="group flex items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-white/[0.035]">
              <button onClick={() => toggleTask(task.id)} aria-label={task.done ? "Mark task incomplete" : "Complete task"} className={task.done ? "text-emerald-300" : "text-slate-500 hover:text-violet-200"}>
                {task.done ? <CheckCircle2 size={18} /> : <Circle size={18} />}
              </button>
              <span className={`min-w-0 flex-1 truncate text-sm ${task.done ? "text-slate-500 line-through" : "text-slate-200"}`}>{task.title}</span>
              <span className="text-[10px] text-slate-600">{dateLabel(task.dueDate)}</span>
              <button onClick={() => updatePrefs((current) => ({ ...current, tasks: current.tasks.filter((item) => item.id !== task.id) }))} aria-label={`Delete ${task.title}`} className="text-slate-600 opacity-0 transition hover:text-rose-300 group-hover:opacity-100"><Trash2 size={14} /></button>
            </div>
          ))}
          {!prefs.tasks.length && <p className="py-5 text-center text-sm text-slate-500">A clear list is a good place to start.</p>}
        </div>
      </div>
      <div className="space-y-4">
        <div className={`${PANEL_CLASS} p-4 sm:p-5`}>
          <SectionHeading eyebrow="Progress" title="Goals" />
          <form onSubmit={addGoal} className="mb-4 flex gap-2">
            <TextInput value={goalDraft} onChange={(event) => setGoalDraft(event.target.value)} placeholder="Add a goal…" aria-label="New goal" />
            <button type="submit" className="grid w-11 shrink-0 place-items-center rounded-xl border border-white/10 text-violet-200 hover:bg-white/10" aria-label="Add goal"><Plus size={18} /></button>
          </form>
          <div className="space-y-4">
            {prefs.goals.map((goal) => (
              <div key={goal.id}>
                <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                  <span className="truncate text-slate-200">{goal.title}</span>
                  <div className="flex items-center gap-2 text-slate-500">
                    <span>{goal.progress}%</span>
                    <button onClick={() => updatePrefs((current) => ({ ...current, goals: current.goals.filter((item) => item.id !== goal.id) }))} aria-label={`Delete goal ${goal.title}`} className="hover:text-rose-300"><X size={13} /></button>
                  </div>
                </div>
                <input type="range" min="0" max="100" value={goal.progress} onChange={(event) => updatePrefs((current) => ({ ...current, goals: current.goals.map((item) => item.id === goal.id ? { ...item, progress: Number(event.target.value) } : item) }))} aria-label={`${goal.title} progress`} className="h-1.5 w-full accent-violet-400" />
              </div>
            ))}
            {!prefs.goals.length && <p className="text-sm text-slate-500">Add a goal and track progress as you go.</p>}
          </div>
        </div>
        <div className={`${PANEL_CLASS} p-4 sm:p-5`}>
          <SectionHeading eyebrow="Routines" title="Habits" />
          <form onSubmit={addHabit} className="mb-3 flex gap-2">
            <TextInput value={habitDraft} onChange={(event) => setHabitDraft(event.target.value)} placeholder="Add a habit…" aria-label="New habit" />
            <button type="submit" className="grid w-11 shrink-0 place-items-center rounded-xl border border-white/10 text-violet-200 hover:bg-white/10" aria-label="Add habit"><Plus size={18} /></button>
          </form>
          <div className="space-y-1">
            {prefs.habits.map((habit) => {
              const complete = (habit.completedDates || []).includes(today());
              return (
                <div key={habit.id} className="flex items-center gap-3 rounded-lg px-1 py-2">
                  <button onClick={() => toggleHabit(habit.id)} aria-label={complete ? `Undo ${habit.title} for today` : `Complete ${habit.title} for today`} className={complete ? "text-emerald-300" : "text-slate-500 hover:text-violet-200"}>
                    {complete ? <CheckCircle2 size={17} /> : <Circle size={17} />}
                  </button>
                  <span className="flex-1 text-sm text-slate-300">{habit.title}</span>
                  <button onClick={() => updatePrefs((current) => ({ ...current, habits: current.habits.filter((item) => item.id !== habit.id) }))} aria-label={`Delete habit ${habit.title}`} className="text-slate-600 hover:text-rose-300"><Trash2 size={14} /></button>
                </div>
              );
            })}
            {!prefs.habits.length && <p className="text-sm text-slate-500">Small routines add up over time.</p>}
          </div>
        </div>
      </div>
      <div className={`${PANEL_CLASS} p-4 sm:p-5 xl:col-span-2`}>
        <SectionHeading eyebrow="Schedule" title="Upcoming events & reminders" />
        <form onSubmit={saveEvent} className="mb-4 grid gap-2 sm:grid-cols-[1fr_180px_auto]">
          <TextInput value={eventDraft.title} onChange={(event) => setEventDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Event or reminder" aria-label="Event name" />
          <TextInput type="date" value={eventDraft.date} onChange={(event) => setEventDraft((current) => ({ ...current, date: event.target.value }))} aria-label="Event date" />
          <SmallButton type="submit"><Plus size={14} /> Add reminder</SmallButton>
        </form>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {prefs.events.filter((event) => event.date >= today()).slice(0, 6).map((event) => (
            <div key={event.id} className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-cyan-300/[0.08] text-cyan-200"><Clock3 size={16} /></span>
              <div className="min-w-0 flex-1"><p className="truncate text-sm text-slate-200">{event.title}</p><p className="mt-1 text-xs text-slate-500">{dateLabel(event.date)}</p></div>
              <button onClick={() => updatePrefs((current) => ({ ...current, events: current.events.filter((item) => item.id !== event.id) }))} aria-label={`Delete event ${event.title}`} className="text-slate-600 hover:text-rose-300"><X size={14} /></button>
            </div>
          ))}
          {!prefs.events.some((event) => event.date >= today()) && <p className="text-sm text-slate-500">Nothing scheduled yet.</p>}
        </div>
      </div>
      <div className={`${PANEL_CLASS} p-4 sm:p-5 xl:col-span-2`}>
        <SectionHeading eyebrow="Scratchpad" title="Personal notes" />
        <textarea value={prefs.notes} onChange={(event) => updatePrefs((current) => ({ ...current, notes: event.target.value }))} maxLength={12000} rows={5} placeholder="Ideas, notes, or anything you want to keep close…" className={`${INPUT_CLASS} resize-y leading-6`} aria-label="Personal notes" />
      </div>
    </section>
  );

  const renderProjects = () => (
    <section>
      <SectionHeading
        eyebrow="Your work"
        title="Projects"
        action={<SmallButton onClick={() => {
          setEditingProjectId(null);
          setProjectDraft({ name: "", status: "", priority: "", milestone: "", progress: "" });
          setProjectFormOpen(true);
        }}><Plus size={14} /> Add project</SmallButton>}
      />
      {projectFormOpen && (
        <form onSubmit={saveProject} className={`${PANEL_CLASS} mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3`}>
          <p className="text-sm font-semibold text-slate-200 sm:col-span-2 lg:col-span-3">{editingProjectId ? "Edit project details" : "Create a project"}</p>
          <TextInput value={projectDraft.name} onChange={(event) => setProjectDraft((current) => ({ ...current, name: event.target.value }))} placeholder="Project name" aria-label="Project name" required />
          <select value={projectDraft.status} onChange={(event) => setProjectDraft((current) => ({ ...current, status: event.target.value }))} className={INPUT_CLASS} aria-label="Project status">
            <option value="">Status not set</option><option>Planning</option><option>In progress</option><option>On hold</option><option>Completed</option>
          </select>
          <select value={projectDraft.priority} onChange={(event) => setProjectDraft((current) => ({ ...current, priority: event.target.value }))} className={INPUT_CLASS} aria-label="Project priority">
            <option value="">Priority not set</option><option>High</option><option>Medium</option><option>Low</option>
          </select>
          <TextInput value={projectDraft.milestone} onChange={(event) => setProjectDraft((current) => ({ ...current, milestone: event.target.value }))} placeholder="Next milestone (optional)" aria-label="Next milestone" />
          <div className="flex items-center gap-3 rounded-xl border border-white/10 px-3 py-2 text-xs text-slate-400">
            <span>Progress</span><input type="range" min="0" max="100" value={projectDraft.progress || 0} onChange={(event) => setProjectDraft((current) => ({ ...current, progress: event.target.value }))} className="flex-1 accent-violet-400" /><span>{projectDraft.progress || 0}%</span>
          </div>
          <div className="flex gap-2"><SmallButton type="submit"><Check size={14} /> Save project</SmallButton><SmallButton onClick={() => { setProjectFormOpen(false); setEditingProjectId(null); }}><X size={14} /> Cancel</SmallButton></div>
        </form>
      )}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {prefs.projects.map((project) => (
          <article key={project.id} className={`${PANEL_CLASS} p-4 transition hover:-translate-y-0.5 hover:border-violet-300/20`}>
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-[0.18em] text-violet-300/70">Project</p><h3 className="mt-1 truncate font-semibold text-white">{project.name}</h3></div>
              {project.id.startsWith("super-") || project.id === "nexus" || project.id === "atticus-ai" ? null : <button onClick={() => updatePrefs((current) => ({ ...current, projects: current.projects.filter((item) => item.id !== project.id) }))} aria-label={`Delete project ${project.name}`} className="text-slate-600 hover:text-rose-300"><Trash2 size={15} /></button>}
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><p className="text-slate-500">Status</p><p className="mt-1 text-slate-200">{project.status || "Not set"}</p></div>
              <div><p className="text-slate-500">Priority</p><p className="mt-1 text-slate-200">{project.priority || "Not set"}</p></div>
              <div className="col-span-2"><p className="text-slate-500">Next milestone</p><p className="mt-1 truncate text-slate-200">{project.milestone || "Not set"}</p></div>
            </div>
            <div className="mt-4">
              <div className="mb-1.5 flex justify-between text-[10px] text-slate-500"><span>Progress</span><span>{Number.isInteger(project.progress) ? `${project.progress}%` : "Not set"}</span></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]"><div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-300 transition-all" style={{ width: `${project.progress ?? 0}%` }} /></div>
            </div>
            <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
              <span className="text-[10px] text-slate-600">{project.updatedAt ? `Updated ${dateLabel(project.updatedAt.slice(0, 10))}` : "No updates recorded"}</span>
              <button onClick={() => {
                setProjectDraft({
                  name: project.name,
                  status: project.status || "",
                  priority: project.priority || "",
                  milestone: project.milestone || "",
                  progress: project.progress ?? "",
                });
                setEditingProjectId(project.id);
                setProjectFormOpen(true);
              }} className="text-[11px] font-medium text-violet-200 hover:text-white">Edit details</button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );

  const renderAIHub = () => (
    <section className="space-y-5">
      <SectionHeading
        eyebrow="AI Hub"
        title="Prompts & tools"
        action={<SmallButton onClick={() => {
          setEditingPromptId(null);
          setPromptDraft({ title: "", category: NEXUS_PROMPT_CATEGORIES[0], provider: "General", content: "" });
          setPromptFormOpen(true);
        }}><Plus size={14} /> Save prompt</SmallButton>}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { name: "ChatGPT", detail: "Open ChatGPT", href: "https://chatgpt.com", icon: Sparkles, color: "text-emerald-200" },
          { name: "GitHub Copilot", detail: "Open Copilot", href: "https://github.com/copilot", icon: BookOpen, color: "text-cyan-200" },
        ].map((tool) => <a key={tool.name} href={tool.href} target="_blank" rel="noreferrer" className={`${PANEL_CLASS} flex items-center gap-3 p-4 transition hover:border-violet-300/25 hover:bg-white/[0.04]`}><span className={`grid h-10 w-10 place-items-center rounded-xl bg-white/[0.05] ${tool.color}`}><tool.icon size={19} /></span><span className="flex-1"><span className="block text-sm font-semibold text-white">{tool.name}</span><span className="mt-1 block text-xs text-slate-500">{tool.detail}</span></span><ExternalLink size={15} className="text-slate-500" /></a>)}
      </div>
      {promptFormOpen && (
        <form onSubmit={savePrompt} className={`${PANEL_CLASS} grid gap-3 p-4 sm:grid-cols-2`}>
          <p className="text-sm font-semibold text-slate-200 sm:col-span-2">{editingPromptId ? "Edit saved prompt" : "Create a reusable prompt"}</p>
          <TextInput value={promptDraft.title} onChange={(event) => setPromptDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Prompt title" aria-label="Prompt title" required />
          <select value={promptDraft.category} onChange={(event) => setPromptDraft((current) => ({ ...current, category: event.target.value }))} className={INPUT_CLASS} aria-label="Prompt category">{NEXUS_PROMPT_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select>
          <TextInput value={promptDraft.provider} onChange={(event) => setPromptDraft((current) => ({ ...current, provider: event.target.value }))} placeholder="AI provider" aria-label="AI provider" />
          <textarea value={promptDraft.content} onChange={(event) => setPromptDraft((current) => ({ ...current, content: event.target.value }))} placeholder="Write or paste your prompt…" rows={4} className={`${INPUT_CLASS} sm:col-span-2`} aria-label="Prompt content" required />
          <div className="flex gap-2 sm:col-span-2"><SmallButton type="submit"><Check size={14} /> Save prompt</SmallButton><SmallButton onClick={() => { setPromptFormOpen(false); setEditingPromptId(null); }}><X size={14} /> Cancel</SmallButton></div>
        </form>
      )}
      <div className={`${PANEL_CLASS} p-4 sm:p-5`}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" /><input value={promptSearch} onChange={(event) => setPromptSearch(event.target.value)} placeholder="Search saved prompts" aria-label="Search prompts" className={`${INPUT_CLASS} pl-9`} /></div>
          <select value={promptCategory} onChange={(event) => setPromptCategory(event.target.value)} aria-label="Filter prompt category" className="rounded-xl border border-white/10 bg-[#151a29] px-3 py-2.5 text-xs text-slate-300"><option>All</option>{NEXUS_PROMPT_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {matchingPrompts.map((prompt) => (
            <article key={prompt.id} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-medium text-slate-100">{prompt.title}</h3><span className="rounded-full border border-violet-300/15 bg-violet-400/[0.07] px-2 py-0.5 text-[10px] text-violet-200">{prompt.category}</span></div><p className="mt-1 text-[11px] text-slate-500">{prompt.provider || "General"}</p></div>
                <button onClick={() => {
                  setPromptDraft({ title: prompt.title, category: prompt.category, provider: prompt.provider, content: prompt.content });
                  setEditingPromptId(prompt.id);
                  setPromptFormOpen(true);
                }} aria-label={`Edit ${prompt.title}`} className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"><Settings2 size={15} /></button>
                <button onClick={() => void copyPrompt(prompt)} aria-label={`Copy ${prompt.title}`} className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"><Copy size={15} /></button>
                <button onClick={() => updatePrefs((current) => ({ ...current, prompts: current.prompts.filter((item) => item.id !== prompt.id) }))} aria-label={`Delete ${prompt.title}`} className="rounded-lg p-2 text-slate-500 hover:bg-rose-500/10 hover:text-rose-300"><Trash2 size={15} /></button>
              </div>
              <p className="mt-3 line-clamp-4 whitespace-pre-wrap text-xs leading-5 text-slate-400">{prompt.content}</p>
            </article>
          ))}
          {!matchingPrompts.length && <p className="py-5 text-sm text-slate-500">{prefs.prompts.length ? "No prompts match this filter." : "Save useful instructions here to reuse them anywhere."}</p>}
        </div>
      </div>
    </section>
  );

  const renderOverview = () => {
    const metricConfig = {
      sales: { label: "Total sales", icon: Activity, accent: "blue", detail: "For selected period" },
      revenue: { label: "Payments received", icon: Gauge, accent: "green", detail: "For selected period" },
      outstanding: { label: "Outstanding invoices", icon: FilePlus2, accent: "orange", detail: "Current balance" },
      stock: { label: "Stock value", icon: Package, accent: "blue", detail: "Current stock" },
      lowStock: { label: "Low stock alerts", icon: BellRing, accent: "orange", detail: "Items requiring attention" },
      production: { label: "Production", icon: Factory, accent: "cyan", detail: "Reported production blocks" },
      grvs: { label: "Goods received", icon: Building2, accent: "violet", detail: "For selected period" },
    };
    const metricKeys = access.owner
      ? ["sales", "revenue", "outstanding", "stock"]
      : ["stock", "production", "grvs", "lowStock"].filter((key) => accessibleKeys.includes(key));
    const openTasks = prefs.tasks.filter((task) => !task.done);
    const completedTasks = prefs.tasks.length - openTasks.length;
    const taskProgress = prefs.tasks.length ? Math.round((completedTasks / prefs.tasks.length) * 100) : 0;
    const actionIcons = {
      "erp-invoices": FilePlus2,
      "erp-orders": ClipboardList,
      "erp-stock": Package,
      "erp-assistant": Sparkles,
    };
    const promptSuggestions = prefs.prompts.slice(0, 4);

    return (
      <div className="nexus-overview">
        {visibleWidgets.includes("business") && <section className="nexus-metric-grid" aria-label="Business summary">
          {metricKeys.map((key) => {
            const config = metricConfig[key];
            const metric = invalidCustomRange ? {
              label: config.label,
              value: null,
              detail: "End date must be on or after start date.",
            } : business[key] || {
              label: config.label,
              value: null,
              detail: config.detail,
              loading: refreshing,
            };
            const Icon = config.icon;
            return (
              <article key={key} className={`nexus-metric-card nexus-accent-${config.accent}`}>
                <div className="flex items-center justify-between gap-3">
                  <span className="nexus-metric-icon"><Icon size={19} /></span>
                  <span className="nexus-metric-spark" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></span>
                </div>
                <p className="mt-4 text-xs font-medium text-slate-400">{metric.label}</p>
                <p className="mt-1 truncate text-[clamp(1.25rem,2vw,1.8rem)] font-bold tracking-tight text-white">
                  {metric.loading && metric.value == null
                    ? <span className="inline-block h-7 w-24 animate-pulse rounded-md bg-white/10" />
                    : metric.value ?? "—"}
                </p>
                <p className="mt-1 truncate text-[10px] text-slate-500">{metric.error ? `Refresh failed · ${metric.error}` : metric.detail || config.detail}</p>
              </article>
            );
          })}
          {!metricKeys.length && (
            <div className="nexus-panel col-span-full p-5 text-sm text-slate-400">
              Business indicators are unavailable for your assigned sections.
            </div>
          )}
        </section>}

        {(visibleWidgets.includes("business") || visibleWidgets.includes("personal")) && <section className="nexus-middle-grid">
          {visibleWidgets.includes("business") && <article className="nexus-panel nexus-chart-panel">
            <div className="nexus-panel-heading">
              <div className="flex items-center gap-2.5">
                <span className="nexus-heading-icon nexus-icon-violet"><Activity size={17} /></span>
                <div><h2>Business performance</h2><p>{PERIODS.find(([id]) => id === period)?.[1]} · {dateRange.start_date} – {dateRange.end_date}</p></div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {access.owner && <select value={period} onChange={(event) => setPeriod(event.target.value)} aria-label="Business reporting period" className="nexus-select">
                  {PERIODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>}
                {access.owner && period === "custom" && <>
                  <input aria-label="Period start date" type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} className="nexus-select w-[132px] max-w-none" />
                  <input aria-label="Period end date" type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} className="nexus-select w-[132px] max-w-none" />
                </>}
                <button type="button" onClick={() => void refreshBusiness()} disabled={refreshing || invalidCustomRange} aria-label="Refresh business performance" className="nexus-icon-button"><RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /></button>
              </div>
            </div>
            {access.owner && !invalidCustomRange && hasFinancialActivity(business.trendChart) ? (
              <FinancialTrendChart data={business.trendChart} />
            ) : (
              <div className="nexus-chart-empty">
                <p role={invalidCustomRange || businessError || invalidTrendChartData ? "alert" : "status"}>
                  {invalidCustomRange
                    ? "The end date must be on or after the start date."
                    : invalidTrendChartData
                    ? "The financial report returned an unsupported chart format. Refresh or try another period."
                    : refreshing
                    ? "Loading verified ERP data…"
                    : businessError
                      ? `Could not load financial performance: ${businessError}`
                      : access.owner
                        ? "No financial totals were returned for this period. Try refreshing or selecting another period."
                        : "Detailed financial summaries are restricted to company owners."}
                </p>
              </div>
            )}
            {access.owner && business.recentInvoices?.length > 0 && (
              <Link to="/invoices" className="nexus-panel-link">Recent invoices <ArrowUpRight size={13} /></Link>
            )}
          </article>}

          {visibleWidgets.includes("business") && <article className="nexus-panel nexus-production-panel">
            <div className="nexus-panel-heading">
              <div className="flex items-center gap-2.5"><span className="nexus-heading-icon nexus-icon-cyan"><Factory size={17} /></span><div><h2>Production & stock</h2><p>Live ERP snapshot</p></div></div>
              <button type="button" onClick={() => void refreshBusiness()} disabled={refreshing} aria-label="Refresh production and stock" className="nexus-icon-button"><RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /></button>
            </div>
            <div className="nexus-production-stats">
              <div><span className="nexus-production-icon nexus-icon-cyan"><Factory size={20} /></span><span className="nexus-production-label">Production</span><strong>{business.production?.value ?? (refreshing ? "…" : "—")}</strong><small>reported blocks</small></div>
              <div><span className="nexus-production-icon nexus-icon-blue"><Package size={20} /></span><span className="nexus-production-label">Stock items</span><strong>{business.stock?.value ?? (refreshing ? "…" : "—")}</strong><small>{business.lowStock?.value ?? (refreshing ? "…" : "—")} low-stock alerts</small></div>
            </div>
            <div className="nexus-production-footer">
              <span><span className="nexus-status-dot" />{companyProfileName(companyId)}</span>
              <span>{lastRefresh ? `Updated ${timeLabel(lastRefresh)}` : "Waiting for ERP data"}</span>
            </div>
            {businessError && <p role="status" className="mt-3 text-[11px] text-rose-300">{businessError}</p>}
          </article>}

          {visibleWidgets.includes("personal") && <article className="nexus-panel nexus-tasks-panel">
            <div className="nexus-panel-heading">
              <div className="flex items-center gap-2.5"><span className="nexus-heading-icon nexus-icon-blue"><Target size={17} /></span><div><h2>My tasks & personal</h2><p>{openTasks.length} open · {dueTasks} due</p></div></div>
              <button type="button" onClick={() => goToTab("personal")} className="nexus-panel-link">Open <ArrowUpRight size={13} /></button>
            </div>
            <div className="nexus-task-progress">
              <div className="nexus-progress-ring" style={{ "--progress": `${taskProgress * 3.6}deg` }}><span>{taskProgress}%</span></div>
              <div className="nexus-task-list">
                {prefs.tasks.slice(0, 4).map((task) => (
                  <button type="button" key={task.id} onClick={() => toggleTask(task.id)} className={`nexus-task-row ${task.done ? "is-done" : ""}`}>
                    <span className="nexus-task-check">{task.done && <Check size={11} />}</span><span>{task.title}</span>
                  </button>
                ))}
                {!prefs.tasks.length && <button type="button" onClick={() => goToTab("personal")} className="nexus-task-empty">Add your first task <ArrowUpRight size={12} /></button>}
              </div>
            </div>
            <button type="button" onClick={() => goToTab("personal")} className="nexus-add-task"><Plus size={14} /> Add task</button>
          </article>}
        </section>}

        <section className="nexus-bottom-grid">
          {visibleWidgets.includes("projects") && <article style={{ order: prefs.widgetOrder.indexOf("projects") }} className="nexus-panel nexus-projects-panel">
            <div className="nexus-panel-heading">
              <div className="flex items-center gap-2.5"><span className="nexus-heading-icon nexus-icon-violet"><Lightbulb size={17} /></span><div><h2>My projects</h2><p>{dashboardProjects.length} personal projects</p></div></div>
              <button type="button" onClick={() => goToTab("projects")} className="nexus-panel-link">View all <ArrowUpRight size={13} /></button>
            </div>
            <div className="nexus-project-list">
              {dashboardProjects.slice(0, 3).map((project, index) => (
                <button type="button" key={project.id} onClick={() => goToTab("projects")} className="nexus-project-row">
                  <span className={`nexus-project-mark nexus-project-mark-${index}`}><span>{project.name.slice(0, 1)}</span></span>
                  <span className="min-w-0 flex-1"><strong>{project.name}</strong><small>{project.milestone || project.status || "Personal project"}</small></span>
                  <span className="nexus-project-progress"><i style={{ width: `${project.progress ?? 0}%` }} /></span>
                  <span className="nexus-project-percent">{Number.isInteger(project.progress) ? `${project.progress}%` : "—"}</span>
                </button>
              ))}
              {dashboardProjectsError
                ? <p role="alert" className="nexus-project-load-error">Projects unavailable: {dashboardProjectsError}</p>
                : !dashboardProjects.length && <button type="button" onClick={() => goToTab("projects")} className="nexus-task-empty">Create your first project <ArrowUpRight size={12} /></button>}
            </div>
          </article>}

          {visibleWidgets.includes("ai") && <article style={{ order: prefs.widgetOrder.indexOf("ai") }} className="nexus-panel nexus-ai-panel">
            <div className="nexus-panel-heading">
              <div className="flex items-center gap-2.5"><span className="nexus-heading-icon nexus-icon-violet"><Sparkles size={17} /></span><div><h2>AI Hub</h2><p>Saved prompts</p></div></div>
              <button type="button" onClick={() => goToTab("ai")} className="nexus-panel-link">Open hub <ArrowUpRight size={13} /></button>
            </div>
            <div className="nexus-prompt-list">
              {promptSuggestions.map((prompt) => (
                <button type="button" key={prompt.id} onClick={() => goToTab("ai")} className="nexus-prompt-row"><Sparkles size={13} /><span>{prompt.title}</span><ArrowUpRight size={12} /></button>
              ))}
              {!promptSuggestions.length && (
                <button type="button" onClick={() => goToTab("ai")} className="nexus-prompt-empty">Save prompts to keep your favorite AI workflows close <ArrowUpRight size={12} /></button>
              )}
            </div>
            <button type="button" onClick={() => goToTab("ai")} className="nexus-ai-open">Open AI Hub <ArrowUpRight size={13} /></button>
          </article>}

          <article style={{ order: prefs.widgetOrder.length }} className="nexus-panel nexus-actions-panel">
            <div className="nexus-panel-heading">
              <div className="flex items-center gap-2.5"><span className="nexus-heading-icon nexus-icon-amber"><Activity size={17} /></span><div><h2>Quick actions</h2><p>Jump back into your workflow</p></div></div>
            </div>
            <div className="nexus-action-grid">
              {prefs.quickActions.filter(canUseQuickAction).slice(0, 6).map((action) => {
                const Icon = actionIcons[action.id] || ArrowUpRight;
                return <Link key={action.id} to={action.href} className="nexus-action-button"><Icon size={18} /><span>{action.label}</span></Link>;
              })}
              {!prefs.quickActions.filter(canUseQuickAction).length && <button type="button" onClick={() => { goToTab("overview"); setLayoutOpen(true); }} className="nexus-prompt-empty">Add an ERP shortcut <Plus size={12} /></button>}
            </div>
          </article>
        </section>
      </div>
    );
  };

  const navItems = [
    ["overview", "Dashboard", LayoutDashboard],
    ["documents", "Doc", Files],
    ["sales-profit", "Sales & Profit", BadgeDollarSign],
    ["financial-intelligence", "Financial Intelligence", ChartNoAxesCombined],
    ["business", "Business intelligence", Activity],
    ["projects", "Projects", Circle],
    ["ai", "AI Hub", Sparkles],
    ["calendar", "Calendar", CalendarDays],
  ];

  const handleNavigation = (id) => {
    if (id === "documents") {
      goToTab("documents");
      return;
    }
    if (id === "companies") {
      if (authorizedProfiles.length > 1 && user?.can_switch_company) {
        goToTab("overview");
        window.setTimeout(() => document.querySelector(".nexus-company-selector")?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
      } else {
        setLayoutOpen(true);
      }
      return;
    }
    if (id === "calendar") {
      goToTab("calendar");
      return;
    }
    if (id === "notifications") {
      goToTab("personal");
      return;
    }
    if (id === "settings") {
      setLayoutOpen((open) => !open);
      return;
    }
    goToTab(id);
  };

  return (
    <main className={`nexus-page ${activeTab === "financial-intelligence" ? "is-financial-intelligence" : ""}`}>
      <div className={`nexus-layout ${activeTab === "financial-intelligence" ? "is-financial-intelligence" : ""}`}>
        <aside className="nexus-sidebar">
          <button type="button" className="nexus-brand" onClick={() => goToTab("overview")} aria-label="NEXUS Command Center home">
            <span className="nexus-brand-mark"><Sparkles size={23} /></span>
            <span><strong>NEXUS</strong><small>Command Center</small></span>
          </button>
          <div className="nexus-sidebar-caption">WORKSPACE</div>
          <nav className="nexus-side-nav" aria-label="NEXUS sections">
            {navItems.map(([id, label, Icon]) => {
              const selected = id === activeTab
                || (id === "calendar" && activeTab === "personal")
                || (id === "notifications" && activeTab === "personal");
              return (
                <button type="button" key={id} onClick={() => handleNavigation(id)} aria-current={selected ? "page" : undefined} className={`nexus-side-link ${selected ? "is-active" : ""}`}>
                  <Icon size={17} /><span>{label}</span>
                  {id === "notifications" && dueTasks > 0 && <span className="nexus-side-badge">{Math.min(dueTasks, 9)}</span>}
                </button>
              );
            })}
          </nav>
          <div className="nexus-profile">
            <span className="nexus-avatar">{greetingName.slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1"><strong>{user?.name || user?.username || "Workspace owner"}</strong><small>Global owner</small></span>
            <span className="nexus-profile-status" />
          </div>
        </aside>

        <div className="nexus-main">
          <header className="nexus-toolbar">
            <div className="relative min-w-0 flex-1">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search anything…  (⌘ + K)" aria-label="Search NEXUS" className="nexus-search" />
              {query && <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"><X size={14} /></button>}
              {query && (
                <div className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-xl border border-white/10 bg-[#151a29] shadow-2xl">
                  {searchResults.map((result, index) => <button type="button" key={`${result.type}-${result.label}-${index}`} onClick={() => goToSearchResult(result)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-white/[0.06]"><span className="truncate text-sm text-slate-200">{result.label}</span><span className="text-[10px] uppercase tracking-wider text-slate-500">{result.type}</span></button>)}
                  {!searchResults.length && <p className="px-4 py-3 text-sm text-slate-500">No matching personal items.</p>}
                </div>
              )}
            </div>
            <Link to="/" className="nexus-exit-link" aria-label="Exit NEXUS and return to ERP">
              <ArrowLeft size={16} /><span>Back to ERP</span>
            </Link>
            {user?.can_switch_company && !user?.is_worker && authorizedProfiles.length > 1 && (
              <label className="flex min-w-0 max-w-[108px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2 py-2 text-xs text-slate-400 sm:max-w-48 sm:gap-2 sm:px-3">
                <Building2 size={15} className="shrink-0 text-violet-300" />
                <span className="sr-only">Active company</span>
                <select
                  aria-label="Active company"
                  value={companyId}
                  disabled={switchingCompany}
                  onChange={(event) => void changeCompany(event.target.value)}
                  className="min-w-0 max-w-[66px] bg-transparent text-[10px] text-slate-200 outline-none disabled:opacity-50 sm:max-w-36 sm:text-xs"
                >
                  {authorizedProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id} className="bg-[#151a29]">
                      {profile.name || companyProfileName(profile.id)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="nexus-live-status"><i /> Live <small>Updated {timeLabel(lastRefresh)}</small></div>
            <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("erp:open-notifications"))} aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ""}`} className="nexus-toolbar-icon"><Bell size={17} />{unreadNotifications > 0 && <span>{unreadNotifications > 9 ? "9+" : unreadNotifications}</span>}</button>
            <button type="button" onClick={() => void refreshBusiness()} disabled={refreshing || invalidCustomRange} aria-label="Refresh NEXUS business data" title="Refresh business data" className="nexus-toolbar-icon"><RefreshCw size={16} className={refreshing ? "animate-spin" : ""} /></button>
            <button type="button" onClick={() => setLayoutOpen((open) => !open)} aria-label="Dashboard settings" className="nexus-toolbar-icon"><Settings2 size={16} /></button>
          </header>

          {layoutOpen && (
            <section className="nexus-layout-settings" aria-label="Dashboard settings">
              <div className="nexus-refresh-card">
                <span className="nexus-refresh-icon"><RefreshCw size={17} /></span>
                <div className="nexus-refresh-copy">
                  <label htmlFor="nexus-refresh-interval">Automatic refresh</label>
                  <p>Update business data automatically</p>
                </div>
                <select id="nexus-refresh-interval" value={prefs.refreshMinutes} onChange={(event) => updatePrefs((current) => ({ ...current, refreshMinutes: Number(event.target.value) }))} className="nexus-refresh-select">
                  <option value={0}>Off</option><option value={1}>Every minute</option><option value={5}>Every 5 minutes</option><option value={15}>Every 15 minutes</option>
                </select>
                {preferenceError && <p role="alert" className="mt-2 text-xs text-rose-300">Preferences could not be saved: {preferenceError}</p>}
              </div>
            </section>
          )}

          {activeTab === "overview" && (
            <>
              <section className="nexus-hero">
                <div className="nexus-hero-glow" aria-hidden="true" />
                <div className="nexus-hero-building" aria-hidden="true"><span /><span /><span /><span /><span /><span /></div>
                <div className="nexus-hero-copy">
                  <span className="nexus-hero-eyebrow"><Sparkles size={13} /> Your command center</span>
                  <h1>{greetingFor(greetingHour)}, {greetingName}<span>!</span></h1>
                  <p>Here’s your business and personal overview for today.</p>
                </div>
                <div className="nexus-hero-time"><span>Innovation.<br />Efficiency.<br />Growth.</span><small>{dateText}</small><strong>{clockText}</strong></div>
              </section>
              {activeTab === "overview" && renderOverview()}
            </>
          )}

          {activeTab === "documents" && <section className="nexus-tab-content"><Suspense fallback={<div className="nexus-calendar-status">Loading documents…</div>}><DocumentVault embedded /></Suspense></section>}
          {activeTab === "personal" && <section className="nexus-tab-content">{renderPersonal()}</section>}
          {activeTab === "calendar" && <section className="nexus-tab-content"><Suspense fallback={<div className="nexus-calendar-status">Loading calendar…</div>}><Calendar timezone={user?.timezone || "Africa/Johannesburg"} /></Suspense></section>}
          {activeTab === "projects" && <section className="nexus-tab-content"><Projects /></section>}
          {activeTab === "ai" && <section className="nexus-tab-content">{renderAIHub()}</section>}
          {activeTab === "business" && <section className="nexus-tab-content">{renderBusiness()}</section>}
          {activeTab === "sales-profit" && <section className="nexus-tab-content"><SalesProfit /></section>}
          {activeTab === "financial-intelligence" && (
            <Suspense fallback={<div className="nexus-calendar-status">Loading Financial Intelligence…</div>}>
              <FinancialIntelligence
                companyId={companyId}
                companyProfiles={authorizedProfiles}
                onCompanyChange={changeCompany}
                switchingCompany={switchingCompany}
              />
            </Suspense>
          )}

          <footer className="nexus-footer">
            <span><i /> ERP connected <b>·</b> {companyProfileName(companyId)}</span>
            <span>{lastRefreshAttempt ? `Last refresh attempt ${timeLabel(lastRefreshAttempt)}` : "Business data loads securely from your ERP"}</span>
            <span>NEXUS · Secure workspace</span>
          </footer>
        </div>
      </div>
    </main>
  );
}
