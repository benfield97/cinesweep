import test from "node:test";
import assert from "node:assert/strict";
import { fetchRetry, mapLimitSettled } from "../lib/utils.mjs";

test("fetchRetry retries transient 5xx and network errors, not 404", async () => {
  let calls = 0;
  const res = await fetchRetry("https://example.com", {}, {
    retries: 2, backoffMs: 1,
    fetchImpl: async () => {
      calls++;
      if (calls === 1) throw new Error("fetch failed");
      if (calls === 2) return { status: 503, body: { cancel: async () => {} } };
      return { status: 200 };
    },
  });
  assert.equal(res.status, 200);
  assert.equal(calls, 3);

  let notFoundCalls = 0;
  const res404 = await fetchRetry("https://example.com/missing", {}, {
    retries: 2, backoffMs: 1,
    fetchImpl: async () => { notFoundCalls++; return { status: 404 }; },
  });
  assert.equal(res404.status, 404);
  assert.equal(notFoundCalls, 1);
});

test("mapLimitSettled skips failing items and keeps fulfilled results", async () => {
  const out = await mapLimitSettled([1, 2, 3], 2, async n => {
    if (n === 2) throw new Error("HTTP 404");
    return n * 10;
  }, "test");
  assert.deepEqual(out, [10, 30]);
});
