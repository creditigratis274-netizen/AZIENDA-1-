import assert from "node:assert/strict";
import test from "node:test";

import { canAccessAssistant } from "./assistantAccess.mjs";

test("AI Chat access is limited to global owners and Junaid", () => {
  assert.equal(canAccessAssistant({ role: "global_owner" }), true);
  assert.equal(canAccessAssistant({ is_primary_owner: true, is_owner: true }), true);
  assert.equal(canAccessAssistant({
    is_global_worker: true,
    worker_role: "Junaid",
  }), true);
  assert.equal(canAccessAssistant({
    is_global_worker: true,
    worker_role: "Other Worker",
  }), false);
  assert.equal(canAccessAssistant({ role: "admin", is_owner: false }), false);
  assert.equal(canAccessAssistant({ is_worker: true, role: "owner" }), false);
});
