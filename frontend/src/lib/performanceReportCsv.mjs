function csvCell(value) {
  if (value == null) return "";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function csvRow(values) {
  return values.map(csvCell).join(",");
}

export function createPerformanceReportCsv(report) {
  if (!report?.period?.start || !report?.period?.end || !report?.kpis) {
    throw new Error("Performance Report data is incomplete.");
  }
  const rows = [[
    "Section", "Item", "Measure", "Quantity", "Unit", "Unit Cost", "Value", "Notes",
  ]];
  const add = (section, item, measure, quantity, unit, unitCost, value, notes = "") => {
    rows.push([section, item, measure, quantity, unit, unitCost, value, notes]);
  };

  add("Report", "Period start", "", "", "", "", "", report.period.start);
  add("Report", "Period end", "", "", "", "", "", report.period.end);
  add("Report", "Live balances as at", "", "", "", "", "", report.as_at_date || report.generated_at || "");
  add("Report", "Reference cost version", "", "", "", "", "", report.reference_unit_costs?.version || "");

  const kpiLabels = {
    invoiced: "Sending Invoice",
    payments_received: "Payments Received",
    customer_outstanding: "Customer Outstanding",
    grv_value: "GRV Value",
    stock_ready_to_sell: "Stock Ready to Sell",
    remaining_chemical: "Remaining Chemical",
    remaining_material: "Company Inventory (Remaining Material)",
    company_capital: "Company Capital (Net / Reconciled)",
  };
  for (const [key, label] of Object.entries(kpiLabels)) {
    add("KPI", label, "", "", "", "", report.kpis[key]);
  }
  add(
    "KPI",
    "Owner Profit",
    "",
    "",
    "",
    "",
    report.owner_profit_formula?.value ?? report.profit?.owner_profit,
  );
  add("KPI", "Stock Ready to Sell", "Pieces", report.kpis.stock_ready_pcs, "Pcs", "", "");

  for (const [name, cost] of Object.entries(report.reference_unit_costs?.fabric_per_roll || {})) {
    add("Reference Costs", name, "per roll", "", "Roll", cost, "");
  }
  for (const [name, cost] of Object.entries(report.reference_unit_costs?.chemicals_per_kg || {})) {
    add("Reference Costs", name, "per kg", "", "Kg", cost, "");
  }

  for (const row of report.fabric?.rows || []) {
    add("Fabric", row.name, "Received", row.received_rolls, "Roll", row.unit_cost, row.received_value);
    add("Fabric", row.name, "Available", row.available_rolls, "Roll", row.unit_cost, row.available_value);
  }
  if (report.plastic) {
    add("Plastic", report.plastic.name || "Plastic", "Received", report.plastic.received_rolls, "Roll", report.plastic.unit_cost, report.plastic.received_value);
    add("Plastic", report.plastic.name || "Plastic", "Available", report.plastic.available_rolls, "Roll", report.plastic.unit_cost, report.plastic.available_value);
  }
  for (const row of report.chemicals?.received || []) {
    add("Chemicals Received", row.name, "Received", row.quantity_kg, "Kg", row.unit_cost, row.value, row.unit_cost_note);
  }
  for (const row of report.chemicals?.available || []) {
    add("Available Chemicals", row.name, "Available", row.quantity_kg, "Kg", row.unit_cost, row.value, row.unit_cost_note);
  }
  for (const row of report.expenses?.rows || []) {
    add("Operating Expenses", row.name || row.category || "Expense", "Period total", "", "", "", row.amount, row.note || "");
  }
  add("Operating Expenses", "Total Operating Expenses", "Period total", "", "", "", report.expenses?.total);
  if (report.owner_profit_formula) {
    add(
      "Owner Profit Formula",
      report.owner_profit_formula.name,
      report.owner_profit_formula.id,
      "",
      "",
      "",
      report.owner_profit_formula.value,
      report.owner_profit_formula.expression,
    );
    for (const component of report.owner_profit_formula.components || []) {
      add(
        "Owner Profit Breakdown",
        component.label,
        component.sign,
        "",
        "",
        "",
        component.value,
      );
    }
  }
  for (const [key, label] of [
    ["invoiced", "Profit 1 (Invoiced)"],
    ["collected", "Profit 1B (Collected)"],
    ["comprehensive_invoiced", "Profit 2 (Invoiced)"],
    ["comprehensive_collected", "Profit 2B (Collected)"],
    ["owner_profit", "Owner Profit"],
  ]) {
    add("Profit Calculation", label, "", "", "", "", report.profit?.[key]);
  }
  add(
    "Owner Profit Calculation",
    "Expenses excluding Wages",
    "",
    "",
    "",
    "",
    report.profit?.owner_expenses_excluding_wages,
  );
  add("Owner Profit Calculation", "Wages", "", "", "", "", report.profit?.owner_wages);
  for (const warning of report.audit?.warnings || []) {
    add("Audit Warning", warning, "", "", "", "", "", "Review");
  }
  return `\uFEFF${rows.map(csvRow).join("\r\n")}`;
}

export function downloadPerformanceReportCsv(report) {
  const csv = createPerformanceReportCsv(report);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `performance-report-${report.period.end}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}
