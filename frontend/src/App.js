import "@/App.css";
import { Component, lazy, Suspense, useEffect } from "react";
import * as Sentry from "@sentry/react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "next-themes";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import Layout from "@/components/Layout";
import { pageLoaders } from "@/lib/pageLoaders";
import { api } from "@/lib/api";
import { today, TZ } from "@/lib/format";
import { createDailyReportPdf } from "@/lib/dailyReportPdf";
import { isNexusGlobalOwner } from "@/lib/nexusPermissions.mjs";
import { canAccessAssistant } from "@/lib/assistantAccess.mjs";

const AuthCallback = lazy(() => import("@/pages/AuthCallback"));
const Login = lazy(() => import("@/pages/Login"));
const SharedInvoice = lazy(() => import("@/pages/SharedInvoice"));
const SharedWarehouseReport = lazy(() => import("@/pages/SharedWarehouseReport"));
const Dashboard = lazy(pageLoaders["/"]);
const Assistant = lazy(pageLoaders["/assistant"]);
const Customers = lazy(pageLoaders["/customers"]);
const Suppliers = lazy(pageLoaders["/suppliers"]);
const ClientPayments = lazy(pageLoaders["/client-payments"]);
const ExpressClientPayments = lazy(pageLoaders["/express-client-payments"]);
const Intercompany = lazy(pageLoaders["/intercompany"]);
const InvoiceList = lazy(pageLoaders["/invoices"]);
const InvoiceEditor = lazy(pageLoaders["/invoices/new"]);
const ExpressInvoiceList = lazy(pageLoaders["/express-invoices"]);
const ExpressInvoiceEditor = lazy(pageLoaders["/express-invoices/new"]);
const Orders = lazy(pageLoaders["/orders"]);
const Stock = lazy(pageLoaders["/stock"]);
const Production = lazy(pageLoaders["/production"]);
const MonthlyChemicalSheet = lazy(pageLoaders["/production/monthly-sheet"]);
const Warehouses = lazy(pageLoaders["/warehouses"]);
const ChemicalStock = lazy(pageLoaders["/warehouses/chemical"]);
const ChemicalInventory = lazy(pageLoaders["/warehouses/chemical-inventory"]);
const CompanyInventory = lazy(pageLoaders["/company-inventory"]);
const Attendance = lazy(pageLoaders["/attendance"]);
const Fleet = lazy(pageLoaders["/fleet"]);
const Expenses = lazy(pageLoaders["/expenses"]);
const Costs = lazy(pageLoaders["/costs"]);
const GRV = lazy(pageLoaders["/grv"]);
const DailyReport = lazy(pageLoaders["/daily-report"]);
const Settings = lazy(pageLoaders["/settings"]);
const WorkflowBuilder = lazy(pageLoaders["/workflow-builder"]);
const InterfaceCustomization = lazy(pageLoaders["/interface-customization"]);
const Nexus = lazy(() => import("@/pages/Nexus"));

class AppErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    console.error("Application error", error);
    Sentry.captureException(error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <main className="min-h-screen bg-slate-100 p-6">
        <section className="mx-auto mt-12 max-w-lg rounded-xl bg-white p-6 text-center shadow-sm">
          <h1 className="text-xl font-semibold text-slate-900">Something went wrong</h1>
          <p className="mt-2 text-sm text-slate-600">The page could not be displayed. Reload, or go back to the dashboard.</p>
          <div className="mt-4 flex justify-center gap-2">
            <button type="button" onClick={() => window.location.reload()} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white">Reload page</button>
            <button type="button" onClick={() => window.location.replace("/")} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Dashboard</button>
          </div>
        </section>
      </main>
    );
  }
}

class SharedInvoiceErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    Sentry.captureException(error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="min-h-screen bg-slate-100 p-6">
          <section className="mx-auto mt-12 max-w-lg rounded-xl bg-white p-6 text-center shadow-sm">
            <h1 className="text-xl font-semibold text-slate-900">Invoice could not be displayed</h1>
            <p className="mt-2 text-sm text-slate-600">Reload the page or request a new invoice link.</p>
            <button type="button" onClick={() => window.location.reload()} className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white">
              Reload page
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

function ScheduledDailyReportSender({ user }) {
  useEffect(() => {
    if (!user?.is_owner || user?.company_id !== "superiqfoam") return undefined;
    if (localStorage.getItem("daily-report-whatsapp-enabled") !== "true") return undefined;
    const token = (localStorage.getItem("daily-report-whatsapp-token") || "").trim().replace(/^['"]|['"]$/g, "");
    const phone = (localStorage.getItem("daily-report-whatsapp-phone") || "+393932201409").replace(/[^+0-9]/g, "");
    const scheduledTime = localStorage.getItem("daily-report-whatsapp-time") || "17:00";
    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(scheduledTime);
    if (!token || !/^\+[1-9]\d{7,14}$/.test(phone) || !timeMatch) return undefined;

    let active = true;
    let timeoutId;
    const sentDatesKey = "daily-report-whatsapp-sent-dates";

    const scheduleNext = () => {
      const now = new Date();
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: TZ,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }).formatToParts(now);
      const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      const localDate = new Date(Date.UTC(
        Number(values.year),
        Number(values.month) - 1,
        Number(values.day),
        Number(values.hour),
        Number(values.minute),
        Number(values.second),
      ));
      const nextRun = new Date(localDate);
      nextRun.setUTCHours(Number(timeMatch[1]), Number(timeMatch[2]), 0, 0);
      if (nextRun <= localDate) nextRun.setUTCDate(nextRun.getUTCDate() + 1);
      const delay = nextRun.getTime() - localDate.getTime();
      timeoutId = window.setTimeout(async () => {
        if (!active) return;
        const date = today();
        let sentDates = [];
        try { sentDates = JSON.parse(localStorage.getItem(sentDatesKey) || "[]"); } catch (_) {}
        const sentKey = `${date}|${phone}|${scheduledTime}`;
        if (!sentDates.includes(sentKey)) {
          try {
            const report = await api.getUncached("/daily-report", { report_date: date });
            const { blob, filename } = await createDailyReportPdf(report, report.main_invoice_no);
            const form = new FormData();
            form.append("phone", phone);
            form.append("message", `Daily Report ${date}`);
            form.append("invoice_id", `daily-report-${date}`);
            form.append("company_id", "superiqfoam");
            form.append("invoice", blob, filename);
            const response = await fetch("http://127.0.0.1:8765/api/v1/whatsapp", {
              method: "POST",
              headers: { Authorization: `Bearer ${token}` },
              body: form,
            });
            if (!response.ok) throw new Error(`WhatsApp helper returned ${response.status}`);
            sentDates = [sentKey, ...sentDates].slice(0, 30);
            localStorage.setItem(sentDatesKey, JSON.stringify(sentDates));
          } catch (_) {}
        }
        scheduleNext();
      }, delay);
    };

    scheduleNext();
    return () => { active = false; window.clearTimeout(timeoutId); };
  }, [user]);

  return null;
}

function Protected({ children }) {
  const { user, booting } = useAuth();
  const location = useLocation();
  if (booting || user === null) return <RouteLoading />;
  if (!user) return <Navigate to="/login" replace />;
  if (location.pathname.startsWith("/assistant") && !canAccessAssistant(user)) {
    return <Navigate to="/" replace />;
  }
  if (
    location.pathname.startsWith("/settings")
    && (user.is_worker || user.is_global_worker || user.role === "admin")
  ) {
    return <Navigate to="/" replace />;
  }
  if (user.is_worker) {
    const warehousePath = location.pathname.match(/^\/warehouses\/([^/]+)/)?.[1];
    const warehouseSection = warehousePath === "chemical"
      ? user.company_id === "superiqfoam" ? "chemical-usage-log" : "warehouse-chemical"
      : warehousePath === "chemical-inventory"
        ? user.company_id === "superiqfoam" ? "chemicals-quantity" : "warehouse-chemical-inventory"
        : warehousePath === "production-chemical-balance" ? "warehouse-a"
        : ["A", "B", "C"].includes(warehousePath) ? `warehouse-${warehousePath.toLowerCase()}`
          : null;
    const section = location.pathname === "/" ? "dashboard"
      : location.pathname.startsWith("/express-invoices") ? "express-invoices"
      : location.pathname.startsWith("/express-client-payments") ? "express-client-payments"
        : location.pathname.startsWith("/intercompany") ? "intercompany"
        : location.pathname.startsWith("/invoices") ? "invoices"
      : location.pathname.startsWith("/customers") ? "customers"
        : location.pathname.startsWith("/suppliers") ? "suppliers"
            : location.pathname.startsWith("/orders") ? "orders"
              : location.pathname.startsWith("/stock") ? "stock"
                : location.pathname.startsWith("/production/monthly-sheet") ? "superiqfoam-monthly-sheet"
                  : location.pathname.startsWith("/production") ? "production"
                    : location.pathname.startsWith("/company-inventory") ? "company-inventory"
                      : location.pathname.startsWith("/warehouses") ? warehouseSection
                  : location.pathname.startsWith("/attendance") ? "attendance"
                      : location.pathname.startsWith("/fleet") ? "fleet"
                        : location.pathname.startsWith("/expenses") ? "expenses"
                          : location.pathname.startsWith("/grv") ? "grv"
                          : location.pathname.startsWith("/costs") ? "costs"
                            : location.pathname.startsWith("/daily-report") ? "daily-report"
                              : location.pathname.startsWith("/client-payments") ? "client-payments"
                                : location.pathname.startsWith("/settings") ? "settings"
                                  : null;
    const allowedSections = user.allowed_sections || [];
    const hasMonthlySheetAccess = allowedSections.includes("superiqfoam-monthly-sheet")
      || (user.company_id === "superiqfoam"
        && allowedSections.some((section) => ["chemicals-quantity", "chemical-usage-log"].includes(section)));
    if (!section || (section === "superiqfoam-monthly-sheet" ? !hasMonthlySheetAccess : !allowedSections.includes(section))) {
      const landingPath = [
        ["dashboard", "/"],
        ["express-invoices", "/express-invoices"],
        ["express-client-payments", "/express-client-payments"],
        ["intercompany", "/intercompany"],
        ["invoices", "/invoices"],
        ["customers", "/customers"],
        ["suppliers", "/suppliers"],
        ["orders", "/orders"],
        ["stock", "/stock"],
        ["company-inventory", "/company-inventory"],
        ["production", "/production"],
        ["superiqfoam-monthly-sheet", "/production/monthly-sheet"],
        ["chemicals-quantity", "/warehouses/chemical-inventory"],
        ["chemical-usage-log", "/warehouses/chemical"],
        ["warehouse-a", "/warehouses/A"],
        ["warehouse-b", "/warehouses/B"],
        ["warehouse-c", "/warehouses/C"],
        ["warehouse-chemical", "/warehouses/chemical"],
        ["warehouse-chemical-inventory", "/warehouses/chemical-inventory"],
        ["attendance", "/attendance"],
        ["fleet", "/fleet"],
        ["expenses", "/expenses"],
        ["grv", "/grv"],
        ["costs", "/costs"],
        ["daily-report", "/daily-report"],
        ["client-payments", "/client-payments"],
        ["settings", "/settings"],
      ].find(([allowed]) => allowedSections.includes(allowed))?.[1] || "/login";
      return <Navigate to={landingPath} replace />;
    }
  }
  if (user.is_owner && user.company_id === "superiqfoam") {
    return <><ScheduledDailyReportSender user={user} />{children}</>;
  }
  return children;
}

function GlobalOwnerOnly({ children, companyId }) {
  const { user, booting } = useAuth();
  if (booting || user === null) return <RouteLoading />;
  if (!user || (!user.is_primary_owner && !user.is_global_worker) || !user.is_owner || user.is_worker) {
    return <Navigate to="/" replace />;
  }
  if (companyId && (user._active_company_id || user.company_id) !== companyId) {
    return <Navigate to="/" replace />;
  }
  return children;
}

function AssistantAccessOnly({ children }) {
  const { user, booting } = useAuth();
  if (booting || user === null) return <RouteLoading />;
  if (!canAccessAssistant(user)) return <Navigate to="/" replace />;
  return children;
}

function NexusGlobalOwnerOnly({ children }) {
  const { user, booting } = useAuth();
  if (booting || user === null) return <RouteLoading />;
  if (!isNexusGlobalOwner(user)) return <Navigate to="/" replace />;
  return children;
}

function CompanyChemicalPage({ children }) {
  const { user } = useAuth();
  const companyId = user?._active_company_id || user?.company_id;
  if (companyId === "superiqfoam") {
    return <Navigate to="/production/monthly-sheet" replace />;
  }
  if (companyId === "iqfoam-manufactoring") {
    return <Navigate to="/warehouses/production-chemical-balance" replace />;
  }
  return children;
}

function AppRouter() {
  const location = useLocation();
  if (location.hash?.includes("session_id=")) return <Suspense fallback={<RouteLoading />}><AuthCallback /></Suspense>;
  return (
        <Routes>
          <Route path="/login" element={<Suspense fallback={<RouteLoading />}><Login /></Suspense>} />
          <Route path="/worker-access/:token" element={<Suspense fallback={<RouteLoading />}><Login /></Suspense>} />
          <Route path="/junaid-worker/:token" element={<Suspense fallback={<RouteLoading />}><Login /></Suspense>} />
          <Route path="/shared-invoice/:token" element={<SharedInvoiceErrorBoundary><Suspense fallback={<RouteLoading />}><SharedInvoice /></Suspense></SharedInvoiceErrorBoundary>} />
          <Route path="/shared-warehouse-report/:token" element={<Suspense fallback={<RouteLoading />}><SharedWarehouseReport /></Suspense>} />
          <Route path="/nexus/*" element={<Protected><NexusGlobalOwnerOnly><Suspense fallback={<RouteLoading />}><Nexus /></Suspense></NexusGlobalOwnerOnly></Protected>} />
          <Route element={<Protected><Layout /></Protected>}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/assistant" element={<AssistantAccessOnly><Assistant /></AssistantAccessOnly>} />
            <Route path="/customers" element={<Customers />} />
            <Route path="/suppliers" element={<Suppliers />} />
            <Route path="/client-payments" element={<ClientPayments />} />
            <Route path="/express-client-payments" element={<ExpressClientPayments express />} />
            <Route path="/intercompany" element={<Intercompany />} />
            <Route path="/invoices" element={<InvoiceList />} />
            <Route path="/invoices/new" element={<InvoiceEditor />} />
            <Route path="/invoices/:id" element={<InvoiceEditor />} />
            <Route path="/express-invoices" element={<ExpressInvoiceList express />} />
            <Route path="/express-invoices/new" element={<ExpressInvoiceEditor express />} />
            <Route path="/express-invoices/:id" element={<ExpressInvoiceEditor express />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/stock" element={<Stock />} />
            <Route path="/production" element={<Production />} />
            <Route path="/production/monthly-sheet" element={<MonthlyChemicalSheet />} />
            <Route path="/warehouses" element={<Warehouses />} />
            <Route path="/warehouses/production-chemical-balance" element={<MonthlyChemicalSheet />} />
            <Route path="/warehouses/chemical" element={<CompanyChemicalPage><ChemicalStock /></CompanyChemicalPage>} />
            <Route path="/warehouses/chemical-inventory" element={<CompanyChemicalPage><ChemicalInventory /></CompanyChemicalPage>} />
            <Route path="/company-inventory" element={<CompanyInventory />} />
            <Route path="/warehouses/:warehouseId" element={<Warehouses />} />
            <Route path="/attendance" element={<Attendance />} />
            <Route path="/fleet" element={<Fleet />} />
            <Route path="/expenses" element={<Expenses />} />
            <Route path="/costs" element={<Costs />} />
            <Route path="/grv" element={<GRV />} />
            <Route path="/daily-report" element={<DailyReport />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/interface-customization" element={<GlobalOwnerOnly><InterfaceCustomization /></GlobalOwnerOnly>} />
            <Route path="/workflow-builder" element={<GlobalOwnerOnly><WorkflowBuilder /></GlobalOwnerOnly>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
  );
}

function RouteLoading() {
  return <div className="route-loading" role="status" aria-live="polite">Loading workspace...</div>;
}

function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} storageKey="erp-theme" disableTransitionOnChange>
      <AuthProvider>
        <Toaster position="top-right" richColors />
        <BrowserRouter>
          <AppErrorBoundary>
            <AppRouter />
          </AppErrorBoundary>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
