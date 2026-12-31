import { Fragment, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Boxes, Download, Layers3, Pencil, Plus, Trash2 } from "lucide-react";
import { Btn, Card, Empty, Input, Modal, PageHeader } from "@/components/common";
import { useAuth } from "@/context/AuthContext";
import { api, apiError } from "@/lib/api";
import { today } from "@/lib/format";

const CATEGORIES = ["Glue", "Solo Tape", "Fabric Roll", "Ribbon", "Cotton"];
const PACKAGINGS = ["Box", "Carton", "Pallet", "Roll", "Drum"];
const UNITS = ["pcs", "Roll", "rolls", "kg", "L", "m"];
const PLASTIC_ROLL_SIZES = ["32", "34", "36", "38", "40", "42", "45", "47", "62"];
const SHEET_CATEGORY_ORDER = ["Plastic Roll", "Glue", "Fabric Roll", "Solo Tape", "Ribbon", "Cotton"];
const OTHER = "__other__";
const fmt = (value) => Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const fmtMoney = (value) => value == null
  ? "—"
  : `R ${Number(value).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const normalizedName = (value) => String(value || "").toLocaleLowerCase().replace(/[^a-z0-9]/g, "");

const blank = {
  name: "", category: CATEGORIES[0], categoryCustom: "", size: "",
  packaged: false, packaging: PACKAGINGS[0], packagingCustom: "",
  packages: "", loose_units: "", aliases: "",
  unit: UNITS[0], unitCustom: "", notes: "",
};

function Choice({ label, options, value, custom, onValue, onCustom, testId }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-500 mb-1">{label}</label>
      <select className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" value={value} onChange={(event) => onValue(event.target.value)} data-testid={testId}>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
        <option value={OTHER}>Other (type manually)</option>
      </select>
      {value === OTHER && (
        <input className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm" placeholder={`Enter ${label.toLowerCase()}`} value={custom} onChange={(event) => onCustom(event.target.value)} />
      )}
    </div>
  );
}

const pick = (list, value) => (list.includes(value) ? { v: value, c: "" } : { v: OTHER, c: value });

export default function CompanyInventory() {
  const { user } = useAuth();
  const isSuperIqFoam = user?.company_id === "superiqfoam";
  const canEdit = !user?.is_worker;
  const canDelete = canEdit && (user?.is_owner || user?.is_company_owner);
  const canOverrideCost = ["owner", "admin"].includes(user?._active_role)
    || user?.is_owner || user?.is_admin || user?.is_company_owner;
  const [items, setItems] = useState(null);
  const [form, setForm] = useState(null);
  const [dailyUpdate, setDailyUpdate] = useState(null);
  const [costOverride, setCostOverride] = useState(null);
  const [editId, setEditId] = useState(null);
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingDailyUpdate, setSavingDailyUpdate] = useState(false);
  const [savingCostOverride, setSavingCostOverride] = useState(false);
  const [downloadingSummary, setDownloadingSummary] = useState(false);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));

  const load = () => api.getUncached("/company-inventory")
    .then(setItems)
    .catch((error) => { toast.error(apiError(error)); setItems([]); });
  useEffect(() => { load(); }, []);

  const categories = useMemo(() => isSuperIqFoam
    ? ["Fabric Roll", "Plastic Roll", "Glue", "Cotton"]
    : [...new Set([...CATEGORIES, ...(items || []).map((item) => item.category)])],
  [items, isSuperIqFoam]);
  const visible = (items || []).filter((item) => !filter || item.category === filter);
  const sheetCategories = useMemo(() => {
    if (!items?.length) {
      return [
        { name: "Plastic Rolls", rows: PLASTIC_ROLL_SIZES.map((size) => ({ label: size })) },
        { name: "Glue", rows: [{ label: "20 Lts Glue (Box)" }] },
        { name: "Other Materials", rows: ["Solo Tapes", "Cotton", "Ribbon"].map((label) => ({ label })) },
      ];
    }

    const grouped = new Map();
    items.forEach((item) => {
      const category = String(item.category || "Other Materials");
      if (!grouped.has(category)) grouped.set(category, []);
      const size = String(item.size || "").trim();
      const packaging = String(item.packaging || "").trim();
      const label = [item.name, size ? `- ${size}` : "", packaging ? `(${packaging})` : ""]
        .filter(Boolean)
        .join(" ");
      const existing = grouped.get(category);
      if (!existing.some((row) => row.label === label)) existing.push({ label });
    });

    const categoryNames = [...new Set([
      ...SHEET_CATEGORY_ORDER.filter((category) => grouped.has(category)),
      ...[...grouped.keys()].filter((category) => !SHEET_CATEGORY_ORDER.includes(category)),
    ])];
    return categoryNames.map((name) => ({
      name: name === "Plastic Roll" ? "Plastic Rolls" : name === "Other" ? "Other Materials" : name,
      rows: grouped.get(name),
    }));
  }, [items]);

  const openAdd = () => { setEditId(null); setForm({ ...blank }); };
  const openEdit = (item) => {
    const cat = pick(categories, item.category);
    const pack = pick(PACKAGINGS, item.packaging);
    const unit = pick(UNITS, item.unit);
    setEditId(item.id);
    setForm({
      name: item.name, category: cat.v, categoryCustom: cat.c, size: item.size,
      packaged: item.packages > 0 || !!item.packaging, packaging: item.packaging ? pack.v : PACKAGINGS[0], packagingCustom: item.packaging ? pack.c : "",
      packages: String(item.packages || ""), loose_units: String(item.loose_units || ""),
      unit: unit.v, unitCustom: unit.c, notes: item.notes || "",
      aliases: (item.aliases || []).join(", "),
    });
  };

  const save = async () => {
    const category = (form.category === OTHER ? form.categoryCustom : form.category).trim();
    const unit = (form.unit === OTHER ? form.unitCustom : form.unit).trim();
    const packaging = form.packaged ? (form.packaging === OTHER ? form.packagingCustom : form.packaging).trim() : "";
    const num = (value) => (value === "" ? 0 : Number(value));
    const packages = form.packaged ? num(form.packages) : 0;
    const loose_units = num(form.loose_units);
    const aliases = [...new Set(form.aliases.split(",").map((alias) => alias.trim()).filter(Boolean))];
    if (!form.name.trim()) return toast.error("Enter the product name");
    if (!category) return toast.error("Enter the category");
    if (!unit) return toast.error("Enter the unit of measure");
    if (form.packaged && !packaging) return toast.error("Enter the package type");
    if ([packages, loose_units].some((value) => !Number.isFinite(value) || value < 0)) return toast.error("Enter valid quantities");
    if (!editId) {
      const requestedNames = new Set([form.name, ...aliases].map(normalizedName));
      const duplicate = (items || []).find((item) => [
        item.name, ...(Array.isArray(item.aliases) ? item.aliases : []),
      ].some((name) => requestedNames.has(normalizedName(name))));
      if (duplicate) {
        setForm(null);
        openDailyUpdate(duplicate);
        toast.info(`${duplicate.name} already exists. Update its quantity instead.`);
        return;
      }
    }
    setSaving(true);
    try {
      const payload = { name: form.name.trim(), category, size: form.size.trim(), packaging, packages, loose_units, unit, notes: form.notes.trim(), aliases };
      if (editId) await api.put(`/company-inventory/${editId}`, payload);
      else await api.post("/company-inventory", payload);
      toast.success(editId ? "Product updated" : "Product added");
      setForm(null);
      await load();
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setSaving(false);
    }
  };

  const openDailyUpdate = (item) => setDailyUpdate({
    item,
    quantity: String(item.total ?? 0),
  });

  const saveDailyUpdate = async () => {
    const quantity = Number(dailyUpdate?.quantity);
    if (!dailyUpdate || !Number.isFinite(quantity) || quantity < 0) {
      return toast.error("Enter a valid quantity");
    }
    setSavingDailyUpdate(true);
    try {
      await api.post(`/company-inventory/${dailyUpdate.item.id}/update-quantity`, {
        new_quantity: quantity,
      });
      toast.success("Inventory quantity replaced");
      setDailyUpdate(null);
      await load();
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setSavingDailyUpdate(false);
    }
  };

  const openCostOverride = (item) => setCostOverride({
    item,
    unit_cost: String(item.unit_cost ?? ""),
    effective_from: today(),
    reason: "",
  });

  const saveCostOverride = async () => {
    const unitCost = Number(costOverride?.unit_cost);
    if (!costOverride || !Number.isFinite(unitCost) || unitCost <= 0 || !costOverride.reason.trim()) {
      return toast.error("Enter a valid cost and audit reason");
    }
    setSavingCostOverride(true);
    try {
      await api.post(`/company-inventory/${costOverride.item.id}/unit-cost-override`, {
        unit_cost: unitCost,
        effective_from: costOverride.effective_from,
        reason: costOverride.reason.trim(),
      });
      toast.success("Versioned reference cost updated");
      setCostOverride(null);
      await load();
    } catch (error) {
      toast.error(apiError(error));
    } finally {
      setSavingCostOverride(false);
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Delete ${item.name}${item.size ? ` ${item.size}` : ""}?`)) return;
    try {
      await api.del(`/company-inventory/${item.id}`);
      toast.success("Product deleted");
      await load();
    } catch (error) {
      toast.error(apiError(error));
    }
  };

  const preview = Number(form?.loose_units || 0);

  const downloadInventorySummary = async () => {
    const sheet = document.getElementById("superiqfoam-weekly-stock-summary");
    if (!sheet || downloadingSummary) return;
    setDownloadingSummary(true);
    try {
      await document.fonts?.ready;
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import("html2canvas-pro"),
        import("jspdf"),
      ]);
      const canvas = await html2canvas(sheet, {
        scale: 2,
        backgroundColor: "#ffffff",
        logging: false,
        width: sheet.scrollWidth,
        height: sheet.scrollHeight,
        windowWidth: Math.max(document.documentElement.clientWidth, window.innerWidth),
      });
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const margin = 6;
      const scale = Math.min((210 - margin * 2) / canvas.width, (297 - margin * 2) / canvas.height);
      const width = canvas.width * scale;
      const height = canvas.height * scale;
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", (210 - width) / 2, (297 - height) / 2, width, height);
      pdf.save("superiqfoam-company-inventory-monthly-check-sheet.pdf");
      toast.success("Vertical monthly company inventory PDF sheet downloaded");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not download the stock summary PDF");
    } finally {
      setDownloadingSummary(false);
    }
  };

  return (
    <div data-testid="company-inventory-page">
      <PageHeader title="Company Inventory" subtitle="Resources used by the company: glue, tape, fabric rolls, ribbon, cotton and more.">
        {canEdit && !isSuperIqFoam && <Btn onClick={openAdd} data-testid="add-inventory-product-btn"><Plus size={16} /> Add Product</Btn>}
      </PageHeader>

      {isSuperIqFoam && (
        <section className="mb-6 flex justify-end">
          <Btn
            type="button"
            onClick={downloadInventorySummary}
            disabled={downloadingSummary}
            data-testid="download-weekly-stock-summary"
          >
            <Download size={16} /> {downloadingSummary ? "Preparing PDF..." : "Download Monthly Company Inventory PDF Sheet"}
          </Btn>
          <div className="download-only-sheet" aria-hidden="true">
            <div
              id="superiqfoam-weekly-stock-summary"
              className="company-inventory-sheet mx-auto min-w-[560px] max-w-[660px] rounded-lg border border-slate-300 bg-white p-3 text-slate-900 shadow-sm"
              data-testid="weekly-stock-summary-sheet"
            >
              <header className="mb-2 grid grid-cols-[1fr_1fr] items-center gap-2">
                <div className="flex items-center gap-2 border-r-2 border-slate-300 pr-2">
                  <Layers3 size={48} strokeWidth={2.5} className="shrink-0 text-slate-900" aria-hidden="true" />
                  <div className="min-w-0">
                    <h3 className="whitespace-nowrap text-[clamp(14px,2vw,25px)] font-black leading-none tracking-tight">SUPER IQ-FOAM</h3>
                    <p className="mt-1 whitespace-nowrap text-[9px] font-bold tracking-[0.12em] text-slate-500">QUALITY · COMFORT · TRUST</p>
                  </div>
                </div>
                <div className="text-center">
                  <h3 className="rounded-md bg-[#10263e] px-2 py-1 text-[clamp(15px,2vw,24px)] font-black leading-[1.05] text-white">MONTHLY<br />STOCK CHECK</h3>
                  <p className="mt-1 text-[11px] font-extrabold tracking-wide">ONE CHECK PER MONTH</p>
                </div>
              </header>
              <div className="mb-2 grid grid-cols-3 gap-2 rounded-md bg-slate-100 px-2 py-1.5 text-[10px] font-bold">
                  {["CHECK DATE:", "CHECKED BY:", "WAREHOUSE:"].map((label) => (
                    <div key={label} className="flex items-end gap-1">
                      <span className="whitespace-nowrap">{label}</span>
                      <span className="mb-0.5 min-w-0 flex-1 border-b border-slate-500" aria-hidden="true" />
                    </div>
                  ))}
              </div>

              <table className="w-full table-fixed border-collapse text-[11px] leading-tight">
                <colgroup>
                  <col style={{ width: "30%" }} />
                  <col style={{ width: "70%" }} />
                </colgroup>
                <thead>
                  <tr className="bg-[#10263e] text-white">
                    <th scope="col" className="border border-slate-400 px-2 py-2 text-left font-extrabold">ITEM / SIZE</th>
                    <th scope="col" className="border border-slate-400 px-2 py-2 text-center font-extrabold">
                      MONTHLY COUNT
                      <span className="mx-auto mt-1 block w-3/4 border-b border-slate-300" />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sheetCategories.map((category) => (
                    <Fragment key={category.name}>
                      <tr key={`${category.name}-heading`} className="bg-[#10263e] text-white">
                        <th scope="row" className="border border-slate-500 px-2 py-1 text-left font-extrabold">
                          <span className="mr-2 inline-flex align-middle">
                            {category.name === "Plastic Rolls" ? <Layers3 size={22} aria-hidden="true" /> : <Boxes size={22} aria-hidden="true" />}
                          </span> {category.name.toUpperCase()}
                        </th>
                        <td className="border border-slate-500" />
                      </tr>
                      {category.rows.map((row) => (
                        <tr key={`${category.name}-${row.label}`} className="h-6">
                          <th scope="row" className="border border-slate-400 bg-slate-100 px-2 text-left font-medium">{row.label}</th>
                          <td className="border border-slate-400 bg-white" />
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>

              <div className="mt-2 grid grid-cols-2 gap-2">
                {["NOTES / REMARKS", "STOCK ISSUES / ACTIONS REQUIRED"].map((label) => (
                  <section key={label} className="overflow-hidden rounded-md border-2 border-slate-700">
                    <h4 className="flex items-center gap-1 bg-[#10263e] px-2 py-1 text-[10px] font-extrabold text-white">
                      <AlertTriangle size={14} aria-hidden="true" /> {label}
                    </h4>
                    <div className="h-10 bg-white" />
                  </section>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      <Card className="p-4 mb-6">
        <h2 className="text-xs font-bold uppercase tracking-wide text-slate-600 mb-3">Totals by category</h2>
        {items === null ? <p className="text-sm text-slate-400">Loading...</p> : items.length === 0 ? <p className="text-sm text-slate-400">No products yet.</p> : (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {categories.filter((cat) => items.some((item) => item.category === cat)).map((cat) => {
              const byUnit = new Map();
              items.filter((item) => item.category === cat).forEach((item) => byUnit.set(item.unit, (byUnit.get(item.unit) || 0) + Number(item.total || 0)));
              return (
                <div key={cat} className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-500">{cat}</p>
                  <p className="font-mono text-sm font-bold text-slate-800">{[...byUnit].map(([unit, qty]) => `${fmt(qty)} ${unit}`).join(" · ")}</p>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card className="p-5">
        <div className="flex items-end justify-between gap-3 mb-3">
          <h2 className="text-sm font-bold uppercase tracking-wide text-yellow-600">Products</h2>
          <select className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter by category" data-testid="inventory-filter">
            <option value="">All categories</option>
            {categories.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
          </select>
        </div>
        {items === null ? <p className="text-sm text-slate-400">Loading...</p> : visible.length === 0 ? <Empty icon={Boxes} title="No products" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-2">Product</th><th>Category</th><th>Size</th><th>Packaging</th><th className="text-right">Loose</th><th className="text-right">Total</th><th className="text-right">Unit cost</th><th className="text-right">Value</th><th>Last update</th><th /></tr></thead>
              <tbody>{visible.map((item) => (
                <tr key={item.id} className="border-b last:border-0">
                  <td className="py-2 font-semibold text-slate-800">
                    {item.name}
                    {item.aliases?.length > 0 && <span className="block text-xs font-normal text-slate-500">Aliases: {item.aliases.join(", ")}</span>}
                  </td>
                  <td>{item.category}</td>
                  <td className="font-mono">{item.size || "-"}</td>
                  <td>{item.packages > 0 ? `${fmt(item.packages)} ${item.packaging}` : "-"}</td>
                  <td className="text-right font-mono">{item.loose_units > 0 ? `${fmt(item.loose_units)} ${item.unit}` : "-"}</td>
                  <td className="text-right font-mono font-bold">
                    {fmt(item.total)} {item.unit}
                    {item.low_stock && <span className="ml-2 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 font-sans text-[11px] font-semibold text-amber-800">Low stock</span>}
                  </td>
                  <td className="text-right font-mono">{fmtMoney(item.unit_cost)}</td>
                  <td className="text-right font-mono font-semibold">{fmtMoney(item.line_value)}</td>
                  <td className="text-slate-500">{item.daily_remaining_date || item.updated_at?.slice(0, 10) || "-"}</td>
                  {canEdit && <td className="text-right whitespace-nowrap">
                    <Btn variant="outline" onClick={() => openDailyUpdate(item)} aria-label={`Update remaining quantity for ${item.name}`} data-testid={`daily-update-${item.id}`}>Update</Btn>
                    <Btn variant="outline" onClick={() => openEdit(item)} aria-label="Edit product"><Pencil size={14} /></Btn>
                    {canOverrideCost && item.is_default && <Btn variant="outline" className="ml-1" onClick={() => openCostOverride(item)} aria-label={`Override reference cost for ${item.name}`}>Cost</Btn>}
                    {canDelete && !item.is_default && <Btn variant="outline" className="ml-1" onClick={() => remove(item)} aria-label="Delete product"><Trash2 size={14} /></Btn>}
                  </td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!dailyUpdate} onClose={() => setDailyUpdate(null)} title="Replace inventory quantity">
        {dailyUpdate && <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {dailyUpdate.item.name} · Unit: <span className="font-semibold">{dailyUpdate.item.unit}</span>
          </p>
          <p className="text-xs text-slate-500">This replaces the current quantity; it does not add to it.</p>
          <Input label={`New quantity (${dailyUpdate.item.unit})`} type="number" min="0" step="any" value={dailyUpdate.quantity} onChange={(event) => setDailyUpdate({ ...dailyUpdate, quantity: event.target.value })} data-testid="inventory-daily-quantity" />
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setDailyUpdate(null)}>Cancel</Btn>
            <Btn disabled={savingDailyUpdate} onClick={saveDailyUpdate} data-testid="inventory-daily-save">{savingDailyUpdate ? "Saving..." : "Update quantity"}</Btn>
          </div>
        </div>}
      </Modal>

      <Modal open={!!costOverride} onClose={() => setCostOverride(null)} title="Override reference unit cost">
        {costOverride && <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {costOverride.item.name} · Current reference: {fmtMoney(costOverride.item.unit_cost)} / {costOverride.item.unit}
          </p>
          <Input label="New unit cost (R) *" type="number" min="0.01" step="0.01" value={costOverride.unit_cost} onChange={(event) => setCostOverride({ ...costOverride, unit_cost: event.target.value })} data-testid="inventory-cost-override" />
          <Input label="Effective from *" type="date" value={costOverride.effective_from} onChange={(event) => setCostOverride({ ...costOverride, effective_from: event.target.value })} data-testid="inventory-cost-effective-date" />
          <Input label="Audit reason *" value={costOverride.reason} onChange={(event) => setCostOverride({ ...costOverride, reason: event.target.value })} data-testid="inventory-cost-override-reason" />
          <div className="flex justify-end gap-2">
            <Btn variant="outline" onClick={() => setCostOverride(null)}>Cancel</Btn>
            <Btn disabled={savingCostOverride} onClick={saveCostOverride}>{savingCostOverride ? "Saving..." : "Save versioned cost"}</Btn>
          </div>
        </div>}
      </Modal>

      <Modal open={!!form} onClose={() => setForm(null)} title={editId ? "Edit Product" : "Add Product"}>
        {form && <div className="space-y-4">
          <Input label="Product name *" value={form.name} disabled={!!(editId && items?.find((item) => item.id === editId)?.is_locked_name)} onChange={(event) => set({ name: event.target.value })} placeholder="e.g. Glue, Solo Tape" data-testid="inventory-name" />
          <Input label="Aliases (comma-separated)" value={form.aliases} disabled={!!(editId && items?.find((item) => item.id === editId)?.is_locked_name)} onChange={(event) => set({ aliases: event.target.value })} placeholder="e.g. Fabric Black, Black" data-testid="inventory-aliases" />
          {editId && <p className="text-xs text-slate-500">Use the Update action to replace this product's current quantity.</p>}
          <div className="grid grid-cols-2 gap-3 items-start">
            <Choice label="Category" options={categories} value={form.category} custom={form.categoryCustom} onValue={(category) => set({ category })} onCustom={(categoryCustom) => set({ categoryCustom })} testId="inventory-category" />
            <Input label="Size (optional)" value={form.size} onChange={(event) => set({ size: event.target.value })} placeholder="e.g. 34, 32" data-testid="inventory-size" />
          </div>
          <Choice label="Unit of measure" options={UNITS} value={form.unit} custom={form.unitCustom} onValue={(unit) => set({ unit })} onCustom={(unitCustom) => set({ unitCustom })} testId="inventory-unit" />
          {!editId && <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input type="checkbox" checked={form.packaged} onChange={(event) => set({ packaged: event.target.checked })} data-testid="inventory-packaged" />
            This product comes in boxes / packages
          </label>}
          {!editId && form.packaged && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start rounded-md border border-slate-200 bg-slate-50 p-3">
              <Choice label="Package type" options={PACKAGINGS} value={form.packaging} custom={form.packagingCustom} onValue={(packaging) => set({ packaging })} onCustom={(packagingCustom) => set({ packagingCustom })} testId="inventory-packaging" />
              <Input label="Number of packages" type="number" min="0" step="any" value={form.packages} onChange={(event) => set({ packages: event.target.value })} data-testid="inventory-packages" />
            </div>
          )}
          {!editId && <Input label="Quantity" type="number" min="0" step="any" value={form.loose_units} onChange={(event) => set({ loose_units: event.target.value })} data-testid="inventory-loose" />}
          <Input label="Notes (optional)" value={form.notes} onChange={(event) => set({ notes: event.target.value })} />
          {!editId && <p className="text-xs text-slate-500">Total: <span className="font-mono font-bold text-slate-800">{fmt(preview)} {form.unit === OTHER ? form.unitCustom : form.unit}</span></p>}
          <div className="flex justify-end gap-2"><Btn variant="outline" onClick={() => setForm(null)}>Cancel</Btn><Btn disabled={saving} onClick={save} data-testid="inventory-save">{saving ? "Saving..." : "Save"}</Btn></div>
        </div>}
      </Modal>
    </div>
  );
}
