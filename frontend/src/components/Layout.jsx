import { NavLink, useNavigate, Outlet, useLocation } from "react-router-dom";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import {
  Menu, X, LogOut, Bell, CalendarClock, Trash2, ChevronDown, Building2, LockKeyhole, SlidersHorizontal, PanelsTopLeft,
  Moon, Smartphone, Sun,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { api, apiError } from "@/lib/api";
import { preloadPage } from "@/lib/pageLoaders";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { companyBrandName, companyProfileName, dedicatedCompanyDomain } from "@/lib/company";
import { isSectionAvailableForCompany, navigationGroupsForCompany } from "@/lib/navigation";
import { Modal } from "@/components/common";
import { today, TZ } from "@/lib/format";
import { isNexusGlobalOwner } from "@/lib/nexusPermissions.mjs";

function SidebarNavLink({ item, onNav, reduceMotion }) {
  const [ripple, setRipple] = useState(null);

  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={(event) => {
        if (!reduceMotion) {
          const bounds = event.currentTarget.getBoundingClientRect();
          const x = event.detail === 0 ? bounds.width / 2 : event.clientX - bounds.left;
          const y = event.detail === 0 ? bounds.height / 2 : event.clientY - bounds.top;
          setRipple({
            x: Math.max(0, Math.min(x, bounds.width)),
            y: Math.max(0, Math.min(y, bounds.height)),
            size: Math.max(bounds.width, bounds.height) * 0.65,
            id: Date.now(),
          });
        }
        onNav?.();
      }}
      onPointerMove={(event) => {
        if (reduceMotion || event.pointerType === "touch") return;
        const bounds = event.currentTarget.getBoundingClientRect();
        event.currentTarget.style.setProperty("--mx", `${((event.clientX - bounds.left) / bounds.width) * 100}%`);
        event.currentTarget.style.setProperty("--my", `${((event.clientY - bounds.top) / bounds.height) * 100}%`);
      }}
      onMouseEnter={() => preloadPage(item.to)}
      onFocus={() => preloadPage(item.to)}
      onPointerDown={() => preloadPage(item.to)}
      data-testid={`nav-${item.label.toLowerCase()}`}
      className={({ isActive }) => `erp-sidebar-link relative isolate flex min-h-10 items-center gap-3 rounded-[10px] border border-transparent px-3 py-2 text-[13px] leading-tight font-medium transition-[color,background-color,border-color,transform,box-shadow] duration-200 ${isActive ? "text-white" : "text-emerald-50/65"}`}
    >
      {({ isActive }) => <>
        {isActive && (
          <motion.span
            layoutId={`active-nav-${onNav ? "mobile" : "desktop"}`}
            className="erp-sidebar-active pointer-events-none absolute inset-0 z-0 rounded-[10px]"
            transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 38, mass: 0.5 }}
          />
        )}
        {ripple && (
          <span
            key={ripple.id}
            className="erp-sidebar-ripple"
            style={{ left: ripple.x, top: ripple.y, width: ripple.size, height: ripple.size }}
            onAnimationEnd={() => setRipple(null)}
          />
        )}
        <item.icon className="relative z-10" size={18} />
        <span className="relative z-10">{item.label}</span>
      </>}
    </NavLink>
  );
}

function SidebarContent({ onNav, companyName, companyId, user, interfaceConfig }) {
  const reduceMotion = useReducedMotion();
  const [openGroups, setOpenGroups] = useState({});
  const navigationId = (id) => ({
    warehouses: "warehouses-navigation",
    production: "production-navigation",
    "company-inventory": "company-inventory-navigation",
    express: "old-express-navigation",
  }[id] || `${id}-navigation`);
  const hiddenSections = new Set(interfaceConfig?.hidden_sections || []);
  const groupOrder = interfaceConfig?.group_order || [];
  const navGroups = navigationGroupsForCompany(companyId).map((group) => ({
    ...group,
    items: group.items.filter((item) =>
      (item.section !== "settings" || (!user?.is_worker && user?.role !== "admin"))
      && (!user?.is_worker || !item.warehouseId || (user.warehouse_ids || []).includes(item.warehouseId))
      && (!item.globalOwnerOnly || (user?.is_primary_owner && user?.is_owner && !user?.is_worker))
      && (!user?.is_worker || user.allowed_sections?.includes(item.section))
      && (item.globalOwnerOnly || !hiddenSections.has(item.section))
    ).map((item) => ({
      ...item,
      label: interfaceConfig?.section_labels?.[item.section] || item.label,
    })).sort((left, right) => {
      const order = interfaceConfig?.section_order?.[group.id] || [];
      const leftIndex = order.indexOf(left.section);
      const rightIndex = order.indexOf(right.section);
      return (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex)
        - (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex);
    }),
    label: interfaceConfig?.group_labels?.[group.id] || group.label,
  })).filter((group) => (!group.companyId || group.companyId === companyId) && (!group.companyIds || group.companyIds.includes(companyId)) && group.items.length)
    .sort((left, right) => {
      const leftIndex = groupOrder.indexOf(left.id);
      const rightIndex = groupOrder.indexOf(right.id);
      return (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex)
        - (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex);
    });
  const customItems = (interfaceConfig?.custom_sections || [])
    .filter((item) => !hiddenSections.has(`custom:${item.id}`))
    .filter((item) => isSectionAvailableForCompany(companyId, `custom:${item.id}`))
    .filter((item) => !user?.is_worker || user.allowed_sections?.includes(item.access_section))
    .map((item) => ({
      to: item.path,
      label: item.label,
      icon: PanelsTopLeft,
      section: `custom:${item.id}`,
      accessSection: item.access_section,
    }));
  if (customItems.length) {
    navGroups.push({ id: "custom-sections", label: "CUSTOM SECTIONS", collapsible: true, items: customItems });
  }
  return (
    <>
      <div className="erp-sidebar-brand relative z-10 flex items-center gap-3 px-5 h-16 border-b border-white/10">
        <div className="erp-sidebar-brand-icon h-10 w-10 rounded-lg border border-emerald-100/20 bg-[hsl(158_28%_15%)] flex items-center justify-center shrink-0">
            <span className="erp-sidebar-brand-mark font-display text-3xl leading-none text-white" aria-hidden="true">S</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-white font-bold text-base font-display leading-tight" title={companyName || "SUPER IQ-FOAM"}>{companyName || "SUPER IQ-FOAM"}</div>
          <div className="erp-sidebar-subtitle text-emerald-100/55 text-[10px] font-semibold uppercase tracking-[0.16em]">Business Management</div>
        </div>
      </div>
      <nav className="erp-sidebar-nav relative z-10 flex-1 px-2 py-2 space-y-0.5 overflow-y-auto">
        {navGroups.map((group, groupIndex) => {
          const expanded = !!openGroups[group.id];
          const groupNavId = navigationId(group.id);
          const headingColor = group.id === "sales" && companyId === "imraan-plastics"
            ? "text-[#39ff14] drop-shadow-[0_0_6px_rgba(57,255,20,0.65)]"
            : group.id === "finance-team" && companyId === "imraan-plastics"
              ? "text-[#ffff00] drop-shadow-[0_0_6px_rgba(255,255,0,0.65)]"
              : group.id === "purchasing" && companyId === "imraan-plastics"
                ? "text-[#ff4d4d] drop-shadow-[0_0_6px_rgba(255,77,77,0.75)]"
              : group.collapsible
                ? "text-[#e4eacc]"
                : "text-emerald-100/45";
          const items = group.items.map((n) => (
            user?.is_worker
              && !user.allowed_sections?.includes(n.accessSection || n.section)
              ? <div key={n.section} aria-disabled="true" title="Your administrator has not granted access to this section" data-testid={`nav-locked-${n.label.toLowerCase()}`}
                className="flex min-h-9 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs font-medium leading-tight text-emerald-50/35">
                <n.icon size={18} />
                <span className="flex-1">{n.label}</span>
                <LockKeyhole size={13} />
              </div>
              : <SidebarNavLink key={n.section} item={n} onNav={onNav} reduceMotion={reduceMotion} />
          ));
          return (
          <div key={group.id} className="erp-sidebar-group mb-2" style={{ "--g-delay": `${Math.min(groupIndex, 10) * 50}ms` }}>
            {group.collapsible ? (
              <button
                type="button"
                onClick={() => setOpenGroups((current) => ({ ...current, [group.id]: !current[group.id] }))}
                aria-expanded={expanded}
                aria-controls={groupNavId}
                data-testid={`${groupNavId}-toggle`}
                className={`erp-sidebar-heading flex w-full items-center justify-between rounded-lg px-3 pt-3 pb-1 text-left text-[9px] font-bold uppercase tracking-[0.18em] ${headingColor} hover:brightness-110`}
              >
                <span>{group.label}</span>
                <ChevronDown size={13} className={`shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
              </button>
            ) : (
              <p className={`erp-sidebar-heading px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-[0.18em] ${headingColor}`}>{group.label}</p>
            )}
            {group.collapsible ? (
              <AnimatePresence initial={false}>
                {expanded && (
                  <motion.div
                    id={groupNavId}
                    initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={reduceMotion ? { duration: 0 } : { duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                    style={{ overflow: "hidden" }}
                  >
                    {items}
                  </motion.div>
                )}
              </AnimatePresence>
            ) : <div>{items}</div>}
          </div>
        );})}
      </nav>
    </>
  );
}

function AnimatedOutlet({ scrollContainerRef }) {
  const location = useLocation();
  useLayoutEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0, left: 0 });
  }, [location.pathname, scrollContainerRef]);

  return <div key={location.pathname} className="app-page-enter"><Outlet /></div>;
}

export default function Layout() {
  const { user, logout, switchCompany } = useAuth();
  const location = useLocation();
  const { theme, setTheme } = useTheme();
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [phoneOptimized, setPhoneOptimized] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [profiles, setProfiles] = useState([]);
  const [interfaceConfig, setInterfaceConfig] = useState(null);
  const [switching, setSwitching] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const notificationIds = useRef(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [dismissingNotificationIds, setDismissingNotificationIds] = useState([]);
  const [dismissingAllNotifications, setDismissingAllNotifications] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderView, setReminderView] = useState("list");
  const [savedReminders, setSavedReminders] = useState([]);
  const [savedRemindersLoading, setSavedRemindersLoading] = useState(false);
  const [deletingReminderId, setDeletingReminderId] = useState(null);
  const [reminderType, setReminderType] = useState("personal");
  const [reminderCustomer, setReminderCustomer] = useState("");
  const [reminderOrders, setReminderOrders] = useState([]);
  const [reminderOrdersLoading, setReminderOrdersLoading] = useState(false);
  const [reminderSaving, setReminderSaving] = useState(false);
  const [reminderDraft, setReminderDraft] = useState(() => ({
    title: "",
    description: "",
    date: today(),
    start_time: "09:00",
    end_time: "09:30",
    order_id: "",
  }));
  const mainScrollRef = useRef(null);
  const nav = useNavigate();
  const dedicatedDomain = dedicatedCompanyDomain();
  const canTogglePhoneView = user?.is_primary_owner
    && user?.is_owner
    && !user?.is_worker;
  const canUseErpReminders = isNexusGlobalOwner(user)
    && (user?._active_company_id || user?.company_id) === "superiqfoam";
  const findHorizontalScrollRegion = (target) => {
    if (!(target instanceof Element)) return null;
    const region = target.closest(".overflow-x-auto, .overflow-x-scroll, .grv-horizontal-scroll");
    return region && region.scrollWidth > region.clientWidth ? region : null;
  };
  const handleHorizontalWheel = (event) => {
    if (event.shiftKey || event.deltaX !== 0 || event.deltaY === 0) return;
    const scrollRegion = findHorizontalScrollRegion(event.target);
    if (!scrollRegion) return;
    const maxScrollLeft = scrollRegion.scrollWidth - scrollRegion.clientWidth;
    if ((event.deltaY > 0 && scrollRegion.scrollLeft >= maxScrollLeft)
      || (event.deltaY < 0 && scrollRegion.scrollLeft <= 0)) return;
    scrollRegion.scrollLeft += event.deltaY;
    event.preventDefault();
  };

  useEffect(() => { api.get("/companies/profiles").then(setProfiles).catch(() => {}); }, []);
  useEffect(() => {
    let active = true;
    const loadInterfaceConfig = () => {
      if (!user?.company_id) return;
      api.getUncached(`/interface-settings?company_id=${encodeURIComponent(user.company_id)}`)
        .then((config) => {
          if (active) setInterfaceConfig({ ...config, company_id: user.company_id });
        })
        .catch((error) => { if (active) toast.error(apiError(error)); });
    };
    const applyInterfaceConfig = (event) => {
      if (event.detail?.company_id === user?.company_id) setInterfaceConfig(event.detail);
      else loadInterfaceConfig();
    };
    loadInterfaceConfig();
    window.addEventListener("erp:interface-settings-updated", applyInterfaceConfig);
    window.addEventListener("focus", loadInterfaceConfig);
    return () => {
      active = false;
      window.removeEventListener("erp:interface-settings-updated", applyInterfaceConfig);
      window.removeEventListener("focus", loadInterfaceConfig);
    };
  }, [user?.company_id]);
  const loadNotifications = async (uncached = false) => {
    try {
      const response = await (uncached ? api.getUncached("/notifications") : api.get("/notifications"));
      const items = response.items || [];
      const previousIds = notificationIds.current;
      const calendarReminders = items.filter((item) => item.type === "calendar_reminder" && !item.read);
      const newReminders = previousIds
        ? calendarReminders.filter((item) => !previousIds.has(item.id))
        : calendarReminders.slice(0, 3);
      newReminders.forEach((notification) => toast(notification.title, {
        description: notification.message,
        duration: 10000,
        action: {
          label: "Open",
          onClick: () => {
            setNotificationsOpen(false);
            nav(notification.action_path || "/");
          },
        },
      }));
      notificationIds.current = new Set(items.map((item) => item.id));
      setNotifications(items);
      setUnreadNotifications(response.unread || 0);
    } catch (error) {
      toast.error(apiError(error));
    }
  };
  useEffect(() => {
    const openNotifications = () => {
      setNotificationsOpen(true);
      void loadNotifications(true);
    };
    window.addEventListener("erp:open-notifications", openNotifications);
    return () => window.removeEventListener("erp:open-notifications", openNotifications);
  }, []);
  useEffect(() => { if (user?.company_id) loadNotifications(); }, [user?.company_id]);
  useEffect(() => {
    if (!user?.company_id) return undefined;
    const refreshVisibleNotifications = () => {
      if (document.visibilityState === "visible") loadNotifications(true);
    };
    const interval = window.setInterval(refreshVisibleNotifications, 30000);
    window.addEventListener("focus", refreshVisibleNotifications);
    document.addEventListener("visibilitychange", refreshVisibleNotifications);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshVisibleNotifications);
      document.removeEventListener("visibilitychange", refreshVisibleNotifications);
    };
  }, [user?.company_id]);
  const dismissNotification = async (event, notification) => {
    event.stopPropagation();
    if (dismissingNotificationIds.includes(notification.id)) return;
    setDismissingNotificationIds((current) => [...current, notification.id]);
    try {
      await api.post(`/notifications/${notification.id}/dismiss`, {
        request_id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${notification.id}`,
      });
      await loadNotifications(true);
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setDismissingNotificationIds((current) => current.filter((id) => id !== notification.id));
    }
  };
  const dismissAllNotifications = async () => {
    if (dismissingAllNotifications) return;
    setDismissingAllNotifications(true);
    try {
      const result = await api.post("/notifications/dismiss-all", {});
      await loadNotifications(true);
      toast.success(`${result.dismissed_count} notification${result.dismissed_count === 1 ? "" : "s"} dismissed`);
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setDismissingAllNotifications(false);
    }
  };
  const openReminderDialog = async () => {
    setReminderView("list");
    setReminderOpen(true);
    setSavedRemindersLoading(true);
    try {
      const response = await api.getUncached("/calendar/reminders");
      setSavedReminders(Array.isArray(response.items) ? response.items : []);
    } catch (error) {
      toast.error(`Could not load reminders: ${apiError(error)}`);
    } finally {
      setSavedRemindersLoading(false);
    }
  };
  const startNewReminder = async () => {
    setReminderView("create");
    setReminderType("personal");
    setReminderCustomer("");
    setReminderDraft({
      title: "",
      description: "",
      date: today(),
      start_time: "09:00",
      end_time: "09:30",
      order_id: "",
    });
    setReminderOrdersLoading(true);
    try {
      const firstPage = await api.getUncached("/orders", {
        status: "open",
        page: 1,
        page_size: 50,
      });
      const pageCount = Math.ceil((firstPage.total || 0) / 50);
      const laterPages = await Promise.all(
        Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) => (
          api.getUncached("/orders", {
            status: "open",
            page: index + 2,
            page_size: 50,
          })
        )),
      );
      setReminderOrders([
        ...(firstPage.items || []),
        ...laterPages.flatMap((page) => page.items || []),
      ]);
    } catch (error) {
      toast.error(`Could not load orders for the reminder: ${apiError(error)}`);
    } finally {
      setReminderOrdersLoading(false);
    }
  };
  const deleteReminder = async (reminder) => {
    if (!window.confirm(`Delete the reminder "${reminder.title}"?`)) return;
    setDeletingReminderId(reminder.id);
    try {
      await api.del(`/calendar/reminders/${reminder.id}`);
      setSavedReminders((current) => current.filter((item) => item.id !== reminder.id));
      toast.success("Reminder deleted");
      void loadNotifications(true);
    } catch (error) {
      toast.error(`Could not delete reminder: ${apiError(error)}`);
    } finally {
      setDeletingReminderId(null);
    }
  };
  const saveReminder = async (event) => {
    event.preventDefault();
    if (reminderType === "order" && !reminderCustomer.trim()) {
      toast.error("Enter or select a customer.");
      return;
    }
    if (reminderDraft.end_time <= reminderDraft.start_time) {
      toast.error("End time must be later than start time.");
      return;
    }
    const linkedOrder = reminderOrders.find((order) => order.id === reminderDraft.order_id);
    if (reminderType === "order" && reminderDraft.order_id && !linkedOrder) {
      toast.error("The selected order is no longer available. Reload the order list.");
      return;
    }
    const title = reminderDraft.title.trim()
      || (reminderType === "order"
        ? `Ship order - ${reminderCustomer.trim()}`
        : "");
    if (!title) {
      toast.error("Enter a title for your reminder.");
      return;
    }
    setReminderSaving(true);
    try {
      await api.post("/calendar/reminders", {
        title,
        description: reminderDraft.description.trim(),
        date: reminderDraft.date,
        start_time: reminderDraft.start_time,
        end_time: reminderDraft.end_time,
        category: reminderType === "order" ? "Important deadlines" : "Personal",
        priority: "Medium",
        timezone: TZ,
        notification_minutes_before: 0,
        recurrence: null,
        scope: "personal",
        order_id: reminderType === "order" ? linkedOrder?.id || null : null,
        order_reference: reminderType === "order" ? linkedOrder?.reference || null : null,
        customer_name: reminderType === "order" ? reminderCustomer.trim() : null,
      }, {
        headers: { "Idempotency-Key": globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}` },
      });
      toast.success("Reminder saved");
      setReminderView("list");
      setSavedRemindersLoading(true);
      try {
        const response = await api.getUncached("/calendar/reminders");
        setSavedReminders(Array.isArray(response.items) ? response.items : []);
      } catch (error) {
        toast.error(`Reminder was saved, but the list could not be refreshed: ${apiError(error)}`);
      } finally {
        setSavedRemindersLoading(false);
      }
      void loadNotifications(true);
    } catch (error) {
      toast.error(`Could not save reminder: ${apiError(error)}`);
    } finally {
      setReminderSaving(false);
    }
  };
  const reminderCustomers = [...new Set(reminderOrders
    .map((order) => order.customer_name?.trim())
    .filter(Boolean))].sort((left, right) => left.localeCompare(right));
  const selectedCustomerOrders = reminderOrders.filter(
    (order) => order.customer_name?.trim() === reminderCustomer,
  );
  const openNotification = async (notification) => {
    setNotificationsOpen(false);
    try {
      await api.post(`/notifications/${notification.id}/read`, {});
      if (notification.action_path) nav(notification.action_path);
      await loadNotifications(true);
    } catch (error) {
      toast.error(apiError(error));
    }
  };
  const completeCalendarNotification = async (notification) => {
    try {
      await api.post(`/calendar/reminders/${notification.calendar_reminder_id}/complete`, {
        occurrence_key: notification.calendar_occurrence_key,
      });
      await api.post(`/notifications/${notification.id}/read`, {});
      await loadNotifications(true);
      toast.success("Reminder completed");
    } catch (error) {
      toast.error(apiError(error));
    }
  };
  const snoozeCalendarNotification = async (notification, minutes) => {
    try {
      await api.post(`/calendar/notifications/${notification.id}/snooze`, { minutes });
      await loadNotifications(true);
      toast.success(`Reminder snoozed for ${minutes} minutes`);
    } catch (error) {
      toast.error(apiError(error));
    }
  };
  const availableProfiles = profiles.filter((profile) =>
    user?.company_ids?.includes(profile.id)
    && (!dedicatedDomain || user?.is_worker || user?.can_switch_company || profile.id === dedicatedDomain.companyId)
  );
  const activeProfile = availableProfiles.find((profile) => profile.id === user?.company_id);
  const activeBrandName = companyBrandName(activeProfile?.id);
  const changeCompany = async (companyId) => {
    if (!companyId || companyId === user?.company_id) return;
    setSwitching(true);
    try { await switchCompany(companyId); }
    catch (e) { toast.error(apiError(e)); setSwitching(false); }
  };

  return (
    <div className={`app-shell flex h-dvh flex-col overflow-hidden bg-background print:h-auto print:overflow-visible${canTogglePhoneView && phoneOptimized ? " phone-optimized" : ""}`}>
      {/* Desktop sidebar */}
      <aside className="erp-sidebar desktop-sidebar no-print hidden lg:flex fixed inset-y-0 left-0 w-[272px] flex-col border-r border-white/10 bg-[hsl(222_47%_11%)] shadow-[4px_0_18px_rgba(15,23,42,0.08)] z-30">
        <svg className="erp-sidebar-decoration pointer-events-none absolute inset-x-0 bottom-0 h-56 w-full" viewBox="0 0 280 224" preserveAspectRatio="none" aria-hidden="true">
          <path d="M-25 225c56-68 113-142 188-172 35-14 70-18 126-8-70 27-111 58-154 114-20 27-39 49-64 66Z" fill="#c6d2c8" fillOpacity=".035" />
          <path d="M-24 220c73-77 132-144 197-169 39-15 76-16 116-9M-14 224c76-66 136-117 204-146 36-15 67-20 99-21M-16 211c76-56 136-99 205-123 33-12 62-17 91-18" fill="none" stroke="#c6d2c8" strokeOpacity=".24" strokeWidth="1" />
          <path d="M95 224c43-42 81-71 125-88 30-12 55-16 80-17" fill="none" stroke="#c6d2c8" strokeOpacity=".12" strokeWidth="4" />
        </svg>
        <SidebarContent companyName={activeBrandName} companyId={user?.company_id} user={user} interfaceConfig={interfaceConfig} />
      </aside>

      {/* Mobile drawer */}
      <AnimatePresence initial={false}>
        {open && (
        <motion.div key="mobile-navigation" className="lg:hidden fixed inset-0 z-50 flex" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduceMotion ? { duration: 0 } : { duration: 0.16 }}>
          <motion.div className="mobile-nav-backdrop fixed inset-0 bg-slate-900/60" onClick={() => setOpen(false)} />
          <motion.aside className="erp-sidebar mobile-nav-panel liquid-glass-dark relative flex w-[min(296px,calc(100vw-36px))] flex-col bg-[hsl(222_47%_11%)]" style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }} initial={reduceMotion ? false : { x: -36, opacity: 0.85 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -24, opacity: 0 }} transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 34, mass: 0.7 }}>
            <button className="absolute right-3 top-3 rounded-full p-2 text-slate-300 hover:bg-white/10" onClick={() => setOpen(false)} aria-label="Close navigation">
              <X size={22} />
            </button>
            <SidebarContent onNav={() => setOpen(false)} companyName={activeBrandName} companyId={user?.company_id} user={user} interfaceConfig={interfaceConfig} />
          </motion.aside>
        </motion.div>
        )}
      </AnimatePresence>

      <div className="app-content flex min-h-0 min-w-0 flex-1 flex-col lg:pl-[272px] print:overflow-visible print:pl-0">
        {/* Topbar */}
        <header className="mobile-topbar no-print liquid-glass-surface sticky top-0 z-20 flex h-16 min-w-0 shrink-0 items-center gap-1 border-b border-white/70 px-3 sm:gap-4 sm:px-6">
          <motion.button whileHover={reduceMotion ? undefined : { scale: 1.04, rotate: 0.5 }} whileTap={reduceMotion ? undefined : { scale: 0.96 }} transition={{ type: "spring", stiffness: 440, damping: 24 }} className="phone-menu-button lg:hidden rounded-full p-2 text-slate-600 hover:bg-white/40" onClick={() => setOpen(true)} aria-label="Open navigation" data-testid="menu-toggle">
            <Menu size={22} />
          </motion.button>
          {canTogglePhoneView && <button
            type="button"
            onClick={() => {
              setPhoneOptimized((current) => !current);
              setOpen(false);
            }}
            aria-pressed={phoneOptimized}
            aria-label={phoneOptimized ? "Exit phone-optimized view" : "Optimize view for phone screens"}
            title={phoneOptimized ? "Exit phone-optimized view" : "Optimize view for phone screens"}
            data-testid="phone-view-toggle"
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-colors ${phoneOptimized ? "border-primary bg-primary text-white" : "border-border bg-white text-slate-600 hover:bg-slate-50"}`}
          >
            <Smartphone size={15} />
          </button>}
          {canTogglePhoneView && location.pathname === "/" && <button
            type="button"
            onClick={() => nav("/interface-customization")}
            aria-label="Customize interface"
            title="Customize interface"
            data-testid="interface-customization-shortcut"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-white text-primary hover:bg-primary/5"
          >
            <SlidersHorizontal size={15} />
          </button>}
          {user?.can_switch_company && availableProfiles.length > 1 && (
            <div className="relative z-50 min-w-0 shrink-0" onMouseEnter={() => setProfileMenuOpen(true)} onMouseLeave={() => setProfileMenuOpen(false)}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((current) => !current)}
                onFocus={() => setProfileMenuOpen(true)}
                disabled={switching}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                data-testid="company-profile-menu"
                className="flex max-w-[min(7rem,25vw)] shrink-0 items-center gap-1.5 rounded-md border border-border bg-white px-2 py-2 text-left text-xs font-semibold text-slate-700 hover:border-primary/50 disabled:opacity-60 sm:max-w-56 sm:gap-2"
              >
                <Building2 size={15} className="shrink-0 text-primary" />
                <span className="truncate">{companyProfileName(activeProfile?.id) || "Company"}</span>
                <ChevronDown size={14} className={`shrink-0 transition-transform ${profileMenuOpen ? "rotate-180" : ""}`} />
              </button>
              <AnimatePresence>
                {profileMenuOpen && (
                  <motion.div
                    role="menu"
                    initial={reduceMotion ? false : { opacity: 0, y: -8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.98 }}
                    transition={reduceMotion ? { duration: 0 } : { duration: 0.16 }}
                    className="absolute right-0 top-[calc(100%+0.375rem)] z-50 w-[min(16rem,calc(100vw-1.5rem))] overflow-hidden rounded-lg border border-border bg-white py-1 shadow-xl"
                  >
                    {availableProfiles.filter((profile) => profile.id !== user.company_id).map((profile) => (
                      <button
                        key={profile.id}
                        type="button"
                        role="menuitem"
                        disabled={switching}
                        onClick={() => {
                          setProfileMenuOpen(false);
                          changeCompany(profile.id);
                        }}
                        data-testid={`company-profile-option-${profile.id}`}
                        className="block w-full px-3 py-2.5 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-primary disabled:opacity-60"
                      >
                        {companyProfileName(profile.id)}
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            data-testid="theme-toggle"
            className="ml-auto shrink-0 rounded-full border border-border p-2 text-slate-500 hover:bg-white/40 hover:text-slate-800"
          >
            {theme === "dark" ? <Sun size={19} /> : <Moon size={19} />}
          </button>
          {canUseErpReminders && <button
            type="button"
            onClick={() => void openReminderDialog()}
            aria-label="Open reminders"
            title="Reminders"
            data-testid="open-reminders-btn"
            className="shrink-0 rounded-full border border-border p-2 text-slate-500 hover:bg-white/40 hover:text-slate-800"
          >
            <CalendarClock size={19} />
          </button>}
          <div className="relative shrink-0">
            <motion.button
              type="button"
              whileHover={reduceMotion ? undefined : { scale: 1.06, y: -1 }}
              whileTap={reduceMotion ? undefined : { scale: 0.96 }}
              transition={{ type: "spring", stiffness: 480, damping: 24 }}
              onClick={() => {
                const nextOpen = !notificationsOpen;
                setNotificationsOpen(nextOpen);
                if (nextOpen) loadNotifications(true);
              }}
              aria-expanded={notificationsOpen}
              aria-label={`Notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ""}`}
              className="relative rounded-full p-2 text-slate-500 hover:text-slate-800 hover:bg-white/40"
              data-testid="notifications-btn"
            >
              <Bell size={20} />
              {unreadNotifications > 0 && <motion.span key={unreadNotifications} initial={reduceMotion ? false : { scale: 0.65 }} animate={{ scale: 1 }} transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 22 }} className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white" data-testid="notification-unread-count">{unreadNotifications > 9 ? "9+" : unreadNotifications}</motion.span>}
            </motion.button>
            {notificationsOpen && <div
              className="fixed right-3 top-[calc(4rem+env(safe-area-inset-top))] z-50 flex max-h-[calc(100dvh-5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:right-6 sm:top-20"
              role="dialog"
              aria-label="Notifications"
              data-testid="notifications-panel"
            >
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <h2 className="font-bold text-slate-900">Notifications</h2>
                <div className="flex items-center gap-3">
                  {user?.is_primary_owner && user?.is_owner && !user?.is_worker && <button type="button" onClick={dismissAllNotifications} disabled={dismissingAllNotifications || notifications.length === 0} className="text-xs font-semibold text-red-600 hover:text-red-800 disabled:opacity-50" data-testid="dismiss-all-notifications-btn">{dismissingAllNotifications ? "Dismissing…" : "Dismiss all"}</button>}
                  <button type="button" onClick={() => setNotificationsOpen(false)} aria-label="Close notifications" title="Close" className="rounded-full p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={18} /></button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {notifications.length === 0 ? <p className="px-4 py-7 text-center text-sm text-slate-500">You are all caught up.</p> : notifications.map((notification) => (
                  <div key={notification.id} className={`border-b border-slate-100 px-4 py-3 ${notification.read ? "" : "bg-blue-50/50"}`} data-testid={`notification-${notification.id}`}>
                    <button type="button" onClick={() => openNotification(notification)} className="block w-full text-left">
                      <p className="text-sm font-bold text-slate-900">{notification.title}</p>
                      <p className="mt-1 text-xs text-slate-600">{notification.message}</p>
                    </button>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-400">{notification.type === "calendar_reminder" ? `Scheduled ${notification.message?.replace(/^Scheduled /, "") || ""}` : notification.dismiss_count === 1 ? "Reminder will return in the next daily cycle" : notification.type === "fleet_licence_expiry" ? "Fleet alert" : "ERP alert"}</span>
                      {notification.type === "calendar_reminder" ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" onClick={() => void completeCalendarNotification(notification)} className="text-xs font-semibold text-emerald-700 hover:text-emerald-900" data-testid={`complete-calendar-notification-${notification.id}`}>Complete</button>
                          {[5, 15, 30].map((minutes) => <button key={minutes} type="button" onClick={() => void snoozeCalendarNotification(notification, minutes)} className="text-xs font-semibold text-violet-700 hover:text-violet-900" data-testid={`snooze-calendar-notification-${notification.id}-${minutes}`}>+{minutes}m</button>)}
                        </div>
                      ) : (
                        <button type="button" onClick={(event) => dismissNotification(event, notification)} disabled={dismissingNotificationIds.includes(notification.id)} className="text-xs font-semibold text-slate-500 hover:text-red-600 disabled:opacity-50" data-testid={`dismiss-notification-${notification.id}`}>Dismiss</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>}
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-3">
            <motion.div whileHover={reduceMotion ? undefined : { scale: 1.05, y: -1 }} whileTap={reduceMotion ? undefined : { scale: 0.98 }} transition={{ type: "spring", stiffness: 500, damping: 22 }} className="h-9 w-9 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-sm">
              {(user?.name || "A")[0]}
            </motion.div>
            <div className="phone-profile-info hidden sm:block leading-tight">
              <div className="text-sm font-semibold text-slate-800">{user?.name || "Admin"}</div>
              <div className="text-[11px] text-slate-500">{user?.is_worker ? user.worker_role || "Worker" : user?.is_owner || user?.is_company_owner ? "Owner" : user?.is_admin || user?.role === "admin" ? "Administrator" : "Team member"}</div>
            </div>
            {!user?.is_worker && !user?.is_worker_account && !dedicatedDomain && (
              <motion.button type="button" whileHover={reduceMotion ? undefined : { x: -1, scale: 1.04 }} whileTap={reduceMotion ? undefined : { scale: 0.97 }} transition={{ type: "spring", stiffness: 500, damping: 22 }} onClick={() => { setLoggingOut(true); logout(); }} disabled={loggingOut} aria-label="Log out" title="Log out" data-testid="logout-btn" className="inline-flex items-center gap-1.5 rounded-full px-2 py-2 text-slate-500 hover:text-red-600 hover:bg-red-50 ml-1 disabled:opacity-60">
                <LogOut size={18} />
                <span className="hidden text-xs font-semibold sm:inline">{loggingOut ? "Logging out…" : "Log out"}</span>
              </motion.button>
            )}
          </div>
        </header>

        <main
          ref={mainScrollRef}
          onWheelCapture={handleHorizontalWheel}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain p-3 sm:p-5 lg:p-6 2xl:p-8 w-full max-w-none print:h-auto print:flex-none print:overflow-visible"
        >
          <Suspense fallback={<div className="text-slate-400">Loading...</div>}>
            <AnimatedOutlet scrollContainerRef={mainScrollRef} />
          </Suspense>
        </main>
      </div>
      <Modal
        open={reminderOpen && canUseErpReminders}
        onClose={() => { if (!reminderSaving) setReminderOpen(false); }}
        title={reminderView === "list" ? "Reminders" : "Create a reminder"}
      >
        {reminderView === "list" ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => void startNewReminder()}
              className="w-full rounded-lg bg-primary px-4 py-3 text-left text-sm font-semibold text-white transition-colors hover:bg-primary/90"
              data-testid="create-new-reminder"
            >
              + Create a new reminder
            </button>
            {savedRemindersLoading ? (
              <p className="py-6 text-center text-sm text-slate-500" role="status">Loading reminders...</p>
            ) : savedReminders.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">You don't have any reminders yet.</p>
            ) : (
              <ul className="max-h-[55vh] space-y-2 overflow-y-auto" data-testid="saved-reminders-list">
                {savedReminders.map((reminder) => (
                  <li key={reminder.id} className="rounded-lg border border-border bg-white p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold text-slate-800">{reminder.title}</p>
                        {reminder.order_id && reminder.customer_name && (
                          <p className="mt-1 text-xs text-slate-500">Customer: {reminder.customer_name}</p>
                        )}
                        {reminder.description && (
                          <p className="mt-1 whitespace-pre-wrap text-xs text-slate-500">{reminder.description}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {reminder.status === "completed" && (
                          <span className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">Completed</span>
                        )}
                        {reminder.user_id === user?.id && (
                          <button
                            type="button"
                            onClick={() => void deleteReminder(reminder)}
                            disabled={deletingReminderId === reminder.id}
                            aria-label={`Delete reminder ${reminder.title}`}
                            title="Delete reminder"
                            data-testid={`delete-reminder-${reminder.id}`}
                            className="rounded-md p-2 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="mt-2 text-xs font-medium text-slate-500">
                      {reminder.date} · {reminder.start_time}–{reminder.end_time}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
        <form onSubmit={saveReminder} className="space-y-4">
          <button
            type="button"
            onClick={() => setReminderView("list")}
            className="text-sm font-semibold text-primary hover:underline"
            data-testid="back-to-reminders-list"
          >
            ← Back to reminders
          </button>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-slate-500">Reminder type</span>
            <select
              value={reminderType}
              onChange={(event) => {
                setReminderType(event.target.value);
                setReminderCustomer("");
                setReminderDraft((current) => ({ ...current, order_id: "" }));
              }}
              className="w-full rounded-md border border-input bg-white/90 px-3 py-2.5 text-sm text-slate-800"
              data-testid="reminder-type"
            >
              <option value="personal">Personal reminder</option>
              <option value="order">Ship an order</option>
            </select>
          </label>

          {reminderType === "order" && (
            <>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-500">Customer</span>
                <input
                  required
                  list="reminder-customer-options"
                  value={reminderCustomer}
                  disabled={reminderOrdersLoading}
                  onChange={(event) => {
                    const name = event.target.value;
                    const customerOrders = reminderOrders.filter(
                      (order) => order.customer_name?.trim() === name,
                    );
                    setReminderCustomer(name);
                    setReminderDraft((current) => ({
                      ...current,
                      order_id: customerOrders.length === 1 ? customerOrders[0].id : "",
                    }));
                  }}
                  placeholder="Type or select a customer"
                  autoComplete="off"
                  className="w-full rounded-md border border-input bg-white/90 px-3 py-2.5 text-sm text-slate-800 disabled:opacity-60"
                  data-testid="reminder-customer"
                />
                <datalist id="reminder-customer-options">
                  {reminderCustomers.map((customer) => (
                    <option key={customer} value={customer} />
                  ))}
                </datalist>
                {!reminderOrdersLoading && reminderCustomers.length === 0 && (
                  <span className="mt-1 block text-xs text-slate-500">No open order suggestions. You can still enter a customer name.</span>
                )}
              </label>
              {selectedCustomerOrders.length > 1 && (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-500">Customer order</span>
                  <select
                    required
                    value={reminderDraft.order_id}
                    onChange={(event) => setReminderDraft((current) => ({ ...current, order_id: event.target.value }))}
                    className="w-full rounded-md border border-input bg-white/90 px-3 py-2.5 text-sm text-slate-800"
                    data-testid="reminder-order"
                  >
                    <option value="">Select an open order</option>
                    {selectedCustomerOrders.map((order, index) => (
                      <option key={order.id} value={order.id}>Open order {index + 1}</option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}

          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-slate-500">
              {reminderType === "order" ? "Title (optional)" : "Title"}
            </span>
            <input
              required={reminderType === "personal"}
              maxLength={180}
              value={reminderDraft.title}
              onChange={(event) => setReminderDraft((current) => ({ ...current, title: event.target.value }))}
              placeholder={reminderType === "order" ? "Ship an order for the selected customer" : "What do you need to remember?"}
              className="w-full rounded-md border border-input bg-white/90 px-3 py-2.5 text-sm text-slate-800"
              data-testid="reminder-title"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-slate-500">Notes (optional)</span>
            <textarea
              rows={3}
              maxLength={2000}
              value={reminderDraft.description}
              onChange={(event) => setReminderDraft((current) => ({ ...current, description: event.target.value }))}
              className="w-full rounded-md border border-input bg-white/90 px-3 py-2.5 text-sm text-slate-800"
              data-testid="reminder-description"
            />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-1">
              <span className="mb-1.5 block text-xs font-semibold text-slate-500">Date</span>
              <input
                required
                type="date"
                value={reminderDraft.date}
                onChange={(event) => setReminderDraft((current) => ({ ...current, date: event.target.value }))}
                className="w-full rounded-md border border-input bg-white/90 px-3 py-2.5 text-sm text-slate-800"
                data-testid="reminder-date"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-500">Start time</span>
              <input
                required
                type="time"
                value={reminderDraft.start_time}
                onChange={(event) => {
                  const start = event.target.value;
                  const [hours, minutes] = start.split(":").map(Number);
                  const endMinutes = Math.min(hours * 60 + minutes + 30, 23 * 60 + 59);
                  const end = `${String(Math.floor(endMinutes / 60)).padStart(2, "0")}:${String(endMinutes % 60).padStart(2, "0")}`;
                  setReminderDraft((current) => ({ ...current, start_time: start, end_time: end }));
                }}
                className="w-full rounded-md border border-input bg-white/90 px-3 py-2.5 text-sm text-slate-800"
                data-testid="reminder-time"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-500">End time</span>
              <input
                required
                type="time"
                value={reminderDraft.end_time}
                onChange={(event) => setReminderDraft((current) => ({ ...current, end_time: event.target.value }))}
                className="w-full rounded-md border border-input bg-white/90 px-3 py-2.5 text-sm text-slate-800"
                data-testid="reminder-end-time"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <button
              type="button"
              onClick={() => setReminderView("list")}
              disabled={reminderSaving}
              className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-slate-600 disabled:opacity-50"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={reminderSaving || reminderOrdersLoading}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              data-testid="save-reminder"
            >
              {reminderSaving ? "Saving..." : "Save reminder"}
            </button>
          </div>
        </form>
        )}
      </Modal>
    </div>
  );
}
