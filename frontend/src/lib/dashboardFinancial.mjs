import { fmtMoney } from "./format.js";

export function formatDashboardAmount(value, status) {
  if (status === "incomplete") return "Incomplete";
  if (
    !["available", "partial"].includes(status)
    || value === null
    || value === undefined
    || value === ""
    || !Number.isFinite(Number(value))
  ) {
    return "Unavailable";
  }
  return fmtMoney(Number(value));
}

export function compareDashboardAmounts(
  current,
  previous,
  currentStatus,
  previousStatus,
) {
  if (
    currentStatus !== "available"
    || previousStatus !== "available"
    || current === null
    || current === undefined
    || previous === null
    || previous === undefined
    || !Number.isFinite(Number(current))
    || !Number.isFinite(Number(previous))
  ) {
    return "Comparison unavailable";
  }

  const difference = Number(current) - Number(previous);
  if (difference === 0) return "No change vs previous period";
  return `${fmtMoney(Math.abs(difference))} ${difference > 0 ? "higher" : "lower"} vs previous period`;
}

export function validateDashboardResponse(response) {
  if (
    !response
    || typeof response !== "object"
    || !response.period_profit
    || typeof response.period_profit !== "object"
    || !response.previous_period_profit
    || typeof response.previous_period_profit !== "object"
  ) {
    throw new Error("Dashboard response is missing financial period data.");
  }
  return response;
}
