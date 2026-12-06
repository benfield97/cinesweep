import fs from "node:fs/promises";
import path from "node:path";
import { cleanFilmTitle, filmKey, melbToday } from "./lib/utils.mjs";
import { enrichWithLetterboxd } from "./lib/letterboxd.mjs";

import * as astor from "./scrapers/astor.mjs";
import * as thornbury from "./scrapers/thornbury.mjs";
import * as eclipse from "./scrapers/eclipse.mjs";
import * as sun from "./scrapers/sun.mjs";
import * as palace from "./scrapers/palace.mjs";
import * as movingstory from "./scrapers/movingstory.mjs";
import * as nova from "./scrapers/nova.mjs";
import * as acmi from "./scrapers/acmi.mjs";

const SCRAPERS = [
  ["Astor Theatre", astor],
  ["Thornbury Picture House", thornbury],
  ["Eclipse Cinema", eclipse],
  ["Sun Theatre", sun],
  ["Palace Cinemas", palace],
  ["Lido / Classic / Cameo", movingstory],
  ["Cinema Nova", nova],
  ["ACMI", acmi],
];

async function main() {
  const startedAt = new Date().toISOString();
  console.log(`[scrape] Starting Melbourne cinema sweep (${melbToday()})...`);

  const allSessions = [];
  const sourceStats = [];

  await Promise.all(
    SCRAPERS.map(async ([name, mod]) => {
      const t0 = Date.now();
      try {
        const rows = await mod.scrape();
        allSessions.push(...rows);
        sourceStats.push({ name, ok: true, sessions: rows.length, ms: Date.now() - t0 });
        console.log(`  ✓ ${name.padEnd(26)} ${String(rows.length).padStart(4)} sessions (${Date.now() - t0}ms)`);
      } catch (err) {
        sourceStats.push({ name, ok: false, error: err.message, sessions: 0, ms: Date.now() - t0 });
        console.error(`  ✗ ${name.padEnd(26)} ${err.message}`);
      }
    })
  );

  // Group sessions into unique films
  const filmMap = new Map();
  const seenSessions = new Set();

  for (const s of allSessions) {
    const cleaned = cleanFilmTitle(s.rawTitle);
    if (!cleaned.title) continue;

    const year = s.year || cleaned.year || null;
    // Match by title first; if a film with same title already exists without a year, merge them
    const baseKey = filmKey(cleaned.title, null);
    let key = filmKey(cleaned.title, year);
    if (!filmMap.has(key) && filmMap.has(baseKey)) {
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
        synopsis: null,
        trailerEmbed: null,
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

  const rawFilms = [...filmMap.values()];

  // Enrich with Letterboxd ratings, years, directors, posters
  await enrichWithLetterboxd(rawFilms);

  // Post-enrichment dedupe: merge films sharing a Letterboxd URL, or sharing the same title when one lacks a year
  const mergedMap = new Map();
  for (const f of rawFilms) {
    const titleOnlyKey = filmKey(f.title, null);
    let mergeKey = f.letterboxdUrl || filmKey(f.title, f.year);
    if (!f.letterboxdUrl && !mergedMap.has(mergeKey)) {
      const sibling = [...mergedMap.entries()].find(
        ([, existing]) =>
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
  const films = [...mergedMap.values()];

  // Finalize and sort sessions inside each film
  const cinemaMeta = new Map();
  const outputFilms = films.map((f) => {
    f.sessions.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    for (const s of f.sessions) {
      if (!cinemaMeta.has(s.cinema)) {
        cinemaMeta.set(s.cinema, { name: s.cinema, suburb: s.suburb, sessions: 0 });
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

  // Default sort: Letterboxd rating desc (unrated at bottom), then session count desc
  outputFilms.sort((a, b) => {
    const ra = a.letterboxdRating ?? -1;
    const rb = b.letterboxdRating ?? -1;
    if (rb !== ra) return rb - ra;
    return b.sessions.length - a.sessions.length;
  });

  const payload = {
    updatedAt: startedAt,
    today: melbToday(),
    totalFilms: outputFilms.length,
    totalSessions: allSessions.length,
    ratedFilms: outputFilms.filter((f) => f.letterboxdRating !== null).length,
    cinemas: [...cinemaMeta.values()].sort((a, b) => a.name.localeCompare(b.name)),
    sources: sourceStats,
    films: outputFilms,
  };

  await fs.mkdir("public", { recursive: true });
  await fs.writeFile(path.resolve("public/data.json"), JSON.stringify(payload, null, 2));
  console.log(
    `[scrape] Done: ${payload.totalFilms} films (${payload.ratedFilms} with Letterboxd ratings), ${payload.totalSessions} sessions across ${payload.cinemas.length} cinemas.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
