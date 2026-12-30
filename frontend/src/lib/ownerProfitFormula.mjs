export const DEFAULT_OWNER_PROFIT_FORMULA_ID = "custom_owner_formula";

export const OWNER_PROFIT_FORMULAS = [
  {
    id: DEFAULT_OWNER_PROFIT_FORMULA_ID,
    name: "Custom Owner Formula",
    expression: "CUSTOMER OUTSTANDING + PAYMENTS RECEIVED + STOCK READY TO SELL + COMPANY CAPITAL + SENDING INVOICE - (Total Expenses - Wages) - GRV VALUE - Wages",
    terms: [
      ["CUSTOMER OUTSTANDING", "customer_outstanding", 1],
      ["PAYMENTS RECEIVED", "payments_received", 1],
      ["STOCK READY TO SELL", "stock_ready_to_sell", 1],
      ["COMPANY CAPITAL", "company_capital", 1],
      ["SENDING INVOICE", "invoiced", 1],
      ["EXPENSES (EXCLUDING WAGES)", "expenses_excluding_wages", -1],
      ["GRV VALUE", "grv_value", -1],
      ["WAGES", "wages", -1],
    ],
  },
  {
    id: "owner_profit_no_double_count_net",
    name: "Owner Profit (No Double Count - Net)",
    expression: "CUSTOMER OUTSTANDING + PAYMENTS RECEIVED + STOCK READY TO SELL + (COMPANY CAPITAL_net - STOCK READY TO SELL) - SENDING INVOICE - Total Expenses - GRV VALUE",
    terms: [
      ["CUSTOMER OUTSTANDING", "customer_outstanding", 1],
      ["PAYMENTS RECEIVED", "payments_received", 1],
      ["STOCK READY TO SELL", "stock_ready_to_sell", 1],
      ["COMPANY CAPITAL_net", "company_capital", 1],
      ["STOCK READY TO SELL (netted from capital)", "stock_ready_to_sell", -1],
      ["SENDING INVOICE", "invoiced", -1],
      ["TOTAL EXPENSES", "total_expenses", -1],
      ["GRV VALUE", "grv_value", -1],
    ],
  },
  {
    id: "cash_basis_owner_profit",
    name: "Cash-Basis Owner Profit",
    expression: "PAYMENTS RECEIVED - GRV VALUE - Total Expenses",
    terms: [
      ["PAYMENTS RECEIVED", "payments_received", 1],
      ["GRV VALUE", "grv_value", -1],
      ["TOTAL EXPENSES", "total_expenses", -1],
    ],
  },
  {
    id: "comprehensive_profit_2_invoiced",
    name: "Comprehensive Profit 2 (Invoiced)",
    expression: "SENDING INVOICE + STOCK READY TO SELL + REMAINING MATERIAL - GRV VALUE - Total Expenses",
    terms: [
      ["SENDING INVOICE", "invoiced", 1],
      ["STOCK READY TO SELL", "stock_ready_to_sell", 1],
      ["REMAINING MATERIAL", "remaining_material", 1],
      ["GRV VALUE", "grv_value", -1],
      ["TOTAL EXPENSES", "total_expenses", -1],
    ],
  },
  {
    id: "comprehensive_profit_2b_collected",
    name: "Comprehensive Profit 2B (Collected)",
    expression: "PAYMENTS RECEIVED + STOCK READY TO SELL + REMAINING MATERIAL - GRV VALUE - Total Expenses",
    terms: [
      ["PAYMENTS RECEIVED", "payments_received", 1],
      ["STOCK READY TO SELL", "stock_ready_to_sell", 1],
      ["REMAINING MATERIAL", "remaining_material", 1],
      ["GRV VALUE", "grv_value", -1],
      ["TOTAL EXPENSES", "total_expenses", -1],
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
  if (formula.id === DEFAULT_OWNER_PROFIT_FORMULA_ID) {
    if (Number(formula.components.find((item) => item.label === "WAGES")?.value || 0) !== 0) {
      formulaWarnings.push(
        "OWNER PROFIT wage check: Wages are included in Total Expenses and are excluded from its expense subtotal before the separate Wages deduction.",
      );
    }
    formulaWarnings.push(
      "OWNER PROFIT capital check: Stock Ready to Sell is added separately as requested, although Company Capital already includes Stock Ready to Sell and Remaining Material (including Remaining Chemical & Glue).",
    );
    formulaNotes.push(
      "Custom Owner Formula adds Sending Invoice and subtracts GRV Value; the dashboard breakdown and PDF arithmetic check use these same signs.",
      "OWNER PROFIT excludes the Wages line from Total Expenses, then subtracts Wages separately so salaries are deducted once.",
      "OWNER PROFIT adds Stock Ready to Sell and Company Capital separately as requested; Company Capital already includes Stock Ready to Sell and Remaining Material, including Remaining Chemical & Glue.",
    );
  } else if (formula.id === "owner_profit_no_double_count_net") {
    formulaNotes.push(
      "OWNER PROFIT nets Stock Ready to Sell out of Company Capital before combining them, preventing the stock balance from being counted twice.",
    );
  }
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
