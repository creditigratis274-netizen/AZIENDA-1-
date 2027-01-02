import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ClipboardList,
  Download,
  MessageSquare,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api, apiError } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { Btn, Card } from "@/components/common";
import { downloadOrderDraftThenSubmit } from "@/lib/orderSubmission.mjs";
import { drawStockRangeReportPdf } from "@/lib/stockRangeReportPdf.mjs";
import { companyProfileName, companyProfileSku } from "@/lib/company.js";
import assistantChatExactHtml from "./assistant_chat_exact.html?raw";

async function downloadAssistantDocument(question, answer, companyName) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 18;
  const maxWidth = 174;
  const bottom = 280;
  let cursorY = 20;

  const addLine = (text, lineHeight = 6) => {
    const lines = pdf.splitTextToSize(String(text), maxWidth);
    for (const line of lines) {
      if (cursorY + lineHeight > bottom) {
        pdf.addPage();
        cursorY = 20;
      }
      pdf.text(line, margin, cursorY);
      cursorY += lineHeight;
    }
  };

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  addLine("AI Assistant Document", 8);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(10);
  addLine(`${companyName} · ${new Date().toLocaleDateString()}`, 6);
  cursorY += 5;
  if (question) {
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(12);
    addLine(question, 6);
    cursorY += 3;
  }
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(11);
  answer.split(/\r?\n/).forEach((line) => {
    addLine(line || " ");
  });

  const filename = String(question || "ai-document")
    .trim()
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "ai-document";
  pdf.save(`${filename.slice(0, 60)}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

async function downloadAssistantOrderDraftPdf(draft) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 18;
  const maxWidth = 174;
  let cursorY = 20;

  const addLine = (text) => {
    const lines = pdf.splitTextToSize(String(text), maxWidth);
    const height = lines.length * 6;
    if (cursorY + height > 280) {
      pdf.addPage();
      cursorY = 20;
    }
    pdf.text(lines, margin, cursorY);
    cursorY += height + 2;
  };

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  addLine("Order draft");
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(11);
  addLine(`Customer: ${draft.customer_name}`);
  addLine(`Destination: ${draft.destination}`);
  addLine(`Date: ${new Date().toLocaleDateString()}`);
  cursorY += 3;
  pdf.setFont("helvetica", "bold");
  addLine("Products");
  pdf.setFont("helvetica", "normal");
  draft.items.forEach((item, index) => {
    const product = [item.category, item.size].filter(Boolean).join(" ");
    addLine(`${index + 1}. ${product} - ${item.qty} units`);
  });

  const customerFileName = String(draft.customer_name || "customer")
    .trim()
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase() || "customer";
  pdf.save(`order-draft-${customerFileName}-${new Date().toISOString().slice(0, 10)}.pdf`);
}

function assistantMessageText(value, fallback = "Response received.") {
  if (typeof value === "string") return value;
  if (value == null) return fallback;
  try {
    return JSON.stringify(value);
  } catch {
    return fallback;
  }
}

function normalizeAssistantOrderDraft(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return {
    customer_id: typeof value.customer_id === "string" ? value.customer_id : null,
    customer_name: typeof value.customer_name === "string" ? value.customer_name : "",
    destination: typeof value.destination === "string" ? value.destination : "",
    items: Array.isArray(value.items)
      ? value.items.filter((item) => item && typeof item === "object").map((item) => ({
        category: typeof item.category === "string" ? item.category : "",
        size: typeof item.size === "string" ? item.size : "",
        qty: typeof item.qty === "number" && Number.isFinite(item.qty) ? item.qty : null,
        product_valid: item.product_valid === true,
      }))
      : [],
  };
}

export default function Assistant() {
  const { user } = useAuth();
  const companyId = user?._active_company_id || user?.company_id || "superiqfoam";
  const companyName = companyProfileName(companyId);
  const profileSku = companyProfileSku(companyId);
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState("");
  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [orderMode, setOrderMode] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [orderDraft, setOrderDraft] = useState(null);
  const [orderMissing, setOrderMissing] = useState([]);
  const [orderSubmittingAction, setOrderSubmittingAction] = useState(null);
  const [stockRebuildPreview, setStockRebuildPreview] = useState(null);
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  const chatFrameRef = useRef(null);
  const [chatFrameReady, setChatFrameReady] = useState(false);

  const loadSessions = async () => {
    setSessionsLoading(true);
    setSessionsError("");
    try {
      const response = await api.getUncached("/assistant/sessions", {
        company_id: companyId,
        profile_sku: profileSku,
      });
      if (!Array.isArray(response)) {
        throw new Error("Il server ha restituito un elenco conversazioni non valido.");
      }
      setSessions(response
        .filter((session) => session && typeof session === "object" && session.id != null)
        .map((session) => ({
          ...session,
          id: String(session.id),
          title: assistantMessageText(session.title, "Conversazione"),
        })));
    } catch (error) {
      setSessionsError(apiError(error));
    } finally {
      setSessionsLoading(false);
    }
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  const startNewChat = () => {
    setHistoryOpen(false);
    setSessionId(null);
    setMessages([]);
    setOrderMode(false);
    setOrderDraft(null);
    setOrderMissing([]);
    setOrderSubmittingAction(null);
    setStockRebuildPreview(null);
  };

  const startNewOrder = () => {
    setHistoryOpen(false);
    setSessionId(null);
    setMessages([{
      role: "assistant",
      content: "Certo. Scrivi l’ordine come lo comunicheresti normalmente: cliente, prodotti e quantità, e destinazione. Controllerò i dati e ti mostrerò un’anteprima; l’ordine verrà registrato solo dopo la tua conferma.",
    }]);
    setOrderMode(true);
    setOrderDraft(null);
    setOrderMissing([]);
    setOrderSubmittingAction(null);
    setStockRebuildPreview(null);
    setComposerFocusRequest((current) => current + 1);
  };

  const openSession = async (id) => {
    if (busy || id === sessionId) return;
    setMessagesLoading(true);
    try {
      const assistantScope = { company_id: companyId, profile_sku: profileSku };
      const session = await api.getUncached(`/assistant/sessions/${id}`, assistantScope);
      const rebuild = companyId === "superiqfoam"
        ? await api.get(`/assistant/stock-rebuild/session/${id}`, assistantScope)
        : null;
      setSessionId(id);
      setStockRebuildPreview(rebuild?.preview || null);
      setMessages((Array.isArray(session.messages) ? session.messages : []).map((message) => ({
        ...message,
        content: assistantMessageText(message?.content, ""),
      })));
      setOrderMode(false);
      setOrderDraft(null);
      setOrderMissing([]);
      setHistoryOpen(false);
    } catch (error) {
      const detail = apiError(error);
      setMessages((current) => [
        ...current,
        { role: "assistant", content: `Error: ${detail}. Please try a new message.` },
      ]);
      toast.error(detail);
    } finally {
      setMessagesLoading(false);
    }
  };

  const deleteSession = async (event, id) => {
    event.stopPropagation();
    try {
      await api.del(`/assistant/sessions/${id}`, {
        params: { company_id: companyId, profile_sku: profileSku },
      });
      setSessions((current) => current.filter((session) => session.id !== id));
      if (sessionId === id) startNewChat();
    } catch (error) {
      toast.error(apiError(error));
    }
  };

  const sendMessage = async (submittedMessage) => {
    const message = String(submittedMessage || "").trim();
    if (!message || busy) return;
    if (/ricostru\w*.*stock|rebuild.*stock/i.test(message)) {
      setStockRebuildPreview(null);
    }
    if (stockRebuildPreview && /\b(?:\d{4}-\d{2}-\d{2}|fine produzione)\b/i.test(message)) {
      setStockRebuildPreview(null);
    }
    setMessages((current) => [...current, { role: "user", content: message }]);
    setBusy(true);
    try {
      let result;
      if (!orderMode) {
        let streamedAnswer = "";
        let streamedSessionId = null;
        const streamingMessageId = `assistant-stream-${Date.now()}`;
        await api.postStream("/assistant/chat", {
          message,
          session_id: sessionId,
          company_id: companyId,
          profile_sku: profileSku,
          stream: true,
        }, (event) => {
          if (event.type === "delta" && typeof event.content === "string") {
            streamedAnswer += event.content;
            setMessages((current) => {
              const existingIndex = current.findIndex((item) => item.id === streamingMessageId);
              if (existingIndex < 0) {
                return [...current, {
                  id: streamingMessageId,
                  role: "assistant",
                  content: streamedAnswer,
                }];
              }
              return current.map((item, index) => (
                index === existingIndex ? { ...item, content: streamedAnswer } : item
              ));
            });
          } else if (event.type === "done" && typeof event.session_id === "string") {
            streamedSessionId = event.session_id;
          } else if (event.type === "stock_rebuild_preview") {
            setStockRebuildPreview(event.preview || null);
          }
        });
        result = { session_id: streamedSessionId, answer: streamedAnswer.trim() };
        setMessages((current) => current.map((item) => (
          item.id === streamingMessageId ? { ...item, content: result.answer } : item
        )));
      } else {
        result = await api.postUncached("/assistant/order-draft", {
            message,
            session_id: sessionId,
            company_id: companyId,
            profile_sku: profileSku,
            current_draft: orderDraft || {},
          });
      }
      if (!orderMode) setSessionId(result.session_id);
      if (orderMode) {
        setMessages((current) => [...current, {
          role: "assistant",
          content: assistantMessageText(result.answer),
        }]);
      }
      if (orderMode) {
        const normalizedDraft = normalizeAssistantOrderDraft(result.draft);
        if (!normalizedDraft) {
          throw new Error("La skill ordine ha restituito dati non validi.");
        }
        setOrderDraft(normalizedDraft);
        setOrderMissing(Array.isArray(result.missing_fields)
          ? result.missing_fields.filter((field) => typeof field === "string")
          : []);
      }
      if (!orderMode) void loadSessions();
    } catch (error) {
      const detail = apiError(error);
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: orderMode
            ? `Non sono riuscito ad aggiornare l’anteprima: ${detail}. Riprova a descrivere o correggere l’ordine.`
            : `Error: ${detail}. Please try a new message.`,
        },
      ]);
      toast.error(detail);
    } finally {
      setBusy(false);
    }
  };

  const submitOrder = async ({ downloadPdf = false } = {}) => {
    if (!orderDraft || busy) return;
    setBusy(true);
    setOrderSubmittingAction(downloadPdf ? "download-submit" : "create");
    let downloadError = null;
    try {
      const createOrderRequest = () => api.post("/assistant/orders", {
        company_id: companyId,
        profile_sku: profileSku,
        session_id: sessionId,
        customer_id: orderDraft.customer_id,
        customer_name: orderDraft.customer_name,
        destination: orderDraft.destination,
        items: (Array.isArray(orderDraft.items) ? orderDraft.items : [])
          .map(({ category, size, qty }) => ({ category, size, qty })),
      });
      const result = downloadPdf
        ? await downloadOrderDraftThenSubmit(
          () => downloadAssistantOrderDraftPdf(orderDraft),
          createOrderRequest,
          (error) => { downloadError = error; },
        )
        : await createOrderRequest();
      setMessages((current) => [...current, {
        role: "assistant",
        content: assistantMessageText(result.answer),
      }]);
      setOrderMode(false);
      setOrderDraft(null);
      setOrderMissing([]);
      if (downloadError) {
        const detail = downloadError instanceof Error ? downloadError.message : "unknown error";
        toast.error(`Ordine ${result.order.reference} creato, ma non è stato possibile scaricare il PDF: ${detail}`);
      } else {
        toast.success(`Ordine ${result.order.reference} creato`);
      }
      await loadSessions();
    } catch (error) {
      const createError = apiError(error);
      if (downloadError) {
        const downloadDetail = downloadError instanceof Error ? downloadError.message : "unknown error";
        toast.error(`Ordine non creato: ${createError}. Anche il download del PDF non è riuscito: ${downloadDetail}`);
      } else {
        toast.error(createError);
      }
    } finally {
      setBusy(false);
      setOrderSubmittingAction(null);
    }
  };

  const cancelOrderDraft = () => {
    setOrderMode(false);
    setOrderDraft(null);
    setOrderMissing([]);
    toast("Bozza ordine annullata; nessun ordine creato");
  };

  const downloadStockRebuildPdf = async () => {
    if (!stockRebuildPreview) return;
    try {
      const { jsPDF } = await import("jspdf");
      const format = [210, 210 * 823 / 768];
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format });
      const productByDescription = {
        SIMPLE: "Simple",
        RIBBON: "Ribbon Pink",
        "STRONG BOY": "Strong Boy",
        UNCOVERED: "Uncovered",
        CANDY: "Candy",
        BLACK: "Ribbon Black",
      };
      const keyOf = (product, size) => (
        `${String(product || "").toLowerCase().replace(/[^a-z0-9]/g, "")}|${String(size || "").toLowerCase().replace(/[^0-9x]/g, "")}`
      );
      const quantities = new Map(stockRebuildPreview.rows.map((row) => [
        keyOf(row.product, row.size),
        row.target_quantity,
      ]));
      drawStockRangeReportPdf(pdf, {
        blank: false,
        date: stockRebuildPreview.end_date,
        getQuantity: (description, size) => {
          const product = productByDescription[String(description || "").toUpperCase()];
          if (!product) return "";
          const quantity = quantities.get(keyOf(product, size));
          return quantity == null
            ? ""
            : Number(quantity).toLocaleString(undefined, { maximumFractionDigits: 2 });
        },
      });
      pdf.save(`stock-reconstruction-${stockRebuildPreview.end_date}.pdf`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Impossibile creare il PDF dello stock ricostruito.");
    }
  };

  const submitStockRebuild = async () => {
    if (!stockRebuildPreview || busy || stockRebuildPreview.blockers?.length) return;
    setBusy(true);
    try {
      const result = await api.post("/assistant/stock-rebuild/submit", {
        preview_id: stockRebuildPreview.id,
        company_id: companyId,
        profile_sku: profileSku,
      });
      setStockRebuildPreview((current) => current
        ? { ...current, status: "submitted" }
        : current);
      setMessages((current) => [...current, {
        role: "assistant",
        content: assistantMessageText(result.message),
      }]);
      toast.success("Stock ricostruito e sostituito");
      await loadSessions();
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setBusy(false);
    }
  };

  const orderCanSubmit = Boolean(
    typeof orderDraft?.customer_name === "string"
    && orderDraft.customer_name.trim()
    && typeof orderDraft?.destination === "string"
    && orderDraft.destination.trim()
    && Array.isArray(orderDraft.items)
    && orderDraft.items.length
    && orderDraft.items.every((item) => item
      && item.product_valid
      && typeof item.category === "string"
      && item.category.trim()
      && Number(item.qty) > 0),
  );
  const showOrderPreview = orderMode && Boolean(orderDraft);
  const showStockRebuildPreview = Boolean(stockRebuildPreview);
  const orderRequestMessages = orderMode
    ? messages.filter((message) => message.role === "user")
    : [];

  useEffect(() => {
    const onMessage = (event) => {
      if (event.source !== chatFrameRef.current?.contentWindow) return;
      if (event.data?.channel !== "erp-ai-chat") return;
      if (event.data.type === "submit" && typeof event.data.message === "string") {
        void sendMessage(event.data.message);
      } else if (event.data.type === "new-chat") {
        startNewChat();
      } else if (event.data.type === "new-order") {
        startNewOrder();
      } else if (event.data.type === "history") {
        setHistoryOpen(true);
        void loadSessions();
      } else if (event.data.type === "export" && Number.isInteger(event.data.messageIndex)) {
        const answer = messages[event.data.messageIndex];
        if (!answer || answer.role !== "assistant") return;
        const question = messages.slice(0, event.data.messageIndex).reverse()
          .find((item) => item.role === "user")?.content || "";
        void downloadAssistantDocument(
          assistantMessageText(question, ""),
          assistantMessageText(answer.content, ""),
          companyName,
        ).catch((error) => toast.error(error instanceof Error ? error.message : "Impossibile creare il PDF."));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });

  useEffect(() => {
    if (!chatFrameReady) return;
    chatFrameRef.current?.contentWindow?.postMessage({
      channel: "erp-ai-chat",
      type: "state",
      companyName,
      sku: profileSku,
      messages,
      busy: busy || messagesLoading,
      orderMode,
      composerFocusRequest,
    }, "*");
  }, [busy, chatFrameReady, companyName, composerFocusRequest, messages, messagesLoading, orderMode, profileSku]);

  return (
    <div className="relative flex h-[calc(100dvh-8rem)] min-h-[34rem] flex-col gap-2">
      <div className={`relative flex min-h-0 flex-1 gap-3${showOrderPreview ? " max-lg:flex-col" : ""}`}>
      <div className={`relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-[#dedbd3] bg-[#f7f6f3] shadow-sm${showOrderPreview ? " max-lg:h-[45%] max-lg:flex-none" : ""}`}>
        <iframe
          ref={chatFrameRef}
          title="AI Chat"
          srcDoc={assistantChatExactHtml}
          onLoad={() => setChatFrameReady(true)}
          className="h-full w-full border-0"
          data-testid="assistant-exact-chat"
        />
      </div>

      {showOrderPreview && (
          <Card className="relative z-10 flex h-full max-h-full w-[min(360px,35vw)] shrink-0 flex-col overflow-y-auto p-4 max-lg:h-auto max-lg:max-h-full max-lg:min-h-0 max-lg:flex-1 max-lg:w-full" data-testid="assistant-order-preview">
            <div className="mb-4 flex items-center gap-2">
              <ClipboardList size={18} className="text-primary" />
              <h2 className="font-semibold text-slate-800">Anteprima ordine</h2>
            </div>
            <section className="mb-4 rounded-lg border border-[#dedbd3] bg-[#f7f6f3] p-3 lg:hidden" aria-label="Messaggi scritti in chat">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Testo scritto in chat</h3>
              <div className="mt-2 max-h-28 space-y-2 overflow-y-auto text-sm text-slate-700">
                {orderRequestMessages.length
                  ? orderRequestMessages.map((message, index) => (
                    <p key={`${index}-${message.content}`} className="whitespace-pre-wrap">{message.content}</p>
                  ))
                  : <p>Nessun messaggio inviato.</p>}
              </div>
            </section>
            <div className="space-y-3 text-sm">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Cliente</p>
                <input
                  value={orderDraft?.customer_name || ""}
                  onChange={(event) => {
                    const customerName = event.target.value;
                    setOrderDraft((current) => current ? {
                      ...current,
                      customer_id: null,
                      customer_name: customerName,
                    } : current);
                    setOrderMissing((current) => current.filter((field) => field !== "il nome del cliente"));
                  }}
                  placeholder="Nome cliente"
                  className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-base font-semibold text-slate-800 outline-none focus:border-primary"
                  data-testid="assistant-order-customer"
                />
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Prodotti e quantità</p>
                <p className="mt-1 text-xs text-slate-500">
                  Per modificare una riga, chiedilo in chat indicando il numero o il prodotto, per esempio:
                  “cambia la quantità della riga 2 a 10”.
                </p>
                {orderDraft?.items?.length ? (
                  <div className="mt-2 overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-left text-sm" data-testid="assistant-order-items-table">
                      <thead className="bg-slate-50 text-xs text-slate-500">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Prodotto</th>
                          <th className="whitespace-nowrap px-3 py-2 text-right font-semibold">Quantità</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orderDraft.items.map((item, index) => (
                          <tr key={`${item.category}-${item.size}-${index}`} className="border-t border-border">
                            <td className="px-3 py-2 font-medium text-slate-700">
                              {[item.category, item.size].filter(Boolean).join(" ") || `Prodotto ${index + 1}`}
                              {!item.product_valid && (
                                <span className="mt-1 block text-xs font-normal text-red-600">
                                  Prodotto non presente nel catalogo
                                </span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-800">
                              {item.qty ?? "?"} pz
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="mt-1 text-slate-500">Aggiungi i prodotti nella chat.</p>}
              </div>
              <div>
                <label htmlFor="assistant-order-destination" className="text-xs font-medium uppercase tracking-wide text-slate-400">
                  Destinazione
                </label>
                <input
                  id="assistant-order-destination"
                  value={orderDraft?.destination || ""}
                  onChange={(event) => {
                    setOrderDraft((current) => current ? { ...current, destination: event.target.value } : current);
                    setOrderMissing((current) => current.filter((field) => field !== "la città o destinazione"));
                  }}
                  placeholder="Città o destinazione"
                  className="mt-1 w-full rounded-lg border border-input px-3 py-2 text-sm outline-none focus:border-primary"
                  data-testid="assistant-order-destination"
                />
              </div>
              {orderMissing.length > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800" role="status">
                  Da completare: {orderMissing.join(", ")}.
                </p>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Btn
                type="button"
                variant="outline"
                onClick={cancelOrderDraft}
                disabled={busy}
                data-testid="assistant-cancel-order-btn"
              >
                <X size={15} /> Annulla
              </Btn>
              <Btn
                type="button"
                onClick={() => void submitOrder()}
                disabled={!orderCanSubmit || busy}
                data-testid="assistant-submit-order-btn"
              >
                <Send size={15} /> {orderSubmittingAction === "create" ? "Creazione..." : "Crea ordine"}
              </Btn>
              <Btn
                type="button"
                variant="outline"
                className="col-span-2"
                onClick={() => void submitOrder({ downloadPdf: true })}
                disabled={!orderCanSubmit || busy}
                data-testid="assistant-download-submit-order-btn"
              >
                <Download size={15} />
                {orderSubmittingAction === "download-submit" ? "Download e creazione..." : "Scarica PDF e crea ordine"}
              </Btn>
            </div>
          </Card>
      )}
      </div>

        {showStockRebuildPreview && (
          <Card className="absolute right-3 top-3 z-10 flex max-h-[calc(100%-1.5rem)] w-[min(420px,calc(100%-1.5rem))] min-w-0 flex-col p-4" data-testid="assistant-stock-rebuild-preview">
            <h2 className="font-semibold text-slate-800">Anteprima stock ricostruito</h2>
            <p className="mt-1 text-xs text-slate-500">
              Conto fisico {stockRebuildPreview.baseline_date}; produzione fino al {stockRebuildPreview.end_date}.
            </p>
            <p className="mt-2 text-xs text-slate-500">
              Giacenza finale = conto fisico + pezzi prodotti − fatture e consegne registrate.
            </p>
            {stockRebuildPreview.blockers?.length > 0 && (
              <div className="mt-3 rounded-lg bg-red-50 p-3 text-xs text-red-700" role="alert">
                {stockRebuildPreview.blockers.slice(0, 5).join(" ")}
                {stockRebuildPreview.blockers.length > 5 ? ` e altre ${stockRebuildPreview.blockers.length - 5} righe.` : ""}
              </div>
            )}
            <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs" data-testid="assistant-stock-rebuild-rows">
                <thead className="sticky top-0 bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-2 py-2">Prodotto / misura</th>
                    <th className="px-2 py-2 text-right">Conto</th>
                    <th className="px-2 py-2 text-right">Prodotti</th>
                    <th className="px-2 py-2 text-right">Uscite</th>
                    <th className="px-2 py-2 text-right">Finale</th>
                  </tr>
                </thead>
                <tbody>
                  {stockRebuildPreview.rows.map((row) => (
                    <tr key={`${row.product}-${row.size}`} className="border-t border-border/60">
                      <td className="px-2 py-1.5 font-medium">{row.product} {row.size}</td>
                      <td className="px-2 py-1.5 text-right">{row.physical_quantity}</td>
                      <td className="px-2 py-1.5 text-right">{row.production_quantity}</td>
                      <td className="px-2 py-1.5 text-right">{row.outflow_quantity}</td>
                      <td className="px-2 py-1.5 text-right font-semibold">{row.target_quantity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 grid gap-2">
              <Btn type="button" variant="outline" onClick={() => void downloadStockRebuildPdf()} data-testid="assistant-download-stock-rebuild-pdf">
                <Download size={15} /> Scarica PDF Stock Checking
              </Btn>
              <Btn
                type="button"
                onClick={() => void submitStockRebuild()}
                disabled={busy || stockRebuildPreview.status === "submitted" || Boolean(stockRebuildPreview.blockers?.length)}
                data-testid="assistant-submit-stock-rebuild"
              >
                <Send size={15} /> {stockRebuildPreview.status === "submitted" ? "Stock submitted" : "Submit this stock"}
              </Btn>
            </div>
          </Card>
        )}

      {historyOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0c1d17]/55 p-4" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setHistoryOpen(false);
        }}>
          <Card className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden p-0" role="dialog" aria-modal="true" aria-label="Conversations">
            <div className="flex items-center justify-between border-b border-[#dedbd3] px-4 py-3">
              <h2 className="font-semibold text-[#172621]">Conversations</h2>
              <button type="button" onClick={() => setHistoryOpen(false)} aria-label="Close conversations" className="rounded-full p-2 text-slate-500 hover:bg-slate-100">
                <X size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {sessionsLoading && <p className="px-2 py-4 text-sm text-slate-500">Loading conversations…</p>}
              {sessionsError && (
                <div className="space-y-2 px-2 py-4" role="alert">
                  <p className="text-sm text-red-700">{sessionsError}</p>
                  <Btn type="button" variant="outline" onClick={() => void loadSessions()}>Retry</Btn>
                </div>
              )}
              {!sessionsLoading && !sessionsError && sessions.length === 0 && (
                <p className="px-2 py-4 text-sm text-slate-500">No conversations yet.</p>
              )}
              {sessions.map((session) => (
                <div key={session.id} className="group flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-slate-50">
                  <button type="button" onClick={() => void openSession(session.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm text-slate-700">
                    <MessageSquare size={14} className="shrink-0" />
                    <span className="truncate">{session.title}</span>
                  </button>
                  <button type="button" aria-label="Delete conversation" className="text-slate-400 hover:text-red-600" onClick={(event) => void deleteSession(event, session.id)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
