import { CITIES } from "./lib/cities.mjs";

import {
  buildMeta, cinemaRouteFromPath, cityFromPath, filmSlug,
  findCinemaBySlug, findFilmBySlug, injectMeta,
} from "./lib/seo.mjs";

const REDIRECT_HOSTS = new Set([
  "www.cinesweep.com",
  "cinesweep.beninthefield.com",
  "melbfilmscreenings.beninthefield.com",
]);

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function detectCity(cf) {
  if (!cf || cf.country !== "AU") {
    return { nearestCity: "melbourne", source: "default", distanceKm: null };
  }

  // 1. Prefer exact coordinates (handles border towns & ACT/NSW cleanly)
  const lat = String(cf.latitude ?? "").trim() ? Number(cf.latitude) : NaN;
  const lon = String(cf.longitude ?? "").trim() ? Number(cf.longitude) : NaN;
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    let best = null;
    let bestKm = Infinity;
    for (const c of Object.values(CITIES)) {
      const km = haversineKm(lat, lon, c.lat, c.lon);
      if (km < bestKm) {
        bestKm = km;
        best = c.id;
      }
    }
    if (best) return { nearestCity: best, source: "cf-coords", distanceKm: Math.round(bestKm) };
  }

  // 2. Fallback to AU state / territory code
  const state = String(cf.regionCode || "").toUpperCase();
  const stateCity = Object.values(CITIES).find(city => city.state === state);
  if (stateCity) return { nearestCity: stateCity.id, source: "cf-region", distanceKm: null };

  return { nearestCity: "melbourne", source: "default", distanceKm: null };
}

const events = new Set(["page_view", "film_open", "booking_click", "letterboxd_click", "filter_change", "share_click"]);

function referrer(value) {
  if (typeof value === "string" && /^src:[a-z0-9_-]{1,60}$/i.test(value)) return value.toLowerCase();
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
  // referrer host/path, visitor city, country, device class, viewport band or rating. blob13 is the listing city.
  const fields = [
    p.event, p.film, p.cinema, p.date, p.time, p.filterType, p.filterValue,
    referrer(p.referrer), request.cf?.city, request.cf?.country,
    deviceClass(request.headers.get("user-agent") || ""), p.extra ?? String(p.rating ?? ""), p.city,
  ];
  env.EVENTS.writeDataPoint({
    indexes: [p.event],
    blobs: fields.map(value => typeof value === "string" ? value.slice(0, 128) : ""),
    doubles: [1, rating],
  });
}

async function cityPage(request, env, city, rawFilmSlug, rawCinemaSlug = null) {
  let film = null;
  let cinema = null;
  if (rawFilmSlug || rawCinemaSlug) {
    const dataRes = await env.ASSETS.fetch(new Request(new URL(`/data/${city.id}.json`, request.url)));
    if (dataRes.ok) {
      const data = await dataRes.json();
      if (rawCinemaSlug) cinema = findCinemaBySlug(data.cinemas, rawCinemaSlug);
      if (rawFilmSlug) film = findFilmBySlug(data.films, rawFilmSlug);
    }
  }
  if (rawCinemaSlug && !cinema) return env.ASSETS.fetch(request);
  const templateRequest = new Request(new URL("/", request.url), { method: "GET", headers: request.headers });
  // A city preview needs the whole template even on conditional or range requests.
  for (const key of ["if-none-match", "if-modified-since", "range"]) templateRequest.headers.delete(key);
  const template = await env.ASSETS.fetch(templateRequest);
  if (!template.ok) return template;
  const meta = buildMeta({ city, film, filmSlugValue: filmSlug(film), cinema });
  const html = injectMeta(await template.text(), meta);
  const headers = new Headers(template.headers);
  for (const key of ["etag", "content-length", "content-encoding", "last-modified", "accept-ranges"]) headers.delete(key);
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(request.method === "HEAD" ? null : html, { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (REDIRECT_HOSTS.has(url.hostname)) {
      return Response.redirect(`https://cinesweep.com${url.pathname}${url.search}`, 301);
    }
    const { pathname } = url;
    if (request.method === "GET" && pathname === "/api/geo") {
      const cf = request.cf || {};
      return Response.json({
        city: cf.city ?? null, region: cf.region ?? null, country: cf.country ?? null,
        lat: cf.latitude ?? null, lon: cf.longitude ?? null,
        ...detectCity(cf),
      }, { headers: { "Cache-Control": "no-store", "Vary": "CF-IPCountry" } });
    }
    if (request.method === "POST" && pathname === "/api/event") {
      try {
        await record(request, env);
      } catch {
        // Analytics failures must never interrupt navigation.
      }
      return new Response(null, { status: 204 });
    }
    if (request.method === "GET" || request.method === "HEAD") {
      const cityId = url.searchParams.get("city");
      const city = pathname === "/"
        ? (Object.hasOwn(CITIES, cityId) ? CITIES[cityId] : null)
        : cityFromPath(pathname);
      if (city) return cityPage(request, env, city, url.searchParams.get("film"));
      const cinemaRoute = cinemaRouteFromPath(pathname);
      if (cinemaRoute) {
        return cityPage(request, env, cinemaRoute.city, url.searchParams.get("film"), cinemaRoute.cinemaSlug);
      }
    }
    return env.ASSETS.fetch(request);
  },
};
