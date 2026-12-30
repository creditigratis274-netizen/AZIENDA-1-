import test from "node:test";
import assert from "node:assert/strict";
import { createPerformanceReportCsv } from "./performanceReportCsv.mjs";

test("performance report CSV exports raw values and protects text fields from formulas", () => {
  const csv = createPerformanceReportCsv({
    period: { start: "2026-12-01", end: "2026-12-30" },
    as_at_date: "2026-12-30",
    reference_unit_costs: {
      version: "reference-2026-12-30-v1",
      fabric_per_roll: { Black: 2000 },
      chemicals_per_kg: { GLUE: 40 },
    },
    kpis: {
      invoiced: 1180731,
      company_capital: 1807002.3,
      stock_ready_pcs: 12,
    },
    fabric: { rows: [{
      name: "Total Fabric",
      received_rolls: 8,
      available_rolls: 2,
      received_value: 16000,
      available_value: 4000,
    }] },
    chemicals: {
      received: [{ name: "GLUE", quantity_kg: 25, unit_cost: 40, value: 1000 }],
      available: [],
    },
    plastic: null,
    expenses: { rows: [{ name: "=HYPERLINK(1)", amount: 12.5 }], total: 12.5 },
    profit: {
      invoiced: -5.25,
      owner_profit: 250,
      owner_expenses_excluding_wages: 80,
      owner_wages: 20,
    },
    owner_profit_formula: {
      id: "cash_basis_owner_profit",
      name: "Cash-Basis Owner Profit",
      expression: "PAYMENTS RECEIVED - GRV VALUE - EXPENSES (EXCLUDING SALARIES) - SALARIES",
      value: 250,
      components: [{ label: "PAYMENTS RECEIVED", sign: "+", value: 400 }],
    },
    audit: { warnings: [] },
  });

  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"KPI","Sending Invoice","","","","",1180731'));
  assert.ok(csv.includes('"Fabric","Total Fabric","Received",8,"Roll"'));
  assert.ok(csv.includes('"\u0027=HYPERLINK(1)"'));
  assert.ok(csv.includes('"Profit Calculation","Profit 1 (Invoiced)","","","","",-5.25'));
  assert.ok(csv.includes('"KPI","Owner Profit","","","","",250'));
  assert.ok(csv.includes('"Owner Profit Calculation","Expenses excluding Wages","","","","",80'));
  assert.ok(csv.includes('"Owner Profit Formula","Cash-Basis Owner Profit","cash_basis_owner_profit"'));
  assert.ok(csv.includes('"Owner Profit Breakdown","PAYMENTS RECEIVED","\'+","","","",400,""'));
});
