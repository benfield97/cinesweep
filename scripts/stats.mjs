const { CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token } = process.env;
const args = process.argv.slice(2);
const days = args.length ? Number(args[1]) : 7;
if (!accountId || !token || (args.length && (args.length !== 2 || args[0] !== "--days")) ||
    !Number.isSafeInteger(days) || days < 1) {
  console.error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Account Analytics Read), then run npm run stats -- [--days N] with a positive whole number.");
  process.exit(1);
}

// Column positions follow the writeDataPoint schema in worker.mjs.
const reports = [
  ["Totals by event", "blob1 AS event", "event"],
  ["Daily page views (UTC)", "formatDateTime(timestamp, '%Y-%m-%d') AS day", "day", "page_view"],
  ["Top films opened", "blob2 AS film", "film", "film_open"],
  ["Top films by booking clicks", "blob2 AS film", "film", "booking_click"],
  ["Top cinemas by booking clicks", "blob3 AS cinema", "cinema", "booking_click"],
  ["Top cities and countries", "blob9 AS city, blob10 AS country", "city, country", "page_view"],
  ["Page views by listing city", "blob13 AS listing_city", "listing_city", "page_view"],
  ["Booking clicks by listing city", "blob13 AS listing_city", "listing_city", "booking_click"],
  ["Top referrers (blank means direct or unavailable)", "blob8 AS referrer", "referrer", "page_view"],
  ["Device breakdown", "blob11 AS device", "device", "page_view"],
  ["Filter usage", "blob6 AS filter_type, blob7 AS filter_value", "filter_type, filter_value", "filter_change"],
];

try {
  for (const [title, columns, groups, event] of reports) {
    const sql = `SELECT ${columns}, SUM(_sample_interval) AS events
      FROM cinesweep_events WHERE timestamp >= NOW() - INTERVAL '${days}' DAY
      ${event ? `AND index1 = '${event}'` : ""}
      GROUP BY ${groups} ORDER BY ${groups === "day" ? "day ASC" : "events DESC LIMIT 20"}
      FORMAT JSON`;
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/analytics_engine/sql`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` }, body: sql,
    });
    if (!response.ok) throw new Error(`${title}: Cloudflare returned HTTP ${response.status}. ${await response.text()}`);
    console.log(title);
    console.table((await response.json()).data);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
