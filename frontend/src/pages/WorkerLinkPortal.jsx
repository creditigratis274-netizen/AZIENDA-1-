import { useEffect, useRef, useState } from "react";
import { api, apiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import exactPortalHtml from "./worker_link_exact.html?raw";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

export default function WorkerLinkPortal({ token, details, loading, linkError }) {
  const { completeWorkerLink } = useAuth();
  const [bridgeError, setBridgeError] = useState("");
  const detailsRef = useRef(details);
  const completeWorkerLinkRef = useRef(completeWorkerLink);
  const challengeRef = useRef("");
  const busyRef = useRef(false);
  const transitionTimer = useRef(null);

  detailsRef.current = details;
  completeWorkerLinkRef.current = completeWorkerLink;

  useEffect(() => () => window.clearTimeout(transitionTimer.current), []);

  const attachPortalBridge = (event) => {
    const frame = event.currentTarget;
    const portalWindow = frame.contentWindow;
    const portalDocument = frame.contentDocument;
    if (!portalWindow || !portalDocument) return;

    if (
      typeof portalWindow.showCardView !== "function"
      || typeof portalWindow.setHeroGreeting !== "function"
      || typeof portalWindow.setErrorMessage !== "function"
    ) {
      console.error("Worker Link HTML did not expose its expected portal controls.");
      setBridgeError("The Worker Link portal could not be initialized. Reload the page or ask the owner for a new link.");
      return;
    }

    const form = portalDocument.getElementById("passcode-form");
    const pinInputs = Array.from(portalDocument.querySelectorAll(".pin-box"));
    const statusMessage = portalDocument.getElementById("status-message");
    const heroSubtitle = portalDocument.getElementById("hero-subtitle");

    const displayPinError = (message) => {
      portalWindow.setErrorMessage(escapeHtml(message));
      portalWindow.clearVisualStates();
      portalDocument.getElementById("pin-container")?.classList.add("animate-shake");
      portalWindow.updateCursorRail(0);
      portalWindow.focusFirstEmpty();
    };

    const verifyPin = async () => {
      if (busyRef.current) return;
      if (detailsRef.current?.is_global_worker !== true) {
        displayPinError(loading ? "Verifying your private link. Please wait." : linkError || "This link is invalid or has been revoked.");
        return;
      }

      const pin = pinInputs.map((input) => input.value).join("");
      if (pin.length !== 6) {
        displayPinError("Please enter all 6 digits.");
        return;
      }

      busyRef.current = true;
      portalWindow.setLoading(true);
      try {
        const result = await api.post(
          `/worker-access/${encodeURIComponent(token)}/verify-pin`,
          { pin },
        );
        if (typeof result.challenge !== "string" || !result.challenge) {
          throw new Error("The PIN verification response was incomplete.");
        }
        challengeRef.current = result.challenge;
        portalWindow.setLoading(false);
        portalWindow.clearVisualStates();
        pinInputs.forEach((input, index) => {
          input.classList.add("success");
          input.style.setProperty("--wave-delay", `${index * 55}ms`);
          input.classList.add("pin-wave");
        });
        portalWindow.triggerUnlockCelebration();
        portalWindow.setSuccessMessage("Identity verified. Opening profiles…");
        portalDocument.getElementById("submit-label").textContent = "Access Granted";
        portalDocument.getElementById("submit-btn").classList.add("bg-forest-dark");
        window.clearTimeout(transitionTimer.current);
        transitionTimer.current = window.setTimeout(() => {
          portalWindow.setHeroGreeting("company");
          if (heroSubtitle) {
            heroSubtitle.textContent = "Identity verified · Select one of the 4 authorized company profiles.";
          }
          portalWindow.showCardView(portalDocument.getElementById("view-profiles"));
        }, 420);
      } catch (error) {
        challengeRef.current = "";
        portalWindow.setLoading(false);
        pinInputs.forEach((input) => { input.value = ""; });
        displayPinError(apiError(error));
      } finally {
        busyRef.current = false;
      }
    };

    form?.addEventListener("submit", (submitEvent) => {
      submitEvent.preventDefault();
      submitEvent.stopImmediatePropagation();
      void verifyPin();
    }, true);

    const resetBeforeDashboard = () => {
      window.clearTimeout(transitionTimer.current);
      transitionTimer.current = null;
      challengeRef.current = "";
      window.sessionStorage.removeItem("erp-worker-link-context");
    };

    portalDocument.getElementById("lock-from-profiles-btn")?.addEventListener("click", resetBeforeDashboard);
    portalDocument.getElementById("lock-from-active-btn")?.addEventListener("click", resetBeforeDashboard);
    portalDocument.getElementById("lock-from-profiles-btn")?.addEventListener("click", (clickEvent) => {
      if (busyRef.current) {
        clickEvent.preventDefault();
        clickEvent.stopImmediatePropagation();
      }
    }, true);
    portalDocument.getElementById("switch-profile-btn")?.addEventListener("click", (clickEvent) => {
      clickEvent.preventDefault();
      clickEvent.stopImmediatePropagation();
      resetBeforeDashboard();
      portalWindow.lockPortal();
    }, true);

    const tiles = Array.from(portalDocument.querySelectorAll(".profile-tile"));
    tiles.forEach((tile) => {
      tile.addEventListener("click", async (clickEvent) => {
        clickEvent.preventDefault();
        clickEvent.stopImmediatePropagation();
        if (busyRef.current) return;

        const sku = tile.dataset.sku || "";
        const selectedProfile = detailsRef.current?.profiles?.find((profile) => profile.sku === sku);
        if (!selectedProfile || !challengeRef.current) {
          if (heroSubtitle) heroSubtitle.textContent = "This profile is unavailable. Lock the portal and verify your PIN again.";
          return;
        }

        busyRef.current = true;
        tiles.forEach((profileTile) => profileTile.classList.add("opacity-60"));
        if (heroSubtitle) heroSubtitle.textContent = `Connecting to ${selectedProfile.name}…`;
        try {
          const result = await api.post(
            `/worker-access/${encodeURIComponent(token)}/select-profile`,
            { challenge: challengeRef.current, company_id: selectedProfile.id },
          );
          if (!result.token || !result.user || !result.session_id) {
            throw new Error("The selected workspace response was incomplete.");
          }

          const role = tile.dataset.role || "Workspace";
          const context = {
            worker: "Junaid",
            sessionId: result.session_id,
            portalSessionId: "IQF-8841",
            profile: selectedProfile.name,
            sku,
            role,
            companyName: selectedProfile.name,
            companySku: sku,
            authMethod: "worker-link-pin",
          };
          window.sessionStorage.setItem("erp-worker-link-context", JSON.stringify(context));
          challengeRef.current = "";
          portalDocument.getElementById("active-profile-name").textContent = selectedProfile.name;
          portalDocument.getElementById("active-sku-badge").textContent = `SKU: ${sku}`;
          portalDocument.getElementById("active-profile-role").textContent = role;
          if (heroSubtitle) {
            heroSubtitle.textContent = `Connected to ${selectedProfile.name} (${sku}) · Opening dashboard.`;
          }
          try {
            await completeWorkerLinkRef.current(result);
          } catch (error) {
            resetBeforeDashboard();
            portalWindow.lockPortal();
            portalWindow.setErrorMessage(escapeHtml(apiError(error)));
          }
        } catch (error) {
          if (error.response?.status === 401) {
            challengeRef.current = "";
            portalWindow.lockPortal();
            portalWindow.setErrorMessage(escapeHtml(apiError(error)));
          } else if (heroSubtitle) {
            heroSubtitle.textContent = apiError(error);
          }
        } finally {
          busyRef.current = false;
          tiles.forEach((profileTile) => profileTile.classList.remove("opacity-60"));
        }
      }, true);
    });

    statusMessage?.setAttribute("aria-live", "polite");
  };

  if (!loading && details?.is_global_worker !== true) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#EDEAE3] p-6 text-[#172621]">
        <section className="max-w-md rounded-2xl border border-[#DEDBD3] bg-[#F7F6F3] p-8 text-center shadow-xl" role="alert">
          <h1 className="text-xl font-semibold">Worker Link unavailable</h1>
          <p className="mt-3 text-sm text-slate-600">{linkError || "This link is invalid or has been revoked. Ask the owner for a new one."}</p>
        </section>
      </main>
    );
  }

  if (bridgeError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#EDEAE3] p-6 text-[#172621]">
        <section className="max-w-md rounded-2xl border border-[#DEDBD3] bg-[#F7F6F3] p-8 text-center shadow-xl" role="alert">
          <h1 className="text-xl font-semibold">Worker Link unavailable</h1>
          <p className="mt-3 text-sm text-slate-600">{bridgeError}</p>
        </section>
      </main>
    );
  }

  return (
    <iframe
      title="Junaid Worker Link"
      srcDoc={exactPortalHtml}
      onLoad={attachPortalBridge}
      style={{ display: "block", width: "100%", height: "100svh", minHeight: "100vh", border: 0 }}
      data-testid="junaid-worker-portal"
    />
  );
}
