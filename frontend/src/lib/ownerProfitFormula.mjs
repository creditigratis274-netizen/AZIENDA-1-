export const DEFAULT_OWNER_PROFIT_FORMULA_ID = "comprehensive_profit_2_invoiced";

export const OWNER_PROFIT_FORMULAS = [
  {
    id: "comprehensive_profit_2_invoiced",
    name: "Comprehensive Profit 2 (Invoiced)",
    expression: "TOTAL SALE + REMAINING CHEMICAL + COMPANY INVENTORY + STOCK VALUE",
    terms: [
      ["TOTAL SALE", "invoiced", 1],
      ["REMAINING CHEMICAL", "remaining_chemical", 1],
      ["COMPANY INVENTORY", "company_inventory", 1],
      ["STOCK VALUE", "stock_ready_to_sell", 1],
    ],
  },
  {
    id: "cash_basis_owner_profit",
    name: "Cash-Basis Owner Profit",
    expression: "PAYMENTS RECEIVED - GRV VALUE - EXPENSES (EXCLUDING SALARIES) - SALARIES",
    terms: [
      ["PAYMENTS RECEIVED", "payments_received", 1],
      ["GRV VALUE", "grv_value", -1],
      ["EXPENSES (EXCLUDING SALARIES)", "expenses_excluding_wages", -1],
      ["SALARIES", "wages", -1],
    ],
  },
  {
    id: "zuny_1",
    name: "ZUNY.1",
    expression: "SENDING INVOICES - GRV - EXPENSES (EXCLUDING SALARIES) - SALARIES",
    terms: [
      ["SENDING INVOICES", "invoiced", 1],
      ["GRV", "grv_value", -1],
      ["EXPENSES (EXCLUDING SALARIES)", "expenses_excluding_wages", -1],
      ["SALARIES", "wages", -1],
    ],
  },
];

function isAmount(value) {
  return value != null && Number.isFinite(Number(value));
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateOwnerProfitFormula(report, formulaId = DEFAULT_OWNER_PROFIT_FORMULA_ID) {
  const formula = OWNER_PROFIT_FORMULAS.find((item) => item.id === formulaId);
  if (!formula) throw new Error(`Unknown Owner Profit formula: ${formulaId}`);

  const wagesRow = (report.expenses?.rows || []).find((row) => row.name === "Wages");
  const values = {
    ...report.kpis,
    company_inventory: report.kpis?.company_inventory ?? report.kpis?.remaining_material,
    expenses_excluding_wages: report.profit?.owner_expenses_excluding_wages
      ?? (isAmount(report.expenses?.total) && isAmount(wagesRow?.amount)
        ? roundMoney(Number(report.expenses.total) - Number(wagesRow.amount))
        : null),
    total_expenses: report.expenses?.total,
    wages: report.profit?.owner_wages ?? wagesRow?.amount,
  };
  const components = formula.terms.map(([label, key, sign]) => ({
    label,
    sign: sign > 0 ? "+" : "-",
    value: isAmount(values[key]) ? Number(values[key]) : null,
  }));
  const result = components.every((item) => item.value != null)
    ? roundMoney(components.reduce(
      (total, item) => total + (item.sign === "+" ? item.value : -item.value),
      0,
    ))
    : null;
  return {
    id: formula.id,
    name: formula.name,
    expression: formula.expression,
    components,
    value: result,
  };
}

export function applyOwnerProfitFormula(report, formulaId) {
  const formula = calculateOwnerProfitFormula(report, formulaId);
  const formulaWarnings = [];
  const formulaNotes = [];
  if (formula.value == null) {
    const wages = report.profit?.owner_wages ?? report.expenses?.rows?.find((row) => row.name === "Wages")?.amount;
    if (isAmount(report.expenses?.total) && isAmount(wages) && Number(wages) > Number(report.expenses.total)) {
      formulaWarnings.push(
        "OWNER PROFIT is unavailable because Wages exceed Total Expenses; review payroll and expense records.",
      );
    } else {
      formulaWarnings.push(
        `${formula.name} is unavailable because one or more required report values are incomplete.`,
      );
    }
  }
  const warnings = (report.audit?.warnings || []).filter((warning) => (
    !warning.startsWith("OWNER PROFIT ")
    && !OWNER_PROFIT_FORMULAS.some((item) => warning.startsWith(`${item.name} is unavailable`))
  ));
  const checks = (report.audit?.checks || []).map((check) => (
    check.label?.includes("applies its selected formula")
      ? { ...check, label: `${formula.name} applies its selected formula`, status: formula.value == null ? "unavailable" : "pass", difference: 0 }
      : check
  ));
  return {
    ...report,
    profit: {
      ...report.profit,
      owner_profit: formula.value,
    },
    owner_profit_formula: formula,
    owner_profit_setting: {
      ...report.owner_profit_setting,
      owner_profit_formula_id: formula.id,
    },
    audit: {
      ...report.audit,
      warnings: [...warnings, ...formulaWarnings],
      checks,
      status: warnings.length || formulaWarnings.length ? "warning" : "pass",
    },
    notes: [
      ...(report.notes || []).filter((note) => !note.startsWith("OWNER PROFIT ")),
      ...formulaNotes,
    ],
  };
}
