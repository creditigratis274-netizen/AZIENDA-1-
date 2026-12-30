import test from "node:test";
import assert from "node:assert/strict";
import { createPerformanceReportPdf } from "./performanceReportPdf.mjs";
import { applyOwnerProfitFormula } from "./ownerProfitFormula.mjs";

const report = {
  period: { start: "2026-12-01", end: "2026-12-30" },
  as_at_date: "2026-12-30",
  generated_at: "2026-12-30T09:00:00Z",
  reference_unit_costs: {
    version: "reference-2026-12-30-v1",
    valid_from: "2026-01-01",
    fabric_per_roll: { Black: 2000, Pink: 2000, Simple: 2050, Plastic: 35 },
    chemicals_per_kg: { GLUE: 40 },
    unit_basis: { fabric_per_roll: "roll", chemicals_per_kg: "kg" },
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
    company_inventory: 775435.3,
    company_capital: 1807002.3,
  },
  expenses: {
    rows: [
      {
        name: "Home Expenses",
        amount: 37087,
        note: "Revised after checking the supplier record and period date; crossed-out amount excluded.",
      },
      { name: "Factory", amount: 57106 },
      { name: "Diesel", amount: 80610 },
      { name: "Wages", amount: 105000 },
      { name: "Truck Repairs", amount: 8000 },
    ],
    total: 287803,
  },
  fabric: {
    rows: [
      { name: "Black", received_rolls: 1, available_rolls: 1, received_value: 2000, available_value: 2000 },
      { name: "Pink", received_rolls: 10, available_rolls: 7, received_value: 20000, available_value: 14000 },
      { name: "Simple", received_rolls: 65, available_rolls: 18, received_value: 133250, available_value: 36900 },
      { name: "Total Fabric", received_rolls: 83, available_rolls: 26, received_value: 169250, available_value: 52900 },
    ],
  },
  plastic: {
    received_rolls: 1,
    available_rolls: 0,
    received_value: 35,
    available_value: 0,
  },
  chemicals: {
    received: [{
      name: "Total Chemicals Received", quantity_kg: 30604, value: 1216831,
    }],
    available: [
      {
        name: "GLUE",
        quantity_kg: 25,
        unit_cost: 40,
        value: 1000,
        unit_basis: "kg",
        unit_cost_note: "R 40,00 per kg = R 1.000,00 per 25 kg unit",
      },
      {
        name: "Total Available Chemical & Glue",
        quantity_kg: 19547,
        value: 722535.3,
      },
    ],
  },
  profit: {
    invoiced: 456424,
    collected: -140009,
    comprehensive_invoiced: 5119970.6,
    comprehensive_collected: 1666993.3,
    owner_profit: 5119970.6,
    owner_expenses_excluding_wages: 182803,
    owner_wages: 105000,
  },
  audit: {
    status: "warning",
    warnings: [
      "AMINE stock record is missing.",
      "T9 stock record is missing.",
      "GLUE stock record is missing.",
      "GRV VALUE is R 0,00 for selected period.",
      "Chemicals Received is R 0,00 for selected period.",
      "Rounding difference is R 0,01.",
      "OWNER PROFIT wage check: Wages are included in Total Expenses and are excluded from its expense subtotal before the separate Wages deduction.",
      "OWNER PROFIT capital check: Stock Ready to Sell is added separately as requested, although Company Capital already includes Stock Ready to Sell and Remaining Material (including Remaining Chemical & Glue).",
    ],
  },
  notes: [
    "GLUE reference is R 40,00 per kg; 25 kg equals R 1.000,00.",
    "OWNER PROFIT excludes the Wages line from Total Expenses, then subtracts Wages separately so salaries are deducted once.",
    "OWNER PROFIT adds Stock Ready to Sell and Company Capital separately as requested; Company Capital already includes Stock Ready to Sell and Remaining Material, including Remaining Chemical & Glue.",
  ],
  explanations: {
    capital: "Company Capital follows the requested formula.",
  },
};

test("performance report PDF always exports exactly three pages", async () => {
  const normalizedReport = applyOwnerProfitFormula(report, "comprehensive_profit_2_invoiced");
  const pdf = await createPerformanceReportPdf(normalizedReport);
  assert.equal(pdf.getNumberOfPages(), 3);
  assert.match(pdf.output(), /\/Count 3\b/);
  const content = pdf.internal.pages.slice(1).flat().join("\n");
  const pageOne = pdf.internal.pages[1].join("\n");
  const pageThree = pdf.internal.pages[3].join("\n");
  assert.equal(pageOne.split("CUSTOMER OUTSTANDING").length - 1, 1);
  assert.equal(pageThree.split("CUSTOMER OUTSTANDING").length - 1, 0);
  assert.ok(content.includes("live balances as at 2026-12-30"));
  assert.ok(content.includes("NOTE / REVIEW DETAIL"));
  assert.ok(content.includes("R 2.590.433,00"));
  assert.ok(content.includes(
    "Profit 1: R 2.590.433,00 - R 1.846.206,00 - R 287.803,00 = R 456.424,00",
  ));
  assert.ok(content.includes("OWNER PROFIT"));
  assert.ok(content.includes("TOTAL SALE"));
  assert.ok(content.includes("REMAINING CHEMICAL"));
  assert.ok(content.includes("COMPANY INVENTORY"));
  assert.ok(content.includes("STOCK VALUE"));
  assert.ok(content.includes(
    "OWNER PROFIT calculation: R 2.590.433,00 + R 722.535,30 + R 775.435,30 + R 1.031.567,00 = R 5.119.970,60",
  ));
  assert.ok(content.includes("(1 Roll) Tj"));
  assert.ok(content.includes("TOTAL RAW MATERIALS"));
  for (const warning of [
    "AMINE stock record is missing.",
    "T9 stock record is missing.",
    "GLUE stock record is missing.",
    "GRV VALUE is R 0,00 for selected period.",
    "Chemicals Received is R 0,00 for selected period.",
    "Rounding difference is R 0,01.",
  ]) {
    assert.ok(content.includes(warning), `Expected PDF to list "${warning}"`);
  }
  assert.ok(!content.includes("additional notes or warnings are shown"));
});

test("performance report PDF rejects missing report inputs", async () => {
  await assert.rejects(
    createPerformanceReportPdf({ period: { start: "2026-12-01", end: "2026-12-30" } }),
    /Performance Report data is incomplete/,
  );
});

test("performance report PDF uses the selected Owner Profit formula and its matching value", async () => {
  const selectedReport = applyOwnerProfitFormula(report, "cash_basis_owner_profit");
  const pdf = await createPerformanceReportPdf(selectedReport);
  const pages = pdf.internal.pages.slice(1);
  const content = pages.flat().join("\n");

  assert.equal(pdf.getNumberOfPages(), 3);
  assert.ok(pages[0].join("\n").includes("- R 140.009,00"));
  assert.ok(content.includes("Cash-Basis Owner Profit"));
  assert.ok(content.includes("EXPENSES"));
  assert.ok(content.includes("SALARIES"));
  assert.ok(content.includes("OWNER PROFIT calculation: R 1.994.000,00 - R 1.846.206,00 - R 182.803,00 - R 105.000,00 = - R 140.009,00"));
});

test("performance report PDF reconciles the requested arithmetic example and full Owner Profit breakdown", async () => {
  const arithmeticReport = applyOwnerProfitFormula({
    ...report,
    kpis: {
      ...report.kpis,
      invoiced: 10337,
      payments_received: 31642,
      customer_outstanding: 395405,
      grv_value: 0,
      stock_ready_to_sell: 886556,
      remaining_chemical: 144045,
      remaining_material: 150130,
      company_inventory: 150130,
      company_capital: 1036686,
    },
    expenses: {
      total: 3408.35,
      rows: [
        { name: "Home Expenses", amount: 0 },
        { name: "Factory", amount: 0 },
        { name: "Diesel", amount: 0 },
        { name: "Wages", amount: 2408.35 },
        { name: "Truck Repairs", amount: 0 },
        { name: "Other Operating Expenses", amount: 1000 },
      ],
    },
    profit: {
      ...report.profit,
      invoiced: 6928.65,
      collected: 28233.65,
      comprehensive_invoiced: 1191068,
      comprehensive_collected: 1064919.65,
      owner_expenses_excluding_wages: 1000,
      owner_wages: 2408.35,
    },
  });
  const pdf = await createPerformanceReportPdf(arithmeticReport);
  const pages = pdf.internal.pages.slice(1);
  const content = pages.flat().join("\n");
  const pageThree = pages[2].join("\n");

  assert.equal(pdf.getNumberOfPages(), 3);
  assert.ok(pageThree.includes("OWNER PROFIT"));
  assert.ok(pageThree.includes("TOTAL SALE"));
  assert.ok(pageThree.includes("REMAINING CHEMICAL"));
  assert.ok(pageThree.includes("COMPANY INVENTORY"));
  assert.ok(pageThree.includes("STOCK VALUE"));
  assert.ok(content.includes("R 1.191.068,00"));
  assert.ok(content.includes("R 3.408,35"));
  assert.ok(content.includes("R 1.000,00"));
  assert.ok(content.includes("R 2.408,35"));
  assert.ok(content.includes(
    "Profit 1: R 10.337,00 - R 0,00 - R 3.408,35 = R 6.928,65",
  ));
  assert.ok(content.includes(
    "Profit 1B: R 31.642,00 - R 0,00 - R 3.408,35 = R 28.233,65",
  ));
  assert.ok(content.includes(
    "Profit 2: R 10.337,00 + R 144.045,00 + R 150.130,00 + R 886.556,00 = R 1.191.068,00",
  ));
  assert.ok(content.includes(
    "Profit 2B: R 28.233,65 + R 886.556,00 + R 150.130,00 = R 1.064.919,65",
  ));
  assert.ok(pageThree.includes(
    "OWNER PROFIT calculation: R 10.337,00 + R 144.045,00 + R 150.130,00 + R 886.556,00 = R 1.191.068,00",
  ));
});
