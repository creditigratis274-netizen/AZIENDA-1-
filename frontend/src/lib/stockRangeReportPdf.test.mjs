import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { drawStockRangeReportPdf } from "./stockRangeReportPdf.mjs";

const sheetFormat = [210, 210 * 823 / 768];

test("current stock PDF uses the job order card layout and stock quantities", () => {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: sheetFormat });
  drawStockRangeReportPdf(pdf, {
    blank: false,
    getQuantity: () => "42",
  });

  assert.equal(pdf.getNumberOfPages(), 1);
  assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 210) < 0.01);
  assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - sheetFormat[1]) < 0.01);
  const content = pdf.output();
  for (const text of [
    "SUPER IQ FOAM",
    "JOB ORDER CARD / DAILY REPORT",
    "DATE:",
    "S.NO",
    "SIZES",
    "DESCRIPTION",
    "QTY",
    "PREPARED BY:",
    "CHECKED BY:",
    "APPROVED BY:",
    "760 X 50",
    "SIMPLE",
    "STRONG BOY",
    "UNCOVERED",
    "CANDY",
    "BLACK",
  ]) {
    assert.ok(content.includes(text), `Expected PDF to contain "${text}"`);
  }
  assert.ok(content.includes("(64) Tj"));
  assert.ok(content.includes("(42) Tj"));
});

test("stock calculation PDF uses the same job order card with empty quantity cells", () => {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: sheetFormat });
  drawStockRangeReportPdf(pdf, {
    blank: true,
    getQuantity: () => "QUANTITY_MARKER",
  });

  assert.equal(pdf.getNumberOfPages(), 1);
  assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 210) < 0.01);
  assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - sheetFormat[1]) < 0.01);
  const content = pdf.output();
  for (const text of [
    "SUPER IQ FOAM",
    "JOB ORDER CARD / DAILY REPORT",
    "S.NO",
    "SIZES",
    "DESCRIPTION",
    "QTY",
    "PREPARED BY:",
    "760 X 50",
    "BLACK",
  ]) {
    assert.ok(content.includes(text), `Expected PDF to contain "${text}"`);
  }
  assert.ok(!content.includes("QUANTITY_MARKER"));
});
