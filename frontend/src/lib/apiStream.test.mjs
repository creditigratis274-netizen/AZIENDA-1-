import assert from "node:assert/strict";
import test from "node:test";
import { api } from "./api.js";

test("a completed streamed POST invalidates cached GET data", async () => {
  const globalNames = ["fetch", "localStorage", "sessionStorage", "window", "CustomEvent"];
  const originalGlobals = new Map(globalNames.map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]));
  const dispatchedEvents = [];

  Object.defineProperties(globalThis, {
    fetch: {
      configurable: true,
      value: async () => new Response(
        `data: ${JSON.stringify({ type: "done", session_id: "chat-1" })}\n\n`,
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      ),
    },
    localStorage: {
      configurable: true,
      value: { getItem: () => null },
    },
    sessionStorage: {
      configurable: true,
      value: { getItem: () => null },
    },
    window: {
      configurable: true,
      value: { dispatchEvent: (event) => dispatchedEvents.push(event.type) },
    },
    CustomEvent: {
      configurable: true,
      value: class CustomEvent {
        constructor(type) {
          this.type = type;
        }
      },
    },
  });

  try {
    await api.postStream("/assistant/chat", {}, () => {});
    assert.deepEqual(dispatchedEvents, ["erp:data-changed"]);
  } finally {
    for (const [name, descriptor] of originalGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});
