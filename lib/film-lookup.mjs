// Find each listing's film: Haiku reads the raw cinema title (which film(s), or not a film),
// TMDB search finds the film, then letterboxd.com/tmdb/<id>/ gives rating, poster and details.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { mapLimit } from "./utils.mjs";

const execFileAsync = promisify(execFile);
const CACHE_PATH = path.resolve("data/film-lookup-cache.json");
const LISTING_CACHE_PATH = path.resolve("data/listing-cache.json");
const HIT_TTL = 7 * 86400000; // refresh ratings weekly
const MISS_TTL = 86400000; // retry films we could not find daily

// Compare titles loosely: no accents, case, punctuation, "&" vs "and", or leading "The/A/An".
export function titleKey(text) {
  return String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i")
    .replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/^(?:the|a|an) /, "");
}

const yearOf = movie => Number(String(movie.release_date || "").slice(0, 4)) || null;

/**
 * Pick the film a cinema means from TMDB search results.
 * Same title first (else the title plus a subtitle, e.g. "Ramayana: Part 1", else any hit from the exact year),
 * then the listed year if one fits (re-releases often carry this year's date),
 * then the most popular: what cinemas show is what people are watching.
 */
export function pickMovie(query, year, results) {
  const want = titleKey(query);
  if (!want) return null;
  const titles = movie => [movie.title, movie.original_title].map(titleKey);
  let pool = results.filter(movie => titles(movie).includes(want));
  if (!pool.length) pool = results.filter(movie => titles(movie).some(t => t.startsWith(`${want} `)));
  // Spelling can differ ("Three Colours" vs "Three Colors"): trust TMDB's search when the year agrees exactly.
  if (!pool.length && year) pool = results.filter(movie => yearOf(movie) === year);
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

async function lookupFilm({ title, year }) {
  const movie = pickMovie(title, year, await searchTmdb(title));
  if (!movie) return null;
  const lb = await fetchLetterboxd(movie.id);
  const tmdbPoster = movie.poster_path ? `https://image.tmdb.org/t/p/w500${movie.poster_path}` : null;
  const tmdb = { tmdbId: movie.id, title: movie.title, year: yearOf(movie), synopsis: movie.overview || null, poster: tmdbPoster };
  // Letterboxd details win, but its gaps keep TMDB's values.
  return { ...tmdb, ...Object.fromEntries(Object.entries(lb || {}).filter(([, value]) => value != null)) };
}

const IDENTIFY_PROMPT = `You read Australian cinema listings and say what film each one screens. A movie database search runs on your answer.
For each listing return the film title(s) it names. Only tidy it: drop event wording, cinema, studio or series prefixes, formats, ratings, language or subtitle labels and anniversaries.
Never swap the title for a different film you know: many listings are new releases or sequels from after your training, so keep their words.
Give the original release year only for an older film you are sure of (not the re-release or screening year); otherwise null.
A double bill lists every film.
Only listings that are clearly not a film get an empty list: live concerts and shows, opera, ballet, filmed theatre (NT Live), trivia, comedy nights, markets, closures, ticket notices, mystery screenings. Concert films and documentaries are films; if unsure, it is a film.
Reply with only JSON: [{"i": <listing number>, "films": [{"title": "...", "year": 1988 or null}]}]`;

function askHaiku(prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", ["-p", "--model", "haiku", "--tools", ""], { cwd: "/tmp" });
    let out = "";
    let err = "";
    child.stdout.on("data", chunk => (out += chunk));
    child.stderr.on("data", chunk => (err += chunk));
    child.on("error", reject);
    child.on("close", code => (code === 0 ? resolve(out) : reject(new Error(`claude exited ${code}: ${(err || out).trim()}`))));
    child.stdin.end(prompt);
  });
}

async function identifyBatch(batch) {
  const lines = batch.map((film, i) =>
    `${i}. ${film.title}${film.year ? ` (listed year ${film.year})` : ""} at ${[...(film.cinemas || [])][0] || "a cinema"}`);
  const reply = await askHaiku(`${IDENTIFY_PROMPT}\n\nListings:\n${lines.join("\n")}`);
  const answers = JSON.parse(reply.slice(reply.indexOf("["), reply.lastIndexOf("]") + 1));
  return batch.map((_, i) => answers.find(answer => answer.i === i)?.films);
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return {};
  }
}

const listingKey = film => `${film.title}::${film.year || ""}`;

/** Ask Haiku which film(s) each listing is. Remembered forever: a listing's meaning does not change. */
async function identifyListings(films) {
  const cache = await readJson(LISTING_CACHE_PATH);
  const unknown = [...new Map(films.filter(film => !cache[listingKey(film)]).map(film => [listingKey(film), film])).values()];
  const batches = [];
  for (let i = 0; i < unknown.length; i += 40) batches.push(unknown.slice(i, i + 40));
  console.log(`[identify] ${unknown.length} new listings for Haiku in ${batches.length} batches`);
  await mapLimit(batches, 3, async batch => {
    try {
      const answers = await identifyBatch(batch);
      batch.forEach((film, i) => { if (Array.isArray(answers[i])) cache[listingKey(film)] = answers[i]; });
    } catch (error) {
      console.warn(`[identify] batch failed, will retry next run: ${error.message}`);
    }
  });
  await fs.mkdir(path.dirname(LISTING_CACHE_PATH), { recursive: true });
  await fs.writeFile(LISTING_CACHE_PATH, JSON.stringify(cache, null, 2));
  return cache;
}

/**
 * Fill in each film's rating, poster and details, in place.
 * Listings that are not films get film.hidden. A double bill gets its first film's poster
 * but no rating or Letterboxd link, so it never merges into a single film.
 */
export async function enrichFilms(films) {
  const identities = await identifyListings(films);
  const cache = await readJson(CACHE_PATH);
  const lookups = new Map();
  for (const film of films) {
    for (const part of identities[listingKey(film)] || []) {
      const key = `${titleKey(part.title)}::${part.year || ""}`;
      const entry = cache[key];
      const fresh = entry && Date.now() - entry.at < (entry.match ? HIT_TTL : MISS_TTL);
      if (!fresh) lookups.set(key, part);
    }
  }

  console.log(`[lookup] ${lookups.size} films to look up on TMDB + Letterboxd`);
  let failed = 0;
  await mapLimit([...lookups], 4, async ([key, part]) => {
    try {
      cache[key] = { match: await lookupFilm({ title: part.title, year: Number(part.year) || null }), at: Date.now() };
    } catch (error) {
      failed++;
      console.warn(`[lookup] ${part.title}: ${error.message}`);
    }
  });
  if (failed) console.warn(`[lookup] ${failed} lookups failed; they will retry next run`);
  await fs.writeFile(CACHE_PATH, JSON.stringify(cache, null, 2));

  for (const film of films) {
    const parts = identities[listingKey(film)];
    if (!parts) continue; // Haiku has not read this listing yet
    if (!parts.length) {
      film.hidden = true;
      continue;
    }
    const matches = parts.map(part => cache[`${titleKey(part.title)}::${part.year || ""}`]?.match);
    if (parts.length === 1) applyMeta(film, matches[0]);
    else if (matches[0]?.poster) film.poster = matches[0].poster;
  }
}

export function applyMeta(film, match) {
  if (!match) return;
  film.letterboxdRating = match.rating ?? null;
  film.letterboxdRatingsCount = match.ratingCount || 0;
  film.letterboxdUrl = match.url || null;
  if (match.title) film.title = match.title;
  if (match.poster) film.poster = match.poster;
  if (match.runtime && !film.runtime) film.runtime = match.runtime;
  if (match.year) film.year = match.year; // the film's own year, not a re-release date
  if (match.director && !film.director) film.director = match.director;
  if (match.genres?.length && !film.genres?.length) film.genres = match.genres;
  if (match.synopsis && !film.synopsis) film.synopsis = match.synopsis;
  if (match.trailerEmbed && !film.trailerEmbed) film.trailerEmbed = match.trailerEmbed;
  film.tagline = match.tagline || null;
}
