#!/usr/bin/env node
// Organic traffic & SEO outcome scorecard for CineSweep.
// Pulls Cloudflare Workers Analytics Engine metrics + latest GSC snapshot.

import { existsSync, readFileSync } from "node:fs";

const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = process.env;
if (!accountId || !token) {
  console.error("Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN.");
  process.exit(1);
}

async function cfQuery(sql) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/analytics_engine/sql`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: sql,
  });
  if (!res.ok) throw new Error(`Cloudflare HTTP ${res.status}: ${await res.text()}`);
  return (await res.json()).data;
}

async function windowSummary(days) {
  const totals = await cfQuery(`
    SELECT blob1 AS event, SUM(_sample_interval) AS events
    FROM cinesweep_events
    WHERE timestamp >= NOW() - INTERVAL '${days}' DAY
    GROUP BY event FORMAT JSON
  `);
  const organic = await cfQuery(`
    SELECT blob8 AS referrer, SUM(_sample_interval) AS events
    FROM cinesweep_events
    WHERE timestamp >= NOW() - INTERVAL '${days}' DAY
      AND index1 = 'page_view'
      AND (
        blob8 LIKE '%google.%' OR blob8 LIKE '%bing.%' OR
        blob8 LIKE '%duckduckgo.%' OR blob8 LIKE '%yahoo.%' OR
        blob8 LIKE '%ecosia.%' OR blob8 LIKE '%brave.%'
      )
    GROUP BY referrer ORDER BY events DESC LIMIT 20 FORMAT JSON
  `);
  const byEvent = Object.fromEntries(totals.map(r => [r.event, Number(r.events)]));
  const organicViews = organic.reduce((sum, r) => sum + Number(r.events), 0);
  return { days, byEvent, organicViews, organic };
}

async function main() {
  const [w7, w28] = await Promise.all([windowSummary(7), windowSummary(28)]);
  console.log("=== CineSweep SEO Outcome Scorecard ===");
  for (const w of [w7, w28]) {
    const pv = w.byEvent.page_view || 0;
    const fo = w.byEvent.film_open || 0;
    const bc = w.byEvent.booking_click || 0;
    console.log(`\nCloudflare (${w.days}d): page_view=${pv}, organic_search_views=${w.organicViews}, film_open=${fo}, booking_click=${bc}`);
    if (w.organic.length) {
      for (const row of w.organic) console.log(`  organic referrer: ${row.referrer} (${row.events})`);
    }
  }
  const gscPath = new URL("../seo-dept/gsc-latest.json", import.meta.url);
  if (existsSync(gscPath)) {
    const gsc = JSON.parse(readFileSync(gscPath, "utf8"));
    console.log(`\nGSC Snapshot (captured ${gsc.capturedAt}, perf ${gsc.performance?.window}):`);
    console.log(`  Clicks: ${gsc.performance?.clicks}, Impressions: ${gsc.performance?.impressions}, CTR: ${gsc.performance?.ctrPercent}%, Avg Pos: ${gsc.performance?.avgPosition}`);
    console.log(`  Indexing (${gsc.indexingAsOf}): ${gsc.indexing?.indexed} indexed / ${gsc.indexing?.notIndexed} not indexed`);
  }
}

main().catch(err => {
  console.error("Scorecard error:", err.message);
  process.exit(1);
});
