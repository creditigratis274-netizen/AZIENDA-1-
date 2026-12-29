import {
  DAILY_STOCK_ENTRY_LEFT_ROWS,
  DAILY_STOCK_ENTRY_RIGHT_ROWS,
} from "./dailyStockEntry.mjs";

const SCALE = 210 / 768;
const left = (px) => px * SCALE;
const top = (py) => py * SCALE;
const width = (px) => px * SCALE;
const fontSize = (px) => px * SCALE * 72 / 25.4;

const formatQuantity = (value) => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const number = Number(text.replace(/,/g, ""));
  return Number.isFinite(number)
    ? number.toLocaleString("en-US", { maximumFractionDigits: 2 })
    : text;
};

export const drawStockCardPdf = (pdf, {
  date = "",
  preparedBy = "",
  checkedBy = "",
  approvedBy = "",
  getQuantity = () => "",
} = {}) => {
  const tableTables = [
    { rows: DAILY_STOCK_ENTRY_LEFT_ROWS, x: 29, columns: [0, 38, 146, 250, 347] },
    { rows: DAILY_STOCK_ENTRY_RIGHT_ROWS, x: 384, columns: [0, 37, 145, 249, 347] },
  ];

  pdf.setFillColor(255, 255, 255);
  pdf.rect(0, 0, 210, 297, "F");

  pdf.setTextColor(38, 61, 102);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(fontSize(23));
  pdf.text("SUPER IQ FOAM", left(27), top(31));
  pdf.setFontSize(fontSize(16));
  pdf.setTextColor(80, 91, 108);
  pdf.text("JOB ORDER CARD / DAILY REPORT", left(27), top(51));

  pdf.setDrawColor(203, 211, 223);
  pdf.setLineWidth(0.15);
  pdf.rect(left(528), top(23), width(212), top(22), "S");
  pdf.setFillColor(238, 242, 246);
  pdf.rect(left(528), top(23), width(58), top(22), "FD");
  pdf.setTextColor(38, 61, 102);
  pdf.setFontSize(fontSize(12));
  pdf.text("DATE:", left(538), top(38));
  pdf.setTextColor(52, 64, 84);
  pdf.setFont("helvetica", "normal");
  pdf.text(String(date), left(591), top(38));

  pdf.setDrawColor(38, 61, 102);
  pdf.setLineWidth(0.55);
  pdf.line(left(27), top(58), left(741), top(58));

  tableTables.forEach(({ rows, x, columns }) => {
    const rowPitch = 668 / rows.length;
    const tableWidth = columns[columns.length - 1];

    pdf.setFillColor(38, 61, 102);
    pdf.rect(left(x), top(64), width(tableWidth), top(21), "F");
    ["S.NO", "SIZES", "DESCRIPTION", "QTY"].forEach((heading, index) => {
      pdf.setTextColor(255, 255, 255);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(fontSize(12));
      pdf.text(
        heading,
        left(x + (columns[index] + columns[index + 1]) / 2),
        top(79),
        { align: "center" },
      );
    });

    rows.forEach(([number, size, description], rowIndex) => {
      const rowTop = 85 + rowIndex * rowPitch;
      const textY = rowTop + rowPitch * 0.68;
      pdf.setFillColor(rowIndex % 2 === 0 ? 255 : 247, rowIndex % 2 === 0 ? 255 : 248, rowIndex % 2 === 0 ? 255 : 250);
      pdf.rect(left(x), top(rowTop), width(tableWidth), top(rowPitch), "F");
      pdf.setDrawColor(203, 211, 223);
      pdf.setLineWidth(0.12);
      pdf.line(left(x), top(rowTop), left(x + tableWidth), top(rowTop));

      if (number) {
        pdf.setTextColor(52, 64, 84);
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(fontSize(12));
        pdf.text(String(number), left(x + 19), top(textY), { align: "center" });
        pdf.text(size, left(x + 42), top(textY));
        pdf.setTextColor(38, 61, 102);
        pdf.text(description, left(x + 150), top(textY));
        pdf.setTextColor(52, 64, 84);
        const quantity = getQuantity(description, size);
        if (quantity !== "" && quantity !== null && quantity !== undefined) {
          pdf.text(formatQuantity(quantity), left(x + 338), top(textY), { align: "right" });
        }
      }
    });

    pdf.setDrawColor(203, 211, 223);
    pdf.setLineWidth(0.12);
    pdf.line(left(x), top(753), left(x + tableWidth), top(753));
    columns.forEach((column) => {
      pdf.line(left(x + column), top(64), left(x + column), top(753));
    });
  });

  pdf.setFillColor(250, 251, 252);
  pdf.setDrawColor(203, 211, 223);
  pdf.setLineWidth(0.15);
  pdf.rect(left(27), top(758), width(714), top(42), "FD");

  pdf.setTextColor(55, 65, 81);
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(fontSize(12));
  pdf.text("PREPARED BY:", left(38), top(776));
  pdf.text("CHECKED BY:", left(269), top(776));
  pdf.text("APPROVED BY:", left(500), top(776));
  pdf.setFont("helvetica", "normal");
  if (preparedBy) pdf.text(String(preparedBy), left(38), top(788));
  if (checkedBy) pdf.text(String(checkedBy), left(269), top(788));
  if (approvedBy) pdf.text(String(approvedBy), left(500), top(788));

  pdf.setDrawColor(155, 166, 181);
  pdf.setLineWidth(0.12);
  pdf.line(left(38), top(793), left(232), top(793));
  pdf.line(left(269), top(793), left(464), top(793));
  pdf.line(left(500), top(793), left(695), top(793));
};
