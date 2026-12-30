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
  const formatted = Math.abs(amount).toLocaleString("it-IT", {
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
  pdf.text(`Period: ${report.period.start} to ${report.period.end}`, MARGIN, 23);
  pdf.text(`Generated: ${new Date().toLocaleString("en-ZA")}`, width - MARGIN, 23, { align: "right" });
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
  pdf.setFontSize(fontSize);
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
  rows.forEach((row, index) => {
    x = MARGIN;
    const fill = index % 2 === 0 ? COLORS.white : COLORS.pale;
    columns.forEach((column) => {
      pdf.setFillColor(...fill);
      pdf.setDrawColor(...COLORS.border);
      pdf.rect(x, currentY, column.width, rowHeight, "FD");
      pdf.setFont("helvetica", row.bold ? "bold" : "normal");
      pdf.setFontSize(fontSize);
      pdf.setTextColor(...(row.color || COLORS.text));
      const value = String(row[column.key] ?? "");
      const availableWidth = column.width - 3.2;
      const lines = pdf.splitTextToSize(value, availableWidth);
      pdf.text(lines.slice(0, 2), column.align === "right" ? x + column.width - 1.6 : x + 1.6,
        currentY + (lines.length > 1 ? 2.8 : 4.1), {
          align: column.align === "right" ? "right" : "left",
        });
      x += column.width;
    });
    currentY += rowHeight;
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
    ["REMAINING MATERIAL", report.kpis.remaining_material, ""],
    ["COMPANY CAPITAL", report.kpis.company_capital, ""],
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
  return y + cardHeight * 2 + gap + 3;
}

function drawPageOne(pdf, report) {
  drawHeader(pdf, report, 1);
  const collectedPercent = collectionPercent(report);
  let y = drawKpis(pdf, report, 32);
  sectionTitle(pdf, "1. KEY VALUES SUMMARY (PERFORMANCE OVERVIEW)", y);
  y = drawTable(pdf, [
    { key: "label", value: money(report.kpis.invoiced), note: "Total invoiced during selected period" },
    { key: "label", value: money(report.kpis.payments_received), note: `Collected (${collectedPercent || "percentage unavailable"} of invoiced value)` },
    { key: "label", value: money(report.kpis.customer_outstanding), note: `Outstanding as at ${report.period.end}` },
    { key: "label", value: money(report.kpis.grv_value), note: "Accepted GRV value during selected period" },
    { key: "label", value: money(report.kpis.stock_ready_to_sell), note: `Current Zone 2 stock at confirmed selling prices; ${report.kpis.stock_ready_pcs == null ? "piece count unavailable" : `${quantity(report.kpis.stock_ready_pcs, 0)} Pcs ready`}` },
    { key: "label", value: money(report.kpis.remaining_chemical), note: "Available chemical and glue stock at fixed reference costs" },
    { key: "label", value: money(report.kpis.remaining_material), note: "Remaining chemical and glue plus available fabric and plastic" },
    { key: "label", value: money(report.kpis.company_capital), note: "Stock + Remaining Chemical + Remaining Material" },
  ].map((row, index) => ({
    ...row,
    label: [
      "SENDING INVOICE", "PAYMENTS RECEIVED", "CUSTOMER OUTSTANDING", "GRV VALUE",
      "STOCK READY TO SELL", "REMAINING CHEMICAL", "REMAINING MATERIAL", "COMPANY CAPITAL",
    ][index],
  })), [
    { key: "label", label: "KEY VALUE", width: 43 },
    { key: "value", label: "VALUE", width: 38, align: "right" },
    { key: "note", label: "SOURCE / NOTE", width: WIDTH - 81 },
  ], y + 4, { rowHeight: 5.6, fontSize: 6.6 });

  y += 7.2 + 5.6 * 8 + 5;
  sectionTitle(pdf, "2. OPERATING EXPENSES", y);
  const expenses = report.expenses.rows || [];
  drawTable(pdf, expenses.map((row) => ({
    label: row.name,
    value: money(row.amount),
  })).concat([{
    label: "Total Expenses",
    value: money(report.expenses.total),
    bold: true,
    color: COLORS.navy,
  }]), [
    { key: "label", label: "EXPENSE CATEGORY", width: WIDTH * 0.62 },
    { key: "value", label: "AMOUNT", width: WIDTH * 0.38, align: "right" },
  ], y + 4, { rowHeight: 5.8, fontSize: 7 });

  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.5);
  pdf.setTextColor(...COLORS.muted);
  pdf.text("Revision: Home Expenses uses corrected R 37.087,00; crossed-out R 31.487,00 is excluded.", MARGIN, 222);
  pdf.text("Figures are generated from the selected ERP period; stock and inventory balances are current at generation time.", MARGIN, 227);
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

  sectionTitle(pdf, "3.2 Fabric Roll Movements (Received vs. Available) and Value", 80);
  const materialRows = (report.fabric.rows || []).map((row) => ({
    material: row.name,
    received: row.received_rolls == null ? "Unavailable" : `${quantity(row.received_rolls, 2)} Rolls`,
    available: row.available_rolls == null ? "Unavailable" : `${quantity(row.available_rolls, 2)} Rolls`,
    received_value: money(row.received_value),
    available_value: money(row.available_value),
    bold: row.name === "Total Fabric",
  }));
  if (report.plastic) {
    materialRows.push({
      material: "Plastic",
      received: report.plastic.received_rolls == null
        ? "Unavailable" : `${quantity(report.plastic.received_rolls, 2)} Rolls`,
      available: report.plastic.available_rolls == null
        ? "Unavailable" : `${quantity(report.plastic.available_rolls, 2)} Rolls`,
      received_value: money(report.plastic.received_value),
      available_value: money(report.plastic.available_value),
    });
  }
  drawTable(pdf, materialRows, [
    { key: "material", label: "MATERIAL", width: 35 },
    { key: "received", label: "RECEIVED", width: 35, align: "right" },
    { key: "available", label: "AVAILABLE", width: 35, align: "right" },
    { key: "received_value", label: "RECEIVED VALUE", width: 41, align: "right" },
    { key: "available_value", label: "AVAILABLE VALUE", width: WIDTH - 146, align: "right" },
  ], 84, { rowHeight: 5.8, fontSize: 6.2 });

  sectionTitle(pdf, "4. CHEMICAL CALCULATION", 125);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.4);
  pdf.setTextColor(...COLORS.text);
  pdf.text("Tot Kg x each chemical? Received kilograms and available balances are valued at fixed reference unit costs.", MARGIN + 1, 130);
  sectionTitle(pdf, "4.1 Chemicals Received", 138);
  drawTable(pdf, (report.chemicals.received || []).map((row) => ({
    chemical: row.name,
    quantity: row.quantity_kg == null ? "Unavailable" : `${quantity(row.quantity_kg)} Kg`,
    unit_cost: row.unit_cost == null ? "—" : `${money(row.unit_cost)} / Kg`,
    value: money(row.value),
    bold: row.name === "Total Chemicals Received",
  })), [
    { key: "chemical", label: "CHEMICAL", width: 41 },
    { key: "quantity", label: "RECEIVED", width: 43, align: "right" },
    { key: "unit_cost", label: "REFERENCE COST", width: 50, align: "right" },
    { key: "value", label: "VALUE", width: WIDTH - 134, align: "right" },
  ], 142, { rowHeight: 5.7, fontSize: 6.3 });

  sectionTitle(pdf, "4.2 Available Chemical & Glue Stock", 199);
  drawTable(pdf, (report.chemicals.available || []).map((row) => ({
    chemical: row.name,
    quantity: row.quantity_kg == null ? "Unavailable" : `${quantity(row.quantity_kg)} Kg`,
    unit_cost: row.unit_cost == null ? "—" : `${money(row.unit_cost)} / Kg`,
    value: money(row.value),
    bold: row.name === "Total Available Chemical & Glue",
  })), [
    { key: "chemical", label: "CHEMICAL", width: 41 },
    { key: "quantity", label: "AVAILABLE", width: 43, align: "right" },
    { key: "unit_cost", label: "REFERENCE COST", width: 50, align: "right" },
    { key: "value", label: "VALUE", width: WIDTH - 134, align: "right" },
  ], 203, { rowHeight: 5.7, fontSize: 6.1 });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6);
  pdf.setTextColor(...COLORS.muted);
  pdf.text("Glue basis: R 40,00/kg = R 1.000,00 per 25 kg unit; this resolves conflicting source wording.", MARGIN, 257);
}

function signedMoney(value, sign = "") {
  if (value == null) return "Unavailable";
  return `${sign}${money(value)}`;
}

function drawPageThree(pdf, report) {
  pdf.addPage("a4", "portrait");
  drawHeader(pdf, report, 3);
  sectionTitle(pdf, "5. PROFIT CALCULATION (TWO COMPARISON METHODS)", 35);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7);
  pdf.setTextColor(...COLORS.text);
  pdf.text(pdf.splitTextToSize(
    "Profit 1 compares invoiced sales with GRV cost and operating expenses. Profit 1B substitutes collected payments. Profit 2 and Profit 2B add Stock Ready to Sell and Total Remaining Material to the corresponding base result.",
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
    { label: "F. Total Remaining Material", amount: signedMoney(report.kpis.remaining_material, "+ ") },
    { label: "PROFIT 2 Comprehensive Method (Invoiced)", amount: money(report.profit.comprehensive_invoiced), bold: true, color: COLORS.green },
    { label: "PROFIT 2B - Comprehensive Method (Collected)", amount: money(report.profit.comprehensive_collected), bold: true, color: COLORS.green },
  ];
  drawTable(pdf, rows.map((row) => ({ ...row, value: row.amount })), [
    { key: "label", label: "CALCULATION", width: WIDTH * 0.68 },
    { key: "value", label: "AMOUNT", width: WIDTH * 0.32, align: "right" },
  ], 57, { rowHeight: 7, fontSize: 7 });

  sectionTitle(pdf, "Audit and source notes", 143);
  const auditWarnings = report.audit.warnings || [];
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(7.2);
  pdf.setTextColor(...(auditWarnings.length ? COLORS.warning : COLORS.green));
  pdf.text(
    auditWarnings.length
      ? `Audit status: ${auditWarnings.length} warning(s) — export is not blocked.`
      : "Audit status: formulas reconcile.",
    MARGIN, 150,
  );
  const allNotes = [...(report.notes || []), ...auditWarnings];
  const noteLines = allNotes.slice(0, 5);
  if (allNotes.length > noteLines.length) {
    noteLines.push(`${allNotes.length - noteLines.length} additional notes or warnings are shown in the ERP interface.`);
  }
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.3);
  pdf.setTextColor(...COLORS.muted);
  noteLines.forEach((note, index) => {
    pdf.text(pdf.splitTextToSize(`- ${note}`, WIDTH - 4), MARGIN + 1, 157 + index * 6.5);
  });
  pdf.setFontSize(6.5);
  pdf.setTextColor(...COLORS.text);
  pdf.text(
    pdf.splitTextToSize(report.explanations.capital, WIDTH - 2),
    MARGIN + 1, 199,
  );
  sectionTitle(pdf, "Final arithmetic check", 221);
  pdf.setFillColor(...COLORS.pale);
  pdf.setDrawColor(...COLORS.border);
  pdf.roundedRect(MARGIN, 225, WIDTH, 49, 1.5, 1.5, "FD");
  const checks = [
    `(1) ${money(report.kpis.invoiced)} - ${money(report.kpis.grv_value)} - ${money(report.expenses.total)} = ${money(report.profit.invoiced)}`,
    `(2) ${money(report.kpis.payments_received)} - ${money(report.kpis.grv_value)} - ${money(report.expenses.total)} = ${money(report.profit.collected)}`,
    `(3) Profit 2 = Profit 1 + ${money(report.kpis.stock_ready_to_sell)} + ${money(report.kpis.remaining_material)} = ${money(report.profit.comprehensive_invoiced)}`,
    `(3) Profit 2B = Profit 1B + ${money(report.kpis.stock_ready_to_sell)} + ${money(report.kpis.remaining_material)} = ${money(report.profit.comprehensive_collected)}`,
  ];
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.7);
  pdf.setTextColor(...COLORS.text);
  checks.forEach((line, index) => {
    pdf.text(pdf.splitTextToSize(line, WIDTH - 7), MARGIN + 3, 233 + index * 10);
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
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  drawPageOne(pdf, report);
  drawPageTwo(pdf, report);
  drawPageThree(pdf, report);
  if (pdf.getNumberOfPages() !== 3) {
    throw new Error("Performance Report PDF must contain exactly three pages.");
  }
  return pdf;
}

export async function downloadPerformanceReportPdf(report) {
  const pdf = await createPerformanceReportPdf(report);
  pdf.save(`performance-report-stock-inventory-profit-${report.period.end}.pdf`);
}
