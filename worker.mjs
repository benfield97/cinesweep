import { CITIES } from "./lib/cities.mjs";

import {
  buildMeta, cinemaRouteFromPath, cityFromPath, filmSlug,
  findCinemaBySlug, findFilmBySlug, injectMeta, viewRouteFromPath,
} from "./lib/seo.mjs";
import {
  esc, renderCinemaGrid, renderCityStrip, renderInitialWall, renderViewFooter,
} from "./public/render.js";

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


async function readBoundedBody(request, maxBytes = 8192) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(maxBytes);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > buffer.length) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, length);
    length += value.length;
  }
  return new TextDecoder().decode(buffer.subarray(0, length));
}

async function submitFeatureRequest(request, env) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Invalid origin." }, { status: 403 });
  }
  if (!/^application\/json(;|$)/i.test(request.headers.get("content-type") || "")) {
    return Response.json({ error: "Invalid request format." }, { status: 400 });
  }
  const raw = await readBoundedBody(request, 8192);
  if (!raw) {
    return Response.json({ error: "Request was empty or too long." }, { status: 400 });
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON." }, { status: 400 });
  }
  // Hidden honeypot field: accept silently without creating an issue.
  if (typeof payload?.website === "string" && payload.website.trim()) {
    return Response.json({ ok: true }, { status: 200 });
  }
  const idea = typeof payload?.idea === "string" ? payload.idea.trim() : "";
  if (idea.length < 5 || idea.length > 2000) {
    return Response.json({ error: "Please write between 5 and 2000 characters." }, { status: 400 });
  }
  const token = env.GITHUB_ISSUES_TOKEN;
  if (!token) {
    return Response.json({ error: "Feature requests are not set up yet. Please email fieldben97@gmail.com." }, { status: 503 });
  }
  const firstLine = idea.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "Feature request";
  const title = `Feature request: ${firstLine.slice(0, 72)}`;
  const city = typeof payload?.city === "string" ? payload.city.slice(0, 40) : "";
  const pagePath = typeof payload?.path === "string" ? payload.path.slice(0, 120) : "/";
  const body = [
    idea,
    "",
    "---",
    `Submitted via cinesweep.com (${[city, pagePath].filter(Boolean).join(" · ") || "/"})`,
  ].join("\n");

  const ghRes = await fetch("https://api.github.com/repos/benfield97/cinesweep/issues", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "cinesweep-worker",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({ title, body, labels: ["enhancement"] }),
  });
  if (!ghRes.ok) {
    return Response.json({ error: "Could not save your request right now. Please email fieldben97@gmail.com." }, { status: 502 });
  }
  return Response.json({ ok: true }, { status: 201 });
}

async function listingPage(request, env, city, rawFilmSlug, rawCinemaSlug = null, view = null) {
  let film = null;
  let cinema = null;
  let data = null;
  const hintedCity = city || CITIES[detectCity(request.cf).nearestCity] || CITIES.melbourne;
  if (hintedCity) {
    const dataRes = await env.ASSETS.fetch(new Request(new URL(`/data/${hintedCity.id}.json`, request.url)));
    if (dataRes.ok) {
      data = await dataRes.json();
      if (city && rawCinemaSlug) cinema = findCinemaBySlug(data.cinemas, rawCinemaSlug);
      if (city && rawFilmSlug) film = findFilmBySlug(data.films, rawFilmSlug);
    }
  }
  if (rawCinemaSlug && !cinema) return env.ASSETS.fetch(request);
  const templateRequest = new Request(new URL("/", request.url), { method: "GET", headers: request.headers });
  // A city preview needs the whole template even on conditional or range requests.
  for (const key of ["if-none-match", "if-modified-since", "range"]) templateRequest.headers.delete(key);
  const template = await env.ASSETS.fetch(templateRequest);
  if (!template.ok) return template;
  const headers = new Headers(template.headers);
  let html = await template.text();
  if (city) {
    const cinemaFilms = cinema && data?.films ? data.films.filter(f => (f.cinemas || []).includes(cinema.name)) : null;
    const meta = buildMeta({ city, film, filmSlugValue: filmSlug(film), cinema, cinemaFilms, view });
    html = injectMeta(html, meta);
    headers.set("Link", `</data/${city.id}.json>; rel=preload; as=fetch; crossorigin`);
  } else {
    // The homepage can use the same city hint as /api/geo without a second trip.
    html = html.replace("<html ", `<html data-city-hint="${hintedCity.id}" `);
    headers.set("Cache-Control", "private, no-store");
  }

  // Server-render real links, heading, and initial listings using the shared renderer.
  const heading = view
    ? view.heading(hintedCity)
    : cinema
    ? `${cinema.name}${cinema.suburb ? `, ${cinema.suburb}` : ""}, ${hintedCity.name} screenings`
    : city
    ? `${city.name} screenings`
    : "Australian screenings";
  html = html.replace(
    '<h1 class="brand-meta" id="citySubtitle" role="status">Australian screenings</h1>',
    `<h1 class="brand-meta" id="citySubtitle" role="status">${esc(heading)}</h1>`
  );
  html = html.replace(
    '<div class="city-strip" id="cityStrip" role="group" aria-label="Choose city"></div>',
    `<div class="city-strip" id="cityStrip" role="group" aria-label="Choose city">${renderCityStrip(CITIES, city?.id || null)}</div>`
  );
  html = html.replace(
    '<footer class="view-footer" id="viewFooter"></footer>',
    `<footer class="view-footer" id="viewFooter">${renderViewFooter(hintedCity, view?.id || null)}</footer>`
  );
  if (data) {
    const selectedNames = cinema ? new Set([cinema.name]) : null;
    html = html.replace(
      '<div class="cinema-grid" id="cinemaGrid"></div>',
      `<div class="cinema-grid" id="cinemaGrid">${renderCinemaGrid(data.cinemas, hintedCity.id, { selectedNames })}</div>`
    );
    const isMobile = deviceClass(request.headers.get("user-agent") || "") === "mobile";
    const wallHtml = renderInitialWall({ data, city: hintedCity, cinema, view, isMobile });
    if (wallHtml) {
      html = html.replace(
        '<main id="wall" aria-busy="true">Loading screenings…</main>',
        `<main id="wall" aria-busy="false">${wallHtml}</main>`
      );
    }
  }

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
    if (pathname.length > 1 && pathname.endsWith("/")) {
      const clean = pathname.replace(/\/+$/, "");
      return Response.redirect(`${url.origin}${clean}${url.search}`, 301);
    }
    if (request.method === "GET" && pathname === "/api/geo") {
      const cf = request.cf || {};
      return Response.json({
        city: cf.city ?? null, region: cf.region ?? null, country: cf.country ?? null,
        lat: cf.latitude ?? null, lon: cf.longitude ?? null,
        ...detectCity(cf),
      }, { headers: { "Cache-Control": "no-store", "Vary": "CF-IPCountry" } });
    }
    if (request.method === "POST" && pathname === "/api/feature-request") {
      return submitFeatureRequest(request, env);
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
      if (city || pathname === "/") return listingPage(request, env, city, url.searchParams.get("film"));
      const viewRoute = viewRouteFromPath(pathname);
      if (viewRoute) {
        return listingPage(request, env, viewRoute.city, url.searchParams.get("film"), null, viewRoute.view);
      }
      const cinemaRoute = cinemaRouteFromPath(pathname);
      if (cinemaRoute) {
        return listingPage(request, env, cinemaRoute.city, url.searchParams.get("film"), cinemaRoute.cinemaSlug);
      }
    }
    return env.ASSETS.fetch(request);
  },
};
