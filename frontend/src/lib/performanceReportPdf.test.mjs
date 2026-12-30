import test from "node:test";
import assert from "node:assert/strict";
import { createPerformanceReportPdf } from "./performanceReportPdf.mjs";

const report = {
  period: { start: "2026-12-01", end: "2026-12-30" },
  reference_unit_costs: {
    version: "reference-2026-12-30-v1",
    valid_from: "2026-01-01",
    fabric_per_roll: { Black: 2000, Pink: 2000, Simple: 2050, Plastic: 35 },
  },
  kpis: {
    invoiced: 2590433,
    payments_received: 1994000,
    customer_outstanding: 2100000,
    grv_value: 1846206,
    stock_ready_to_sell: 1031567,
    stock_ready_pcs: 5342,
    remaining_chemical: 722535.3,
    remaining_material: 775435.3,
    company_capital: 2529537.6,
  },
  expenses: {
    rows: [
      { name: "Home Expenses", amount: 37087 },
      { name: "Factory", amount: 57106 },
      { name: "Diesel", amount: 80610 },
      { name: "Wages", amount: 105000 },
      { name: "Truck Repairs", amount: 8000 },
    ],
    total: 287803,
  },
  fabric: {
    rows: [
      { name: "Black", received_rolls: 8, available_rolls: 1, received_value: 16000, available_value: 2000 },
      { name: "Pink", received_rolls: 10, available_rolls: 7, received_value: 20000, available_value: 14000 },
      { name: "Simple", received_rolls: 65, available_rolls: 18, received_value: 133250, available_value: 36900 },
      { name: "Total Fabric", received_rolls: 83, available_rolls: 26, received_value: 169250, available_value: 52900 },
    ],
  },
  chemicals: {
    received: [{
      name: "Total Chemicals Received", quantity_kg: 30604, value: 1216831,
    }],
    available: [{
      name: "Total Available Chemical & Glue", quantity_kg: 19547, value: 722535.3,
    }],
  },
  profit: {
    invoiced: 456424,
    collected: -140009,
    comprehensive_invoiced: 2263426.3,
    comprehensive_collected: 1666993.3,
  },
  audit: { status: "warning", warnings: [] },
  notes: [],
  explanations: {
    capital: "Company Capital follows the requested formula.",
  },
};

test("performance report PDF always exports exactly three pages", async () => {
  const pdf = await createPerformanceReportPdf(report);
  assert.equal(pdf.getNumberOfPages(), 3);
  assert.match(pdf.output(), /\/Count 3\b/);
});

test("performance report PDF rejects missing report inputs", async () => {
  await assert.rejects(
    createPerformanceReportPdf({ period: { start: "2026-12-01", end: "2026-12-30" } }),
    /Performance Report data is incomplete/,
  );
});
