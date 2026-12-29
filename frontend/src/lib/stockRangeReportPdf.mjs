import { drawStockCardPdf } from "./stockCardPdf.mjs";

export const drawStockRangeReportPdf = (pdf, _sections, { blank, getQuantity }) => {
  pdf.setProperties({
    title: blank
      ? "SUPER IQ FOAM - Stock Calculating Sheet"
      : "SUPER IQ FOAM - Current Stock",
  });
  drawStockCardPdf(pdf, {
    date: "",
    preparedBy: "",
    checkedBy: "",
    approvedBy: "",
    getQuantity: blank ? () => "" : getQuantity,
  });
  pdf.setPage(1);
};
