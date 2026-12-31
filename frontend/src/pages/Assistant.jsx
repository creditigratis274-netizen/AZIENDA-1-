import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ClipboardList,
  Download,
  MessageSquare,
  Plus,
  ArrowUp,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api, apiError } from "@/lib/api";
import { Btn, Card, PageHeader, Select, Textarea } from "@/components/common";
import { downloadOrderDraftThenSubmit } from "@/lib/orderSubmission.mjs";
import { drawStockRangeReportPdf } from "@/lib/stockRangeReportPdf.mjs";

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
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState("");
  const [sessionId, setSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [orderMode, setOrderMode] = useState(false);
  const [orderDraft, setOrderDraft] = useState(null);
  const [orderMissing, setOrderMissing] = useState([]);
  const [orderSubmittingAction, setOrderSubmittingAction] = useState(null);
  const [stockRebuildPreview, setStockRebuildPreview] = useState(null);
  const messageInputRef = useRef(null);
  const endRef = useRef(null);

  const loadSessions = async () => {
    setSessionsLoading(true);
    setSessionsError("");
    try {
      const response = await api.getUncached("/assistant/sessions");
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

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: busy ? "auto" : "smooth" });
  }, [messages, busy]);

  useEffect(() => {
    const textarea = messageInputRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.max(36, Math.min(textarea.scrollHeight, 160))}px`;
  }, [input]);

  const startNewChat = () => {
    setSessionId(null);
    setMessages([]);
    setInput("");
    setOrderMode(false);
    setOrderDraft(null);
    setOrderMissing([]);
    setOrderSubmittingAction(null);
    setStockRebuildPreview(null);
  };

  const startNewOrder = () => {
    setSessionId(null);
    setMessages([]);
    setInput("");
    setOrderMode(true);
    setOrderDraft(null);
    setOrderMissing([]);
    setOrderSubmittingAction(null);
    setStockRebuildPreview(null);
  };

  const openSession = async (id) => {
    if (busy || id === sessionId) return;
    setMessagesLoading(true);
    try {
      const session = await api.getUncached(`/assistant/sessions/${id}`);
      const rebuild = await api.get(`/assistant/stock-rebuild/session/${id}`);
      setSessionId(id);
      setStockRebuildPreview(rebuild?.preview || null);
      setMessages((Array.isArray(session.messages) ? session.messages : []).map((message) => ({
        ...message,
        content: assistantMessageText(message?.content, ""),
      })));
      setOrderMode(false);
      setOrderDraft(null);
      setOrderMissing([]);
      setReminderMode(false);
      setReminderDraft(null);
      setReminderDraftId(null);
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
      await api.del(`/assistant/sessions/${id}`);
      setSessions((current) => current.filter((session) => session.id !== id));
      if (sessionId === id) startNewChat();
    } catch (error) {
      toast.error(apiError(error));
    }
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    const message = input.trim();
    if (!message || busy) return;
    if (/ricostru\w*.*stock|rebuild.*stock/i.test(message)) {
      setStockRebuildPreview(null);
    }
    if (stockRebuildPreview && /\b(?:\d{4}-\d{2}-\d{2}|fine produzione)\b/i.test(message)) {
      setStockRebuildPreview(null);
    }
    setMessages((current) => [...current, { role: "user", content: message }]);
    setInput("");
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
  const showDraftPreview = showOrderPreview;
  const showStockRebuildPreview = Boolean(stockRebuildPreview);
  const showSidePreview = showDraftPreview || showStockRebuildPreview;

  return (
    <div>
      <PageHeader title="AI Chat" subtitle="Chat testuale e ordini." />
      <div className={`grid min-h-[65vh] gap-4 ${showSidePreview
        ? "lg:grid-cols-[220px_minmax(0,1.5fr)_minmax(280px,0.85fr)]"
        : orderMode
          ? "lg:grid-cols-[220px_minmax(0,1fr)]"
        : "lg:grid-cols-[260px_minmax(0,1fr)]"}`}>
        <Card className="flex min-h-48 flex-col p-3">
          <Btn type="button" className="mb-3 w-full" onClick={startNewChat} data-testid="new-chat-btn">
            <Plus size={16} /> Nuova chat
          </Btn>
          <Btn type="button" variant="outline" className="mb-3 w-full" onClick={startNewOrder} data-testid="new-order-chat-btn">
            <ClipboardList size={16} /> Nuovo ordine
          </Btn>
          <div className="flex-1 space-y-1 overflow-y-auto">
            {sessionsLoading && <p className="px-2 py-3 text-xs text-slate-400">Caricamento conversazioni…</p>}
            {sessionsError && (
              <div className="space-y-2 px-2 py-3" role="alert">
                <p className="text-xs text-red-700">Impossibile caricare le conversazioni: {sessionsError}</p>
                <Btn type="button" variant="outline" className="px-3 py-1.5 text-xs" onClick={() => void loadSessions()}>
                  Riprova
                </Btn>
              </div>
            )}
            {!sessionsLoading && !sessionsError && sessions.length === 0 && (
              <p className="px-2 py-3 text-xs text-slate-400">Nessuna conversazione.</p>
            )}
            {sessions.map((session) => (
              <div
                key={session.id}
                role="button"
                tabIndex={0}
                onClick={() => void openSession(session.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") void openSession(session.id);
                }}
                className={`group flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm ${
                  sessionId === session.id ? "bg-blue-50 text-primary" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <MessageSquare size={14} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{assistantMessageText(session.title, "Conversazione")}</span>
                <button
                  type="button"
                  aria-label="Elimina conversazione"
                  className="text-slate-400 opacity-0 hover:text-red-600 group-hover:opacity-100"
                  onClick={(event) => void deleteSession(event, session.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </Card>

        {showOrderPreview && (
          <Card className="order-3 flex min-h-48 flex-col p-4 lg:col-start-3" data-testid="assistant-order-preview">
            <div className="mb-4 flex items-center gap-2">
              <ClipboardList size={18} className="text-primary" />
              <h2 className="font-semibold text-slate-800">Anteprima ordine</h2>
            </div>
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

        {showStockRebuildPreview && (
          <Card className="order-3 flex max-h-[65vh] min-h-48 min-w-0 flex-col p-4 lg:col-start-3" data-testid="assistant-stock-rebuild-preview">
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

        <Card className={`flex h-[65vh] min-h-[28rem] min-w-0 flex-col overflow-hidden ${orderMode || showStockRebuildPreview ? "order-2 lg:col-start-2" : ""}`}>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6" role="log" aria-live="polite">
            {messagesLoading && <p className="text-sm text-slate-500">Caricamento conversazione…</p>}
            {!messagesLoading && messages.length === 0 && (
              <div className="flex h-full min-h-64 flex-col items-center justify-center text-center">
                {orderMode
                  ? <ClipboardList size={34} className="mb-3 text-slate-300" />
                  : <MessageSquare size={34} className="mb-3 text-slate-300" />}
                <h2 className="font-semibold text-slate-700">
                  {orderMode
                    ? "Crea un ordine"
                    : "Come posso aiutarti?"}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {orderMode
                    ? "Descrivi l’ordine con parole tue: cliente, prodotti, quantità e destinazione. Puoi correggere i dettagli prima di confermare."
                    : "Scrivi una domanda per iniziare una conversazione."}
                </p>
              </div>
            )}
            {messages.map((message, index) => (
              <div key={`${message.created_at || "message"}-${index}`} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                <p className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  message.role === "user"
                    ? "rounded-br-sm bg-primary text-white"
                    : "rounded-bl-sm border border-border bg-white text-slate-700"
                }`}>
                  {assistantMessageText(message.content, "")}
                </p>
              </div>
            ))}
            {busy && (
              <div className="flex justify-start" role="status" aria-label="Preparing a response">
                <div className="flex h-10 items-center gap-1 rounded-2xl rounded-bl-sm border border-border bg-white px-4 shadow-sm">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:120ms]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:240ms]" />
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>
          <form onSubmit={sendMessage} className="relative shrink-0 p-3 sm:p-4">
            <div className="flex w-full min-w-0 items-end gap-2 rounded-[1.75rem] border border-border bg-white px-2 py-1.5 shadow-sm transition-colors focus-within:border-slate-400 focus-within:shadow-md sm:px-3">
              <div className="min-w-0 flex-1">
                <Textarea
                  ref={messageInputRef}
                  aria-label="Messaggio"
                  placeholder={orderMode
                    ? "Es. Per Mario Rossi: tre Simple 910x100, consegna a Milano. Puoi anche correggere una riga già inserita."
                    : "Scrivi un messaggio..."}
                  rows={1}
                  className="block min-h-9 max-h-[160px] resize-none overflow-y-auto border-0 bg-transparent px-1 py-1.5 text-[15px] leading-6 shadow-none focus:border-0 focus:ring-0"
                  value={input}
                  disabled={busy}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  data-testid="assistant-message-input"
                />
              </div>
              <button
                type="submit"
                aria-label="Invia messaggio"
                title="Invia messaggio"
                disabled={busy || !input.trim()}
                className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-white transition-colors hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                data-testid="assistant-send-btn"
              >
                <ArrowUp size={19} strokeWidth={2.5} />
              </button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
