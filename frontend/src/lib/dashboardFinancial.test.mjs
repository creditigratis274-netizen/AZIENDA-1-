import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compareDashboardAmounts,
  formatDashboardAmount,
  validateDashboardResponse,
} from "./dashboardFinancial.mjs";

test("dashboard financial values distinguish verified zero from incomplete data", () => {
  assert.equal(formatDashboardAmount(0, "available"), "R 0.00");
  assert.equal(formatDashboardAmount(12.5, "partial"), "R 12.50");
  assert.equal(formatDashboardAmount(null, "incomplete"), "Incomplete");
  assert.equal(formatDashboardAmount(null, "available"), "Unavailable");
  assert.equal(formatDashboardAmount(25, "restricted"), "Unavailable");
});

test("dashboard comparisons are unavailable unless both periods are complete", () => {
  assert.equal(
    compareDashboardAmounts(500, 300, "available", "available"),
    "R 200.00 higher vs previous period",
  );
  assert.equal(
    compareDashboardAmounts(0, 0, "available", "available"),
    "No change vs previous period",
  );
  assert.equal(
    compareDashboardAmounts(500, null, "available", "incomplete"),
    "Comparison unavailable",
  );
  assert.equal(
    compareDashboardAmounts(500, 300, "partial", "available"),
    "Comparison unavailable",
  );
});

test("dashboard response validation rejects missing financial periods", () => {
  const response = {
    period_profit: { total_invoiced: 0 },
    previous_period_profit: { total_invoiced: 0 },
  };
  assert.equal(validateDashboardResponse(response), response);
  assert.throws(
    () => validateDashboardResponse({ period_profit: {} }),
    /missing financial period data/,
  );
});
