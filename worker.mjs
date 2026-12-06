const events = new Set(["page_view", "film_open", "booking_click", "letterboxd_click", "filter_change"]);

function referrer(value) {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") return url.host + url.pathname;
  } catch {
    // Direct visits have no referrer.
  }
  return "";
}

function deviceClass(agent) {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(agent)) return "tablet";
  if (/Mobile|iPhone|Android/i.test(agent)) return "mobile";
  return "desktop";
}

async function record(request, env) {
  const origin = request.headers.get("origin");
  if (!env.EVENTS || (origin && origin !== new URL(request.url).origin)) return;
  if (!/^(application\/json|text\/plain)(;|$)/i.test(request.headers.get("content-type") || "")) return;
  // Bound the body even for chunked requests without a Content-Length.
  const reader = request.body?.getReader();
  if (!reader) return;
  const buffer = new Uint8Array(8192);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > buffer.length) {
      await reader.cancel();
      return;
    }
    buffer.set(value, length);
    length += value.length;
  }
  const p = JSON.parse(new TextDecoder().decode(buffer.subarray(0, length)));
  if (!events.has(p?.event)) return;
  const rating = Number.isFinite(p.rating) ? p.rating : 0;
  // blob1..12: event, film, cinema, date, time, filter type, filter value,
  // referrer host/path, visitor city, country, device class, viewport band or rating.
  const fields = [
    p.event, p.film, p.cinema, p.date, p.time, p.filterType, p.filterValue,
    referrer(p.referrer), request.cf?.city, request.cf?.country,
    deviceClass(request.headers.get("user-agent") || ""), p.extra ?? String(p.rating ?? ""),
  ];
  env.EVENTS.writeDataPoint({
    indexes: [p.event],
    blobs: fields.map(value => typeof value === "string" ? value.slice(0, 128) : ""),
    doubles: [1, rating],
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === "melbfilmscreenings.beninthefield.com") {
      return Response.redirect(`https://cinesweep.beninthefield.com${url.pathname}${url.search}`, 301);
    }
    const { pathname } = url;
    if (request.method === "GET" && pathname === "/api/geo") {
      const cf = request.cf || {};
      return Response.json({
        city: cf.city ?? null, region: cf.region ?? null, country: cf.country ?? null,
        lat: cf.latitude ?? null, lon: cf.longitude ?? null,
      }, { headers: { "Cache-Control": "no-store" } });
    }
    if (request.method === "POST" && pathname === "/api/event") {
      try {
        await record(request, env);
      } catch {
        // Analytics failures must never interrupt navigation.
      }
      return new Response(null, { status: 204 });
    }
    return env.ASSETS.fetch(request);
  },
};
