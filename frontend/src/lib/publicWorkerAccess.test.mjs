import test from "node:test";
import assert from "node:assert/strict";
import { isPublicWorkerAccessRequest } from "./publicWorkerAccess.mjs";

test("worker-link endpoints keep their own 401 handling", () => {
  assert.equal(isPublicWorkerAccessRequest("/worker-access/token/verify-pin"), true);
  assert.equal(isPublicWorkerAccessRequest("/api/worker-access/token/select-profile"), true);
  assert.equal(isPublicWorkerAccessRequest("/worker-access/token"), true);
  assert.equal(isPublicWorkerAccessRequest("/assistant/chat"), false);
});
