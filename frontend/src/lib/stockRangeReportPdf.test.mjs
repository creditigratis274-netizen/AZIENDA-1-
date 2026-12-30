import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { PRODUCT_RANGE_SECTIONS } from "./stockRangeReport.mjs";
import { drawStockRangeReportPdf } from "./stockRangeReportPdf.mjs";

test("current stock sheet matches the two-page portrait count-sheet layout", () => {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  drawStockRangeReportPdf(pdf, PRODUCT_RANGE_SECTIONS, {
    blank: false,
    getQuantity: () => "42",
  });

  assert.equal(pdf.getNumberOfPages(), 2);
  assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 210) < 0.01);
  assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - 297) < 0.01);
  const content = pdf.output();
  for (const text of [
    "HQ FOAM / SUPER IQ-FOAM",
    "QUALITY | COMFORT | TRUST",
    "DATE:",
    "WAREHOUSE:",
    "PREPARED BY:",
    "1. MIX-COLOR RANGE \\(ITEMS 1 - 20\\)",
    "2. RIBBON RANGE \\(ITEMS 21 - 44\\)",
    "3. CANDY RANGE \\(ITEMS 45 - 56\\)",
    "4. STRONG BOY RANGE \\(ITEMS 57 - 60\\)",
    "5. UNCOVERED RANGE \\(ITEMS 61 - 62\\)",
    "SIZE / VARIANT / CATEGORY",
    "TOTAL",
    "760 X 50 MIX-COLOR",
    "910 X 100 UNCOVERED \\(BLUE 16 DENSITY\\)",
  ]) {
    assert.ok(content.includes(text), `Expected PDF to contain "${text}"`);
  }
  assert.ok(content.includes("(42) Tj"));
  assert.ok(!content.includes("BUNDLE COUNT"));
  assert.ok(!content.includes("packs of 5"));
  assert.ok(!content.includes("ZONE 1 VALUE"));
  assert.ok(!content.includes("PRODUCT RANGE REPORT"));
});

test("blank stock calculation sheet keeps the same layout with empty count cells", () => {
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  drawStockRangeReportPdf(pdf, PRODUCT_RANGE_SECTIONS, {
    blank: true,
    getQuantity: () => "QUANTITY_MARKER",
  });

  assert.equal(pdf.getNumberOfPages(), 2);
  assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 210) < 0.01);
  assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - 297) < 0.01);
  const content = pdf.output();
  for (const text of [
    "HQ FOAM / SUPER IQ-FOAM",
    "RIBBON RANGE",
    "BUNDLE COUNT",
    "TOTAL",
    "760 X 50 MIX-COLOR",
  ]) {
    assert.ok(content.includes(text), `Expected PDF to contain "${text}"`);
  }
  assert.ok(!pdf.output().includes("QUANTITY_MARKER"));
});
