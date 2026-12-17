import fs from "node:fs/promises";
import path from "node:path";
import { CITIES, CITY_IDS } from "./lib/cities.mjs";
import { cleanFilmTitle, stripStudioPrefix, filmKey, cityToday, directorNames, isRepertoryScreening } from "./lib/utils.mjs";
import { enrichFilms, splitDoubleBills, timeBills } from "./lib/film-lookup.mjs";
import { enrichCinemaCoords } from "./lib/cinema-coords.mjs";
import { priceForSession } from "./lib/cinema-prices.mjs";
import { buildSitemapXml } from "./lib/seo.mjs";

// Existing Melbourne core scrapers (default city = "melbourne")
import { scrape as astor } from "./scrapers/astor.mjs";
import { brunswick, thornbury } from "./scrapers/picture-houses.mjs";
import { scrape as eclipse } from "./scrapers/eclipse.mjs";
import { scrape as sun } from "./scrapers/sun.mjs";
import { scrape as movingstory } from "./scrapers/movingstory.mjs";
import { scrape as nova } from "./scrapers/nova.mjs";
import { scrape as acmi } from "./scrapers/acmi.mjs";

// New Australia-wide & regional scrapers
import { scrape as palaceAu } from "./scrapers/palace-au.mjs";
import { scrape as dendy } from "./scrapers/dendy.mjs";
import { scrape as hoytsAu } from "./scrapers/hoyts-au.mjs";
import { scrape as readingAu } from "./scrapers/reading-au.mjs";
import { scrape as eventAu } from "./scrapers/event-au.mjs";
import { scrape as melbourneExtras } from "./scrapers/melbourne-extras.mjs";
import { scrape as sydneyIndies } from "./scrapers/sydney-indies.mjs";
import { scrape as canberraIndies } from "./scrapers/canberra-indies.mjs";
import { scrape as brisbaneIndies } from "./scrapers/brisbane-indies.mjs";
import { scrape as perthIndies } from "./scrapers/perth-indies.mjs";
import { scrape as adelaideIndies } from "./scrapers/adelaide-indies.mjs";
import { scrape as hobart } from "./scrapers/hobart.mjs";
import { scrape as gala } from "./scrapers/gala.mjs";
import { scrape as darwin } from "./scrapers/darwin.mjs";

const SCRAPERS = [
  // Multi-city national chains (arthouse / boutique)
  { name: "Palace Cinemas AU", scrape: palaceAu },
  { name: "Dendy Cinemas AU", scrape: dendy },

  // Multi-city national chains (major chains, tagged tier: "chain")
  { name: "HOYTS Cinemas AU", scrape: hoytsAu },
  { name: "Reading Cinemas AU", scrape: readingAu },
  { name: "Event / BCC Cinemas AU", scrape: eventAu },

  // Melbourne core + extras
  { name: "The Astor Theatre", scrape: astor, defaultCity: "melbourne" },
  { name: "Brunswick Picture House", scrape: brunswick, defaultCity: "melbourne" },
  { name: "Thornbury Picture House", scrape: thornbury, defaultCity: "melbourne" },
  { name: "Eclipse Cinema", scrape: eclipse, defaultCity: "melbourne" },
  { name: "Sun Theatre", scrape: sun, defaultCity: "melbourne" },
  { name: "Lido / Classic / Cameo", scrape: movingstory, defaultCity: "melbourne" },
  { name: "Cinema Nova", scrape: nova, defaultCity: "melbourne" },
  { name: "ACMI", scrape: acmi, defaultCity: "melbourne" },
  { name: "Melbourne Extras", scrape: melbourneExtras, defaultCity: "melbourne" },

  // Regional city indies
  { name: "Sydney Indies", scrape: sydneyIndies, defaultCity: "sydney" },
  { name: "Canberra Indies", scrape: canberraIndies, defaultCity: "canberra" },
  { name: "Brisbane Indies", scrape: brisbaneIndies, defaultCity: "brisbane" },
  { name: "Perth Indies", scrape: perthIndies, defaultCity: "perth" },
  { name: "Adelaide Indies", scrape: adelaideIndies, defaultCity: "adelaide" },
  { name: "Hobart Cinemas", scrape: hobart, defaultCity: "hobart" },
  { name: "Gala Cinema", scrape: gala, defaultCity: "wollongong" },
  { name: "Darwin Cinemas", scrape: darwin, defaultCity: "darwin" },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function validateSession(s, defaultCity) {
  const city = (s.city || defaultCity || "").toLowerCase().trim();
  if (!city) return { ok: false, reason: "missing city" };
  if (!s.cinema || !String(s.cinema).trim()) return { ok: false, reason: "missing cinema" };
  if (!s.rawTitle || !String(s.rawTitle).trim()) return { ok: false, reason: "missing rawTitle" };
  if (!DATE_RE.test(s.date) || new Date(s.date).toJSON()?.slice(0, 10) !== s.date) return { ok: false, reason: `bad date: ${s.date}` };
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

function preferUnprefixedTitle(film, title) {
  if (stripStudioPrefix(film.title) !== film.title && stripStudioPrefix(title) === title &&
      filmKey(film.title) === filmKey(title)) film.title = title;
}

export function buildCityFilms(citySessions) {
  // Keep the Astor programme once, including every film covered by its Palace ticket.
  const tickets = new Set(citySessions.map(s => s.palaceTicket).filter(Boolean));
  citySessions = citySessions.filter(s => !tickets.has(s.bookingUrl));
  const filmMap = new Map();
  const seenSessions = new Set();

  // Two feeds can advertise the same screening with different release dates.
  // A venue's credited director and production year identify that particular show.
  const creditedShows = new Map();
  function showKey(row, title) {
    return JSON.stringify([filmKey(title), row.cinema, row.date, row.time]);
  }
  for (const row of citySessions) {
    if (row.director && row.year) creditedShows.set(showKey(row, cleanFilmTitle(row.rawTitle).title), row);
  }
  for (const s of citySessions) {
    const cleaned = cleanFilmTitle(s.rawTitle);
    if (!cleaned.title) continue;

    const credit = creditedShows.get(showKey(s, cleaned.title));
    const year = credit?.year || s.year || cleaned.year || null;
    const sessionTags = [...new Set([...cleaned.tags, ...(s.tags || [])])];
    const repertory = !year && isRepertoryScreening({ cinemas: [s.cinema], tags: sessionTags });
    const key = filmKey(cleaned.title, year) + (repertory ? "::rep" : "");

    if (!filmMap.has(key)) {
      filmMap.set(key, {
        id: key,
        repertory: year ? undefined : repertory,
        title: cleaned.title,
        year,
        director: s.director || null,
        runtime: s.runtime || null,
        poster: s.poster || null,
        genres: [],
        tagline: null,
        synopsis: s.synopsis || null,
        trailerEmbed: s.trailerEmbed || null,
        letterboxdRating: null,
        letterboxdRatingsCount: 0,
        letterboxdUrl: null,
        tmdbRating: null,
        tmdbRatingsCount: 0,
        tmdbUrl: null,
        tags: new Set(),
        cinemas: new Set(),
        sessions: [],
      });
    }

    const film = filmMap.get(key);
    preferUnprefixedTitle(film, cleaned.title);
    if (s.director && !film.director) film.director = s.director;
    if (s.poster && !film.poster) film.poster = s.poster;
    if (s.runtime && !film.runtime) film.runtime = s.runtime;
    if (s.synopsis && !film.synopsis) film.synopsis = s.synopsis;
    if (s.trailerEmbed && !film.trailerEmbed) film.trailerEmbed = s.trailerEmbed;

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
        ...(s.bill && { bill: s.bill }),
        bookingUrl: s.bookingUrl,
        tags: sessionTags,
      });
    }
  }

  return [...filmMap.values()];
}

const sharedFields = ["synopsis", "director", "year", "runtime", "poster", "trailerEmbed"];

function conflictingCredits(a, b) {
  if (a.year && b.year && Math.abs(a.year - b.year) > 2) return true;
  const first = directorNames(a.director);
  const second = directorNames(b.director);
  return first.length > 0 && second.length > 0 && !first.some(name => second.includes(name));
}

export function shareCrossCityMetadata(cityFilms) {
  const groups = new Map();
  for (const [city, films] of cityFilms) {
    for (const film of films) {
      const key = filmKey(film.title);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ city, film, repertory: isRepertoryScreening(film) });
    }
  }

  for (const group of groups.values()) {
    // Decide all transfers from original listings so borrowed credits cannot become evidence.
    const updates = [];
    for (const target of group) {
      const compatible = group.filter(other => other !== target &&
        (other.repertory === target.repertory ||
          (target.film.year && Number(target.film.year) === Number(other.film.year))) &&
        !conflictingCredits(target.film, other.film));
      if (compatible.some((a, i) => compatible.slice(i + 1).some(b => conflictingCredits(a.film, b.film)))) continue;
      const donors = compatible.filter(other => other.city !== target.city);
      for (const field of sharedFields) {
        if (target.film[field]) continue;
        const donor = donors.find(other => other.film[field]);
        if (donor) updates.push([target.film, field, donor.film[field]]);
      }
    }
    for (const [film, field, value] of updates) film[field] = value;
  }
}

export function mergeCityFilms(rawFilms) {
  const mergedMap = new Map();
  for (const f of rawFilms) {
    const mergeKey = f.letterboxdUrl || f.id;
    if (!mergedMap.has(mergeKey)) {
      mergedMap.set(mergeKey, f);
    } else {
      const target = mergedMap.get(mergeKey);
      preferUnprefixedTitle(target, f.title);
      if (f.poster && (!target.poster || !target.poster.includes("ltrbxd.com"))) {
        if (f.poster.includes("ltrbxd.com") || !target.poster) target.poster = f.poster;
      }
      if (f.director && !target.director) target.director = f.director;
      if (f.runtime && !target.runtime) target.runtime = f.runtime;
      if (f.year && !target.year) target.year = f.year;
      if (f.letterboxdUrl && f.tagline && !target.tagline) target.tagline = f.tagline;
      if (f.synopsis && !target.synopsis) target.synopsis = f.synopsis;
      if (f.trailerEmbed && !target.trailerEmbed) target.trailerEmbed = f.trailerEmbed;
      if (f.letterboxdRating !== null && target.letterboxdRating === null) {
        target.letterboxdRating = f.letterboxdRating;
        target.letterboxdRatingsCount = f.letterboxdRatingsCount;
      }
      if (f.tmdbRating != null && target.tmdbRating == null) {
        target.tmdbRating = f.tmdbRating;
        target.tmdbRatingsCount = f.tmdbRatingsCount || 0;
        target.tmdbUrl = f.tmdbUrl || null;
      }
      if (!target.genres.length) target.genres = f.genres;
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

  const films = mergeCityFilms(splitDoubleBills(rawFilms.filter((f) => !f.hidden)));
  timeBills(films);
  const outputFilms = films.map((f) => {
    f.sessions.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    dedupedSessionCount += f.sessions.length;
    for (const s of f.sessions) {
      const price = priceForSession(s.cinema, s.billDate || s.date, s.billTime || s.time, s.tags);
      if (price !== null) s.price = price;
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
      tmdbRating: f.tmdbRating ?? null,
      tmdbRatingsCount: f.tmdbRatingsCount || 0,
      tmdbUrl: f.tmdbUrl || null,
      tags: [...f.tags],
      cinemas: [...f.cinemas].sort(),
      sessions: f.sessions,
    };
  });

  outputFilms.sort((a, b) => {
    const ra = a.letterboxdRating ?? (a.tmdbRating != null ? a.tmdbRating / 2 : -1);
    const rb = b.letterboxdRating ?? (b.tmdbRating != null ? b.tmdbRating / 2 : -1);
    if (rb !== ra) return rb - ra;
    return b.sessions.length - a.sessions.length;
  });

  return {
    city: cityMeta,
    updatedAt: startedAt,
    today: cityToday(cityMeta.timeZone),
    totalFilms: outputFilms.length,
    totalSessions: dedupedSessionCount,
    ratedFilms: outputFilms.filter((f) => f.letterboxdRating !== null || f.tmdbRating != null).length,
    cinemas: [...cinemaMeta.values()].sort((a, b) => a.name.localeCompare(b.name)),
    sources: sourceStats,
    films: outputFilms,
  };
}

const SOURCE_CACHE_PATH = path.resolve("data/source-cache.json");

export function shouldReuseCache(freshCount, reusedCount) {
  if (reusedCount <= 0) return false;
  if (freshCount === 0) return true;
  return reusedCount >= 20 && freshCount < reusedCount * 0.2;
}

// Run before enrichment or writing any public assets.
// Abort on a widespread outage or an empty city, not a single broken cinema source.
export function checkRefresh(byCity, sources) {
  const failed = sources.filter(source => !source.ok);
  if (sources.length && failed.length * 2 >= sources.length) {
    throw new Error("Aborting publish, too many failed sources: " + failed.map(s => s.name).join(", "));
  }
  if (failed.length) {
    console.warn("[scrape-au] Continuing with partial failures: " + failed.map(s => s.name + (s.reused ? " (reused " + s.reused + ")" : "")).join(", "));
  }
  for (const [city, sessions] of byCity) {
    if (!sessions.length) throw new Error("Check scrapers for empty city: " + city);
    const tickets = new Map();
    for (const s of sessions) {
      if (s.cinema !== "Cinema Nova") continue;
      const id = new URL(s.bookingUrl).searchParams.get("txtSessionId");
      if (!id) continue; // Film pages can legitimately be shared across sessions.
      const when = s.date + " " + s.time;
      if (tickets.has(id) && tickets.get(id) !== when) {
        throw new Error("Check Nova date grouping for ticket " + id + ": " + tickets.get(id) + " vs " + when);
      }
      tickets.set(id, when);
    }
  }
}

async function main() {
  const skipLetterboxd = process.argv.includes("--no-letterboxd");
  const startedAt = new Date().toISOString();
  console.log(`[scrape-au] Starting Australia-wide cinema sweep (skipLetterboxd=${skipLetterboxd})...`);

  const byCity = new Map(CITY_IDS.map((id) => [id, []]));
  const nonCapitalCounts = new Map();
  const invalidSamples = [];
  const sourceStats = [];
  const sourceCache = JSON.parse(await fs.readFile(SOURCE_CACHE_PATH, "utf8").catch(() => "{}"));
  const nextSourceCache = { ...sourceCache };

  await Promise.all(
    SCRAPERS.map(async ({ name, scrape, defaultCity }) => {
      const t0 = Date.now();
      try {
        const rows = await scrape();
        const kept = [];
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
            kept.push(s);
          } else {
            nonCapitalCounts.set(s.city, (nonCapitalCounts.get(s.city) || 0) + 1);
          }
        }
        const cached = sourceCache[name];
        const reused = (cached?.sessions || []).filter(s => CITIES[s.city] && s.date >= cityToday(CITIES[s.city].timeZone));
        if (shouldReuseCache(kept.length, reused.length)) {
          for (const s of reused) byCity.get(s.city).push(s);
          const reason = `sudden drop: ${kept.length} vs ${reused.length} upcoming cached`;
          sourceStats.push({ name, ok: false, error: reason, sessions: reused.length, reused: reused.length, staleSince: cached?.updatedAt || null, invalid, ms: Date.now() - t0 });
          console.error(`  ERR ${name.padEnd(26)} ${reason} (reused ${reused.length} cached)`);
        } else {
          for (const s of kept) byCity.get(s.city).push(s);
          nextSourceCache[name] = { updatedAt: startedAt, sessions: kept };
          sourceStats.push({ name, ok: true, sessions: kept.length, invalid, ms: Date.now() - t0 });
          console.log(
            `  OK  ${name.padEnd(26)} ${String(kept.length).padStart(5)} valid${invalid ? ` (${invalid} invalid)` : ""} (${Date.now() - t0}ms)`
          );
        }
      } catch (err) {
        const cached = sourceCache[name];
        const reused = (cached?.sessions || []).filter(s => CITIES[s.city] && s.date >= cityToday(CITIES[s.city].timeZone));
        for (const s of reused) byCity.get(s.city).push(s);
        sourceStats.push({ name, ok: false, error: err.message, sessions: reused.length, reused: reused.length, staleSince: cached?.updatedAt || null, invalid: 0, ms: Date.now() - t0 });
        console.error(`  ERR ${name.padEnd(26)} ${err.message}${reused.length ? ` (reused ${reused.length} cached)` : ""}`);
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

  checkRefresh(byCity, sourceStats);
  await fs.mkdir(path.dirname(SOURCE_CACHE_PATH), { recursive: true });
  await fs.writeFile(SOURCE_CACHE_PATH, JSON.stringify(nextSourceCache));
  const outDir = path.resolve("public/data");
  await fs.mkdir(outDir, { recursive: true });

  const citiesIndex = [];
  const cityCinemas = {};
  let grandCinemas = 0;
  let grandSessions = 0;

  const cityFilms = new Map(CITY_IDS.map(id => [id, buildCityFilms(byCity.get(id))]));
  shareCrossCityMetadata(cityFilms);
  if (!skipLetterboxd) await enrichFilms([...cityFilms.values()].flat());

  for (const [cityId, rawFilms] of cityFilms) {
    const payload = finalizeCityPayload(cityId, rawFilms, sourceStats, startedAt);
    await enrichCinemaCoords(cityId, payload.cinemas);
    await fs.writeFile(path.join(outDir, `${cityId}.json`), JSON.stringify(payload, null, 2));
    cityCinemas[cityId] = payload.cinemas;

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
  await fs.writeFile(path.resolve("public/sitemap.xml"), buildSitemapXml(cityCinemas));

  console.log("\n=== AUSTRALIA-WIDE VERIFIED SUMMARY ===");
  for (const c of citiesIndex) {
    console.log(
      `  ${c.name.padEnd(11)} (${c.state.padEnd(3)}): ${String(c.cinemaCount).padStart(3)} cinemas | ${String(c.totalFilms).padStart(4)} films | ${String(c.totalSessions).padStart(5)} sessions`
    );
  }
  console.log(`  TOTAL          : ${String(grandCinemas).padStart(3)} cinemas | ${String(grandSessions).padStart(5)} deduped sessions`);
}

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
