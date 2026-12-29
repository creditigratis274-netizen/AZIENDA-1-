const COLORS = {
  navy: [30, 48, 69],
  text: [44, 53, 61],
  muted: [99, 108, 116],
  grid: [193, 201, 207],
  paleBlue: [229, 235, 239],
  paleGreen: [224, 239, 230],
  paleGold: [244, 235, 207],
  paleRed: [242, 229, 229],
  white: [255, 255, 255],
};

const formatMoney = (value) => value == null
  ? "Unavailable"
  : `R ${Number(value).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatNumber = (value, unit = "") => value == null
  ? "Unavailable"
  : `${Number(value).toLocaleString("en-ZA", { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ""}`;

function drawHeader(pdf, report, page) {
  const width = pdf.internal.pageSize.getWidth();
  pdf.setDrawColor(...COLORS.navy);
  pdf.setLineWidth(0.7);
  pdf.line(15, 20, 195, 20);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(14);
  pdf.setTextColor(...COLORS.navy);
  pdf.text("SUPERIQFOAM", 18, 14);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(7);
  pdf.text("Performance Report, Stock Inventory and Profit Calculation", 18, 18);
  pdf.setFontSize(6.5);
  pdf.text("Currency: South African Rand (R)", width - 18, 12, { align: "right" });
  pdf.text("Status: Accounting & Operational Review", width - 18, 17, { align: "right" });
  pdf.setDrawColor(...COLORS.grid);
  pdf.line(15, 282, 195, 282);
  pdf.setFontSize(6);
  pdf.setTextColor(...COLORS.muted);
  pdf.text("SUPERIQFOAM — Performance Report & Profit Calculation", 17, 288);
  pdf.text(`Page ${page} of 3`, 193, 288, { align: "right" });
  pdf.setFontSize(5.5);
  pdf.text(`Period: ${report.start} — ${report.end} · Generated ${report.generatedAt || ""}`, 17, 294);
}

function drawSection(pdf, title, y) {
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(9);
  pdf.setTextColor(...COLORS.navy);
  pdf.text(title, 18, y);
  pdf.setDrawColor(...COLORS.grid);
  pdf.setLineWidth(0.25);
  pdf.line(18, y + 2, 192, y + 2);
  return y + 6;
}

function drawTable(pdf, { x = 18, y, width = 174, headers, rows, ratios, rowHeight = 7, totalRowIndex = -1 }) {
  const headerHeight = 8;
  const colWidths = ratios.map((ratio) => ratio * width);
  pdf.setFillColor(...COLORS.navy);
  pdf.rect(x, y, width, headerHeight, "F");
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.1);
  pdf.setTextColor(...COLORS.white);
  let colX = x;
  headers.forEach((header, index) => {
    pdf.text(String(header), colX + 2, y + 5.3, { maxWidth: colWidths[index] - 4 });
    colX += colWidths[index];
  });
  y += headerHeight;
  rows.forEach((row, rowIndex) => {
    const cells = Array.isArray(row) ? row : row.cells;
    const isTotal = rowIndex === totalRowIndex || Boolean(row.isTotal);
    if (isTotal || rowIndex % 2 === 1) {
      pdf.setFillColor(...(isTotal ? COLORS.paleGreen : COLORS.paleBlue));
      pdf.rect(x, y, width, rowHeight, "F");
    }
    pdf.setDrawColor(...COLORS.grid);
    pdf.setLineWidth(0.2);
    pdf.line(x, y + rowHeight, x + width, y + rowHeight);
    colX = x;
    cells.forEach((cell, index) => {
      pdf.setFont("helvetica", isTotal ? "bold" : "normal");
      pdf.setFontSize(5.8);
      pdf.setTextColor(...COLORS.text);
      const text = String(cell ?? "—");
      const align = index === cells.length - 1 ? "right" : "left";
      const cellWidth = colWidths[index];
      const lines = pdf.splitTextToSize(text, cellWidth - 4);
      pdf.text(lines.slice(0, 2), align === "right" ? colX + cellWidth - 2 : colX + 2, y + 3.1, {
        align,
        lineHeightFactor: 0.9,
      });
      colX += cellWidth;
    });
    y += rowHeight;
  });
  return y;
}

function drawMetricCards(pdf, report, y) {
  const metrics = [
    ["SENDING INVOICE", report.summary.invoices],
    ["PAYMENTS RECEIVED", report.summary.payments],
    ["CUSTOMER OUTSTANDING", report.summary.outstanding],
    ["GRV VALUE", report.summary.grv],
    ["STOCK VALUE (READY TO SELL)", report.summary.finishedStockValue],
    ["REMAINING CHEMICAL", report.summary.chemicalValue],
    ["REMAINING MATERIAL", report.summary.remainingMaterialValue],
    ["COMPANY CAPITAL", report.summary.companyCapital],
  ];
  const gap = 1.4;
  const width = (174 - gap * (metrics.length - 1)) / metrics.length;
  metrics.forEach(([label, value], index) => {
    const x = 18 + index * (width + gap);
    pdf.setFillColor(...(index === 7 ? COLORS.paleGold : index === 5 || index === 6 ? COLORS.paleGreen : COLORS.paleBlue));
    pdf.rect(x, y, width, 18, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(4.5);
    pdf.setTextColor(...COLORS.navy);
    pdf.text(pdf.splitTextToSize(label, width - 2), x + width / 2, y + 4, { align: "center" });
    pdf.setFontSize(5.2);
    pdf.text(pdf.splitTextToSize(formatMoney(value), width - 2), x + width / 2, y + 12, { align: "center" });
  });
  return y + 22;
}

function pageOne(pdf, report) {
  drawHeader(pdf, report, 1);
  let y = drawMetricCards(pdf, report, 29);
  y = drawSection(pdf, "1. KEY VALUES SUMMARY (PERFORMANCE OVERVIEW)", y);
  const financialRows = [
    ["Sending Invoice", "Total sales invoices issued", formatMoney(report.summary.invoices)],
    ["Payments Received", "Payments actually collected", formatMoney(report.summary.payments)],
    ["Customer Outstanding Balance", "Outstanding customer balance due at report date", formatMoney(report.summary.outstanding)],
    ["GRV Value", "Goods Received Voucher (accepted goods / supplies received)", formatMoney(report.summary.grv)],
    ["Stock Value (Ready to Sell)", `Confirmed Zone 2 selling-price value · ${formatNumber(report.summary.finishedStockPieces, "Pcs")}`, formatMoney(report.summary.finishedStockValue)],
    ["Remaining Chemical Value (Available)", "Available chemicals and glue valued at verified unit costs", formatMoney(report.summary.chemicalValue)],
    ["Total Remaining Material Value", "Remaining chemical, glue and available fabric / plastic", formatMoney(report.summary.remainingMaterialValue)],
    ["Company Capital", "Stock Value + Remaining Chemical + Remaining Material", formatMoney(report.summary.companyCapital)],
  ];
  y = drawTable(pdf, {
    y,
    headers: ["Summary Item", "Details / Source Note", "Value (R)"],
    rows: financialRows,
    ratios: [0.29, 0.48, 0.23],
    rowHeight: 8,
  });
  y = drawSection(pdf, "2. OPERATING EXPENSES", y + 5);
  const expenseRows = report.expenseRows.map((row) => [row.label, row.label, formatMoney(row.amount)]);
  expenseRows.push({
    isTotal: true,
    cells: [
      `Total Expenses (${report.expenseRows.map((row) => Math.round(row.amount)).join(" + ")})`,
      "Business / fleet expenses + wages",
      formatMoney(report.summary.operatingTotal),
    ],
  });
  y = drawTable(pdf, {
    y,
    headers: ["Expense Item", "Transcription Notes", "Amount (R)"],
    rows: expenseRows,
    ratios: [0.29, 0.48, 0.23],
    rowHeight: 7,
    totalRowIndex: expenseRows.length - 1,
  });
}

function pageTwo(pdf, report) {
  drawHeader(pdf, report, 2);
  let y = drawSection(pdf, "3. RAW MATERIALS — FABRIC AND PLASTIC", 30);
  y = drawSection(pdf, "3.1 Reference Unit Costs per Roll", y);
  const materialRows = report.materialRows.length
    ? report.materialRows.map((row) => [
      row.name,
      `1 ${row.unit || "unit"}`,
      row.unitCost == null ? "Unavailable — no matching confirmed GRV cost" : `${formatMoney(row.unitCost)} / ${row.unit} (most-used in ${row.unitCostGrvCount} GRVs)`,
    ])
    : [["No recorded fabric or plastic items", "—", "Unavailable"]];
  y = drawTable(pdf, {
    y,
    headers: ["Material", "Reference Quantity", "Unit Cost"],
    rows: materialRows,
    ratios: [0.48, 0.25, 0.27],
    rowHeight: 7,
  });
  y = drawSection(pdf, "3.2 Fabric Roll Movements (Received vs. Available) and Value", y + 7);
  y = drawTable(pdf, {
    y,
    headers: ["Fabric Type", "Received", "Available", "Received Value", "Available Value"],
    rows: report.materialRows.length
      ? report.materialRows.map((row) => [
        row.name,
        formatNumber(row.received, row.unit),
        formatNumber(row.available, row.unit),
        formatMoney(row.receivedValue),
        formatMoney(row.availableValue),
      ])
      : [["No recorded material movements", "—", "—", "Unavailable", "Unavailable"]],
    ratios: [0.3, 0.14, 0.14, 0.21, 0.21],
    rowHeight: 7,
  });
  y = drawSection(pdf, "4. CHEMICAL CALCULATION", y + 7);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6);
  pdf.setTextColor(...COLORS.text);
  pdf.text("Available quantities use dated GRVs and production formulas; unit costs use the most frequent confirmed GRV price.", 18, y);
  y = drawSection(pdf, "4.1 Chemicals Received", y + 7);
  y = drawTable(pdf, {
    y,
    headers: ["Chemical", "Packaging (Q.ty)", "Total Kg", "Unit Cost (/Kg)", "Total Cost (R)"],
    rows: report.chemicalGrvRows.length
      ? report.chemicalGrvRows.map((row) => [
        row.chemical,
        row.packaging || formatNumber(row.acceptedQuantity),
        formatNumber(row.totalKg, "Kg"),
        row.unitCost == null ? "Unavailable" : `${formatMoney(row.unitCost)} / Kg · ${row.unitCostSource}`,
        formatMoney(row.totalCost),
      ])
      : [["No confirmed chemical GRVs", "—", "—", "Unavailable", "Unavailable"]],
    ratios: [0.2, 0.22, 0.18, 0.2, 0.2],
    rowHeight: 6.5,
  });
  y = drawSection(pdf, "4.2 Available Chemical & Glue Stock", y + 5);
  drawTable(pdf, {
    y,
    headers: ["Substance", "Available (Kg)", "Reference Unit Cost", "Estimated Value (R)"],
    rows: report.chemicalRows.length
      ? report.chemicalRows.map((row) => [
        row.substance,
        formatNumber(row.availableKg, "Kg"),
        row.unitCost == null ? "Unavailable" : `${formatMoney(row.unitCost)} / Kg (most-used in ${row.unitCostGrvCount} GRVs)`,
        formatMoney(row.estimatedValue),
      ])
      : [["No verified chemical balance", "Unavailable", "Unavailable", "Unavailable"]],
    ratios: [0.27, 0.2, 0.29, 0.24],
    rowHeight: 6.5,
  });
}

function pageThree(pdf, report) {
  drawHeader(pdf, report, 3);
  let y = drawSection(pdf, "5. PROFIT CALCULATION (TWO COMPARISON METHODS)", 30);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.3);
  pdf.setTextColor(...COLORS.text);
  const explanation = "Both profit calculations are presented below: Profit 1 (Sales vs. GRV and Operating Expenses) and Profit 2 (Comprehensive Method with Stock Value and Remaining Material).";
  pdf.text(pdf.splitTextToSize(explanation, 174), 18, y);
  y += 12;
  const components = [
    ["A. Sending Invoice Value (Sold)", "Sending invoice", formatMoney(report.summary.invoices)],
    ["B. Payments Received (Collected)", "Payments received (cash actually collected)", formatMoney(report.summary.payments)],
    ["C. Cost of Goods Received (GRV)", "Goods Received Voucher", `− ${formatMoney(report.summary.grv)}`],
    ["D. Total Expenses", "Operating expenses + wages", `− ${formatMoney(report.summary.operatingTotal)}`],
    ["PROFIT 1 — On Invoiced Sales", "Sending Invoice − GRV − Expenses", formatMoney(report.summary.profit1)],
    ["PROFIT 1B — On Collected Payments", "Payments Received − GRV − Expenses", formatMoney(report.summary.profit1b)],
    ["E. Stock Value (Ready to Sell)", "Finished stock at confirmed Zone 2 selling prices", `+ ${formatMoney(report.summary.finishedStockValue)}`],
    ["F. Total Remaining Material", "Available chemical / glue + fabric / plastic", `+ ${formatMoney(report.summary.remainingMaterialValue)}`],
    ["PROFIT 2 — Comprehensive Method (Invoiced)", "Sending Invoice + Stock Value + Remaining Material − GRV − Expenses", formatMoney(report.summary.profit2)],
    ["PROFIT 2B — Comprehensive Method (Collected)", "Payments + Stock Value + Remaining Material − GRV − Expenses", formatMoney(report.summary.profit2b)],
  ];
  y = drawTable(pdf, {
    y,
    headers: ["Calculation Component", "Formula / Applied Logic", "Amount (R)"],
    rows: components.map((cells, index) => ({
      cells,
      isTotal: [4, 8].includes(index),
    })),
    ratios: [0.31, 0.48, 0.21],
    rowHeight: 11,
  });
  y = drawSection(pdf, "Final arithmetic check", y + 6);
  const outstandingText = formatMoney(report.summary.outstanding);
  const checkLines = [
    `Sending Invoice: ${formatMoney(report.summary.invoices)}; Payments Received: ${formatMoney(report.summary.payments)}; Customer Outstanding Balance: ${outstandingText}; GRV: ${formatMoney(report.summary.grv)}; Stock Value: ${formatMoney(report.summary.finishedStockValue)}; Remaining Material: ${formatMoney(report.summary.remainingMaterialValue)}.`,
    ...report.notes,
  ];
  pdf.setFillColor(...COLORS.paleBlue);
  pdf.rect(18, y, 174, Math.min(42, 5 + checkLines.length * 5), "F");
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(5.8);
  pdf.setTextColor(...COLORS.text);
  pdf.text(pdf.splitTextToSize(checkLines.join(" "), 168), 21, y + 5);
}

export async function downloadSuperIqFoamPerformanceReportPdf(report) {
  if (!report?.summary || !Array.isArray(report.materialRows)) {
    throw new Error("Performance report data is not available.");
  }
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  pageOne(pdf, report);
  pdf.addPage();
  pageTwo(pdf, report);
  pdf.addPage();
  pageThree(pdf, report);
  pdf.save(`SUPERIQFOAM_Performance_Report_${report.end}.pdf`);
}
