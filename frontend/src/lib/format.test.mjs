import test from "node:test";
import assert from "node:assert/strict";

import { today } from "./format.js";

test("today returns an ISO date for date inputs and API requests", () => {
  const value = today();
  assert.match(value, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10), value);
});
