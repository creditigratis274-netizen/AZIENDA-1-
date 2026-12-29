import test from "node:test";
import assert from "node:assert/strict";
import {
  conventionalOperatingProfit,
  ownerDefinedMargin,
  ownerDefinedProfit,
  ownerDefinedProfitWithoutStock,
  percentChange,
  periodReportParams,
  recentMonthKeys,
} from "./financialIntelligence.mjs";

test("OWNER PROFIT adds outstanding, payments and stock before subtracting sales, expenses, GRV and salaries", () => {
  assert.equal(ownerDefinedProfit(412750.25, 125000, 742500, 2573513.78, 900000, 200000, 145320.5), -2538584.03);
});

test("Formula Zuny does not require or include stock value", () => {
  assert.equal(ownerDefinedProfitWithoutStock(412750.25, 125000, 2573513.78, 900000, 200000, 145320.5), -3281084.03);
  assert.equal(ownerDefinedProfitWithoutStock(100, null, 20, 10, 5, 2), null);
});

test("owner-defined profit and margin remain unavailable for incomplete or zero-sales data", () => {
  assert.equal(ownerDefinedProfit(100, null, 20, 10), null);
  assert.equal(ownerDefinedMargin(20, 0), null);
  assert.equal(ownerDefinedMargin(null, 100), null);
});

test("conventional operating profit excludes inventory purchases from expenses", () => {
  assert.equal(conventionalOperatingProfit(1000, 250, 100, 150), 500);
  assert.equal(conventionalOperatingProfit(1000, null, 100, 150), null);
});

test("financial report period filters produce company-local calendar ranges", () => {
  assert.deepEqual(periodReportParams("this-month", "", "", "2026-12-26"), {
    period: "monthly",
    value: "2026-12",
  });
  assert.deepEqual(periodReportParams("last-month", "", "", "2026-01-26"), {
    period: "monthly",
    value: "2025-12",
  });
  assert.deepEqual(periodReportParams("this-year", "", "", "2026-12-26"), {
    period: "yearly",
    value: "2026",
  });
  assert.deepEqual(periodReportParams("custom", "2026-03-01", "2026-03-31", "2026-12-26"), {
    period: "custom",
    start_date: "2026-03-01",
    end_date: "2026-03-31",
  });
});

test("recent months and growth handle year boundaries and zero baselines", () => {
  assert.deepEqual(recentMonthKeys("2026-02-20", 4), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  assert.equal(percentChange(110, 100), 10);
  assert.equal(percentChange(100, 0), null);
});
