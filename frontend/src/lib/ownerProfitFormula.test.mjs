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
    remaining_chemical: 722535.3,
    remaining_material: 52900,
    company_inventory: 52900,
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

test("available Owner Profit formulas recalculate with the report's raw values", () => {
  const expected = new Map([
    ["cash_basis_owner_profit", -140009],
    ["zuny_1", 456424],
    ["comprehensive_profit_2_invoiced", 4397435.3],
  ]);
  assert.equal(OWNER_PROFIT_FORMULAS[0].id, DEFAULT_OWNER_PROFIT_FORMULA_ID);
  assert.equal(OWNER_PROFIT_FORMULAS.length, 3);
  assert.equal(new Set(OWNER_PROFIT_FORMULAS.map((formula) => formula.id)).size, OWNER_PROFIT_FORMULAS.length);
  assert.ok(!OWNER_PROFIT_FORMULAS.some((formula) => formula.id === "custom_owner_formula"));
  assert.ok(!OWNER_PROFIT_FORMULAS.some((formula) => formula.id === "owner_profit_no_double_count_net"));
  assert.ok(!OWNER_PROFIT_FORMULAS.some((formula) => formula.id === "comprehensive_profit_2b_collected"));
  for (const formula of OWNER_PROFIT_FORMULAS) {
    const calculation = calculateOwnerProfitFormula(report, formula.id);
    assert.equal(calculation.value, expected.get(formula.id));
    if (formula.id === "zuny_1") {
      assert.equal(calculation.name, "ZUNY.1");
      assert.deepEqual(
        calculation.components.map(({ label, sign }) => [label, sign]),
        [
          ["SENDING INVOICES", "+"],
          ["GRV", "-"],
          ["EXPENSES (EXCLUDING SALARIES)", "-"],
          ["SALARIES", "-"],
        ],
      );
    }
  }
});

test("Owner Profit formulas match the requested cent-precision audit example", () => {
  const auditReport = {
    ...report,
    kpis: {
      ...report.kpis,
      customer_outstanding: 395405,
      payments_received: 31642,
      stock_ready_to_sell: 886556,
      company_capital: 1036686,
      invoiced: 10337,
      grv_value: 0,
      remaining_material: 6085,
      remaining_chemical: 144045,
      company_inventory: 6085,
    },
    expenses: {
      total: 3408.35,
      rows: [{ name: "Wages", amount: 2408.35 }],
    },
    profit: {
      owner_expenses_excluding_wages: 1000,
      owner_wages: 2408.35,
    },
  };
  const expected = new Map([
    ["cash_basis_owner_profit", 28233.65],
    ["zuny_1", 6928.65],
    ["comprehensive_profit_2_invoiced", 1047023],
  ]);

  for (const [formulaId, value] of expected) {
    assert.equal(calculateOwnerProfitFormula(auditReport, formulaId).value, value);
  }
});

test("applying a formula updates the report value and replaces formula-specific audit notes", () => {
  const comprehensive = applyOwnerProfitFormula(report, DEFAULT_OWNER_PROFIT_FORMULA_ID);
  assert.equal(comprehensive.profit.owner_profit, 4397435.3);

  const cash = applyOwnerProfitFormula(comprehensive, "cash_basis_owner_profit");
  assert.equal(cash.profit.owner_profit, -140009);
  assert.ok(!cash.audit.warnings.some((warning) => warning.includes("Company Capital already includes")));
  assert.ok(cash.audit.warnings.some((warning) => warning === "Existing report warning."));
});

test("formula recalculation stays unavailable when required fields are missing", () => {
  assert.equal(
    calculateOwnerProfitFormula({ ...report, kpis: { ...report.kpis, remaining_chemical: null } }).value,
    null,
  );
  assert.throws(() => calculateOwnerProfitFormula(report, "unknown"), /Unknown Owner Profit formula/);
  assert.throws(
    () => calculateOwnerProfitFormula(report, "owner_profit_no_double_count_net"),
    /Unknown Owner Profit formula/,
  );
});
