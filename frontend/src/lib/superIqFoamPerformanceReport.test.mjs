import test from "node:test";
import assert from "node:assert/strict";
import { buildSuperIqFoamPerformanceReport } from "./superIqFoamPerformanceReport.mjs";
import { createBlankMonthlySheet } from "./monthlyChemicalSheet.mjs";

const baseInput = {
  financial: {
    generated_at: "2026-12-29T12:00:00Z",
    summary: {
      total_invoices: 1000,
      payments_received: 700,
      pending_payments: 300,
      grv: 100,
      expenses: 200,
      salaries: 50,
      stock_value_zone2: 500,
      stock_value_zone2_status: "available",
      stock_value_zone2_unpriced_count: 0,
    },
    transactions: {
      expenses: [{ category: "Diesel", amount: 80 }, { category: "Factory", amount: 120 }],
    },
  },
  stock: [{ product: "Simple", size: "910x100", current: 10 }],
  prices: [{ category: "Simple", size: "910x100", price: 50, zone: 2, active: true, confirmed: true }],
  companyInventory: [],
  grvs: [],
  chemicalSheet: null,
  chemicalGrvs: [],
  endDate: "2026-12-29",
  currentDate: "2026-12-29",
};

test("performance report uses the four requested comparison formulas and groups operating expenses", () => {
  const report = buildSuperIqFoamPerformanceReport(baseInput);

  assert.equal(report.summary.profit1, 650);
  assert.equal(report.summary.profit1b, 350);
  assert.equal(report.summary.profit2, null);
  assert.equal(report.summary.profit2b, null);
  assert.equal(report.summary.finishedStockPieces, 10);
  assert.equal(report.summary.finishedStockValue, 500);
  assert.equal(report.summary.operatingTotal, 250);
  assert.deepEqual(report.expenseRows, [
    { label: "Diesel", amount: 80 },
    { label: "Factory", amount: 120 },
    { label: "Wages", amount: 50 },
  ]);
});

test("performance report does not invent material or chemical costs", () => {
  const report = buildSuperIqFoamPerformanceReport({
    ...baseInput,
    companyInventory: [{
      name: "Fabric Black/Pink", category: "Fabric Roll", total: 3, unit: "rolls",
    }],
  });

  assert.equal(report.materialRows[0].available, 3);
  assert.equal(report.materialRows[0].availableValue, null);
  assert.equal(report.summary.chemicalValue, null);
  assert.equal(report.summary.remainingMaterialValue, null);
  assert.equal(report.summary.companyCapital, null);
});

test("remaining material valuation uses the most frequent confirmed GRV price", () => {
  const report = buildSuperIqFoamPerformanceReport({
    ...baseInput,
    companyInventory: [{
      name: "Fabric Black/Pink", category: "Fabric Roll", total: 3, unit: "rolls",
    }],
    grvs: [
      { purpose: "raw_material", status: "completed", received_date: "2026-12-01", items: [
        { product: "Fabric Black/Pink", unit: "roll", accepted_quantity: 1, unit_cost: 5, total_value: 5 },
      ] },
      { purpose: "raw_material", status: "partially_received", received_date: "2026-12-02", items: [
        { product: "Fabric Black/Pink", unit: "rolls", accepted_quantity: 1, unit_cost: 5, total_value: 5 },
      ] },
      { purpose: "raw_material", status: "completed", received_date: "2026-12-03", items: [
        { product: "Fabric Black/Pink", unit: "roll", accepted_quantity: 1, unit_cost: 9, total_value: 9 },
      ] },
    ],
  });

  assert.equal(report.materialRows[0].unitCost, 5);
  assert.equal(report.materialRows[0].unitCostGrvCount, 2);
  assert.equal(report.materialRows[0].availableValue, 15);
});

test("remaining chemical valuation uses the most frequent confirmed GRV price per kg", () => {
  const chemicalSheet = createBlankMonthlySheet("2026-12");
  chemicalSheet.arrivals = Object.fromEntries(
    Object.keys(chemicalSheet.arrivals).map((chemical) => [chemical, "0"]),
  );
  chemicalSheet.arrivals.ppg = "100";
  const chemicalGrv = (date, unitCost) => ({
    purpose: "raw_material",
    is_chemical: true,
    status: "completed",
    received_date: date,
    items: [{
      product: "PPG Polyol",
      accepted_quantity: 1,
      container_count: 1,
      container_capacity: 25,
      unit: "kg",
      price_basis: "per_unit",
      unit_cost: unitCost,
      total_value: 25 * unitCost,
    }],
  });
  const report = buildSuperIqFoamPerformanceReport({
    ...baseInput,
    chemicalSheet,
    grvs: [
      chemicalGrv("2026-12-01", 5),
      chemicalGrv("2026-12-02", 5),
      chemicalGrv("2026-12-03", 9),
    ],
  });

  const ppg = report.chemicalRows.find((row) => row.substance === "PPG (Polyol)");
  assert.equal(ppg.unitCost, 5);
  assert.equal(ppg.unitCostGrvCount, 2);
  assert.equal(ppg.estimatedValue, 500);
  assert.equal(report.summary.chemicalValue, 500);
  assert.equal(report.summary.remainingMaterialValue, 500);
});
