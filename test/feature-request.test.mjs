import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.mjs";

function makeReq(body, headers = {}) {
  return new Request("https://cinesweep.com/api/feature-request", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Origin": "https://cinesweep.com",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

test("feature-request rejects short ideas and cross-origin requests", async () => {
  const shortRes = await worker.fetch(makeReq({ idea: "hi" }), { GITHUB_ISSUES_TOKEN: "tok" });
  assert.equal(shortRes.status, 400);

  const originRes = await worker.fetch(
    makeReq({ idea: "Add IMAX filter" }, { Origin: "https://evil.example" }),
    { GITHUB_ISSUES_TOKEN: "tok" }
  );
  assert.equal(originRes.status, 403);
});

test("feature-request silently accepts honeypot submissions without calling GitHub", async () => {
  let called = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { called = true; return new Response("{}", { status: 201 }); };
  try {
    const res = await worker.fetch(
      makeReq({ idea: "Spam bot text here", website: "https://spam.example" }),
      { GITHUB_ISSUES_TOKEN: "tok" }
    );
    assert.equal(res.status, 200);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("feature-request posts a GitHub issue with title, body, and enhancement label", async () => {
  let captured = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ number: 1 }), { status: 201 });
  };
  try {
    const res = await worker.fetch(
      makeReq({ idea: "Add a filter for 35mm screenings\nWould love to spot film prints.", city: "melbourne", path: "/melbourne" }),
      { GITHUB_ISSUES_TOKEN: "ghp_test" }
    );
    assert.equal(res.status, 201);
    assert.equal(captured.url, "https://api.github.com/repos/benfield97/cinesweep/issues");
    assert.equal(captured.init.headers.Authorization, "Bearer ghp_test");
    const body = JSON.parse(captured.init.body);
    assert.equal(body.title, "Feature request: Add a filter for 35mm screenings");
    assert.match(body.body, /Would love to spot film prints/);
    assert.match(body.body, /melbourne · \/melbourne/);
    assert.deepEqual(body.labels, ["enhancement"]);
  } finally {
    globalThis.fetch = origFetch;
  }
});
