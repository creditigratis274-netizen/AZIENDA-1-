import { createContext, useContext, useEffect, useState } from "react";
import { api, apiError, dispatchDataRefresh } from "@/lib/api";
import { companyProfileName, dedicatedCompanyDomain } from "@/lib/company";
import { Btn, Input, Modal } from "@/components/common";

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

const WORKER_LINK_PROFILE_SKUS = {
  superiqfoam: "SFO",
  "iqfoam-manufactoring": "MFG",
  "iqfoam-whole-sallers": "WHL",
  "imraan-plastics": "IMP",
};
const WORKER_LINK_PROFILE_ROLES = {
  superiqfoam: "Primary Commercial & Ledger",
  "iqfoam-manufactoring": "Production & Chemical Sheets",
  "iqfoam-whole-sallers": "Distribution & GRV Receiving",
  "imraan-plastics": "Plastics Catalog & Stock",
};

function updateWorkerLinkContext(companyId, sessionId) {
  const rawContext = window.sessionStorage.getItem("erp-worker-link-context");
  if (!rawContext) return;
  try {
    const context = JSON.parse(rawContext);
    const companyName = companyProfileName(companyId);
    const sku = WORKER_LINK_PROFILE_SKUS[companyId] || "";
    window.sessionStorage.setItem("erp-worker-link-context", JSON.stringify({
      ...context,
      profile: companyName,
      sku,
      role: WORKER_LINK_PROFILE_ROLES[companyId] || context.role,
      companySku: sku,
      companyName,
      ...(sessionId ? { sessionId } : {}),
    }));
  } catch {
    window.sessionStorage.removeItem("erp-worker-link-context");
  }
}

async function deviceInfo(shareLocation) {
  let deviceId = localStorage.getItem("erp_device_id");
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    localStorage.setItem("erp_device_id", deviceId);
  }
  let position = {};
  if (shareLocation && navigator.geolocation) {
    position = await new Promise((resolve) => navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
      () => resolve({}), { enableHighAccuracy: false, timeout: 7000, maximumAge: 300000 },
    ));
  }
  return {
    device_id: deviceId,
    device_name: `${navigator.platform || "Device"} · ${navigator.userAgent}`.slice(0, 180),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    share_location: shareLocation && position.latitude != null,
    ...position,
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null); // null=loading, false=unauth, obj=auth
  const [booting, setBooting] = useState(true);
  const [supervisorPrompt, setSupervisorPrompt] = useState(null);
  const [supervisorPassword, setSupervisorPassword] = useState("");

  useEffect(() => {
    const showSupervisorPrompt = (event) => {
      setSupervisorPrompt({ resolve: event.detail.resolve });
      setSupervisorPassword("");
    };
    window.addEventListener("erp:supervisor-password-required", showSupervisorPrompt);
    return () => window.removeEventListener("erp:supervisor-password-required", showSupervisorPrompt);
  }, []);

  useEffect(() => {
    let refreshTimer;
    const refreshVisibleData = () => {
      if (document.visibilityState !== "visible" || refreshTimer) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        if (document.visibilityState === "visible") dispatchDataRefresh();
      }, 100);
    };
    window.addEventListener("focus", refreshVisibleData);
    document.addEventListener("visibilitychange", refreshVisibleData);
    return () => {
      window.clearTimeout(refreshTimer);
      window.removeEventListener("focus", refreshVisibleData);
      document.removeEventListener("visibilitychange", refreshVisibleData);
    };
  }, []);

  useEffect(() => {
    // Returning from Google OAuth: AuthCallback exchanges session_id first
    if (window.location.hash?.includes("session_id=")) { setBooting(false); return; }
    const sharedEntry = new URLSearchParams(window.location.search).get("utm_source") === "share";
    const workerAccessEntry = window.location.pathname.startsWith("/worker-access/")
      || window.location.pathname.startsWith("/junaid-worker/");
    if (sharedEntry) {
      window.history.replaceState(null, "", "/login");
      localStorage.removeItem("token");
      window.sessionStorage.removeItem("erp-worker-access-session");
      window.sessionStorage.removeItem("erp-worker-session-token");
    }
    if (workerAccessEntry || sharedEntry) {
      if (workerAccessEntry) {
        localStorage.removeItem("token");
        window.sessionStorage.removeItem("erp-worker-session-token");
        window.sessionStorage.removeItem("erp-worker-access-session");
        window.sessionStorage.removeItem("erp-worker-write-permissions");
        window.sessionStorage.removeItem("erp-worker-link-context");
      }
      setUser(false);
      setBooting(false);
      return;
    }
    if (
      window.location.pathname.startsWith("/shared-invoice/")
      || window.location.pathname.startsWith("/shared-warehouse-report/")
    ) {
      setUser(false);
      setBooting(false);
      return;
    }
    const navigationType = window.performance.getEntriesByType("navigation")[0]?.type;
    const generalSiteEntry = window.location.pathname === "/" && navigationType === "navigate";
    const dedicatedDomain = dedicatedCompanyDomain();
    api.getUncached("/auth/me", undefined, { timeout: 10000 }).then((authenticatedUser) => {
      if (authenticatedUser.is_worker && (
        generalSiteEntry
        || window.sessionStorage.getItem("erp-worker-access-session") !== "true"
      )) {
        window.sessionStorage.removeItem("erp-worker-session-token");
        window.sessionStorage.removeItem("erp-worker-access-session");
        window.sessionStorage.removeItem("erp-worker-write-permissions");
        setUser(false);
        return;
      }
      if (dedicatedDomain && !authenticatedUser.is_worker && !authenticatedUser.can_switch_company
        && authenticatedUser.company_id !== dedicatedDomain.companyId) {
        localStorage.removeItem("token");
        setUser(false);
        return;
      }
      setUser(authenticatedUser);
    }).catch(() => setUser(false)).finally(() => setBooting(false));
  }, []);

  const finishLogin = async (data, shareLocation, workerAccessLogin = false) => {
    if (workerAccessLogin && (
      data.user.is_worker || data.user.is_worker_account || data.user.is_global_worker
    )) {
      localStorage.removeItem("token");
      window.sessionStorage.setItem("erp-worker-access-session", "true");
      window.sessionStorage.setItem("erp-worker-session-token", data.token);
      window.sessionStorage.setItem("erp-worker-access-entry", window.location.pathname);
      window.sessionStorage.setItem("erp-worker-write-permissions", JSON.stringify(data.user.write_permissions || {}));
    } else {
      localStorage.setItem("token", data.token);
      window.sessionStorage.removeItem("erp-worker-session-token");
      window.sessionStorage.removeItem("erp-worker-access-session");
      window.sessionStorage.removeItem("erp-worker-access-entry");
      window.sessionStorage.removeItem("erp-worker-write-permissions");
      window.sessionStorage.removeItem("erp-worker-link-context");
    }
    setUser(data.user);
    deviceInfo(shareLocation).then((info) => api.post("/auth/device", info)).catch(() => {});
    return data.user;
  };

  const login = async (username, password, companyId, shareLocation = false, personalAccessToken = "") => {
    const dedicatedDomain = dedicatedCompanyDomain();
    const data = await api.post(
      "/auth/login",
      {
        username: personalAccessToken ? username : dedicatedDomain?.username || username,
        password,
        company_id: personalAccessToken ? companyId : dedicatedDomain?.companyId || companyId,
        ...(personalAccessToken ? { personal_access_token: personalAccessToken } : {}),
      },
      { timeout: 30000 },
    );
    return finishLogin(data, shareLocation, Boolean(personalAccessToken));
  };

  const register = async (name, email, password, shareLocation = false) => {
    const data = await api.post("/auth/register", { name, email, password });
    return finishLogin(data, shareLocation);
  };

  const completeGoogle = async (sessionId) => {
    const companyId = dedicatedCompanyDomain()?.companyId || localStorage.getItem("selectedCompanyId");
    const data = await api.post("/auth/google/session", { session_id: sessionId, company_id: companyId });
    localStorage.removeItem("selectedCompanyId");
    const shareLocation = localStorage.getItem("shareDeviceLocation") === "true";
    localStorage.removeItem("shareDeviceLocation");
    return finishLogin(data, shareLocation);
  };

  const completeWorkerLink = async (data) => finishLogin(data, false, true);

  const switchCompany = async (companyId, redirectTo = "/") => {
    const data = await api.post("/auth/switch-company", { company_id: companyId });
    // Reload with the new token without re-rendering the current page under the other company's user.
    if (window.sessionStorage.getItem("erp-worker-access-session") === "true") {
      window.sessionStorage.setItem("erp-worker-session-token", data.token);
      updateWorkerLinkContext(companyId, data.session_id);
    } else {
      localStorage.setItem("token", data.token);
    }
    window.location.replace(redirectTo);
  };

  const logout = async () => {
    const workerSession = user?.is_worker === true || user?.is_worker_account === true
      || (user?.is_global_worker === true
        && window.sessionStorage.getItem("erp-worker-access-session") === "true");
    const workerEntry = window.sessionStorage.getItem("erp-worker-access-entry");
    try { await api.logout(); } catch { /* Local logout must still complete if the server is unavailable. */ }
    finally {
      if (workerSession) {
        localStorage.removeItem("token");
        window.sessionStorage.removeItem("erp-worker-session-token");
        window.sessionStorage.removeItem("erp-worker-write-permissions");
      } else {
        localStorage.removeItem("token");
      }
      window.sessionStorage.removeItem("erp-worker-access-session");
      window.sessionStorage.removeItem("erp-worker-link-context");
      window.sessionStorage.removeItem("erp-worker-access-entry");
      window.sessionStorage.removeItem("erp-worker-write-permissions");
      setUser(false);
      window.location.replace(workerSession && workerEntry ? workerEntry : "/login");
    }
  };

  const closeSupervisorPrompt = (password = null) => {
    supervisorPrompt?.resolve(typeof password === "string" ? password : null);
    setSupervisorPrompt(null);
    setSupervisorPassword("");
  };

  return (
    <AuthCtx.Provider value={{ user, setUser, booting, login, register, completeGoogle, completeWorkerLink, switchCompany, logout, apiError }}>
      {children}
      <Modal
        open={!!supervisorPrompt}
        onClose={() => closeSupervisorPrompt()}
        title="Supervisor Password required"
      >
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          closeSupervisorPrompt(supervisorPassword);
        }}>
          <p className="text-sm text-slate-600">Changes to SUPERIQFOAM require approval with its Supervisor Password.</p>
          <Input
            autoFocus
            label="SUPERIQFOAM Supervisor Password"
            type="password"
            autoComplete="current-password"
            value={supervisorPassword}
            onChange={(event) => setSupervisorPassword(event.target.value)}
            data-testid="company-supervisor-password"
          />
          <div className="flex justify-end gap-2">
            <Btn type="button" variant="outline" onClick={() => closeSupervisorPrompt()}>Cancel</Btn>
            <Btn type="submit" disabled={!supervisorPassword}>Authorize change</Btn>
          </div>
        </form>
      </Modal>
    </AuthCtx.Provider>
  );
}
