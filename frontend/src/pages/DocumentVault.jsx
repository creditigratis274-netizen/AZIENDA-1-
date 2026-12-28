import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity, Archive, Bell, BriefcaseBusiness, Building2, CalendarDays, CarFront,
  Check, ChevronDown, ChevronRight, Clock3, CloudUpload, Database, Download,
  ExternalLink, File, FileSpreadsheet, FileText, Files, Filter, Folder,
  FolderPlus, Grid2X2, Heart, Home, List, LockKeyhole,
  MoreHorizontal, Plus, Printer, Search, Send, Settings2, ShieldCheck, Sparkles, Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthContext";
import { api, apiError } from "@/lib/api";

const CATEGORIES = [
  { name: "FILES FOR THE WORKERS", short: "FILES FOR THE WORKERS", icon: Users, color: "blue" },
  { name: "STOCK CHECKING RECORDS", short: "STOCK CHECKING RECORDS", icon: FileSpreadsheet, color: "green" },
  { name: "PERSONAL", short: "PERSONAL", icon: LockKeyhole, color: "violet" },
];

const NAV_ITEMS = [
  ["Dashboard", "/", Home],
  ["Sales & Profit", "/nexus?tab=sales-profit", Activity],
  ["Projects", "/nexus?tab=projects", BriefcaseBusiness],
  ["Calendar", "/nexus?tab=calendar", CalendarDays],
  ["Documents", "/documents", Files],
  ["Report Studio", "/nexus?tab=business", FileText],
  ["Goals & Performance", "/nexus?tab=personal", Settings2],
  ["CRM", "/customers", Users],
  ["Suppliers", "/suppliers", Building2],
  ["Cash Flow", "/client-payments", Database],
  ["Risk & Compliance", "/documents", ShieldCheck],
  ["Decision Center", "/nexus?tab=business", Sparkles],
  ["AI Hub", "/nexus?tab=ai", Sparkles],
];

function formatBytes(bytes = 0) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** index)).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function fileIcon(extension) {
  if (["xls", "xlsx", "csv"].includes(String(extension).toLowerCase())) return FileSpreadsheet;
  return FileText;
}

async function previewErrorMessage(error) {
  const data = error?.response?.data;
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    const text = await data.text();
    if (text) {
      try {
        const payload = JSON.parse(text);
        if (typeof payload.detail === "string") return payload.detail;
      } catch {
        return text;
      }
    }
  }
  return apiError(error);
}

function Modal({ title, children, onClose, wide = false }) {
  return (
    <div className="vault-modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className={`vault-modal${wide ? " vault-modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header><div><span>NEXUS DOCUMENT VAULT</span><h2>{title}</h2></div><button type="button" onClick={onClose} aria-label="Close"><X size={17} /></button></header>
        {children}
      </section>
    </div>
  );
}

function DocumentVault({ embedded = false }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const fileInput = useRef(null);
  const versionInput = useRef(null);
  const [stats, setStats] = useState(null);
  const [categories, setCategories] = useState(() => CATEGORIES.map(({ name }) => ({ name, count: 0 })));
  const [folders, setFolders] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [selected, setSelected] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [query, setQuery] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [activeFolderId, setActiveFolderId] = useState("");
  const [sort, setSort] = useState("modified");
  const [view, setView] = useState("grid");
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareUserIds, setShareUserIds] = useState("");
  const [restrictedUserIds, setRestrictedUserIds] = useState("");
  const [historyModal, setHistoryModal] = useState(false);
  const [historyData, setHistoryData] = useState(null);
  const [folderName, setFolderName] = useState("");
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFiles, setUploadFiles] = useState([]);
  const [uploadCategory, setUploadCategory] = useState(CATEGORIES[0].name);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [savingCategory, setSavingCategory] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [editModal, setEditModal] = useState(false);
  const [editForm, setEditForm] = useState({});
  const [intelligenceOpen, setIntelligenceOpen] = useState(false);
  const [intelligenceQuery, setIntelligenceQuery] = useState("");
  const [intelligenceResult, setIntelligenceResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [dragging, setDragging] = useState(false);

  const loadVault = useCallback(async () => {
    try {
      const [statsData, categoryData, folderData, documentData] = await Promise.all([
        api.getUncached("/document-vault/stats"),
        api.getUncached("/document-vault/categories"),
        api.getUncached("/document-vault/folders"),
        api.getUncached("/document-vault/documents", undefined, { params: { sort } }),
      ]);
      setStats(statsData);
      setCategories(categoryData.items || []);
      setFolders(folderData.items || []);
      setDocuments(documentData.items || []);
      setLoadError("");
      setSelected((current) => current
        ? (documentData.items || []).find((item) => item.id === current.id) || current
        : (documentData.items || [])[0] || null);
    } catch (error) {
      setLoadError(apiError(error));
    } finally {
      setLoading(false);
    }
  }, [sort]);

  useEffect(() => { void loadVault(); }, [loadVault]);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  useEffect(() => {
    let active = true;
    setPreviewUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return "";
    });
    if (!selected || !["pdf", "png", "jpg", "jpeg"].includes(String(selected.extension).toLowerCase())) {
      return () => { active = false; };
    }
    api.getBlob(`/document-vault/documents/${selected.id}/content`)
      .then((blob) => {
        if (!active) return;
        const nextUrl = URL.createObjectURL(blob);
        setPreviewUrl((current) => {
          if (current) URL.revokeObjectURL(current);
          return nextUrl;
        });
      })
      .catch(async (error) => {
        if (active) toast.error(`Preview unavailable: ${await previewErrorMessage(error)}`);
      });
    return () => { active = false; };
  }, [selected?.id, selected?.extension]);

  const visibleDocuments = useMemo(() => documents.filter((document) => {
    const matchesText = !query || [
      document.name, document.description, document.category, ...(document.tags || []),
    ].join(" ").toLowerCase().includes(query.toLowerCase());
    const matchesCategory = !filterCategory || document.category === filterCategory;
    const matchesFolder = !activeFolderId || document.folder_id === activeFolderId;
    const matchesStatus = filterStatus === "favorites" ? document.favorite
      : filterStatus === "shared" ? document.shared_with?.includes(user?.id)
        : filterStatus === "expiring" ? Boolean(document.expires_at)
          : true;
    return matchesText && matchesCategory && matchesFolder && matchesStatus;
  }), [activeFolderId, documents, filterCategory, filterStatus, query, user?.id]);
  const rootFolders = folders.filter((folder) => !folder.parent_id);
  const recentDocuments = [...documents].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 4);
  const currentFolder = folders.find((folder) => folder.id === activeFolderId);
  const canManageAccess = ["owner", "admin"].includes(user?._active_role || user?.role);
  const categoryOptions = useMemo(() => {
    const knownCategories = new Map(CATEGORIES.map((category) => [category.name, category]));
    return categories.map((category) => knownCategories.get(category.name) || {
      name: category.name,
      short: category.name,
      icon: Folder,
      color: "violet",
    });
  }, [categories]);

  const selectDocument = (document) => {
    setSelected(document);
    setActiveFolderId(document?.folder_id || "");
  };

  const uploadSelectedFiles = async (files) => {
    const selectedFiles = Array.from(files || []);
    if (!selectedFiles.length) return;
    setUploadFiles(selectedFiles);
    setShowUploadModal(true);
  };

  const submitUpload = async (event) => {
    event.preventDefault();
    if (!uploadFiles.length || uploading) return;
    const formData = new FormData();
    uploadFiles.forEach((file) => formData.append("files", file));
    if (currentFolder?.id) formData.append("folder_id", currentFolder.id);
    formData.append("category", uploadCategory);
    setUploading(true);
    setUploadProgress(0);
    try {
      const result = await api.post("/document-vault/upload", formData, {
        onUploadProgress: (progress) => {
          if (progress.total) setUploadProgress(Math.round((progress.loaded / progress.total) * 100));
        },
      });
      toast.success(`${result.items.length} document${result.items.length === 1 ? "" : "s"} uploaded`);
      setShowUploadModal(false);
      setUploadFiles([]);
      await loadVault();
    } catch (error) {
      toast.error(`Upload failed: ${apiError(error)}`);
    } finally {
      setUploading(false);
    }
  };

  const createFolder = async (event) => {
    event.preventDefault();
    try {
      const folder = await api.post("/document-vault/folders", {
        name: folderName,
        parent_id: currentFolder?.id || null,
        restricted_to: restrictedUserIds.split(",").map((id) => id.trim()).filter(Boolean),
      });
      setFolderName("");
      setRestrictedUserIds("");
      setShowFolderModal(false);
      setActiveFolderId(folder.id);
      setFilterCategory("");
      setSelected(null);
      toast.success("Folder created");
      await loadVault();
    } catch (error) {
      toast.error(`Folder could not be created: ${apiError(error)}`);
    }
  };

  const createCategory = async (event) => {
    event.preventDefault();
    const name = categoryName.trim();
    if (!name || savingCategory) return;
    setSavingCategory(true);
    try {
      await api.post("/document-vault/categories", { name });
      setCategoryName("");
      setShowCategoryModal(false);
      await loadVault();
      toast.success("Category created");
    } catch (error) {
      toast.error(`Category could not be created: ${apiError(error)}`);
    } finally {
      setSavingCategory(false);
    }
  };

  const updateDocument = async (changes) => {
    if (!selected) return;
    try {
      const updated = await api.put(`/document-vault/documents/${selected.id}`, changes);
      setSelected(updated);
      setEditModal(false);
      toast.success("Document updated");
      await loadVault();
    } catch (error) {
      toast.error(`Document could not be updated: ${apiError(error)}`);
    }
  };

  const downloadDocument = async (document, versionNumber = null) => {
    try {
      const path = versionNumber
        ? `/document-vault/documents/${document.id}/versions/${versionNumber}/content`
        : `/document-vault/documents/${document.id}/content`;
      const blob = await api.getBlob(path);
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      const suffix = versionNumber ? `.v${versionNumber}` : "";
      const dot = document.name.lastIndexOf(".");
      anchor.download = versionNumber && dot > 0
        ? `${document.name.slice(0, dot)}${suffix}${document.name.slice(dot)}`
        : `${document.name}${suffix}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(`Download failed: ${apiError(error)}`);
    }
  };

  const printDocument = async (document) => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast.error("Allow pop-ups to print this document");
      return;
    }

    try {
      const blob = await api.getBlob(`/document-vault/documents/${document.id}/content`);
      const url = URL.createObjectURL(blob);
      printWindow.addEventListener("afterprint", () => {
        printWindow.close();
        URL.revokeObjectURL(url);
      }, { once: true });
      printWindow.addEventListener("load", () => {
        printWindow.focus();
        printWindow.setTimeout(() => printWindow.print(), 300);
      }, { once: true });
      printWindow.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      printWindow.close();
      toast.error(`Print preview failed: ${apiError(error)}`);
    }
  };

  const uploadVersion = async (event) => {
    const file = event.target.files?.[0];
    if (!file || !selected) return;
    const formData = new FormData();
    formData.append("file", file);
    try {
      const updated = await api.post(`/document-vault/documents/${selected.id}/versions`, formData);
      setSelected(updated);
      toast.success("New version uploaded");
      await loadVault();
    } catch (error) {
      toast.error(`Version upload failed: ${apiError(error)}`);
    } finally {
      event.target.value = "";
    }
  };

  const searchIntelligence = async (event) => {
    event.preventDefault();
    if (!intelligenceQuery.trim()) return;
    try {
      setIntelligenceResult(await api.post("/document-vault/intelligence/search", { query: intelligenceQuery }));
    } catch (error) {
      toast.error(`Search failed: ${apiError(error)}`);
    }
  };

  const startEdit = () => {
    if (!selected) return;
    setEditForm({
      name: selected.name,
      description: selected.description || "",
      category: selected.category || CATEGORIES[0].name,
      folder_id: selected.folder_id || "",
      tags: (selected.tags || []).join(", "),
      related_company: selected.related_company || "",
      related_record_type: selected.related_record_type || "",
      related_record_id: selected.related_record_id || "",
      expires_at: selected.expires_at || "",
      reminder_days: (selected.reminder_days || []).join(", "),
    });
    setEditModal(true);
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    await updateDocument({
      ...editForm,
      folder_id: editForm.folder_id || null,
      tags: editForm.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      expires_at: editForm.expires_at || null,
      reminder_days: editForm.reminder_days.split(",").map(Number).filter((value) => Number.isInteger(value) && value >= 0),
    });
  };

  const toggleFavorite = async () => {
    if (selected) await updateDocument({ favorite: !selected.favorite });
  };

  const shareDocument = async (event) => {
    event.preventDefault();
    if (!selected) return;
    try {
      await api.post(`/document-vault/documents/${selected.id}/share`, {
        user_ids: shareUserIds.split(",").map((id) => id.trim()).filter(Boolean),
      });
      setShowShareModal(false);
      setShareUserIds("");
      toast.success("Document sharing updated");
      await loadVault();
    } catch (error) {
      toast.error(`Sharing could not be updated: ${apiError(error)}`);
    }
  };

  const metricCards = [
    { title: "Total Documents", value: stats?.total ?? "—", note: "Company archive", icon: FileText, tone: "blue" },
    { title: "Used Storage", value: stats ? formatBytes(stats.storage_bytes) : "—", note: "Private storage", icon: Database, tone: "cyan" },
    { title: "Categories", value: categories.length || "—", note: "Available categories", icon: Grid2X2, tone: "teal" },
    { title: "Expiring Soon", value: stats?.expiring ?? "—", note: `${stats?.attention ?? 0} need attention · next 30 days`, icon: Clock3, tone: "red" },
  ];

  return (
    <main className={`vault-page${embedded ? " vault-embedded" : ""}`} onDragOver={(event) => {
      if (event.dataTransfer.types.includes("Files")) {
        event.preventDefault();
        setDragging(true);
      }
    }} onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
    }} onDrop={(event) => {
      if (event.dataTransfer.files.length) {
        event.preventDefault();
        setDragging(false);
        void uploadSelectedFiles(event.dataTransfer.files);
      }
    }}>
      <div className="vault-layout">
        <aside className="vault-sidebar">
          <button type="button" className="vault-brand" onClick={() => navigate("/nexus")}>
            <span className="vault-brand-mark">N</span><span><strong>NEXUS</strong><small>Business Intelligence</small></span>
          </button>
          <nav className="vault-navigation" aria-label="Main navigation">
            {NAV_ITEMS.map(([label, path, Icon]) => (
              <button type="button" key={label} onClick={() => navigate(path)} className={`vault-nav-link${label === "Documents" ? " is-active" : ""}`}>
                <Icon size={18} /><span>{label}</span>{label === "Documents" && <ChevronRight className="vault-nav-chevron" size={15} />}
              </button>
            ))}
            <button type="button" className="vault-nav-link" onClick={() => setIntelligenceOpen(true)}><MoreHorizontal size={18} /><span>More Tools</span><ChevronDown size={14} /></button>
          </nav>
          <div className="vault-company">
            <span className="vault-company-logo">IQ</span>
            <span><strong>{user?.company_name || "SUPER IQ-FOAM"}</strong><small>Active Company</small></span>
            <ChevronDown size={14} />
          </div>
          <div className="vault-profile">
            <span className="vault-avatar">{(user?.name || user?.username || "U").slice(0, 1).toUpperCase()}</span>
            <span><strong>{user?.name || user?.username || "Workspace user"}</strong><small>{user?._active_role || user?.role || "Member"}</small></span>
          </div>
        </aside>

        <section className="vault-main">
          <header className="vault-topbar">
            <label className="vault-global-search">
              <Search size={18} />
              <input aria-label="Search documents" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search documents, files or keywords..." />
              <kbd>⌘ K</kbd>
            </label>
            <button type="button" className="vault-icon-button" aria-label="Notifications" onClick={() => toast.info(`${stats?.expiring || 0} documents expire in the next 30 days.`)}><Bell size={19} /><i>{stats?.expiring || 0}</i></button>
            <button type="button" className="vault-icon-button" aria-label="Open document intelligence" onClick={() => setIntelligenceOpen(true)}><Sparkles size={18} /></button>
          </header>

          <div className="vault-content">
            <header className="vault-page-heading">
              <span className="vault-heading-icon"><Folder size={34} /></span>
              <div><h1>Document Vault</h1><p>Store, organize and manage all your company documents securely.</p></div>
              <div className="vault-heading-actions">
                <button type="button" className="vault-primary-button" onClick={() => fileInput.current?.click()}><CloudUpload size={17} />Upload Files</button>
                <button type="button" className="vault-secondary-button" onClick={() => setShowFolderModal(true)}><FolderPlus size={17} />New Folder</button>
                <button type="button" className="vault-icon-button" aria-label="Open document intelligence" onClick={() => setIntelligenceOpen(true)}><MoreHorizontal size={19} /></button>
              </div>
              <input ref={fileInput} type="file" multiple hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.jpg,.jpeg,.png" onChange={(event) => {
                void uploadSelectedFiles(event.target.files);
                event.target.value = "";
              }} />
            </header>

            <section className="vault-metrics" aria-label="Document statistics">
              {metricCards.map(({ title, value, note, icon: Icon, tone }) => (
                <article key={title} className={`vault-metric vault-metric-${tone}`}>
                  <span className="vault-metric-icon"><Icon size={25} /></span>
                  <div><strong>{loading ? "…" : value}</strong><span>{title}</span><small>{note}</small></div>
                  <svg className="vault-sparkline" viewBox="0 0 94 44" aria-hidden="true"><path d="M2 36C13 31 18 12 27 23s14 8 21-1 10-13 18 0 12 9 25-16" /></svg>
                </article>
              ))}
            </section>

            {loadError && <div className="vault-error" role="alert">Couldn’t load the document vault: {loadError} <button type="button" onClick={() => { setLoading(true); void loadVault(); }}>Retry</button></div>}
            <div className="vault-workspace">
              <aside className="vault-category-panel">
                <header><h2>Categories</h2><div className="vault-category-actions">
                  {canManageAccess && <button type="button" onClick={() => setShowCategoryModal(true)} aria-label="Create category" title="Create category"><Plus size={15} /></button>}
                  <button type="button" onClick={() => { setFilterCategory(""); setActiveFolderId(""); }} aria-label="Show all categories"><MoreHorizontal size={16} /></button>
                </div></header>
                <button type="button" className={`vault-category-link${!filterCategory && !activeFolderId ? " is-active" : ""}`} onClick={() => { setFilterCategory(""); setActiveFolderId(""); }}>
                  <Folder size={16} /><span>All Categories</span><small>{stats?.total ?? "—"}</small>
                </button>
                {categoryOptions.map(({ name, short, icon: Icon, color }) => {
                  const count = categories.find((category) => category.name === name)?.count ?? 0;
                  return <button type="button" key={name} onClick={() => { setFilterCategory((current) => current === name ? "" : name); setActiveFolderId(""); }} className={`vault-category-link${filterCategory === name ? " is-active" : ""}`}>
                    <Icon className={`vault-category-icon-${color}`} size={16} /><span>{short}</span><small>{count}</small>
                  </button>;
                })}
                <div className="vault-folder-separator" />
                <div className="vault-custom-folders-heading"><span>Custom folders</span><button type="button" onClick={() => setShowFolderModal(true)} aria-label="Add custom folder"><FolderPlus size={14} /></button></div>
                {(currentFolder ? folders.filter((folder) => folder.parent_id === activeFolderId) : rootFolders).map((folder) => <button type="button" key={folder.id} className={`vault-category-link${activeFolderId === folder.id ? " is-active" : ""}`} onClick={() => { setActiveFolderId(folder.id); setFilterCategory(""); setSelected(null); }}>
                  <Folder size={15} /><span>{folder.name}</span><small>{documents.filter((doc) => doc.folder_id === folder.id).length}</small>
                </button>)}
              </aside>

              <section className="vault-center-panel">
                <header className="vault-toolbar">
                  <div className="vault-view-switch">
                    <button type="button" onClick={() => setView("grid")} className={view === "grid" ? "is-active" : ""} aria-label="Grid view"><Grid2X2 size={15} />Grid</button>
                    <button type="button" onClick={() => setView("list")} className={view === "list" ? "is-active" : ""} aria-label="List view"><List size={15} />List</button>
                  </div>
                  <select aria-label="Filter by category" value={filterCategory} onChange={(event) => { setFilterCategory(event.target.value); setActiveFolderId(""); }}>
                    <option value="">All Categories</option>{categoryOptions.map((category) => <option key={category.name} value={category.name}>{category.name}</option>)}
                  </select>
                  <select aria-label="Sort documents" value={sort} onChange={(event) => setSort(event.target.value)}>
                    <option value="modified">Last Modified</option><option value="created">Date Added</option><option value="name">Name</option>
                  </select>
                  <select aria-label="Filter by status" value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}>
                    <option value="">All Status</option><option value="favorites">Favorites ({stats?.favorites ?? 0})</option><option value="shared">Shared with me ({stats?.shared ?? 0})</option><option value="expiring">Has expiration</option>
                  </select>
                  <button type="button" className="vault-tool-icon" aria-label="Search documents" onClick={() => document.querySelector(".vault-global-search input")?.focus()}><Search size={16} /></button>
                  <button type="button" className="vault-tool-icon" aria-label="Filter documents" onClick={() => { setFilterStatus((current) => current === "favorites" ? "" : "favorites"); setFilterCategory(""); setActiveFolderId(""); }}><Filter size={16} /></button>
                </header>

                <div className="vault-breadcrumbs">
                  <button type="button" onClick={() => { setFilterCategory(""); setActiveFolderId(""); setSelected(null); }}>All documents</button>
                  {filterCategory && <><ChevronRight size={13} /><span>{filterCategory}</span></>}
                  {currentFolder && <><ChevronRight size={13} /><span>{currentFolder.name}</span></>}
                </div>

                {!filterCategory && !query && !activeFolderId && !filterStatus ? (
                  <div className={`vault-folder-grid${view === "list" ? " is-list" : ""}`}>
                    {categoryOptions.map(({ name, short, icon: Icon, color }) => (
                      <button type="button" key={name} className={`vault-folder-card vault-folder-${color}`} onClick={() => setFilterCategory(name)}>
                        <span className="vault-folder-art"><Icon size={29} /></span>
                        <span className="vault-folder-overflow"><MoreHorizontal size={16} /></span>
                        <strong>{short}</strong>
                        <small>{categories.find((category) => category.name === name)?.count ?? 0} files</small>
                      </button>
                    ))}
                    {(currentFolder ? folders.filter((folder) => folder.parent_id === activeFolderId) : rootFolders).map((folder) => (
                      <button type="button" key={folder.id} className="vault-folder-card vault-folder-violet" onClick={() => setActiveFolderId(folder.id)}>
                        <span className="vault-folder-art"><Folder size={29} /></span><strong>{folder.name}</strong>
                        <small>{documents.filter((doc) => doc.folder_id === folder.id).length} files</small>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className={`vault-document-list${view === "grid" ? " is-grid" : ""}`}>
                    {visibleDocuments.map((document) => {
                      const Icon = fileIcon(document.extension);
                      return <button type="button" key={document.id} className={`vault-document-item${selected?.id === document.id ? " is-selected" : ""}`} onClick={() => selectDocument(document)}>
                        <span className={`vault-file-icon vault-file-${document.extension}`}><Icon size={19} /></span>
                        <span className="vault-document-copy"><strong>{document.name}</strong><small>{document.category} · {formatBytes(document.size)}</small></span>
                        <time>{formatDate(document.updated_at)}</time>
                        {document.favorite && <Heart size={14} className="vault-favorite-indicator" fill="currentColor" />}
                      </button>;
                    })}
                    {!visibleDocuments.length && <div className="vault-empty"><Files size={24} /><strong>No documents found</strong><span>Upload a file or adjust your search.</span></div>}
                  </div>
                )}
              </section>

              <aside className="vault-preview-panel">
                {selected ? (
                  <>
                    <header className="vault-preview-heading">
                      <span className={`vault-file-icon vault-file-${selected.extension}`}><File size={16} /></span>
                      <div>
                        <div className="vault-preview-title-row">
                          <strong title={selected.name}>{selected.name}</strong>
                          <div className="vault-preview-file-actions">
                            <button type="button" className="vault-preview-download" onClick={() => void downloadDocument(selected)} data-testid="vault-preview-download">
                              <Download size={12} />Download
                            </button>
                            <button type="button" className="vault-preview-print" onClick={() => void printDocument(selected)} data-testid="vault-preview-print">
                              <Printer size={12} />Print
                            </button>
                          </div>
                        </div>
                        <small>{String(selected.extension || "file").toUpperCase()} · {formatBytes(selected.size)} · v{selected.version || 1}</small>
                      </div>
                      <button type="button" aria-label="Close preview" onClick={() => setSelected(null)}><X size={16} /></button>
                    </header>
                    <div className="vault-preview-content">
                      {previewUrl && selected.extension === "pdf" && <iframe title={`Preview of ${selected.name}`} src={previewUrl} />}
                      {previewUrl && ["png", "jpg", "jpeg"].includes(String(selected.extension).toLowerCase()) && <img src={previewUrl} alt={`Preview of ${selected.name}`} />}
                      {!previewUrl && <div className="vault-preview-placeholder"><FileText size={38} /><strong>{selected.name}</strong><span>Preview this file by opening or downloading it.</span></div>}
                    </div>
                    <div className="vault-preview-details">
                      <div><span>Uploaded</span><strong>{formatDate(selected.created_at)}</strong></div>
                      <div><span>Last modified</span><strong>{formatDate(selected.updated_at)}</strong></div>
                      <div><span>Owner</span><strong>{selected.owner_name || "Company user"}</strong></div>
                      <div><span>Category</span><strong>{selected.category}</strong></div>
                      <div><span>Related company</span><strong>{selected.related_company || "Not linked"}</strong></div>
                      <div><span>Related ERP record</span><strong>{selected.related_record_type ? `${selected.related_record_type} · ${selected.related_record_id || "linked"}` : "Not linked"}</strong></div>
                      <div><span>Expiration</span><strong>{selected.expires_at ? formatDate(selected.expires_at) : "Not set"}</strong></div>
                      {selected.description && <div className="vault-preview-description"><span>Description</span><p>{selected.description}</p></div>}
                      {!!selected.tags?.length && <div className="vault-preview-tags"><span>Tags</span><div>{selected.tags.map((tag) => <small key={tag}>{tag}</small>)}</div></div>}
                    </div>
                    <div className="vault-preview-actions">
                      <button type="button" onClick={() => void toggleFavorite()}><Heart size={15} fill={selected.favorite ? "currentColor" : "none"} />{selected.favorite ? "Unfavorite" : "Favorite"}</button>
                      <button type="button" onClick={startEdit}><Settings2 size={15} />Edit details</button>
                      {canManageAccess && <button type="button" onClick={() => setShowShareModal(true)}><Users size={15} />Share</button>}
                      <button type="button" onClick={() => versionInput.current?.click()}><Files size={15} />New version</button>
                      <input ref={versionInput} type="file" hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.jpg,.jpeg,.png" onChange={(event) => void uploadVersion(event)} />
                    </div>
                    <button type="button" className="vault-history-button" onClick={async () => {
                      try {
                        const result = await api.getUncached(`/document-vault/documents/${selected.id}/history`);
                        setHistoryData(result);
                        setHistoryModal(true);
                      } catch (error) { toast.error(`History unavailable: ${apiError(error)}`); }
                    }}>View document history <ExternalLink size={13} /></button>
                  </>
                ) : <div className="vault-preview-empty"><FileText size={28} /><strong>Select a document</strong><span>Document details and preview appear here.</span></div>}
              </aside>
            </div>

            <div className="vault-lower-grid">
              <section className="vault-lower-panel vault-recent-panel">
                <header><h2><Clock3 size={18} />Recent Documents</h2><button type="button" onClick={() => { setFilterCategory(""); setActiveFolderId(""); setFilterStatus(""); setQuery(""); }}>View All <ChevronRight size={15} /></button></header>
                {recentDocuments.length ? recentDocuments.map((document) => {
                  const Icon = fileIcon(document.extension);
                  return <button type="button" key={document.id} className="vault-recent-row" onClick={() => selectDocument(document)}>
                    <span className={`vault-file-icon vault-file-${document.extension}`}><Icon size={16} /></span><strong>{document.name}</strong><time>{formatDate(document.updated_at)}</time><i className={`vault-dot vault-dot-${categoryOptions.find((category) => category.name === document.category)?.color || "slate"}`} /><small>{document.category}</small><MoreHorizontal size={15} />
                  </button>;
                }) : <p className="vault-subtle-empty">Recently uploaded documents will appear here.</p>}
              </section>
              <section className="vault-lower-panel vault-expiration-panel">
                <header><h2><CalendarDays size={18} />Expiration</h2><button type="button" onClick={() => selected ? startEdit() : toast.info("Select a document to configure its expiration date.")}>Set reminder <ChevronRight size={15} /></button></header>
                {documents.filter((document) => document.expires_at).slice(0, 3).map((document) => <button type="button" key={document.id} className="vault-expiration-row" onClick={() => selectDocument(document)}>
                  <span><strong>{document.name}</strong><small>{document.category}</small></span><time>{formatDate(document.expires_at)}</time>
                </button>)}
                {!documents.some((document) => document.expires_at) && <p className="vault-subtle-empty">No expiration dates configured.</p>}
              </section>
              <section className="vault-lower-panel vault-quick-actions">
                <header><h2><Sparkles size={18} />Quick Actions</h2></header>
                <button type="button" onClick={() => setIntelligenceOpen(true)}><Search size={15} />Search Documents</button>
                <button type="button" onClick={async () => {
                  try {
                    const result = await api.getUncached("/document-vault/audit");
                    toast.info(`${result.items.length} recent audit events`);
                  } catch (error) { toast.error(apiError(error)); }
                }}><LockKeyhole size={15} />Manage Permissions & Audit</button>
                <button type="button" onClick={() => selected ? startEdit() : toast.info("Select a document to configure its expiration date.")}><Bell size={15} />Set Reminders</button>
                <button type="button" onClick={() => selected && void downloadDocument(selected)} disabled={!selected}><Clock3 size={15} />Download Selected</button>
              </section>
            </div>
          </div>
        </section>
      </div>

      {dragging && <div className="vault-drop-overlay"><CloudUpload size={42} /><strong>Drop files to upload</strong><span>PDF, Office, CSV, JPG and PNG · up to 25 MB per file</span></div>}

      {showFolderModal && <Modal title="Create a folder" onClose={() => setShowFolderModal(false)}>
        <form className="vault-form" onSubmit={createFolder}>
          <label>Folder name<input autoFocus maxLength={100} value={folderName} onChange={(event) => setFolderName(event.target.value)} placeholder="e.g. 2026 supplier contracts" required /></label>
          {canManageAccess && <label>Restrict to company user IDs<input value={restrictedUserIds} onChange={(event) => setRestrictedUserIds(event.target.value)} placeholder="Optional · user IDs separated by commas" /></label>}
          {currentFolder && <p className="vault-form-hint">This folder will be created inside <strong>{currentFolder.name}</strong>.</p>}
          {canManageAccess && <p className="vault-form-hint">Restricted folders are visible only to listed users and company administrators.</p>}
          <footer><button type="button" onClick={() => setShowFolderModal(false)}>Cancel</button><button type="submit" className="vault-form-primary"><FolderPlus size={15} />Create folder</button></footer>
        </form>
      </Modal>}

      {showShareModal && selected && <Modal title="Share a document" onClose={() => setShowShareModal(false)}>
        <form className="vault-form" onSubmit={shareDocument}>
          <label>Company user IDs<input value={shareUserIds} onChange={(event) => setShareUserIds(event.target.value)} placeholder="User ID 1, User ID 2" /></label>
          <p className="vault-form-hint">Only users belonging to this company can be granted access. Sharing is restricted to company administrators.</p>
          <footer><button type="button" onClick={() => setShowShareModal(false)}>Cancel</button><button type="submit" className="vault-form-primary"><Users size={15} />Update access</button></footer>
        </form>
      </Modal>}

      {historyModal && historyData && selected && <Modal title="Document history" onClose={() => setHistoryModal(false)} wide>
        <div className="vault-history-content">
          <h3>Versions</h3>
          {[...historyData.versions].reverse().map((version) => <div className="vault-history-row" key={version.version}>
            <span><strong>Version {version.version}</strong><small>{formatDate(version.uploaded_at)} · {formatBytes(version.size)}</small></span>
            <button type="button" onClick={() => void downloadDocument(selected, version.version)}><Download size={14} />Download</button>
          </div>)}
          <h3>Access history</h3>
          {historyData.access.map((entry) => <div className="vault-history-row" key={entry.id}>
            <span><strong>{entry.action.replaceAll("_", " ")}</strong><small>{entry.user_name || entry.user_id} · {formatDate(entry.created_at)}</small></span>
          </div>)}
          {!historyData.access.length && <p className="vault-form-hint">No access events recorded.</p>}
        </div>
      </Modal>}

      {showCategoryModal && <Modal title="Create document category" onClose={() => !savingCategory && setShowCategoryModal(false)}>
        <form className="vault-form" onSubmit={createCategory}>
          <label>Category name<input autoFocus maxLength={80} value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="Enter a category name" required /></label>
          <p className="vault-form-hint">The new category will appear with the existing categories for this company.</p>
          <footer><button type="button" disabled={savingCategory} onClick={() => setShowCategoryModal(false)}>Cancel</button><button type="submit" disabled={savingCategory || !categoryName.trim()} className="vault-form-primary">{savingCategory ? "Creating…" : "Create category"}</button></footer>
        </form>
      </Modal>}

      {showUploadModal && <Modal title="Upload documents" onClose={() => !uploading && setShowUploadModal(false)}>
        <form className="vault-form" onSubmit={submitUpload}>
          <div className="vault-upload-files"><CloudUpload size={25} /><strong>{uploadFiles.length} file{uploadFiles.length === 1 ? "" : "s"} selected</strong>
            {uploadFiles.map((file) => <span key={`${file.name}-${file.lastModified}`}>{file.name} · {formatBytes(file.size)}</span>)}
          </div>
          <label>Category<select value={uploadCategory} onChange={(event) => setUploadCategory(event.target.value)}>{categoryOptions.map((category) => <option key={category.name}>{category.name}</option>)}</select></label>
          <p className="vault-form-hint">Files are validated and stored privately. Maximum 25 MB per file.</p>
          {uploading && <div className="vault-upload-progress"><span style={{ width: `${uploadProgress}%` }} /><small>{uploadProgress}%</small></div>}
          <footer><button type="button" disabled={uploading} onClick={() => setShowUploadModal(false)}>Cancel</button><button type="submit" disabled={uploading || !uploadFiles.length} className="vault-form-primary">{uploading ? "Uploading…" : "Upload files"}</button></footer>
        </form>
      </Modal>}

      {editModal && selected && <Modal title="Document details" onClose={() => setEditModal(false)} wide>
        <form className="vault-form vault-edit-form" onSubmit={saveEdit}>
          <label>Document name<input value={editForm.name || ""} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} required /></label>
          <label>Category<select value={editForm.category} onChange={(event) => setEditForm({ ...editForm, category: event.target.value })}>{categoryOptions.map((category) => <option key={category.name}>{category.name}</option>)}</select></label>
          <label>Folder<select value={editForm.folder_id} onChange={(event) => setEditForm({ ...editForm, folder_id: event.target.value })}><option value="">No folder</option>{folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select></label>
          <label>Tags<input value={editForm.tags || ""} onChange={(event) => setEditForm({ ...editForm, tags: event.target.value })} placeholder="invoice, 2026, supplier" /></label>
          <label className="vault-field-wide">Description<textarea rows={3} value={editForm.description || ""} onChange={(event) => setEditForm({ ...editForm, description: event.target.value })} /></label>
          <label>Related company<input value={editForm.related_company || ""} onChange={(event) => setEditForm({ ...editForm, related_company: event.target.value })} /></label>
          <label>Linked record type<input value={editForm.related_record_type || ""} onChange={(event) => setEditForm({ ...editForm, related_record_type: event.target.value })} placeholder="Customer, supplier, invoice…" /></label>
          <label>Linked record ID<input value={editForm.related_record_id || ""} onChange={(event) => setEditForm({ ...editForm, related_record_id: event.target.value })} /></label>
          <label>Expiration date<input type="date" value={editForm.expires_at || ""} onChange={(event) => setEditForm({ ...editForm, expires_at: event.target.value })} /></label>
          <label>Reminder days before<input value={editForm.reminder_days || ""} onChange={(event) => setEditForm({ ...editForm, reminder_days: event.target.value })} placeholder="30, 7, 1" /></label>
          <p className="vault-form-hint vault-field-wide">NEXUS Calendar &amp; Reminders will notify the document owner on the selected days before expiration.</p>
          <footer className="vault-field-wide"><button type="button" onClick={() => setEditModal(false)}>Cancel</button><button type="submit" className="vault-form-primary"><Check size={15} />Save changes</button></footer>
        </form>
      </Modal>}

      {intelligenceOpen && <Modal title="Document Intelligence" onClose={() => setIntelligenceOpen(false)} wide>
        <div className="vault-intelligence">
          <div className="vault-intelligence-note"><Sparkles size={17} /><p>Search indexed names, categories, tags and descriptions. Document contents are not sent to an AI service.</p></div>
          <form onSubmit={searchIntelligence}><input autoFocus value={intelligenceQuery} onChange={(event) => setIntelligenceQuery(event.target.value)} placeholder="Try a supplier name, contract or invoice keyword…" /><button type="submit" aria-label="Search"><Send size={16} /></button></form>
          {intelligenceResult && <>
            <p className="vault-intelligence-notice">{intelligenceResult.notice}</p>
            <div className="vault-intelligence-results">{intelligenceResult.items.map((item) => <button type="button" key={item.id} onClick={() => {
              const document = documents.find((entry) => entry.id === item.id);
              if (document) setSelected(document);
              setIntelligenceOpen(false);
            }}><FileText size={16} /><span><strong>{item.name}</strong><small>{item.category} · matched {item.matched_fields.join(", ")}</small></span><ChevronRight size={15} /></button>)}
              {!intelligenceResult.items.length && <span className="vault-form-hint">No matching document metadata was found.</span>}
            </div>
          </>}
        </div>
      </Modal>}
    </main>
  );
}

export default DocumentVault;
