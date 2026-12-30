export const drawStockRangeReportPdf = (pdf, sections, { blank, getQuantity }) => {
  const pageWidth = 210;
  const margin = 18;
  const tableWidth = pageWidth - margin * 2;
  const rowHeight = 6.1;
  const headerHeight = 9;
  const columns = blank
    ? [
      { key: "number", label: "#", width: 10 },
      { key: "description", label: "SIZE / VARIANT / CATEGORY", width: 76 },
      { key: "bundles", label: "BUNDLE COUNT", width: 62 },
      { key: "total", label: "TOTAL", width: tableWidth - 148 },
    ]
    : [
      { key: "number", label: "#", width: 10 },
      { key: "description", label: "SIZE / VARIANT / CATEGORY", width: tableWidth - 56 },
      { key: "total", label: "TOTAL", width: 46 },
    ];
  const borderColor = [55, 55, 55];
  const headerFill = [220, 220, 220];
  const sectionsByTitle = new Map(sections.map((section) => [section.title, section]));

  const drawPageHeader = () => {
    pdf.setTextColor(25, 25, 25);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(9.5);
    pdf.text("HQ FOAM / SUPER IQ-FOAM", margin, 24);
    pdf.setFontSize(6.5);
    pdf.text("QUALITY | COMFORT | TRUST", margin, 28.5);

    const metaY = 38;
    const metaFields = [
      { label: "DATE:", x: margin, width: 36 },
      { label: "WAREHOUSE:", x: margin + 43, width: 46 },
      { label: "PREPARED BY:", x: margin + 98, width: 48 },
    ];
    pdf.setFontSize(6.5);
    metaFields.forEach(({ label, x, width }) => {
      pdf.setFont("helvetica", "bold");
      pdf.text(label, x, metaY);
      const start = x + pdf.getTextWidth(label) + 2;
      pdf.setDrawColor(...borderColor);
      pdf.setLineWidth(0.2);
      pdf.line(start, metaY + 0.6, x + width, metaY + 0.6);
    });
  };

  const drawTable = (rows, y, { title, titleY = y - 4.5 } = {}) => {
    if (title) {
      pdf.setTextColor(20, 20, 20);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(7.5);
      pdf.text(title, margin, titleY);
    }

    let x = margin;
    pdf.setDrawColor(...borderColor);
    pdf.setLineWidth(0.2);
    columns.forEach((column) => {
      pdf.setFillColor(...headerFill);
      pdf.rect(x, y, column.width, headerHeight, "FD");
      pdf.setTextColor(20, 20, 20);
      pdf.setFont("helvetica", "bold");
      if (column.key === "bundles") {
        pdf.setFontSize(5.5);
        pdf.text(column.label, x + 1.5, y + 3.2);
        pdf.setFontSize(4.8);
        pdf.text("(packs of 5, e.g. 5+5+5+5+5+3)", x + 1.5, y + 6.7);
      } else {
        pdf.setFontSize(column.key === "description" ? 5.2 : 6);
        pdf.text(column.label, column.key === "number" ? x + column.width / 2 : x + 1.5,
          y + 5.4, column.key === "number" ? { align: "center" } : undefined);
      }
      x += column.width;
    });

    let currentY = y + headerHeight;
    rows.forEach((row) => {
      const values = {
        number: String(row.number),
        description: `${row.size.replace(/x/gi, " X ")} ${row.type}`,
        bundles: "",
        total: blank ? "" : getQuantity(row.group, row.size),
      };
      let currentX = margin;
      columns.forEach((column) => {
        pdf.setFillColor(255, 255, 255);
        pdf.rect(currentX, currentY, column.width, rowHeight, "FD");
        pdf.setTextColor(20, 20, 20);
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(6.5);
        const value = values[column.key];
        if (value) {
          const isNumberColumn = column.key === "number";
          pdf.text(value, isNumberColumn ? currentX + column.width / 2 : currentX + 1.5,
            currentY + 4.1, isNumberColumn ? { align: "center" } : undefined);
        }
        currentX += column.width;
      });
      currentY += rowHeight;
    });
    return currentY;
  };

  drawPageHeader();
  drawTable(
    sectionsByTitle.get("MIX-COLOR RANGE").rows,
    51,
    { title: "1. MIX-COLOR RANGE (ITEMS 1 - 20)", titleY: 48 },
  );
  drawTable(
    sectionsByTitle.get("RIBBON RANGE").rows.slice(0, 12),
    191,
    { title: "2. RIBBON RANGE (ITEMS 21 - 44)", titleY: 188 },
  );

  pdf.addPage("a4", "portrait");
  drawTable(
    sectionsByTitle.get("RIBBON RANGE").rows.slice(12),
    14,
  );
  drawTable(
    sectionsByTitle.get("CANDY RANGE").rows,
    107,
    { title: "3. CANDY RANGE (ITEMS 45 - 56)", titleY: 104 },
  );
  drawTable(
    sectionsByTitle.get("STRONG BOY RANGE").rows,
    201,
    { title: "4. STRONG BOY RANGE (ITEMS 57 - 60)", titleY: 198 },
  );
  drawTable(
    sectionsByTitle.get("UNCOVERED RANGE").rows,
    246,
    { title: "5. UNCOVERED RANGE (ITEMS 61 - 62)", titleY: 243 },
  );
};
