import assert from "node:assert/strict";
import test from "node:test";
import { scrape } from "../scrapers/palace-au.mjs";

test("Palace timestamps are local even with a Z, including late and midnight sessions", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-12T06:00:00Z") });
  const cinemas = [
    { slug: "palace-james-st", cinemaId: "120", region: "QLD", title: "Palace James St Cinema" },
    { slug: "palace-balwyn", cinemaId: "42", region: "VIC", title: "Palace Balwyn" },
  ];
  t.mock.method(globalThis, "fetch", async (url) => {
    const venue = cinemas.find(c => url.endsWith(c.slug));
    const sessions = venue && [
      { cinemaId: venue.cinemaId, sessionId: "325455", date: "2026-12-12T18:45:00.000Z" },
      { cinemaId: venue.cinemaId, sessionId: "325456", date: "2026-12-13T00:05:00.000Z" },
    ];
    const pageProps = venue ? { sessions: [{ title: "You Can See Everything", sessions }] } : { cinemas };
    return new Response(`<script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps } })}</script>`);
  });

  const rows = await scrape();
  for (const { title } of cinemas) {
    assert.deepEqual(rows.filter(s => s.cinema === title).map(s => [s.date, s.time]), [
      ["2026-12-12", "18:45"],
      ["2026-12-13", "00:05"],
    ]);
  }
});
