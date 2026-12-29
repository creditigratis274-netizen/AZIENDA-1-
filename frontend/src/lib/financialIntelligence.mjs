function finiteAmount(value) {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

export function ownerDefinedProfit(outstanding, paymentsReceived, stockValue, sales, expenses, grv, salaries) {
  const values = [outstanding, paymentsReceived, stockValue, sales, expenses, grv, salaries].map(finiteAmount);
  if (values.some((value) => value === null)) return null;
  return Math.round((
    values[0] + values[1] + values[2]
    - values[3] - values[4] - values[5] - values[6]
    + Number.EPSILON
  ) * 100) / 100;
}

export function ownerDefinedProfitWithoutStock(outstanding, paymentsReceived, sales, expenses, grv, salaries) {
  const values = [outstanding, paymentsReceived, sales, expenses, grv, salaries].map(finiteAmount);
  if (values.some((value) => value === null)) return null;
  return Math.round((
    values[0] + values[1] - values[2] - values[3] - values[4] - values[5]
    + Number.EPSILON
  ) * 100) / 100;
}

export function ownerDefinedMargin(actualProfit, sales) {
  const profit = finiteAmount(actualProfit);
  const revenue = finiteAmount(sales);
  if (profit === null || revenue === null || revenue === 0) return null;
  return Math.round((profit / revenue * 100 + Number.EPSILON) * 100) / 100;
}

export function conventionalOperatingProfit(sales, cogs, operatingExpenses, salaries) {
  const values = [sales, cogs, operatingExpenses, salaries].map(finiteAmount);
  if (values.some((value) => value === null)) return null;
  return Math.round((values[0] - values[1] - values[2] - values[3] + Number.EPSILON) * 100) / 100;
}

export function periodReportParams(period, customStart, customEnd, currentDate) {
  const [year, month] = currentDate.split("-").map(Number);
  if (period === "this-month") {
    return { period: "monthly", value: `${year}-${String(month).padStart(2, "0")}` };
  }
  if (period === "last-month") {
    const previous = new Date(Date.UTC(year, month - 2, 15));
    return {
      period: "monthly",
      value: `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}`,
    };
  }
  if (period === "this-year") return { period: "yearly", value: String(year) };
  return { period: "custom", start_date: customStart, end_date: customEnd };
}

export function recentMonthKeys(endDate, count = 5) {
  const [year, month] = endDate.split("-").map(Number);
  if (!year || !month || month > 12) return [];
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - (count - index - 1), 15));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export function percentChange(current, previous) {
  const currentAmount = finiteAmount(current);
  const previousAmount = finiteAmount(previous);
  if (currentAmount === null || previousAmount === null || previousAmount === 0) return null;
  return Math.round(((currentAmount - previousAmount) / Math.abs(previousAmount) * 100 + Number.EPSILON) * 10) / 10;
}
