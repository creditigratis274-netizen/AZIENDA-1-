import { DAILY_STOCK_CARD_TABLES } from "./dailyStockEntry.mjs";

const SHEET_WIDTH = 768;
const SHEET_HEIGHT = 823;

const COLORS = {
  navy: [38, 61, 102],
  navyText: [38, 61, 102],
  text: [52, 64, 84],
  subtitle: [80, 91, 108],
  border: [203, 211, 223],
  stripe: [247, 248, 250],
  dateLabel: [238, 242, 246],
  footer: [250, 251, 252],
  footerLine: [155, 166, 181],
  white: [255, 255, 255],
};

export const drawStockRangeReportPdf = (pdf, { blank, getQuantity, date = "" }) => {
  const scale = pdf.internal.pageSize.getWidth() / SHEET_WIDTH;
  const px = (value) => value * scale;
  const fontSize = (value) => value * scale * 72 / 25.4;

  const drawRect = (x, y, width, height, fill, stroke = null, strokeWidth = 1) => {
    pdf.setFillColor(...fill);
    if (stroke) {
      pdf.setDrawColor(...stroke);
      pdf.setLineWidth(px(strokeWidth));
      pdf.rect(px(x), px(y), px(width), px(height), "FD");
      return;
    }
    pdf.rect(px(x), px(y), px(width), px(height), "F");
  };

  const drawLine = (x1, y1, x2, y2, color, width = 1) => {
    pdf.setDrawColor(...color);
    pdf.setLineWidth(px(width));
    pdf.line(px(x1), px(y1), px(x2), px(y2));
  };

  const drawText = (value, x, y, size, color, weight = "normal", align = "left") => {
    pdf.setTextColor(...color);
    pdf.setFont("helvetica", weight);
    pdf.setFontSize(fontSize(size));
    pdf.text(String(value), px(x), px(y), align === "left" ? undefined : { align });
  };

  drawRect(0, 0, SHEET_WIDTH, SHEET_HEIGHT, COLORS.white);
  drawText("SUPER IQ FOAM", 27, 31, 23, COLORS.navy, "bold");
  drawText("JOB ORDER CARD / DAILY REPORT", 27, 51, 16, COLORS.subtitle, "bold");

  drawRect(528, 23, 212, 22, COLORS.white, COLORS.border);
  drawRect(528, 23, 58, 22, COLORS.dateLabel, COLORS.border);
  drawText("DATE:", 538, 38, 12, COLORS.navy, "bold");
  if (date) drawText(date, 594, 38, 12, COLORS.text, "bold");
  drawLine(27, 58, 741, 58, COLORS.navy, 2);

  DAILY_STOCK_CARD_TABLES.forEach(({ rows, x, columns }) => {
    const rowPitch = 668 / rows.length;
    const tableWidth = columns[columns.length - 1];
    drawRect(x, 64, tableWidth, 21, COLORS.navy);

    ["S.NO", "SIZES", "DESCRIPTION", "QTY"].forEach((heading, index) => {
      const center = x + (columns[index] + columns[index + 1]) / 2;
      drawText(heading, center, 79, 12, COLORS.white, "bold", "center");
    });

    rows.forEach(([number, size, description], rowIndex) => {
      const rowTop = 85 + rowIndex * rowPitch;
      const textY = rowTop + rowPitch * 0.68;
      drawRect(x, rowTop, tableWidth, rowPitch, rowIndex % 2 === 0 ? COLORS.white : COLORS.stripe);
      drawLine(x, rowTop, x + tableWidth, rowTop, COLORS.border);

      if (!number) return;
      drawText(number, x + 19, textY, 12, COLORS.text, "bold", "center");
      drawText(size, x + 42, textY, 12, COLORS.text, "bold");
      drawText(description, x + 150, textY, 12, COLORS.navyText, "bold");

      const quantity = blank ? "" : getQuantity(description, size);
      if (quantity !== "" && quantity !== null && quantity !== undefined) {
        drawText(quantity, x + tableWidth - 5, textY, 11, COLORS.text, "bold", "right");
      }
    });

    drawLine(x, 753, x + tableWidth, 753, COLORS.border);
    columns.forEach((column) => drawLine(x + column, 64, x + column, 753, COLORS.border));
  });

  pdf.setFillColor(...COLORS.footer);
  pdf.setDrawColor(...COLORS.border);
  pdf.setLineWidth(px(1));
  pdf.roundedRect(px(27), px(758), px(714), px(42), px(4), px(4), "FD");
  drawText("PREPARED BY:", 38, 776, 12, [55, 65, 81], "bold");
  drawText("CHECKED BY:", 269, 776, 12, [55, 65, 81], "bold");
  drawText("APPROVED BY:", 500, 776, 12, [55, 65, 81], "bold");
  drawLine(38, 793, 232, 793, COLORS.footerLine);
  drawLine(269, 793, 464, 793, COLORS.footerLine);
  drawLine(500, 793, 695, 793, COLORS.footerLine);
};
