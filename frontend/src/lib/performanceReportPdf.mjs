import { calculateOwnerProfitFormula } from "./ownerProfitFormula.mjs";

const COLORS = {
  navy: [24, 45, 80],
  navyLight: [39, 67, 111],
  blueTint: [231, 238, 248],
  pale: [247, 249, 252],
  border: [202, 211, 224],
  text: [38, 48, 62],
  muted: [99, 111, 128],
  white: [255, 255, 255],
  warning: [151, 77, 20],
  warningTint: [255, 244, 224],
  green: [30, 103, 72],
};

const MARGIN = 11;
const WIDTH = 188;
const PAGE_BOTTOM = 286;

function money(value) {
  if (value == null || !Number.isFinite(Number(value))) return "Unavailable";
  const amount = Number(value);
  const formatted = Math.abs(amount).toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `- R ${formatted}` : `R ${formatted}`;
}

function quantity(value, decimals = 2) {
  if (value == null || !Number.isFinite(Number(value))) return "Unavailable";
  return Number(value).toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(Number(value)) ? 0 : decimals,
    maximumFractionDigits: decimals,
  });
}

function rolls(value) {
  if (value == null || !Number.isFinite(Number(value))) return "Unavailable";
  return `${quantity(value)} ${Number(value) === 1 ? "Roll" : "Rolls"}`;
}

function drawHeader(pdf, report, pageNumber) {
  const width = pdf.internal.pageSize.getWidth();
  pdf.setFillColor(...COLORS.navy);
  pdf.rect(0, 0, width, 27, "F");
  pdf.setTextColor(...COLORS.white);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(12);
  pdf.text("SUPER IQ-FOAM", MARGIN, 10);
  pdf.setFontSize(10);
  pdf.text("Performance Report, Stock Inventory and Profit Calculation", MARGIN, 17);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7.5);
  pdf.text(
    `Range: ${report.period.start} to ${report.period.end} · live balances as at ${report.as_at_date || report.period.end}`,
    MARGIN,
    23,
  );
  const generatedAt = report.generated_at ? new Date(report.generated_at) : new Date();
  pdf.text(`Generated: ${generatedAt.toLocaleString("en-ZA")}`, width - MARGIN, 23, { align: "right" });
  pdf.setDrawColor(...COLORS.border);
  pdf.setLineWidth(0.25);
  pdf.line(MARGIN, PAGE_BOTTOM + 2, width - MARGIN, PAGE_BOTTOM + 2);
  pdf.setTextColor(...COLORS.muted);
  pdf.setFontSize(7);
  pdf.text(`Reference costs: ${report.reference_unit_costs.version} - effective ${report.reference_unit_costs.valid_from}`, MARGIN, PAGE_BOTTOM + 7);
  pdf.text(`Page ${pageNumber} of 3`, width - MARGIN, PAGE_BOTTOM + 7, { align: "right" });
}

function sectionTitle(pdf, title, y) {
  pdf.setFillColor(...COLORS.blueTint);
  pdf.roundedRect(MARGIN, y - 4.1, WIDTH, 7.2, 1, 1, "F");
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8.2);
  pdf.setTextColor(...COLORS.navy);
  pdf.text(title, MARGIN + 2, y + 0.3);
}

function drawTable(pdf, rows, columns, y, { rowHeight = 6.2, fontSize = 7.1 } = {}) {
  const headerHeight = 7.2;
  const lineHeight = fontSize * 0.3528 * 1.15;
  const laidOutRows = rows.map((row) => {
    const cells = columns.map((column) => {
      pdf.setFont("helvetica", row.bold ? "bold" : "normal");
      pdf.setFontSize(fontSize);
      return pdf.splitTextToSize(String(row[column.key] ?? ""), column.width - 3.2);
    });
    const lineCount = Math.max(1, ...cells.map((lines) => lines.length));
    return {
      row,
      cells,
      height: Math.max(rowHeight, lineCount * lineHeight + 2),
    };
  });

  let x = MARGIN;
  columns.forEach((column) => {
    pdf.setFillColor(...COLORS.navyLight);
    pdf.setDrawColor(...COLORS.border);
    pdf.rect(x, y, column.width, headerHeight, "FD");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(6.7);
    pdf.setTextColor(...COLORS.white);
    pdf.text(column.label, column.align === "right" ? x + column.width - 1.8 : x + 1.8, y + 4.7, {
      align: column.align === "right" ? "right" : "left",
    });
    x += column.width;
  });
  let currentY = y + headerHeight;
  laidOutRows.forEach(({ row, cells, height }, index) => {
    x = MARGIN;
    const fill = index % 2 === 0 ? COLORS.white : COLORS.pale;
    columns.forEach((column, columnIndex) => {
      pdf.setFillColor(...fill);
      pdf.setDrawColor(...COLORS.border);
      pdf.rect(x, currentY, column.width, height, "FD");
      pdf.setFont("helvetica", row.bold ? "bold" : "normal");
      pdf.setFontSize(fontSize);
      pdf.setTextColor(...(row.color || COLORS.text));
      const lines = cells[columnIndex];
      const contentHeight = Math.max(1, lines.length) * lineHeight;
      const textY = currentY + (height - contentHeight) / 2 + lineHeight * 0.82;
      if (lines.length) pdf.text(lines, column.align === "right" ? x + column.width - 1.6 : x + 1.6,
        textY, {
          align: column.align === "right" ? "right" : "left",
        });
      x += column.width;
    });
    currentY += height;
  });
  return currentY;
}

function collectionPercent(report) {
  if (!(report.kpis.invoiced > 0) || report.kpis.payments_received == null) return "";
  return `${((report.kpis.payments_received / report.kpis.invoiced) * 100).toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

function drawKpis(pdf, report, y) {
  const collectedPercent = collectionPercent(report);
  const metrics = [
    ["SENDING INVOICE", report.kpis.invoiced, ""],
    ["PAYMENTS RECEIVED", report.kpis.payments_received, collectedPercent ? `${collectedPercent} of invoices` : ""],
    ["CUSTOMER OUTSTANDING", report.kpis.customer_outstanding, ""],
    ["GRV VALUE", report.kpis.grv_value, ""],
    ["STOCK READY TO SELL", report.kpis.stock_ready_to_sell,
      report.kpis.stock_ready_pcs == null ? "" : `${quantity(report.kpis.stock_ready_pcs, 0)} Pcs ready`],
    ["REMAINING CHEMICAL", report.kpis.remaining_chemical, ""],
    ["COMPANY INVENTORY (REMAINING MATERIAL)", report.kpis.company_inventory ?? report.kpis.remaining_material, ""],
    ["COMPANY CAPITAL (NET / RECONCILED)", report.kpis.company_capital, ""],
    ["OWNER PROFIT", report.owner_profit_formula?.value ?? report.profit.owner_profit, ""],
  ];
  const gap = 2;
  const cardWidth = (WIDTH - gap * 3) / 4;
  const cardHeight = 19;
  metrics.forEach(([label, amount, detail], index) => {
    const column = index % 4;
    const row = Math.floor(index / 4);
    const x = MARGIN + column * (cardWidth + gap);
    const cardY = y + row * (cardHeight + gap);
    pdf.setFillColor(...(index > 5 ? [239, 244, 251] : COLORS.pale));
    pdf.setDrawColor(...COLORS.border);
    pdf.roundedRect(x, cardY, cardWidth, cardHeight, 1.2, 1.2, "FD");
    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(...COLORS.muted);
    pdf.setFontSize(5.5);
    pdf.text(label, x + 2, cardY + 5);
    pdf.setFontSize(8);
    pdf.setTextColor(...COLORS.navy);
    pdf.text(pdf.splitTextToSize(money(amount), cardWidth - 4), x + 2, cardY + 11.7);
    if (detail) {
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(5.2);
      pdf.setTextColor(...COLORS.muted);
      pdf.text(detail, x + 2, cardY + 16.4);
    }
  });
  return y + Math.ceil(metrics.length / 4) * cardHeight
    + (Math.ceil(metrics.length / 4) - 1) * gap + 3;
}

function drawPageOne(pdf, report) {
  drawHeader(pdf, report, 1);
  sectionTitle(pdf, "1. KEY VALUES SUMMARY (PERFORMANCE OVERVIEW)", 32);
  let y = drawKpis(pdf, report, 38);
  sectionTitle(pdf, "2. OPERATING EXPENSES", y + 7);
  const expenses = report.expenses.rows || [];
  const tableBottom = drawTable(pdf, expenses.map((row) => ({
    label: row.name,
    note: row.note || "",
    value: money(row.amount),
  })).concat([{
    label: "Total Expenses",
    note: "Selected-period operating expenses; payroll for complete calendar month(s)",
    value: money(report.expenses.total),
    bold: true,
    color: COLORS.navy,
  }]), [
    { key: "label", label: "EXPENSE ITEM", width: 41 },
    { key: "note", label: "NOTE / REVIEW DETAIL", width: 105 },
    { key: "value", label: "AMOUNT", width: WIDTH - 146, align: "right" },
  ], y + 11, { rowHeight: 5.8, fontSize: 6.6 });

  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.5);
  pdf.setTextColor(...COLORS.muted);
  const noteY = Math.min(tableBottom + 6, 271);
  pdf.text("Revision: Home Expenses uses corrected R 37.087,00; crossed-out R 31.487,00 is excluded.", MARGIN, noteY);
  pdf.text("Flows use the selected period; payroll covers complete calendar month(s); stock and inventory are current.", MARGIN, noteY + 5);
  if (report.audit.warnings.length) {
    pdf.setTextColor(...COLORS.warning);
    pdf.text(`Pre-export review: ${report.audit.warnings.length} active warning(s) — details on page 3.`, MARGIN, noteY + 10);
  }
}

function drawPageTwo(pdf, report) {
  pdf.addPage("a4", "portrait");
  drawHeader(pdf, report, 2);
  sectionTitle(pdf, "3. RAW MATERIALS — FABRIC AND PLASTIC", 34);
  sectionTitle(pdf, "3.1 Reference Unit Costs per Roll", 44);
  drawTable(pdf, Object.entries(report.reference_unit_costs.fabric_per_roll).map(([name, cost]) => ({
    material: name === "Simple" ? "Fabric Simple" : name === "Plastic" ? "Plastic" : `Fabric ${name}`,
    unit: "1 Roll",
    cost: `${money(cost)} / Roll`,
  })), [
    { key: "material", label: "MATERIAL", width: 80 },
    { key: "unit", label: "UNIT", width: 43 },
    { key: "cost", label: "REFERENCE UNIT COST", width: WIDTH - 123, align: "right" },
  ], 48, { rowHeight: 5.5, fontSize: 6.8 });

  sectionTitle(pdf, "3.2 Fabric and Plastic Movements — Separate Subtotals", 84);
  const materialRows = (report.fabric.rows || []).map((row) => ({
    material: row.name,
    received: rolls(row.received_rolls),
    available: rolls(row.available_rolls),
    received_value: money(row.received_value),
    available_value: money(row.available_value),
    bold: row.name === "Total Fabric",
  }));
  if (report.plastic) {
    materialRows.push({
      material: "Plastic",
      received: rolls(report.plastic.received_rolls),
      available: rolls(report.plastic.available_rolls),
      received_value: money(report.plastic.received_value),
      available_value: money(report.plastic.available_value),
    });
    const totalFabric = (report.fabric.rows || []).find((row) => row.name === "Total Fabric") || {};
    const sumIfComplete = (first, second) => (
      first == null || second == null ? null : Number(first) + Number(second)
    );
    materialRows.push({
      material: "TOTAL RAW MATERIALS",
      received: rolls(sumIfComplete(totalFabric.received_rolls, report.plastic.received_rolls)),
      available: rolls(sumIfComplete(totalFabric.available_rolls, report.plastic.available_rolls)),
      received_value: money(sumIfComplete(totalFabric.received_value, report.plastic.received_value)),
      available_value: money(sumIfComplete(totalFabric.available_value, report.plastic.available_value)),
      bold: true,
    });
  }
  drawTable(pdf, materialRows, [
    { key: "material", label: "MATERIAL", width: 35 },
    { key: "received", label: "RECEIVED", width: 35, align: "right" },
    { key: "available", label: "AVAILABLE", width: 35, align: "right" },
    { key: "received_value", label: "RECEIVED VALUE", width: 41, align: "right" },
    { key: "available_value", label: "AVAILABLE VALUE", width: WIDTH - 146, align: "right" },
  ], 88, { rowHeight: 5.8, fontSize: 6.2 });

  sectionTitle(pdf, "4. CHEMICAL CALCULATION", 137);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.4);
  pdf.setTextColor(...COLORS.text);
  pdf.text("Received and available quantities are valued using the fixed reference cost basis.", MARGIN + 1, 142);
  sectionTitle(pdf, "4.1 Chemicals Received", 150);
  const chemicalBasis = report.reference_unit_costs.unit_basis?.chemicals_per_kg || "kg";
  drawTable(pdf, (report.chemicals.received || []).map((row) => ({
    chemical: row.name,
    quantity: row.quantity_kg == null ? "Unavailable" : `${quantity(row.quantity_kg)} Kg`,
    unit_cost: row.unit_cost == null ? "—" : `${money(row.unit_cost)} / ${chemicalBasis}`,
    value: money(row.value),
    bold: row.name === "Total Chemicals Received",
  })), [
    { key: "chemical", label: "CHEMICAL", width: 41 },
    { key: "quantity", label: "RECEIVED", width: 43, align: "right" },
    { key: "unit_cost", label: "REFERENCE COST", width: 50, align: "right" },
    { key: "value", label: "VALUE", width: WIDTH - 134, align: "right" },
  ], 154, { rowHeight: 5.7, fontSize: 6.3 });

  sectionTitle(pdf, "4.2 Available Chemical & Glue Stock", 211);
  drawTable(pdf, (report.chemicals.available || []).map((row) => ({
    chemical: row.name,
    quantity: row.quantity_kg == null ? "Unavailable" : `${quantity(row.quantity_kg)} Kg`,
    unit_cost: row.unit_cost == null ? "—" : `${money(row.unit_cost)} / ${chemicalBasis}`,
    value: money(row.value),
    bold: row.name === "Total Available Chemical & Glue",
  })), [
    { key: "chemical", label: "CHEMICAL", width: 41 },
    { key: "quantity", label: "AVAILABLE", width: 43, align: "right" },
    { key: "unit_cost", label: "REFERENCE COST", width: 50, align: "right" },
    { key: "value", label: "VALUE", width: WIDTH - 134, align: "right" },
  ], 215, { rowHeight: 5.7, fontSize: 6.1 });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6);
  pdf.setTextColor(...COLORS.muted);
  const glueNote = (report.chemicals.available || []).find((row) => row.name === "GLUE")?.unit_cost_note;
  pdf.text(
    glueNote || `GLUE reference basis: ${chemicalBasis}; 25 kg = ${money((report.reference_unit_costs.chemicals_per_kg || {}).GLUE * 25)}.`,
    MARGIN, 267,
  );
}

function signedMoney(value, sign = "") {
  if (value == null) return "Unavailable";
  return `${sign}${money(value)}`;
}

function drawAuditDetails(pdf, report, { startY = 154, availableHeight = 55 } = {}) {
  const items = [
    ...(report.audit.warnings || []).map((text) => ({ prefix: "WARNING", text, color: COLORS.warning })),
    ...(report.notes || []).map((text) => ({ prefix: "NOTE", text, color: COLORS.muted })),
  ];
  if (!items.length) return startY;

  const columnWidth = (WIDTH - 8) / 2;
  let selectedLayout = null;
  let selectedFontSize = 6;

  for (const fontSize of [6, 5.7, 5.4, 5.1, 4.8, 4.5, 4.2, 3.9, 3.6, 3.3]) {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(fontSize);
    const lineHeight = fontSize * 0.3528 * 1.15;
    const columns = [[], []];
    const heights = [0, 0];
    items.forEach((item) => {
      const columnIndex = heights[0] <= heights[1] ? 0 : 1;
      const lines = pdf.splitTextToSize(`${item.prefix}: ${item.text}`, columnWidth - 3);
      columns[columnIndex].push({ ...item, lines });
      heights[columnIndex] += lines.length * lineHeight + 1;
    });
    if (Math.max(...heights) <= availableHeight) {
      selectedLayout = columns;
      selectedFontSize = fontSize;
      break;
    }
    selectedLayout = columns;
    selectedFontSize = fontSize;
  }

  const lineHeight = selectedFontSize * 0.3528 * 1.15;
  selectedLayout.forEach((column, columnIndex) => {
    let y = startY;
    const x = MARGIN + columnIndex * (columnWidth + 8);
    column.forEach((item) => {
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(selectedFontSize);
      pdf.setTextColor(...item.color);
      pdf.text(item.lines, x + 1, y);
      y += item.lines.length * lineHeight + 1;
    });
  });
  return Math.max(...selectedLayout.map((column) => (
    startY + column.reduce((height, item) => height + item.lines.length * lineHeight + 1, 0)
  )));
}

function drawPageThree(pdf, report) {
  pdf.addPage("a4", "portrait");
  drawHeader(pdf, report, 3);
  sectionTitle(pdf, "5. PROFIT CALCULATION (TWO COMPARISON METHODS)", 35);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7);
  pdf.setTextColor(...COLORS.text);
  pdf.text(pdf.splitTextToSize(
    "Profit 1 compares invoiced sales with GRV cost and operating expenses. Profit 1B substitutes collected payments. Profit 2 and Profit 2B add Stock Ready to Sell, Remaining Chemical and Company Inventory to the corresponding base result.",
    WIDTH - 2,
  ), MARGIN + 1, 43);
  const rows = [
    { label: "A. Sending Invoice Value (Sold)", amount: money(report.kpis.invoiced), bold: true },
    { label: "B. Payments Received (Collected)", amount: money(report.kpis.payments_received), bold: true },
    { label: "C. Cost of Goods Received (GRV)", amount: signedMoney(report.kpis.grv_value, "- ") },
    { label: "D. Total Expenses", amount: signedMoney(report.expenses.total, "- ") },
    { label: "PROFIT 1 On Invoiced Sales", amount: money(report.profit.invoiced), bold: true, color: COLORS.navy },
    { label: "PROFIT 1B - On Collected Payments", amount: money(report.profit.collected), bold: true, color: COLORS.navy },
    { label: "E. Stock Ready to Sell", amount: signedMoney(report.kpis.stock_ready_to_sell, "+ ") },
    { label: "F. Remaining Chemical", amount: signedMoney(report.kpis.remaining_chemical, "+ ") },
    { label: "G. Company Inventory (Remaining Material)", amount: signedMoney(report.kpis.company_inventory ?? report.kpis.remaining_material, "+ ") },
    { label: "PROFIT 2 Comprehensive Method (Invoiced)", amount: money(report.profit.comprehensive_invoiced), bold: true, color: COLORS.green },
    { label: "PROFIT 2B - Comprehensive Method (Collected)", amount: money(report.profit.comprehensive_collected), bold: true, color: COLORS.green },
  ];
  drawTable(pdf, rows.map((row) => ({ ...row, value: row.amount })), [
    { key: "label", label: "CALCULATION", width: WIDTH * 0.68 },
    { key: "value", label: "AMOUNT", width: WIDTH * 0.32, align: "right" },
  ], 53, { rowHeight: 5.2, fontSize: 6 });

  const ownerFormula = report.owner_profit_formula
    || calculateOwnerProfitFormula(report, report.owner_profit_setting?.owner_profit_formula_id);
  const ownerProfit = ownerFormula.value ?? report.profit.owner_profit;
  const ownerComponents = [
    ...ownerFormula.components.map((component) => [
      `${component.sign} ${component.label}`,
      component.value,
    ]),
    ["OWNER PROFIT", ownerProfit],
  ];
  sectionTitle(pdf, `OWNER PROFIT — ${ownerFormula.name} (${ownerFormula.id})`, 115);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(5.8);
  pdf.setTextColor(...COLORS.text);
  pdf.text(pdf.splitTextToSize(ownerFormula.expression, WIDTH - 2), MARGIN + 1, 120);
  const ownerBottom = drawTable(pdf, ownerComponents.map(([label, amount], index) => ({
    label,
    value: money(amount),
    bold: index === ownerComponents.length - 1,
    color: index === ownerComponents.length - 1 ? COLORS.green : COLORS.text,
  })), [
    { key: "label", label: "OWNER PROFIT BREAKDOWN", width: WIDTH * 0.68 },
    { key: "value", label: "AMOUNT", width: WIDTH * 0.32, align: "right" },
  ], 124, { rowHeight: 3.7, fontSize: 5.7 });

  const auditTitleY = ownerBottom + 5;
  sectionTitle(pdf, "Audit and source notes", auditTitleY);
  const auditWarnings = report.audit.warnings || [];
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(7.2);
  pdf.setTextColor(...(auditWarnings.length ? COLORS.warning : COLORS.green));
  pdf.text(
    auditWarnings.length
      ? `Audit status: ${auditWarnings.length} warning(s) — export is not blocked.`
      : "Audit status: formulas reconcile.",
    MARGIN, auditTitleY + 7,
  );
  const auditBottom = drawAuditDetails(pdf, report, {
    startY: auditTitleY + 11,
    availableHeight: 38,
  });
  const arithmeticTitleY = Math.max(222, auditBottom + 4);
  const panelY = arithmeticTitleY + 4;
  const panelHeight = 274 - panelY;
  sectionTitle(pdf, "Final arithmetic check", arithmeticTitleY);
  pdf.setFillColor(...COLORS.pale);
  pdf.setDrawColor(...COLORS.border);
  pdf.roundedRect(MARGIN, panelY, WIDTH, panelHeight, 1.5, 1.5, "FD");
  const arithmeticLine = (label, inputs, operator, result) => (
    inputs.some((value) => value == null) || result == null
      ? `${label}: Not calculated; one or more required values are unavailable.`
      : `${label}: ${inputs.map(money).join(` ${operator} `)} = ${money(result)}`
  );
  const ownerTerms = ownerFormula.components.map((component, index) => (
    `${index === 0 ? "" : `${component.sign} `}${component.value == null
      ? "Unavailable"
      : money(Math.abs(Number(component.value)))}`
  ));
  const ownerEquation = ownerFormula.components.some((component) => component.value == null)
    || ownerProfit == null
    ? "Not calculated; one or more required values are unavailable."
    : `${ownerTerms.join(" ")} = ${money(ownerProfit)}`;
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(5.2);
  pdf.setTextColor(...COLORS.text);
  const ownerCheckStartY = panelY + 4;
  const formulaLines = pdf.splitTextToSize(
    `OWNER PROFIT [${ownerFormula.id} — ${ownerFormula.name}]: ${ownerFormula.expression}`,
    WIDTH - 7,
  );
  pdf.text(formulaLines, MARGIN + 3, ownerCheckStartY);
  const ownerEquationY = ownerCheckStartY + formulaLines.length * 2.2 + 1;
  const equationLines = pdf.splitTextToSize(
    `OWNER PROFIT calculation: ${ownerEquation}`,
    WIDTH - 7,
  );
  pdf.text(equationLines, MARGIN + 3, ownerEquationY);
  const checks = [
    arithmeticLine("Profit 1", [
      report.kpis.invoiced, report.kpis.grv_value, report.expenses.total,
    ], "-", report.profit.invoiced),
    arithmeticLine("Profit 1B", [
      report.kpis.payments_received, report.kpis.grv_value, report.expenses.total,
    ], "-", report.profit.collected),
    arithmeticLine("Profit 2", [
      report.kpis.invoiced,
      report.kpis.remaining_chemical,
      report.kpis.company_inventory ?? report.kpis.remaining_material,
      report.kpis.stock_ready_to_sell,
    ], "+", report.profit.comprehensive_invoiced),
    arithmeticLine("Profit 2B", [
      report.profit.collected,
      report.kpis.stock_ready_to_sell,
      report.kpis.remaining_chemical,
      report.kpis.company_inventory ?? report.kpis.remaining_material,
    ], "+", report.profit.comprehensive_collected),
  ];
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(5.8);
  pdf.setTextColor(...COLORS.text);
  const firstCheckY = ownerEquationY + equationLines.length * 2.2 + 2;
  const checkGap = Math.max(3, (panelY + panelHeight - firstCheckY - 2) / checks.length);
  checks.forEach((line, index) => {
    pdf.text(pdf.splitTextToSize(line, WIDTH - 7), MARGIN + 3, firstCheckY + index * checkGap);
  });
}

export async function createPerformanceReportPdf(report) {
  if (
    !report?.period?.start
    || !report?.period?.end
    || !report?.kpis
    || !report?.fabric?.rows
    || !report?.chemicals?.received
    || !report?.chemicals?.available
    || !report?.profit
  ) {
    throw new Error("Performance Report data is incomplete.");
  }
  const activeOwnerFormula = report.owner_profit_formula
    || calculateOwnerProfitFormula(report, report.owner_profit_setting?.owner_profit_formula_id);
  const normalizedReport = {
    ...report,
    owner_profit_formula: activeOwnerFormula,
    profit: { ...report.profit, owner_profit: activeOwnerFormula.value },
  };
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  drawPageOne(pdf, normalizedReport);
  drawPageTwo(pdf, normalizedReport);
  drawPageThree(pdf, normalizedReport);
  if (pdf.getNumberOfPages() !== 3) {
    throw new Error("Performance Report PDF must contain exactly three pages.");
  }
  return pdf;
}

export async function downloadPerformanceReportPdf(report) {
  const pdf = await createPerformanceReportPdf(report);
  pdf.save(`performance-report-stock-inventory-profit-${report.period.end}.pdf`);
}
