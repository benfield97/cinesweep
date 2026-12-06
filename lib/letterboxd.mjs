import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { toLetterboxdSlug, mapLimit } from "./utils.mjs";

const execFileAsync = promisify(execFile);
const CACHE_PATH = path.resolve("data/letterboxd-cache.json");

/**
 * Fetch a Letterboxd film page via curl (bypasses Node TLS fingerprint blocks)
 * and parse its JSON-LD Movie schema (rating, ratingCount, year, director, image).
 */
async function fetchLetterboxdSlug(slug) {
  const url = `https://letterboxd.com/film/${slug}/`;
  try {
    const { stdout } = await execFileAsync(
      "curl",
      ["-sL", "--max-time", "10", "-A", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", url],
      { maxBuffer: 2 * 1024 * 1024 }
    );
    if (!stdout || stdout.includes("Sorry, we can’t find the page") || stdout.includes("<title>Just a moment")) {
      return null;
    }
    const $ = cheerio.load(stdout);
    const ldRaw = $('script[type="application/ld+json"]').first().text();
    if (!ldRaw) return null;
    const cleanJson = ldRaw.replace(/\/\*[\s\S]*?\*\//g, "").trim();
    const ld = JSON.parse(cleanJson);
    if (ld["@type"] !== "Movie") return null;

    const ogTitle = $('meta[property="og:title"]').attr("content") || "";
    const openParen = ogTitle.lastIndexOf("(");
    const closeParen = ogTitle.lastIndexOf(")");
    const parenYear =
      openParen !== -1 && closeParen === openParen + 5
        ? parseInt(ogTitle.slice(openParen + 1, closeParen), 10)
        : null;
    const year = Number.isFinite(parenYear)
      ? parenYear
      : ld.releasedEvent?.[0]?.startDate
      ? parseInt(String(ld.releasedEvent[0].startDate).slice(0, 4), 10)
      : null;

    const directors = Array.isArray(ld.director)
      ? ld.director.map((d) => d.name).filter(Boolean)
      : ld.director?.name
      ? [ld.director.name]
      : [];

    const rating = ld.aggregateRating?.ratingValue ? Number(ld.aggregateRating.ratingValue) : null;
    const ratingCount = ld.aggregateRating?.ratingCount ? Number(ld.aggregateRating.ratingCount) : 0;

    const tagline = $("h4.tagline").first().text().trim() || null;
    const synopsis =
      $(".truncate p").first().text().trim() ||
      $('meta[name="description"]').attr("content")?.trim() ||
      null;
    const rawTrailer =
      $('a[href*="youtube-nocookie.com/embed"], a[href*="youtube.com/embed"], a[data-track-action="Trailer"]')
        .first()
        .attr("href") || null;
    const trailerEmbed = rawTrailer
      ? rawTrailer.startsWith("//")
        ? `https:${rawTrailer}`
        : rawTrailer
      : null;

    return {
      slug,
      url,
      title: ld.name || null,
      year,
      director: directors.join(", ") || null,
      rating,
      ratingCount,
      poster: ld.image || null,
      genres: Array.isArray(ld.genre) ? ld.genre : [],
      tagline,
      synopsis,
      trailerEmbed,
    };
  } catch {
    return null;
  }
}

/**
 * Look up a film on Letterboxd by trying smart slug candidates.
 * If the plain slug returns an obscure/unrated older movie, also try -2026 / -2025.
 */
export async function lookupLetterboxd(title, hintYear = null) {
  const candidates = [];
  const baseSlug = toLetterboxdSlug(title);
  if (!baseSlug) return null;

  if (hintYear) {
    candidates.push(`${baseSlug}-${hintYear}`);
  }
  candidates.push(baseSlug);
  if (!hintYear || hintYear >= 2025) {
    candidates.push(`${baseSlug}-2026`, `${baseSlug}-2025`);
  }

  // If title has parenthetical like "Cache (Hidden)", also try before/inside parens
  const open = title.indexOf("(");
  const close = title.indexOf(")");
  if (open > 0 && close > open) {
    const a = toLetterboxdSlug(title.slice(0, open));
    const b = toLetterboxdSlug(title.slice(open + 1, close));
    if (a) candidates.push(a);
    if (b) candidates.push(b);
  }

  // General fallback for "<Series>: <Film Title>" (e.g. "Jodofest: The Holy Mountain")
  const colonIdx = title.indexOf(":");
  if (colonIdx > 0 && colonIdx < title.length - 3) {
    const afterColon = toLetterboxdSlug(title.slice(colonIdx + 1));
    if (afterColon) candidates.push(afterColon);
  }

  // General fallback for "<Film Title> - <Event>" or "<Film Title> + <Event>"
  for (const sep of [" - ", " – ", " + "]) {
    const idx = title.indexOf(sep);
    if (idx > 2) {
      const beforeSep = toLetterboxdSlug(title.slice(0, idx));
      if (beforeSep) candidates.push(beforeSep);
    }
  }

  const unique = [...new Set(candidates)];
  let fallback = null;

  for (const slug of unique) {
    const hit = await fetchLetterboxdSlug(slug);
    if (!hit) continue;
    // Exact year match or well-rated match wins immediately
    if (hintYear && hit.year && Math.abs(hit.year - hintYear) <= 1) return hit;
    if (hit.rating !== null) return hit;
    if (!fallback) fallback = hit;
  }
  return fallback;
}

export async function loadCache() {
  try {
    const raw = await fs.readFile(CACHE_PATH, "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export async function saveCache(cache) {
  await fs.mkdir(path.dirname(CACHE_PATH), { recursive: true });
  await fs.writeFile(CACHE_PATH, JSON.stringify(cache, null, 2));
}

/** Enrich an array of unique film objects in place using disk cache + concurrent curl */
export async function enrichWithLetterboxd(films) {
  const cache = await loadCache();
  const toFetch = new Map();

  for (const f of films) {
    const key = `${f.title.toLowerCase()}::${f.year || ""}`;
    if (cache[key] && cache[key]._v === 3 && Date.now() - (cache[key]._fetchedAt || 0) < 7 * 86400000) {
      applyMeta(f, cache[key]);
    } else {
      if (!toFetch.has(key)) toFetch.set(key, []);
      toFetch.get(key).push(f);
    }
  }

  if (toFetch.size > 0) {
    console.log(`[letterboxd] Fetching ${toFetch.size} distinct film lookups...`);
    await mapLimit([...toFetch], 6, async ([key, matches]) => {
      const [film] = matches;
      const data = await lookupLetterboxd(film.title, film.year);
      cache[key] = data ? { ...data, _v: 3, _fetchedAt: Date.now() } : { _miss: true, _v: 3, _fetchedAt: Date.now() };
      for (const match of matches) applyMeta(match, data);
    });
    await saveCache(cache);
  }
}

function applyMeta(film, lb) {
  if (!lb || lb._miss) return;
  film.letterboxdRating = lb.rating;
  film.letterboxdRatingsCount = lb.ratingCount;
  film.letterboxdUrl = lb.url;
  if (lb.year && !film.year) film.year = lb.year;
  if (lb.director && !film.director) film.director = lb.director;
  // Prefer Letterboxd's crisp 2:3 poster over cinema banners/relative paths
  if (lb.poster && lb.poster.startsWith("http")) film.poster = lb.poster;
  if (lb.genres?.length && (!film.genres || !film.genres.length)) film.genres = lb.genres;
  if (lb.tagline && !film.tagline) film.tagline = lb.tagline;
  if (lb.synopsis && !film.synopsis) film.synopsis = lb.synopsis;
  if (lb.trailerEmbed && !film.trailerEmbed) film.trailerEmbed = lb.trailerEmbed;
}
