// Resolve each cinema's lat/lon once using OpenStreetMap (Photon) and cache it.
// Known cinemas live in lib/cinema-coords.json; new cinemas discovered at scrape time
// are cached in data/cinema-coords-cache.json.
import fs from "node:fs/promises";
import path from "node:path";
import { CITIES } from "./cities.mjs";
import { mapLimit } from "./utils.mjs";

const SEED_PATH = path.resolve("lib/cinema-coords.json");
const RUNTIME_CACHE_PATH = path.resolve("data/cinema-coords-cache.json");
const MAX_CITY_DISTANCE_KM = 150;

export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return {};
  }
}

async function geocodeQuery(query, city) {
  const url = new URL("https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates");
  url.search = new URLSearchParams({
    f: "json",
    SingleLine: query,
    location: `${city.lon},${city.lat}`,
    maxLocations: "5",
  });
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Geocode ${res.status}`);
  const { candidates = [] } = await res.json();
  for (const c of candidates) {
    const lat = c.location?.y;
    const lon = c.location?.x;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (haversineKm(city.lat, city.lon, lat, lon) <= MAX_CITY_DISTANCE_KM) {
      return { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 };
    }
  }
  return null;
}

async function geocodeCinema(cityId, name, suburb) {
  const city = CITIES[cityId];
  if (!city) return null;
  const cleanSuburb = (suburb || "").trim();
  const queries = [
    [name, cleanSuburb, city.state, "Australia"].filter(Boolean).join(", "),
    [name, city.name, city.state, "Australia"].filter(Boolean).join(", "),
  ];
  if (cleanSuburb) {
    queries.push([cleanSuburb, city.state, "Australia"].join(", "));
  }
  for (const q of [...new Set(queries)]) {
    try {
      const coords = await geocodeQuery(q, city);
      if (coords) return coords;
    } catch {
      // Try next fallback query.
    }
  }
  return null;
}

/** Attach { lat, lon } to each cinema object in place, caching new lookups. */
export async function enrichCinemaCoords(cityId, cinemas, { writeSeed = false } = {}) {
  const seed = await readJson(SEED_PATH);
  const runtime = await readJson(RUNTIME_CACHE_PATH);
  const merged = { ...seed, ...runtime };

  const missing = cinemas.filter((c) => !merged[`${cityId}::${c.name}`]);
  if (missing.length) {
    console.log(`[coords] Geocoding ${missing.length} cinemas in ${cityId}...`);
    await mapLimit(missing, 3, async (c) => {
      const coords = await geocodeCinema(cityId, c.name, c.suburb);
      if (coords) {
        const key = `${cityId}::${c.name}`;
        merged[key] = coords;
        if (writeSeed) seed[key] = coords;
        else runtime[key] = coords;
      }
    });
    if (writeSeed) {
      const sorted = Object.fromEntries(Object.entries(seed).sort(([a], [b]) => a.localeCompare(b)));
      await fs.writeFile(SEED_PATH, JSON.stringify(sorted, null, 2) + "\n");
    } else if (Object.keys(runtime).length) {
      await fs.mkdir(path.dirname(RUNTIME_CACHE_PATH), { recursive: true });
      await fs.writeFile(RUNTIME_CACHE_PATH, JSON.stringify(runtime, null, 2) + "\n");
    }
  }

  for (const c of cinemas) {
    const coords = merged[`${cityId}::${c.name}`];
    if (coords) {
      c.lat = coords.lat;
      c.lon = coords.lon;
    }
  }
}
