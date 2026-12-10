import assert from "node:assert/strict";
import test from "node:test";
import { priceForSession } from "../lib/cinema-prices.mjs";

test("Cinema Nova Cheap Monday uses before/after 4pm tiers and standard adult other days", () => {
  // 2026-12-14 is a Monday, 2026-12-12 is a Saturday
  assert.equal(priceForSession("Cinema Nova", "2026-12-14", "14:00", []), 8);
  assert.equal(priceForSession("Cinema Nova", "2026-12-14", "18:30", []), 11);
  assert.equal(priceForSession("Cinema Nova", "2026-12-12", "18:30", []), 25.5);
});

test("Special format tags use format rates and Q&A events return null", () => {
  assert.equal(priceForSession("Hoyts Melbourne Central", "2026-12-12", "19:00", ["Xtremescreen"]), 30);
  assert.equal(priceForSession("Hoyts Melbourne Central", "2026-12-12", "19:00", ["D-BOX"]), 34);
  assert.equal(priceForSession("IMAX Melbourne", "2026-12-15", "19:00", ["IMAX"]), 23); // Tuesday cheap IMAX
  assert.equal(priceForSession("IMAX Melbourne", "2026-12-15", "19:00", ["70mm"]), 47); // 70mm overrides
  assert.equal(priceForSession("Cinema Nova", "2026-12-12", "19:00", ["Q&A"]), null);
});

test("Free venues return 0 and Palace chain covers Pentridge, Kino, and State Cinema", () => {
  assert.equal(priceForSession("Art Gallery of NSW", "2026-12-12", "14:00", []), 0);
  assert.equal(priceForSession("Pentridge Cinema", "2026-12-14", "19:00", []), 12); // Mon cheap
  assert.equal(priceForSession("State Cinema", "2026-12-12", "19:00", []), 23);
});
