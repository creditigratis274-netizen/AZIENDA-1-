import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { PRODUCT_RANGE_SECTIONS } from "./stockRangeReport.mjs";
import { drawStockRangeReportPdf } from "./stockRangeReportPdf.mjs";
import { drawStockCardPdf } from "./stockCardPdf.mjs";

test("current stock sheet matches the portrait job-order card layout", () => {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  drawStockRangeReportPdf(pdf, PRODUCT_RANGE_SECTIONS, {
    blank: false,
    getQuantity: () => "42",
  });

  assert.equal(pdf.getNumberOfPages(), 1);
  assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 210) < 0.01);
  assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - 297) < 0.01);
  const content = pdf.output();
  for (const text of [
    "SUPER IQ FOAM",
    "JOB ORDER CARD / DAILY REPORT",
    "DATE:",
    "PREPARED BY:",
    "CHECKED BY:",
    "APPROVED BY:",
    "760 X 50",
    "910 X 100",
    "S.NO",
    "SIZES",
    "DESCRIPTION",
    "QTY",
  ]) {
    assert.ok(content.includes(text), `Expected PDF to contain "${text}"`);
  }
  assert.ok(content.includes("(42) Tj"));
  assert.ok(!content.includes("BUNDLE COUNT"));
  assert.ok(!content.includes("PRODUCT RANGE REPORT"));
});

test("blank stock calculation sheet keeps the same layout with empty count cells", () => {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  drawStockRangeReportPdf(pdf, PRODUCT_RANGE_SECTIONS, {
    blank: true,
    getQuantity: () => "QUANTITY_MARKER",
  });

  assert.equal(pdf.getNumberOfPages(), 1);
  assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 210) < 0.01);
  assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - 297) < 0.01);
  const content = pdf.output();
  for (const text of [
    "SUPER IQ FOAM",
    "JOB ORDER CARD / DAILY REPORT",
    "760 X 50",
  ]) {
    assert.ok(content.includes(text), `Expected PDF to contain "${text}"`);
  }
  assert.ok(!pdf.output().includes("QUANTITY_MARKER"));
});

test("checked stock report PDF uses the job-order layout and verified quantities", () => {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  drawStockCardPdf(pdf, {
    date: "2026-12-29",
    preparedBy: "Yassine",
    checkedBy: "Yassine Uncle",
    approvedBy: "",
    getQuantity: (description, size) =>
      description === "SIMPLE" && size === "760 X 50" ? 17 : "",
  });

  const content = pdf.output();
  assert.equal(pdf.getNumberOfPages(), 1);
  assert.ok(content.includes("2026-12-29"));
  assert.ok(content.includes("Yassine"));
  assert.ok(content.includes("Yassine Uncle"));
  assert.ok(content.includes("(17) Tj"));
  assert.ok(content.includes("760 X 50"));
});
