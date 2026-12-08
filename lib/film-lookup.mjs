// Find each film's Letterboxd page: search TMDB by title, pick the right film,
// then follow letterboxd.com/tmdb/<id>/ to its page for rating, poster and details.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { mapLimit } from "./utils.mjs";

const execFileAsync = promisify(execFile);
const CACHE_PATH = path.resolve("data/film-lookup-cache.json");
const HIT_TTL = 7 * 86400000; // refresh ratings weekly
const MISS_TTL = 86400000; // retry films we could not find daily

// Compare titles loosely: no accents, case, punctuation, "&" vs "and", or leading "The/A/An".
export function titleKey(text) {
  return String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/^(?:the|a|an) /, "");
}

// Titles to search for: the listing title, and the part after a "Festival: " style prefix.
export function searchQueries(title) {
  const colon = title.indexOf(":");
  return [...new Set([title, colon > 0 ? title.slice(colon + 1).trim() : ""].filter(Boolean))];
}

const yearOf = movie => Number(String(movie.release_date || "").slice(0, 4)) || null;

/**
 * Pick the film a cinema means from TMDB search results.
 * Same title first (else the title plus a subtitle, e.g. "Ramayana: Part 1"),
 * then the listed year if one fits (re-releases often carry this year's date),
 * then the most popular: what cinemas show is what people are watching.
 */
export function pickMovie(query, year, results) {
  const want = titleKey(query);
  if (!want) return null;
  const titles = movie => [movie.title, movie.original_title].map(titleKey);
  let pool = results.filter(movie => titles(movie).includes(want));
  if (!pool.length) pool = results.filter(movie => titles(movie).some(t => t.startsWith(`${want} `)));
  if (year) {
    const fits = pool.filter(movie => yearOf(movie) && Math.abs(yearOf(movie) - year) <= 1);
    if (fits.length) pool = fits;
  }
  return pool.sort((a, b) => (b.popularity || 0) - (a.popularity || 0))[0] || null;
}

async function searchTmdb(query) {
  const key = process.env.TMDB_API_KEY;
  if (!key) throw new Error("TMDB_API_KEY is not set");
  const bearer = key.length > 40; // v4 read token; otherwise a v3 api key
  const url = new URL("https://api.themoviedb.org/3/search/movie");
  url.search = new URLSearchParams({ query, include_adult: "false", ...(bearer ? {} : { api_key: key }) });
  const res = await fetch(url, { headers: bearer ? { Authorization: `Bearer ${key}` } : {} });
  if (!res.ok) throw new Error(`TMDB search ${res.status}`);
  return (await res.json()).results || [];
}

export function parseIsoDurationMinutes(str) {
  const parts = /^PT(?:(\d+)H)?(?:(\d+)M)?$/i.exec(str || "");
  return parts ? (Number(parts[1] || 0) * 60 + Number(parts[2] || 0)) || null : null;
}

const personNames = people => [people].flat().map(person => person?.name).filter(Boolean);

// Letterboxd blocks Node's TLS fingerprint, so fetch with curl.
// Returns null when Letterboxd has no page; throws when the fetch itself fails (so we retry next run).
async function fetchLetterboxd(tmdbId) {
  const { stdout } = await execFileAsync("curl", [
    "-sL", "--max-time", "15", "-A", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    "-w", "\n%{http_code} %{url_effective}", `https://letterboxd.com/tmdb/${tmdbId}/`,
  ], { maxBuffer: 4 * 1024 * 1024 });
  const tail = stdout.lastIndexOf("\n");
  const [status, finalUrl] = stdout.slice(tail + 1).split(" ");
  if (status === "404") return null;
  if (status !== "200") throw new Error(`Letterboxd ${status} for tmdb ${tmdbId}`);

  const $ = cheerio.load(stdout.slice(0, tail));
  const ldRaw = $('script[type="application/ld+json"]').first().text();
  if (!ldRaw) return { url: finalUrl }; // a page with too little data for a rating yet
  const ld = JSON.parse(ldRaw.replace(/\/\*[\s\S]*?\*\//g, "").trim());
  const trailer = $('a[href*="youtube-nocookie.com/embed"], a[href*="youtube.com/embed"], a[data-track-action="Trailer"]').first().attr("href");
  return {
    url: ld.url || finalUrl,
    title: ld.name || null,
    year: Number(ld.releasedEvent?.[0]?.startDate?.slice(0, 4)) || null,
    director: personNames(ld.director).join(", ") || null,
    runtime: parseIsoDurationMinutes(ld.duration),
    rating: ld.aggregateRating?.ratingValue ? Number(ld.aggregateRating.ratingValue) : null,
    ratingCount: Number(ld.aggregateRating?.ratingCount) || 0,
    poster: ld.image || null,
    genres: Array.isArray(ld.genre) ? ld.genre : [],
    tagline: $("h4.tagline").first().text().trim() || null,
    synopsis: $(".truncate p").first().text().trim() || ld.description || null,
    trailerEmbed: trailer ? (trailer.startsWith("//") ? `https:${trailer}` : trailer) : null,
  };
}

async function lookupFilm(film) {
  for (const query of searchQueries(film.title)) {
    const movie = pickMovie(query, Number(film.year) || null, await searchTmdb(query));
    if (!movie) continue;
    const lb = await fetchLetterboxd(movie.id);
    const tmdbPoster = movie.poster_path ? `https://image.tmdb.org/t/p/w500${movie.poster_path}` : null;
    const tmdb = { tmdbId: movie.id, title: movie.title, year: yearOf(movie), synopsis: movie.overview || null, poster: tmdbPoster };
    // Letterboxd details win, but its gaps keep TMDB's values.
    return { ...tmdb, ...Object.fromEntries(Object.entries(lb || {}).filter(([, value]) => value != null)) };
  }
  return null;
}

async function loadCache() {
  try {
    return JSON.parse(await fs.readFile(CACHE_PATH, "utf8"));
  } catch {
    return {};
  }
}

/** Fill in Letterboxd rating, poster and details on every film, in place. */
export async function enrichFilms(films) {
  const cache = await loadCache();
  const todo = new Map();
  for (const film of films) {
    const key = `${titleKey(film.title)}::${film.year || ""}`;
    const entry = cache[key];
    const fresh = entry && Date.now() - entry.at < (entry.match ? HIT_TTL : MISS_TTL);
    if (fresh) applyMeta(film, entry.match);
    else todo.set(key, [...(todo.get(key) || []), film]);
  }

  console.log(`[lookup] ${todo.size} films to look up (${films.length - [...todo.values()].flat().length} cached)`);
  let failed = 0;
  await mapLimit([...todo], 4, async ([key, matches]) => {
    try {
      const match = await lookupFilm(matches[0]);
      cache[key] = { match, at: Date.now() };
      for (const film of matches) applyMeta(film, match);
    } catch (error) {
      failed++;
      console.warn(`[lookup] ${matches[0].title}: ${error.message}`);
    }
  });
  if (failed) console.warn(`[lookup] ${failed} lookups failed; they will retry next run`);
  await fs.mkdir(path.dirname(CACHE_PATH), { recursive: true });
  await fs.writeFile(CACHE_PATH, JSON.stringify(cache, null, 2));
}

export function applyMeta(film, match) {
  if (!match) return;
  film.letterboxdRating = match.rating ?? null;
  film.letterboxdRatingsCount = match.ratingCount || 0;
  film.letterboxdUrl = match.url || null;
  if (match.poster) film.poster = match.poster;
  if (match.runtime && !film.runtime) film.runtime = match.runtime;
  if (match.year && !film.year) film.year = match.year;
  if (match.director && !film.director) film.director = match.director;
  if (match.genres?.length && !film.genres?.length) film.genres = match.genres;
  if (match.synopsis && !film.synopsis) film.synopsis = match.synopsis;
  if (match.trailerEmbed && !film.trailerEmbed) film.trailerEmbed = match.trailerEmbed;
  film.tagline = match.tagline || null;
}
