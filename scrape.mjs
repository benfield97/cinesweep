import fs from "node:fs/promises";
import path from "node:path";
import { CITIES, CITY_IDS } from "./lib/cities.mjs";
import { cleanFilmTitle, filmKey, cityToday } from "./lib/utils.mjs";
import { enrichWithLetterboxd } from "./lib/letterboxd.mjs";

// Existing Melbourne core scrapers (default city = "melbourne")
import * as astor from "./scrapers/astor.mjs";
import * as thornbury from "./scrapers/thornbury.mjs";
import * as eclipse from "./scrapers/eclipse.mjs";
import * as sun from "./scrapers/sun.mjs";
import * as movingstory from "./scrapers/movingstory.mjs";
import * as nova from "./scrapers/nova.mjs";
import * as acmi from "./scrapers/acmi.mjs";

// New Australia-wide & regional scrapers
import * as palaceAu from "./scrapers/palace-au.mjs";
import * as dendy from "./scrapers/dendy.mjs";
import * as hoytsAu from "./scrapers/hoyts-au.mjs";
import * as readingAu from "./scrapers/reading-au.mjs";
import * as eventAu from "./scrapers/event-au.mjs";
import * as melbourneExtras from "./scrapers/melbourne-extras.mjs";
import * as sydneyIndies from "./scrapers/sydney-indies.mjs";
import * as canberraIndies from "./scrapers/canberra-indies.mjs";
import * as brisbaneIndies from "./scrapers/brisbane-indies.mjs";
import * as perthIndies from "./scrapers/perth-indies.mjs";
import * as adelaideIndies from "./scrapers/adelaide-indies.mjs";
import * as hobart from "./scrapers/hobart.mjs";
import * as darwin from "./scrapers/darwin.mjs";

const SCRAPERS = [
  // Multi-city national chains (arthouse / boutique)
  { name: "Palace Cinemas AU", mod: palaceAu },
  { name: "Dendy Cinemas AU", mod: dendy },

  // Multi-city national chains (major chains, tagged tier: "chain")
  { name: "HOYTS Cinemas AU", mod: hoytsAu },
  { name: "Reading Cinemas AU", mod: readingAu },
  { name: "Event / BCC Cinemas AU", mod: eventAu },

  // Melbourne core + extras
  { name: "The Astor Theatre", mod: astor, defaultCity: "melbourne" },
  { name: "Thornbury Picture House", mod: thornbury, defaultCity: "melbourne" },
  { name: "Eclipse Cinema", mod: eclipse, defaultCity: "melbourne" },
  { name: "Sun Theatre", mod: sun, defaultCity: "melbourne" },
  { name: "Lido / Classic / Cameo", mod: movingstory, defaultCity: "melbourne" },
  { name: "Cinema Nova", mod: nova, defaultCity: "melbourne" },
  { name: "ACMI", mod: acmi, defaultCity: "melbourne" },
  { name: "Melbourne Extras", mod: melbourneExtras, defaultCity: "melbourne" },

  // Regional city indies
  { name: "Sydney Indies", mod: sydneyIndies, defaultCity: "sydney" },
  { name: "Canberra Indies", mod: canberraIndies, defaultCity: "canberra" },
  { name: "Brisbane Indies", mod: brisbaneIndies, defaultCity: "brisbane" },
  { name: "Perth Indies", mod: perthIndies, defaultCity: "perth" },
  { name: "Adelaide Indies", mod: adelaideIndies, defaultCity: "adelaide" },
  { name: "Hobart Cinemas", mod: hobart, defaultCity: "hobart" },
  { name: "Darwin Cinemas", mod: darwin, defaultCity: "darwin" },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

function validateSession(s, defaultCity) {
  const city = (s.city || defaultCity || "").toLowerCase().trim();
  if (!city) return { ok: false, reason: "missing city" };
  if (!s.cinema || !String(s.cinema).trim()) return { ok: false, reason: "missing cinema" };
  if (!s.rawTitle || !String(s.rawTitle).trim()) return { ok: false, reason: "missing rawTitle" };
  if (!DATE_RE.test(String(s.date || ""))) return { ok: false, reason: `bad date: ${s.date}` };
  if (!TIME_RE.test(String(s.time || ""))) return { ok: false, reason: `bad time: ${s.time}` };
  if (!s.bookingUrl || !/^https?:\/\//i.test(String(s.bookingUrl))) {
    return { ok: false, reason: `bad bookingUrl: ${s.bookingUrl}` };
  }
  return {
    ok: true,
    session: {
      ...s,
      city,
      cinema: String(s.cinema).trim(),
      suburb: String(s.suburb || "").trim(),
      rawTitle: String(s.rawTitle).trim(),
      tags: Array.isArray(s.tags) ? s.tags : [],
    },
  };
}

function buildCityFilms(citySessions) {
  const filmMap = new Map();
  const seenSessions = new Set();

  for (const s of citySessions) {
    const cleaned = cleanFilmTitle(s.rawTitle);
    if (!cleaned.title) continue;

    const year = s.year || cleaned.year || null;
    const baseKey = filmKey(cleaned.title, null);
    let key = filmKey(cleaned.title, year);
    const baseFilm = filmMap.get(baseKey);
    if (!filmMap.has(key) && baseFilm && (!baseFilm.year || baseFilm.year === year)) {
      key = baseKey;
    }

    if (!filmMap.has(key)) {
      filmMap.set(key, {
        id: key,
        title: cleaned.title,
        year,
        director: null,
        runtime: s.runtime || null,
        poster: s.poster || null,
        genres: [],
        tagline: null,
        synopsis: s.synopsis || null,
        trailerEmbed: s.trailerEmbed || null,
        letterboxdRating: null,
        letterboxdRatingsCount: 0,
        letterboxdUrl: null,
        tags: new Set(),
        cinemas: new Set(),
        sessions: [],
      });
    }

    const film = filmMap.get(key);
    if (year && !film.year) film.year = year;
    if (s.poster && !film.poster) film.poster = s.poster;
    if (s.runtime && !film.runtime) film.runtime = s.runtime;
    if (s.synopsis && !film.synopsis) film.synopsis = s.synopsis;
    if (s.trailerEmbed && !film.trailerEmbed) film.trailerEmbed = s.trailerEmbed;

    const sessionTags = [...new Set([...cleaned.tags, ...(s.tags || [])])];
    for (const t of sessionTags) film.tags.add(t);
    film.cinemas.add(s.cinema);

    const dedupeKey = `${key}|${s.cinema}|${s.date}|${s.time}`;
    if (!seenSessions.has(dedupeKey)) {
      seenSessions.add(dedupeKey);
      film.sessions.push({
        cinema: s.cinema,
        suburb: s.suburb,
        date: s.date,
        time: s.time,
        bookingUrl: s.bookingUrl,
        tags: sessionTags,
      });
    }
  }

  return [...filmMap.values()];
}

function mergeCityFilms(rawFilms) {
  // Post-enrichment dedupe: merge films sharing a Letterboxd URL, or sharing the same title when one lacks a year
  const mergedMap = new Map();
  for (const f of rawFilms) {
    const titleOnlyKey = filmKey(f.title, null);
    let mergeKey = f.letterboxdUrl || filmKey(f.title, f.year);
    if (!mergedMap.has(mergeKey)) {
      const sibling = [...mergedMap.entries()].find(
        ([, existing]) =>
          (!existing.letterboxdUrl || !f.letterboxdUrl || existing.letterboxdUrl === f.letterboxdUrl) &&
          filmKey(existing.title, null) === titleOnlyKey &&
          (!existing.year || !f.year || existing.year === f.year)
      );
      if (sibling) mergeKey = sibling[0];
    }
    if (!mergedMap.has(mergeKey)) {
      mergedMap.set(mergeKey, f);
    } else {
      const target = mergedMap.get(mergeKey);
      if (f.poster && (!target.poster || !target.poster.includes("ltrbxd.com"))) {
        if (f.poster.includes("ltrbxd.com") || !target.poster) target.poster = f.poster;
      }
      if (f.director && !target.director) target.director = f.director;
      if (f.runtime && !target.runtime) target.runtime = f.runtime;
      if (f.year && !target.year) target.year = f.year;
      if (f.tagline && !target.tagline) target.tagline = f.tagline;
      if (f.synopsis && !target.synopsis) target.synopsis = f.synopsis;
      if (f.trailerEmbed && !target.trailerEmbed) target.trailerEmbed = f.trailerEmbed;
      if (f.letterboxdRating !== null && target.letterboxdRating === null) {
        target.letterboxdRating = f.letterboxdRating;
        target.letterboxdRatingsCount = f.letterboxdRatingsCount;
        target.letterboxdUrl = f.letterboxdUrl;
      }
      if (!target.genres.length) target.genres = f.genres;
      if (!target.letterboxdUrl) target.letterboxdUrl = f.letterboxdUrl;
      for (const t of f.tags) target.tags.add(t);
      for (const c of f.cinemas) target.cinemas.add(c);
      const existing = new Set(target.sessions.map((s) => `${s.cinema}|${s.date}|${s.time}`));
      for (const s of f.sessions) {
        const k = `${s.cinema}|${s.date}|${s.time}`;
        if (!existing.has(k)) {
          existing.add(k);
          target.sessions.push(s);
        }
      }
    }
  }
  return [...mergedMap.values()];
}

const CHAIN_PREFIXES = [
  "Hoyts ",
  "HOYTS ",
  "Reading Cinemas ",
  "Event Cinemas ",
  "BCC Cinemas ",
  "Village Cinemas Hobart",
  "Village Cinemas Eastlands",
  "Village Cinemas Glenorchy",
];

function classifyCinemaTier(name) {
  return CHAIN_PREFIXES.some((p) => name.startsWith(p)) ? "chain" : "indie";
}

function finalizeCityPayload(cityId, rawFilms, sourceStats, startedAt) {
  const cityMeta = CITIES[cityId];
  const cinemaMeta = new Map();
  let dedupedSessionCount = 0;

  const outputFilms = mergeCityFilms(rawFilms).map((f) => {
    f.sessions.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    dedupedSessionCount += f.sessions.length;
    for (const s of f.sessions) {
      if (!cinemaMeta.has(s.cinema)) {
        cinemaMeta.set(s.cinema, {
          name: s.cinema,
          suburb: s.suburb,
          tier: classifyCinemaTier(s.cinema),
          sessions: 0,
        });
      }
      cinemaMeta.get(s.cinema).sessions++;
    }
    return {
      id: f.id,
      title: f.title,
      year: f.year,
      director: f.director,
      runtime: f.runtime,
      poster: f.poster,
      genres: f.genres,
      tagline: f.tagline,
      synopsis: f.synopsis,
      trailerEmbed: f.trailerEmbed,
      letterboxdRating: f.letterboxdRating,
      letterboxdRatingsCount: f.letterboxdRatingsCount,
      letterboxdUrl: f.letterboxdUrl,
      tags: [...f.tags],
      cinemas: [...f.cinemas].sort(),
      sessions: f.sessions,
    };
  });

  outputFilms.sort((a, b) => {
    const ra = a.letterboxdRating ?? -1;
    const rb = b.letterboxdRating ?? -1;
    if (rb !== ra) return rb - ra;
    return b.sessions.length - a.sessions.length;
  });

  return {
    city: cityMeta,
    updatedAt: startedAt,
    today: cityToday(cityMeta.timeZone),
    totalFilms: outputFilms.length,
    totalSessions: dedupedSessionCount,
    ratedFilms: outputFilms.filter((f) => f.letterboxdRating !== null).length,
    cinemas: [...cinemaMeta.values()].sort((a, b) => a.name.localeCompare(b.name)),
    sources: sourceStats,
    films: outputFilms,
  };
}

async function main() {
  const skipLetterboxd = process.argv.includes("--no-letterboxd");
  const startedAt = new Date().toISOString();
  console.log(`[scrape-au] Starting Australia-wide cinema sweep (skipLetterboxd=${skipLetterboxd})...`);

  const byCity = new Map(CITY_IDS.map((id) => [id, []]));
  const nonCapitalCounts = new Map();
  const invalidSamples = [];
  const sourceStats = [];

  await Promise.all(
    SCRAPERS.map(async ({ name, mod, defaultCity }) => {
      const t0 = Date.now();
      try {
        const rows = await mod.scrape();
        let valid = 0;
        let invalid = 0;
        for (const r of rows || []) {
          const check = validateSession(r, defaultCity);
          if (!check.ok) {
            invalid++;
            if (invalidSamples.length < 20) invalidSamples.push({ scraper: name, reason: check.reason, row: r });
            continue;
          }
          const s = check.session;
          if (byCity.has(s.city)) {
            byCity.get(s.city).push(s);
          } else {
            nonCapitalCounts.set(s.city, (nonCapitalCounts.get(s.city) || 0) + 1);
          }
          valid++;
        }
        sourceStats.push({ name, ok: true, sessions: valid, invalid, ms: Date.now() - t0 });
        console.log(
          `  OK  ${name.padEnd(26)} ${String(valid).padStart(5)} valid${invalid ? ` (${invalid} invalid)` : ""} (${Date.now() - t0}ms)`
        );
      } catch (err) {
        sourceStats.push({ name, ok: false, error: err.message, sessions: 0, invalid: 0, ms: Date.now() - t0 });
        console.error(`  ERR ${name.padEnd(26)} ${err.message}`);
      }
    })
  );

  if (nonCapitalCounts.size > 0) {
    console.log("\n[scrape-au] Non-capital regional sessions returned (not in 8 capitals):");
    for (const [city, count] of nonCapitalCounts.entries()) {
      console.log(`  - ${city}: ${count}`);
    }
  }
  if (invalidSamples.length > 0) {
    console.log(`\n[scrape-au] Invalid row samples (${invalidSamples.length}):`);
    for (const sample of invalidSamples.slice(0, 10)) {
      console.log(`  - [${sample.scraper}] ${sample.reason}`);
    }
  }

  const outDir = path.resolve("public/data");
  await fs.mkdir(outDir, { recursive: true });

  const citiesIndex = [];
  let grandCinemas = 0;
  let grandSessions = 0;

  const cityFilms = new Map(CITY_IDS.map(id => [id, buildCityFilms(byCity.get(id))]));
  if (!skipLetterboxd) await enrichWithLetterboxd([...cityFilms.values()].flat());

  for (const [cityId, rawFilms] of cityFilms) {
    const payload = finalizeCityPayload(cityId, rawFilms, sourceStats, startedAt);
    await fs.writeFile(path.join(outDir, `${cityId}.json`), JSON.stringify(payload, null, 2));

    grandCinemas += payload.cinemas.length;
    grandSessions += payload.totalSessions;

    citiesIndex.push({
      ...CITIES[cityId],
      today: payload.today,
      totalFilms: payload.totalFilms,
      totalSessions: payload.totalSessions,
      cinemaCount: payload.cinemas.length,
      dataUrl: `/data/${cityId}.json`,
    });
  }

  await fs.writeFile(
    path.join(outDir, "cities.json"),
    JSON.stringify({ updatedAt: startedAt, totalCinemas: grandCinemas, totalSessions: grandSessions, cities: citiesIndex }, null, 2)
  );

  await fs.copyFile(path.join(outDir, "melbourne.json"), path.resolve("public/data.json"));

  console.log("\n=== AUSTRALIA-WIDE VERIFIED SUMMARY ===");
  for (const c of citiesIndex) {
    console.log(
      `  ${c.name.padEnd(11)} (${c.state.padEnd(3)}): ${String(c.cinemaCount).padStart(3)} cinemas | ${String(c.totalFilms).padStart(4)} films | ${String(c.totalSessions).padStart(5)} sessions`
    );
  }
  console.log(`  TOTAL          : ${String(grandCinemas).padStart(3)} cinemas | ${String(grandSessions).padStart(5)} deduped sessions`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
