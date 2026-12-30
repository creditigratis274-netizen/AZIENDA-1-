import test from "node:test";
import assert from "node:assert/strict";
import {
  applyOwnerProfitFormula,
  calculateOwnerProfitFormula,
  DEFAULT_OWNER_PROFIT_FORMULA_ID,
  OWNER_PROFIT_FORMULAS,
} from "./ownerProfitFormula.mjs";

const report = {
  kpis: {
    customer_outstanding: 2100000,
    payments_received: 1994000,
    stock_ready_to_sell: 1031567,
    company_capital: 1807002.3,
    invoiced: 2590433,
    grv_value: 1846206,
    remaining_material: 775435.3,
  },
  expenses: {
    total: 287803,
    rows: [{ name: "Wages", amount: 105000 }],
  },
  profit: {
    owner_expenses_excluding_wages: 182803,
    owner_wages: 105000,
  },
  audit: { status: "warning", warnings: ["Existing report warning."], checks: [] },
  notes: [],
};

test("all Owner Profit formulas recalculate with the report's raw values", () => {
  const expected = new Map([
    ["custom_owner_formula", 7388993.3],
    ["owner_profit_no_double_count_net", 1176560.3],
    ["cash_basis_owner_profit", -140009],
    ["comprehensive_profit_2_invoiced", 2263426.3],
    ["comprehensive_profit_2b_collected", 1666993.3],
  ]);
  assert.equal(OWNER_PROFIT_FORMULAS[0].id, DEFAULT_OWNER_PROFIT_FORMULA_ID);
  for (const formula of OWNER_PROFIT_FORMULAS) {
    const calculation = calculateOwnerProfitFormula(report, formula.id);
    assert.equal(calculation.value, expected.get(formula.id));
    if (formula.id === DEFAULT_OWNER_PROFIT_FORMULA_ID) {
      assert.equal(calculation.components.find((component) => component.label === "SENDING INVOICE").sign, "+");
      assert.equal(calculation.components.find((component) => component.label === "GRV VALUE").sign, "-");
      assert.match(calculation.expression, /\+ SENDING INVOICE .* - GRV VALUE/);
    }
  }
});

test("applying a formula updates the report value and replaces formula-specific audit notes", () => {
  const custom = applyOwnerProfitFormula(report, DEFAULT_OWNER_PROFIT_FORMULA_ID);
  assert.equal(custom.profit.owner_profit, 7388993.3);
  assert.ok(custom.audit.warnings.some((warning) => warning.includes("Company Capital already includes")));

  const net = applyOwnerProfitFormula(custom, "owner_profit_no_double_count_net");
  assert.equal(net.profit.owner_profit, 1176560.3);
  assert.ok(!net.audit.warnings.some((warning) => warning.includes("Company Capital already includes")));
  assert.ok(net.audit.warnings.some((warning) => warning === "Existing report warning."));
});

test("formula recalculation stays unavailable when required fields are missing", () => {
  assert.equal(
    calculateOwnerProfitFormula({ ...report, kpis: { ...report.kpis, grv_value: null } }).value,
    null,
  );
  assert.throws(() => calculateOwnerProfitFormula(report, "unknown"), /Unknown Owner Profit formula/);
});
