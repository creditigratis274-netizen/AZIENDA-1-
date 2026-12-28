import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, AlertTriangle, ArrowRight, Bell, BriefcaseBusiness, CalendarCheck2,
  CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock3,
  Filter, GraduationCap, Plus, Search, Sparkles, Target, Trash2, Users, X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import {
  addCalendarDays, CALENDAR_CATEGORIES, dateFromISO, expandCalendarOccurrences,
  findOverlaps, isoFromDate,
} from "@/lib/calendar.mjs";

const CATEGORY_META = {
  Business: { color: "blue", icon: BriefcaseBusiness },
  Personal: { color: "rose", icon: Users },
  Projects: { color: "green", icon: Target },
  Meetings: { color: "cyan", icon: Users },
  Study: { color: "violet", icon: GraduationCap },
  "Important deadlines": { color: "red", icon: AlertTriangle },
};
const VIEW_OPTIONS = ["Day", "Week", "Month", "Agenda"];
const HOUR_START = 8;
const HOUR_END = 18;
const HOUR_HEIGHT = 45;
const FIELD_CLASS = "nexus-calendar-field";

function localToday(timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatDate(value, options = { month: "short", day: "numeric" }) {
  return dateFromISO(value).toLocaleDateString("en-US", options);
}

function categoryColor(category) {
  return CATEGORY_META[category]?.color || "violet";
}

function eventIsComplete(event) {
  return event.status === "completed" || (event.completed_occurrences || []).includes(event.occurrenceKey);
}

function minutes(value) {
  const [hours, mins] = value.split(":").map(Number);
  return hours * 60 + mins;
}

function timeText(value) {
  return value;
}

function findAvailableSlot(events, date) {
  const occupied = events
    .filter((event) => event.occurrenceDate === date && !eventIsComplete(event))
    .map((event) => [minutes(event.start_time), minutes(event.end_time)])
    .sort((left, right) => left[0] - right[0]);
  let cursor = 9 * 60;
  for (const [start, end] of occupied) {
    if (start - cursor >= 30) return `${formatTime(cursor)}–${formatTime(start)}`;
    cursor = Math.max(cursor, end);
  }
  return 17 * 60 - cursor >= 30 ? `${formatTime(cursor)}–17:00` : null;
}

function formatTime(totalMinutes) {
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
}

function startOfWeek(value) {
  const date = dateFromISO(value);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return isoFromDate(date);
}

function periodForDate(view, selectedDate) {
  if (view === "day") return [selectedDate, selectedDate];
  if (view === "agenda") {
    const date = dateFromISO(selectedDate);
    return [
      isoFromDate(new Date(date.getFullYear(), date.getMonth(), 1, 12)),
      isoFromDate(new Date(date.getFullYear(), date.getMonth() + 1, 0, 12)),
    ];
  }
  if (view === "week") {
    const start = startOfWeek(selectedDate);
    return [start, addCalendarDays(start, 6)];
  }
  const date = dateFromISO(selectedDate);
  const first = isoFromDate(new Date(date.getFullYear(), date.getMonth(), 1, 12));
  const gridStart = startOfWeek(first);
  return [gridStart, addCalendarDays(gridStart, 41)];
}

function periodTitle(view, selectedDate) {
  const date = dateFromISO(selectedDate);
  if (view === "day") return date.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" });
  if (view === "month") return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  if (view === "agenda") return `Agenda · ${date.toLocaleDateString("en-US", { month: "long", year: "numeric" })}`;
  const start = startOfWeek(selectedDate);
  const end = addCalendarDays(start, 6);
  const startDate = dateFromISO(start);
  const endDate = dateFromISO(end);
  const sameMonth = startDate.getMonth() === endDate.getMonth();
  return sameMonth
    ? `${startDate.toLocaleDateString("en-US", { month: "short" })} ${startDate.getDate()} – ${endDate.getDate()}, ${endDate.getFullYear()}`
    : `${startDate.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${endDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
}

function shiftSelectedDate(view, selectedDate, amount) {
  if (view === "day") return addCalendarDays(selectedDate, amount);
  if (view === "week") return addCalendarDays(selectedDate, amount * 7);
  const date = dateFromISO(selectedDate);
  date.setMonth(date.getMonth() + amount);
  return isoFromDate(date);
}

function prepareNaturalLanguageReminder(text, timezone) {
  const normalized = text.trim();
  if (!normalized) return null;
  const today = localToday(timezone);
  let date = today;
  if (/\btomorrow\b/i.test(normalized)) date = addCalendarDays(today, 1);
  else if (/\bnext week\b/i.test(normalized)) date = addCalendarDays(today, 7);
  else {
    const explicit = normalized.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    if (explicit) date = explicit[1];
  }
  const timeRange = normalized.match(/\b([01]\d|2[0-3]):([0-5]\d)\s*(?:to|–|-)\s*([01]\d|2[0-3]):([0-5]\d)\b/i);
  if (!timeRange) return { error: "Include a start and end time, for example 09:00 to 09:30." };
  const start = `${timeRange[1]}:${timeRange[2]}`;
  const end = `${timeRange[3]}:${timeRange[4]}`;
  if (end <= start) return { error: "The end time must be later than the start time." };
  const title = normalized
    .replace(/^remind me\s+/i, "")
    .replace(/^(?:tomorrow|today|next week)\s+/i, "")
    .replace(/\bfrom\s+\d{2}:\d{2}\s*(?:to|–|-)\s*\d{2}:\d{2}\b/i, "")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/, "")
    .replace(/[.!?]\s*$/, "")
    .trim();
  const cleanedTitle = title.replace(/^(?:to\s+)/i, "") || "Calendar reminder";
  return { title: cleanedTitle, date, start_time: start, end_time: end };
}

function EventCard({ event, onEdit, onComplete, onDelete, compact = false, gridStartHour = HOUR_START, hourHeight = HOUR_HEIGHT }) {
  const color = categoryColor(event.category);
  const complete = eventIsComplete(event);
  return (
    <article
      className={`nexus-calendar-event nexus-calendar-event-${color} ${complete ? "is-complete" : ""} ${compact ? "is-compact" : ""}`}
      style={compact ? undefined : {
        top: `${Math.max(0, minutes(event.start_time) - gridStartHour * 60) / 60 * hourHeight + 3}px`,
        height: `${Math.max(30, (minutes(event.end_time) - minutes(event.start_time)) / 60 * hourHeight - 6)}px`,
      }}
    >
      <button type="button" className="nexus-calendar-event-main" onClick={() => onEdit(event)} title={`${event.title}, ${event.start_time}–${event.end_time}`}>
        {!compact && <strong>{event.title}</strong>}
        {compact && <strong>{event.title}</strong>}
        <span>{timeText(event.start_time)}–{timeText(event.end_time)}</span>
      </button>
      {!compact && (
        <div className="nexus-calendar-event-actions">
          <button type="button" onClick={() => onComplete(event)} aria-label={complete ? `Completed ${event.title}` : `Complete ${event.title}`} title={complete ? "Completed" : "Mark complete"}>
            {complete ? <CheckCircle2 size={12} /> : <Check size={12} />}
          </button>
          <button type="button" onClick={() => onDelete(event)} aria-label={`Delete ${event.title}`} title="Delete reminder"><Trash2 size={12} /></button>
        </div>
      )}
    </article>
  );
}

export default function Calendar({ timezone = "Africa/Johannesburg" }) {
  const reduceMotion = useReducedMotion();
  const today = useMemo(() => localToday(timezone), [timezone]);
  const [selectedDate, setSelectedDate] = useState(today);
  const [view, setView] = useState("week");
  const [reminders, setReminders] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All categories");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingReminder, setEditingReminder] = useState(null);
  const [draft, setDraft] = useState(() => emptyDraft(today, timezone));
  const [idempotencyKey, setIdempotencyKey] = useState(makeIdempotencyKey);
  const [busy, setBusy] = useState(false);
  const [naturalLanguage, setNaturalLanguage] = useState("");
  const [preparedDraft, setPreparedDraft] = useState(null);
  const [aiError, setAiError] = useState("");
  const [orders, setOrders] = useState([]);

  const reload = useCallback(async () => {
    try {
      const result = await api.getUncached("/calendar/reminders");
      setReminders(Array.isArray(result.items) ? result.items : []);
      setLoadError("");
    } catch (error) {
      const message = apiError(error);
      setLoadError(message);
      toast.error(`Calendar could not load reminders: ${message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const result = await api.getUncached("/calendar/reminders");
        if (active) {
          setReminders(Array.isArray(result.items) ? result.items : []);
          setLoadError("");
        }
      } catch (error) {
        if (active) {
          const message = apiError(error);
          setLoadError(message);
          toast.error(`Calendar could not load reminders: ${message}`);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getUncached("/nexus/projects", { scope: "personal" }),
      api.getUncached("/nexus/projects", { scope: "company" }),
    ]).then(([personal, company]) => {
      if (active) setProjects([...personal, ...company]);
    }).catch((error) => {
      if (active) toast.error(`Could not load projects for reminders: ${apiError(error)}`);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    api.getUncached("/orders", { status: "open" })
      .then((items) => {
        if (active) setOrders(Array.isArray(items) ? items : []);
      })
      .catch((error) => {
        if (active) toast.error(`Could not load orders: ${apiError(error)}`);
      });
    return () => { active = false; };
  }, []);

  const [periodStart, periodEnd] = useMemo(
    () => periodForDate(view, selectedDate),
    [view, selectedDate],
  );
  const events = useMemo(() => {
    const expanded = expandCalendarOccurrences(reminders, periodStart, periodEnd);
    const term = search.trim().toLowerCase();
    return expanded.filter((event) =>
      (categoryFilter === "All categories" || event.category === categoryFilter)
      && (!term || `${event.title} ${event.description || ""} ${event.category}`.toLowerCase().includes(term)),
    );
  }, [reminders, periodStart, periodEnd, categoryFilter, search]);
  const allPeriodEvents = useMemo(
    () => expandCalendarOccurrences(reminders, periodStart, periodEnd),
    [reminders, periodStart, periodEnd],
  );
  const overlaps = useMemo(() => findOverlaps(allPeriodEvents.filter((event) => !eventIsComplete(event))), [allPeriodEvents]);
  const upcoming = useMemo(() => expandCalendarOccurrences(
    reminders.filter((reminder) => reminder.status !== "completed"),
    today,
    addCalendarDays(today, 14),
  ).filter((event) => !eventIsComplete(event)).slice(0, 5), [reminders, today]);
  const weekEvents = expandCalendarOccurrences(reminders, startOfWeek(today), addCalendarDays(startOfWeek(today), 6));
  const todayEvents = expandCalendarOccurrences(reminders, today, today);
  const nextAvailableSlot = findAvailableSlot(todayEvents, today);
  const upcomingDeadlines = expandCalendarOccurrences(reminders, today, addCalendarDays(today, 7))
    .filter((event) => event.category === "Important deadlines" && !eventIsComplete(event));
  const completedCount = allPeriodEvents.filter(eventIsComplete).length;
  const pendingCount = allPeriodEvents.filter((event) => !eventIsComplete(event)).length;
  const overdueCount = reminders.filter((item) => item.status === "active" && !item.recurrence && item.date < today).length;
  const categoryCounts = CALENDAR_CATEGORIES.map((category) => ({
    category,
    count: allPeriodEvents.filter((event) => event.category === category).length,
  })).filter((item) => item.count > 0);

  function openCreate(date = selectedDate, start = "09:00") {
    setEditingReminder(null);
    setIdempotencyKey(makeIdempotencyKey());
    setDraft({ ...emptyDraft(date, timezone), start_time: start, end_time: addMinutesToTime(start, 30) });
    setModalOpen(true);
  }

  function openEdit(event) {
    setEditingReminder(event);
    setDraft({
      ...event,
      date: event.occurrenceDate,
      recurrence: event.recurrence ? { ...event.recurrence, weekdays: [...(event.recurrence.weekdays || [])] } : null,
    });
    setModalOpen(true);
  }

  async function saveReminder(event) {
    event.preventDefault();
    if (!draft.title.trim()) {
      toast.error("Add a reminder title.");
      return;
    }
    if (draft.end_time <= draft.start_time) {
      toast.error("End time must be later than start time.");
      return;
    }
    const targetDayEvents = expandCalendarOccurrences(reminders, draft.date, draft.date)
      .filter((item) => item.id !== editingReminder?.id && item.status !== "completed");
    const overlapsDraft = targetDayEvents.some((item) => draft.start_time < item.end_time && item.start_time < draft.end_time);
    if (overlapsDraft && !window.confirm("This reminder overlaps another event. Save it anyway?")) return;

    const payload = {
      title: draft.title.trim(),
      description: draft.description || "",
      date: draft.date,
      start_time: draft.start_time,
      end_time: draft.end_time,
      category: draft.category,
      priority: draft.priority,
      timezone: draft.timezone || timezone,
      notification_minutes_before: Number(draft.notification_minutes_before || 0),
      recurrence: draft.recurrence || null,
      project_id: draft.project_id || null,
      scope: draft.scope || "personal",
      order_id: draft.order_id || null,
      order_reference: draft.order_reference || null,
      customer_name: draft.customer_name || null,
    };
    setBusy(true);
    try {
      if (editingReminder) {
        await api.put(`/calendar/reminders/${editingReminder.id}`, payload);
        toast.success("Reminder updated");
      } else {
        await api.post("/calendar/reminders", payload, {
          headers: { "Idempotency-Key": idempotencyKey },
        });
        toast.success("Reminder set!");
      }
      setModalOpen(false);
      await reload();
    } catch (error) {
      toast.error(`Could not save reminder: ${apiError(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function completeReminder(event) {
    if (eventIsComplete(event)) return;
    try {
      await api.post(`/calendar/reminders/${event.id}/complete`, { occurrence_key: event.occurrenceKey });
      toast.success("Reminder completed");
      await reload();
    } catch (error) {
      toast.error(`Could not complete reminder: ${apiError(error)}`);
    }
  }

  async function deleteReminder(event) {
    if (!window.confirm(`Delete “${event.title}”?`)) return;
    try {
      await api.del(`/calendar/reminders/${event.id}`);
      toast.success("Reminder deleted");
      setModalOpen(false);
      await reload();
    } catch (error) {
      toast.error(`Could not delete reminder: ${apiError(error)}`);
    }
  }

  async function postponeReminder(event, days = 1) {
    const nextDate = addCalendarDays(event.occurrenceDate, days);
    try {
      await api.put(`/calendar/reminders/${event.id}`, {
        ...event,
        date: nextDate,
        recurrence: event.recurrence || null,
        timezone: event.timezone || timezone,
        notification_minutes_before: Number(event.notification_minutes_before || 0),
      });
      toast.success(`Reminder postponed to ${formatDate(nextDate, { month: "long", day: "numeric" })}`);
      await reload();
    } catch (error) {
      toast.error(`Could not postpone reminder: ${apiError(error)}`);
    }
  }

  function prepareReminder() {
    setAiError("");
    const result = prepareNaturalLanguageReminder(naturalLanguage, timezone);
    if (!result || result.error) {
      setAiError(result?.error || "Describe a reminder and include its time range.");
      setPreparedDraft(null);
      return;
    }
    setPreparedDraft({
      ...emptyDraft(result.date, timezone),
      title: result.title,
      start_time: result.start_time,
      end_time: result.end_time,
      category: "Business",
    });
  }

  function confirmPreparedReminder() {
    if (!preparedDraft) return;
    setEditingReminder(null);
    setIdempotencyKey(makeIdempotencyKey());
    setDraft(preparedDraft);
    setPreparedDraft(null);
    setNaturalLanguage("");
    setModalOpen(true);
  }

  return (
    <section className="nexus-calendar">
      <header className="nexus-calendar-header">
        <div className="nexus-calendar-title">
          <span className="nexus-calendar-title-icon"><CalendarCheck2 size={26} /></span>
          <div><h1>Calendar &amp; Reminders</h1><p>Manage your schedule and never miss an important event.</p></div>
        </div>
        <div className="nexus-calendar-controls">
          <div className="nexus-calendar-view-switch" role="group" aria-label="Calendar view">
            {VIEW_OPTIONS.map((option) => (
              <button key={option} type="button" aria-pressed={view === option.toLowerCase()} onClick={() => setView(option.toLowerCase())} className={view === option.toLowerCase() ? "is-active" : ""}>{option}</button>
            ))}
          </div>
          <button type="button" className="nexus-calendar-today" onClick={() => setSelectedDate(today)}><CalendarDays size={13} /> Today</button>
          <div className="nexus-calendar-nav">
            <button type="button" aria-label="Previous period" onClick={() => setSelectedDate((current) => shiftSelectedDate(view, current, -1))}><ChevronLeft size={16} /></button>
            <button type="button" aria-label="Next period" onClick={() => setSelectedDate((current) => shiftSelectedDate(view, current, 1))}><ChevronRight size={16} /></button>
          </div>
          <button type="button" className="nexus-calendar-add" onClick={() => openCreate()}><Plus size={15} /> New Event</button>
        </div>
      </header>

      <div className="nexus-calendar-metrics">
        <Metric icon={CalendarDays} label="Total Events" value={allPeriodEvents.length} detail={`in this ${view}`} color="violet" />
        <Metric icon={CheckCircle2} label="Completed" value={completedCount} detail="across this view" color="green" />
        <Metric icon={Bell} label="Pending" value={pendingCount} detail="to come" color="orange" />
        <Metric icon={Clock3} label="Overdue" value={overdueCount} detail={overdueCount ? "Action needed" : "All clear"} color="cyan" />
      </div>

      <div className="nexus-calendar-main-grid">
        <section className="nexus-calendar-board">
          <div className="nexus-calendar-board-head">
            <div className="nexus-calendar-period">
              <div className="nexus-calendar-period-nav">
                <button type="button" aria-label="Previous period" onClick={() => setSelectedDate((current) => shiftSelectedDate(view, current, -1))}><ChevronLeft size={15} /></button>
                <button type="button" aria-label="Next period" onClick={() => setSelectedDate((current) => shiftSelectedDate(view, current, 1))}><ChevronRight size={15} /></button>
              </div>
              <h2>{periodTitle(view, selectedDate)}</h2>
              <span className="nexus-calendar-period-tag">{view === "week" ? `Week ${getWeekNumber(selectedDate)}` : view}</span>
            </div>
            <div className="nexus-calendar-filters">
              <label className="nexus-calendar-search"><Search size={13} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search reminders" aria-label="Search reminders" /></label>
              <label className="nexus-calendar-category-select"><Filter size={12} /><select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Filter by category"><option>All categories</option>{CALENDAR_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select><ChevronDown size={12} /></label>
              <button type="button" className="nexus-calendar-quick-add" onClick={() => openCreate()}><Plus size={14} /> New Event</button>
            </div>
          </div>
          {loading && <div className="nexus-calendar-status">Loading reminders…</div>}
          {loadError && <div role="alert" className="nexus-calendar-error">{loadError} <button type="button" onClick={() => void reload()}>Retry</button></div>}
          {view === "week" || view === "day" ? (
            <TimeGrid key={view} view={view} selectedDate={selectedDate} today={today} events={events} onSelectDate={setSelectedDate} onCreate={openCreate} onEdit={openEdit} onComplete={completeReminder} onDelete={deleteReminder} />
          ) : view === "month" ? (
            <MonthGrid selectedDate={selectedDate} today={today} events={events} onSelectDate={(date) => { setSelectedDate(date); setView("day"); }} onCreate={openCreate} onEdit={openEdit} />
          ) : (
            <AgendaList events={events} selectedDate={selectedDate} today={today} onEdit={openEdit} onComplete={completeReminder} onDelete={deleteReminder} onPostpone={postponeReminder} />
          )}
        </section>

        <aside className="nexus-calendar-aside">
          <section className="nexus-calendar-side-panel">
            <div className="nexus-calendar-side-heading"><span><Bell size={15} /> Upcoming Reminders</span><button type="button" onClick={() => setView("agenda")}>View All <ArrowRight size={12} /></button></div>
            <div className="nexus-calendar-upcoming">
              {upcoming.slice(0, 4).map((event) => (
                <button type="button" className="nexus-calendar-upcoming-row" key={`${event.id}-${event.occurrenceDate}`} onClick={() => openEdit(event)}>
                  <i className={`nexus-calendar-dot nexus-calendar-dot-${categoryColor(event.category)}`} />
                  <span><strong>{event.title}</strong><small>{event.occurrenceDate === today ? "Today" : formatDate(event.occurrenceDate)} · {event.start_time}–{event.end_time}</small></span>
                  <ChevronRight size={14} />
                </button>
              ))}
              {!upcoming.length && <p className="nexus-calendar-empty">No upcoming reminders. Add one to get started.</p>}
            </div>
          </section>

          <section className="nexus-calendar-side-panel">
            <div className="nexus-calendar-side-heading"><span><Sparkles size={15} /> Categories</span><button type="button" onClick={() => setCategoryFilter("All categories")}>Reset</button></div>
            <div className="nexus-calendar-category-list">
              {CALENDAR_CATEGORIES.map((category) => {
                const Icon = CATEGORY_META[category].icon;
                const count = allPeriodEvents.filter((event) => event.category === category).length;
                return <button type="button" key={category} onClick={() => setCategoryFilter(categoryFilter === category ? "All categories" : category)} className={categoryFilter === category ? "is-selected" : ""}><i className={`nexus-calendar-dot nexus-calendar-dot-${categoryColor(category)}`} /><Icon size={13} /><span>{category}</span><b>{count}</b></button>;
              })}
            </div>
          </section>

          <section className="nexus-calendar-side-panel nexus-calendar-insights">
            <div className="nexus-calendar-side-heading"><span><Activity size={15} /> Calendar Insights</span><small>Live</small></div>
            <div className="nexus-calendar-insight-stats">
              <div><strong className="is-green">{completedCount ? `${Math.round(completedCount / Math.max(1, allPeriodEvents.length) * 100)}%` : "—"}</strong><span>Completion</span></div>
              <div><strong className="is-cyan">{overlaps.length}</strong><span>Overlaps</span></div>
              <div><strong>{formatDuration(allPeriodEvents)}</strong><span>Avg. duration</span></div>
            </div>
            {overlaps.length > 0 && <p className="nexus-calendar-overlap-alert"><AlertTriangle size={13} /> {overlaps.length} overlapping {overlaps.length === 1 ? "event" : "events"} found in this period.</p>}
          </section>
        </aside>
      </div>

      <div className="nexus-calendar-lower">
        <section className="nexus-calendar-side-panel nexus-calendar-week-summary">
          <div className="nexus-calendar-side-heading"><span><CalendarDays size={15} /> This Week</span><small>{weekEvents.length} scheduled</small></div>
          <div className="nexus-calendar-week-data">
            <span><strong>{weekEvents.length}</strong> events</span>
            <span><strong>{weekEvents.filter(eventIsComplete).length}</strong> completed</span>
            <span><strong>{findOverlaps(weekEvents.filter((event) => !eventIsComplete(event))).length}</strong> conflicts</span>
          </div>
          <p>{weekEvents.length ? `Your week has ${weekEvents.length} scheduled ${weekEvents.length === 1 ? "event" : "events"}${overlaps.length ? ` and ${overlaps.length} overlap${overlaps.length === 1 ? "" : "s"} to resolve` : " with no time conflicts"}.` : "Your schedule is clear this week. Add a reminder to plan ahead."}</p>
        </section>
        <section className="nexus-calendar-side-panel nexus-calendar-ai">
          <div className="nexus-calendar-side-heading"><span><Sparkles size={15} /> Calendar Intelligence</span><small>Schedule-aware</small></div>
          <p>Ask for a reminder in plain language. Review it before anything is saved.</p>
          <div className="nexus-calendar-ai-input">
            <textarea value={naturalLanguage} onChange={(event) => { setNaturalLanguage(event.target.value); setAiError(""); }} placeholder="Remind me tomorrow to check supplier invoices from 09:00 to 09:30." aria-label="Describe a reminder" rows={2} />
            <button type="button" onClick={prepareReminder}>Prepare</button>
          </div>
          {aiError && <p className="nexus-calendar-ai-error" role="alert">{aiError}</p>}
          {preparedDraft && (
            <div className="nexus-calendar-ai-confirm">
              <strong>Review before saving</strong>
              <span>{preparedDraft.title} · {formatDate(preparedDraft.date, { month: "long", day: "numeric" })} · {preparedDraft.start_time}–{preparedDraft.end_time}</span>
              <button type="button" onClick={confirmPreparedReminder}><Check size={13} /> Review &amp; confirm</button>
            </div>
          )}
          <div className="nexus-calendar-ai-summary">
            <span><Clock3 size={13} /> Today: {todayEvents.filter((event) => !eventIsComplete(event)).length} reminders</span>
            <span><AlertTriangle size={13} /> Overlaps: {overlaps.length}</span>
            <span><Target size={13} /> Deadlines: {upcomingDeadlines.length}</span>
            <span><CalendarDays size={13} /> Free slot: {nextAvailableSlot || "none today"}</span>
          </div>
          {overlaps.length > 0 && <p className="nexus-calendar-ai-suggestion">Suggestion: move one of the overlapping reminders to your next available slot.</p>}
        </section>
      </div>

      <AnimatePresence>
        {modalOpen && (
          <motion.div className="nexus-calendar-modal-backdrop" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(event) => { if (event.target === event.currentTarget) setModalOpen(false); }}>
            <motion.section className="nexus-calendar-modal" role="dialog" aria-modal="true" aria-labelledby="calendar-reminder-title" initial={reduceMotion ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.18 }}>
              <header><div><h2 id="calendar-reminder-title">{editingReminder ? "Edit reminder" : "Create reminder"}</h2><p>Choose when and how this reminder appears.</p></div><button type="button" onClick={() => setModalOpen(false)} aria-label="Close reminder form"><X size={18} /></button></header>
              <form onSubmit={saveReminder}>
                <label className="nexus-calendar-form-wide">Title<input className={FIELD_CLASS} maxLength={180} required value={draft.title || ""} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} placeholder="What do you need to remember?" /></label>
                <label className="nexus-calendar-form-wide">Description<textarea className={FIELD_CLASS} rows={2} maxLength={2000} value={draft.description || ""} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} placeholder="Add a note (optional)" /></label>
                <label>Date<input className={FIELD_CLASS} type="date" required value={draft.date || selectedDate} onChange={(event) => setDraft((current) => ({ ...current, date: event.target.value }))} /></label>
                <label>Category<select className={FIELD_CLASS} value={draft.category || "Business"} onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))}>{CALENDAR_CATEGORIES.map((category) => <option key={category}>{category}</option>)}</select></label>
                <label>Start time<input className={FIELD_CLASS} type="time" required value={draft.start_time || "09:00"} onChange={(event) => setDraft((current) => ({ ...current, start_time: event.target.value }))} /></label>
                <label>End time<input className={FIELD_CLASS} type="time" required value={draft.end_time || "09:30"} onChange={(event) => setDraft((current) => ({ ...current, end_time: event.target.value }))} /></label>
                <label>Priority<select className={FIELD_CLASS} value={draft.priority || "Medium"} onChange={(event) => setDraft((current) => ({ ...current, priority: event.target.value }))}><option>Low</option><option>Medium</option><option>High</option></select></label>
                <label>Notify before<select className={FIELD_CLASS} value={draft.notification_minutes_before || 0} onChange={(event) => setDraft((current) => ({ ...current, notification_minutes_before: Number(event.target.value) }))}><option value={0}>At start time</option><option value={5}>5 minutes</option><option value={15}>15 minutes</option><option value={30}>30 minutes</option><option value={60}>1 hour</option></select></label>
                <label>Workspace<select className={FIELD_CLASS} value={draft.scope || "personal"} onChange={(event) => setDraft((current) => ({ ...current, scope: event.target.value }))}><option value="personal">Personal</option><option value="company">Company</option></select></label>
                <label>Project (optional)<select className={FIELD_CLASS} value={draft.project_id || ""} onChange={(event) => setDraft((current) => ({ ...current, project_id: event.target.value }))}><option value="">No associated project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name} · {project.scope || "personal"}</option>)}</select></label>
                <label className="nexus-calendar-form-wide">Related order (optional)<select
                  className={FIELD_CLASS}
                  value={draft.order_id || ""}
                  onChange={(event) => {
                    const orderId = event.target.value;
                    if (!orderId) {
                      setDraft((current) => ({ ...current, order_id: null, order_reference: null, customer_name: null }));
                      return;
                    }
                    const order = orders.find((item) => item.id === orderId);
                    if (!order) return;
                    const customer = order.customer_name || "Cliente";
                    setDraft((current) => ({
                      ...current,
                      order_id: order.id,
                      order_reference: order.reference || null,
                      customer_name: customer,
                      title: current.title || `Spedire ordine ${order.reference || ""} - ${customer}`,
                      description: current.description || [
                        `Ordine: ${order.reference || "-"}`,
                        `Cliente: ${customer}`,
                        `Destinazione: ${order.destination || "-"}`,
                        `Stato: ${order.status || "-"}`,
                      ].join("\n"),
                    }));
                  }}
                >
                  <option value="">No order</option>
                  {orders.map((order) => (
                    <option key={order.id} value={order.id}>
                      {order.reference || "Ordine"} · {order.customer_name || "Cliente"} · {order.destination || "Destinazione"}
                    </option>
                  ))}
                </select></label>
                <label>Recurrence<select className={FIELD_CLASS} value={draft.recurrence?.frequency || "none"} onChange={(event) => setDraft((current) => ({ ...current, recurrence: event.target.value === "none" ? null : { frequency: event.target.value, weekdays: event.target.value === "weekly" || event.target.value === "custom" ? [((dateFromISO(current.date).getDay() + 6) % 7)] : [], end_date: "" } }))}><option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="custom">Custom weekdays</option></select></label>
                {draft.recurrence && <div className="nexus-calendar-form-wide nexus-calendar-repeat-options">
                  {(draft.recurrence.frequency === "weekly" || draft.recurrence.frequency === "custom") && <fieldset><legend>Repeat on</legend>{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day, index) => <label key={day}><input type="checkbox" checked={(draft.recurrence.weekdays || []).includes(index)} onChange={(event) => setDraft((current) => ({ ...current, recurrence: { ...current.recurrence, weekdays: event.target.checked ? [...new Set([...(current.recurrence.weekdays || []), index])].sort() : (current.recurrence.weekdays || []).filter((weekday) => weekday !== index) } }))} />{day}</label>)}</fieldset>}
                  <label>Repeat until<input className={FIELD_CLASS} type="date" min={draft.date} value={draft.recurrence.end_date || ""} onChange={(event) => setDraft((current) => ({ ...current, recurrence: { ...current.recurrence, end_date: event.target.value || null } }))} /></label>
                </div>}
                <div className="nexus-calendar-form-actions">
                  {editingReminder && <button type="button" className="nexus-calendar-delete" onClick={() => void deleteReminder(editingReminder)}><Trash2 size={14} /> Delete</button>}
                  {editingReminder && <button type="button" className="nexus-calendar-postpone" onClick={() => void postponeReminder(editingReminder)}><ArrowRight size={14} /> Postpone 1 day</button>}
                  <button type="button" className="nexus-calendar-cancel" onClick={() => setModalOpen(false)}>Cancel</button>
                  <button type="submit" className="nexus-calendar-save" disabled={busy}>{busy ? "Saving…" : editingReminder ? "Save changes" : "Create reminder"}</button>
                </div>
              </form>
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function emptyDraft(date, timezone) {
  return {
    title: "",
    description: "",
    date,
    start_time: "09:00",
    end_time: "09:30",
    category: "Business",
    priority: "Medium",
    timezone,
    notification_minutes_before: 0,
    recurrence: null,
    project_id: "",
    scope: "personal",
    order_id: null,
    order_reference: null,
    customer_name: null,
  };
}

function makeIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function addMinutesToTime(value, amount) {
  const [hour, minute] = value.split(":").map(Number);
  const total = (hour * 60 + minute + amount) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function Metric({ icon: Icon, label, value, detail, color }) {
  return <article className={`nexus-calendar-metric nexus-calendar-metric-${color}`}><span className="nexus-calendar-metric-icon"><Icon size={23} /></span><span className="nexus-calendar-metric-copy"><strong>{value}</strong><small>{label}</small><em>{detail}</em></span><i className="nexus-calendar-spark" /></article>;
}

function TimeGrid({ view, selectedDate, today, events, onSelectDate, onCreate, onEdit, onComplete, onDelete }) {
  const days = view === "day" ? [selectedDate] : Array.from({ length: 7 }, (_, index) => addCalendarDays(startOfWeek(selectedDate), index));
  const dayEvents = events.filter((event) => days.includes(event.occurrenceDate));
  const startHour = Math.max(0, Math.min(HOUR_START, ...dayEvents.map((event) => Math.floor(minutes(event.start_time) / 60))));
  const endHour = Math.min(24, Math.max(HOUR_END, ...dayEvents.map((event) => Math.ceil(minutes(event.end_time) / 60))));
  const hours = Array.from({ length: endHour - startHour }, (_, index) => startHour + index);
  return (
    <div className="nexus-calendar-time-scroll">
      <div className="nexus-calendar-time-grid" style={{ "--calendar-days": days.length, "--calendar-hours": hours.length }}>
        <div className="nexus-calendar-time-head">
          <div className="nexus-calendar-hour-spacer" />
          {days.map((date) => {
            const parsed = dateFromISO(date);
            return <button type="button" key={date} onClick={() => onSelectDate(date)} className={`nexus-calendar-day-head ${date === today ? "is-today" : ""}`}><span>{parsed.toLocaleDateString("en-US", { weekday: "short" })} {parsed.getDate()}</span></button>;
          })}
        </div>
        <div className="nexus-calendar-time-body">
          <div className="nexus-calendar-hour-labels">{hours.map((hour) => <button key={hour} type="button" onClick={() => onCreate(selectedDate, `${String(hour).padStart(2, "0")}:00`)}>{String(hour).padStart(2, "0")}:00</button>)}</div>
          {days.map((date) => {
            const dateEvents = events.filter((event) => event.occurrenceDate === date);
            return <div key={date} className={`nexus-calendar-day-column ${date === today ? "is-today" : ""}`} onDoubleClick={() => onCreate(date)}>
              {hours.map((hour) => <button key={hour} type="button" className="nexus-calendar-hour-slot" aria-label={`Add reminder ${String(hour).padStart(2, "0")}:00`} onClick={() => onCreate(date, `${String(hour).padStart(2, "0")}:00`)} />)}
              {dateEvents.filter((event) => !eventIsComplete(event)).map((event) => <EventCard key={`${event.id}-${event.occurrenceDate}`} event={event} onEdit={onEdit} onComplete={onComplete} onDelete={onDelete} gridStartHour={startHour} />)}
            </div>;
          })}
        </div>
      </div>
    </div>
  );
}

function MonthGrid({ selectedDate, today, events, onSelectDate, onCreate, onEdit }) {
  const date = dateFromISO(selectedDate);
  const first = new Date(date.getFullYear(), date.getMonth(), 1, 12);
  const offset = (first.getDay() + 6) % 7;
  const gridStart = new Date(first);
  gridStart.setDate(first.getDate() - offset);
  const dates = Array.from({ length: 42 }, (_, index) => {
    const current = new Date(gridStart);
    current.setDate(gridStart.getDate() + index);
    return isoFromDate(current);
  });
  return <div className="nexus-calendar-month"><div className="nexus-calendar-month-head">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => <span key={day}>{day}</span>)}</div><div className="nexus-calendar-month-cells">{dates.map((day) => {
    const dayEvents = events.filter((event) => event.occurrenceDate === day);
    const isCurrentMonth = dateFromISO(day).getMonth() === date.getMonth();
    return <div key={day} className={`nexus-calendar-month-cell ${isCurrentMonth ? "" : "is-other-month"} ${day === today ? "is-today" : ""}`}><button type="button" className="nexus-calendar-month-date" onClick={() => onSelectDate(day)}>{dateFromISO(day).getDate()}</button>{dayEvents.slice(0, 3).map((event) => <button type="button" key={`${event.id}-${day}`} onClick={() => onEdit(event)} className={`nexus-calendar-month-event nexus-calendar-event-${categoryColor(event.category)}`}>{event.start_time} {event.title}</button>)}{dayEvents.length > 3 && <small>+{dayEvents.length - 3} more</small>}<button type="button" className="nexus-calendar-month-add" aria-label={`Add reminder on ${day}`} onClick={() => onCreate(day)}><Plus size={12} /></button></div>;
  })}</div></div>;
}

function AgendaList({ events, selectedDate, today, onEdit, onComplete, onDelete, onPostpone }) {
  const grouped = events.reduce((groups, event) => {
    groups[event.occurrenceDate] ||= [];
    groups[event.occurrenceDate].push(event);
    return groups;
  }, {});
  const dates = Object.keys(grouped).sort();
  return <div className="nexus-calendar-agenda">
    {!dates.length && <p className="nexus-calendar-empty">No reminders in this period. Add an event to plan ahead.</p>}
    {dates.map((date) => <section key={date} className="nexus-calendar-agenda-day"><h3><span>{date === today ? "Today" : formatDate(date, { weekday: "long", month: "short", day: "numeric" })}</span><small>{grouped[date].length} events</small></h3>{grouped[date].map((event) => <div key={`${event.id}-${event.occurrenceDate}`} className="nexus-calendar-agenda-row"><span className={`nexus-calendar-agenda-icon nexus-calendar-event-${categoryColor(event.category)}`}><Clock3 size={15} /></span><button type="button" className="nexus-calendar-agenda-copy" onClick={() => onEdit(event)}><strong>{event.title}</strong><small>{event.start_time}–{event.end_time} · {event.category}{event.recurrence ? " · Recurring" : ""}</small>{event.description && <em>{event.description}</em>}</button><button type="button" onClick={() => onComplete(event)} aria-label="Complete reminder"><CheckCircle2 size={15} /></button><button type="button" onClick={() => onPostpone(event)} aria-label="Postpone reminder"><ArrowRight size={15} /></button><button type="button" onClick={() => onDelete(event)} aria-label="Delete reminder"><Trash2 size={15} /></button></div>)}</section>)}
  </div>;
}

function getWeekNumber(value) {
  const date = dateFromISO(value);
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  target.setUTCDate(target.getUTCDate() + 4 - (target.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target - yearStart) / 86400000 + 1) / 7);
}

function formatDuration(events) {
  if (!events.length) return "0m";
  const minutesTotal = events.reduce((sum, event) => sum + minutes(event.end_time) - minutes(event.start_time), 0);
  const average = Math.round(minutesTotal / events.length);
  return average >= 60 ? `${Math.floor(average / 60)}h ${average % 60 ? `${average % 60}m` : ""}`.trim() : `${average}m`;
}
