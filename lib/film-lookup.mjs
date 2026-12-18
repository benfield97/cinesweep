// Find each listing's film. Haiku reads the raw cinema listings and, using a TMDB search tool,
// says which TMDB film(s) each one screens (none for concerts, opera and other non-films).
// Code then opens the film's letterboxd.com/film/<slug>/ page for the rating, poster and details.
// Letterboxd puts /tmdb/<id>/ and /search/ behind a Cloudflare challenge, but film pages are open:
// so we slugify the TMDB title(s) and confirm each candidate by its data-tmdb-id before trusting it.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { mapLimit } from "./utils.mjs";
import { tmdbGet } from "./tmdb.mjs";

const execFileAsync = promisify(execFile);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const LISTING_CACHE_PATH = path.resolve("data/listing-cache.json");
const FILM_CACHE_PATH = path.resolve("data/film-lookup-cache.json");
const MANUAL_RATINGS_PATH = path.resolve("lib/manual-ratings.json");
const SEARCH_TOOL = path.resolve("bin/tmdb-search.mjs");
const DAY = 86400000;
const RATING_TTL = 7 * DAY; // refresh Letterboxd ratings weekly
const UNFOUND_TTL = DAY; // films not on TMDB yet: ask again tomorrow

function parseIsoDurationMinutes(str) {
  const parts = /^PT(?:(\d+)H)?(?:(\d+)M)?$/i.exec(str || "");
  return parts ? (Number(parts[1] || 0) * 60 + Number(parts[2] || 0)) || null : null;
}

const personNames = people => [people].flat().map(person => person?.name).filter(Boolean);

// Letterboxd blocks Node's TLS fingerprint, so fetch with curl.
// Returns null when Letterboxd has no page; throws when the fetch itself fails (so we retry next run).
async function fetchLetterboxd(url) {
  const { stdout } = await execFileAsync("curl", [
    "-sL", "--max-time", "15", "--retry", "2", "-A", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    "-w", "\n%{http_code} %{url_effective}", url,
  ], { maxBuffer: 4 * 1024 * 1024 });
  const tail = stdout.lastIndexOf("\n");
  const [status, finalUrl] = stdout.slice(tail + 1).split(" ");
  if (status === "404") return null;
  if (status !== "200") throw new Error(`Letterboxd ${status} for ${url}`);

  const $ = cheerio.load(stdout.slice(0, tail));
  const ldRaw = $('script[type="application/ld+json"]').first().text();
  // Letterboxd also serves "Film not found" with HTTP 200.
  if (!ldRaw) return letterboxdLink(finalUrl) ? { url: finalUrl } : null;
  const ld = JSON.parse(ldRaw.replace(/\/\*[\s\S]*?\*\//g, "").trim());
  const trailer = $('a[href*="youtube-nocookie.com/embed"], a[href*="youtube.com/embed"], a[data-track-action="Trailer"]').first().attr("href");
  const tmdbIdMatch = /data-tmdb-id="(\d+)"/.exec(stdout.slice(0, tail));
  return {
    url: ld.url || finalUrl,
    tmdbId: tmdbIdMatch ? Number(tmdbIdMatch[1]) : null,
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

// Letterboxd slugs are the title lowercased, apostrophes dropped ("It's" -> "its"), and the rest
// of the punctuation and word breaks turned into hyphens.
export function slugify(title) {
  return (title || "")
    .replace(/[\u2018\u2019\u201A\u201B\u02BC`']/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

// Candidate slugs for a TMDB film: its titles in the order TMDB ranks them (alternative_titles
// are objects). Letterboxd disambiguates titles another film already holds with a year suffix
// (the 2000 "Gladiator" is gladiator-2000), so each title also yields a year-suffixed variant.
export function slugCandidates(movie, cap = 6) {
  const year = Number(String(movie?.release_date || "").slice(0, 4)) || null;
  const alts = (movie?.alternative_titles || []).map(a => a?.title).filter(Boolean);
  const titles = [movie?.title, movie?.original_title, ...alts];
  const seen = new Set();
  const slugs = [];
  for (const title of titles) {
    const base = slugify(title);
    if (!base) continue;
    for (const candidate of year ? [base, `${base}-${year}`] : [base]) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        slugs.push(candidate);
        if (slugs.length >= cap) return slugs;
      }
    }
  }
  return slugs;
}

// Open the film's Letterboxd page by slug. /tmdb/<id>/ and /search/ sit behind a Cloudflare
// challenge, but film pages are served open: so we guess the slug from the TMDB titles and
// only accept a page whose data-tmdb-id is this film. A miss costs a 404; a wrong film is rejected.
async function letterboxdByTmdbId(tmdbId, movie) {
  for (const slug of slugCandidates(movie)) {
    const page = await fetchLetterboxd(`https://letterboxd.com/film/${slug}/`);
    if (page?.tmdbId === Number(tmdbId)) return page;
    if (page) await sleep(300); // the slug exists but is another film; be polite between guesses
  }
  return null;
}

const identifyPrompt = () => `Today is ${new Date().toDateString()}. You are matching Australian cinema listings to films on TMDB.
Most listings are current releases, and many came out after your training, so you will not know them: never assume a listing is an older film you know. Search instead.

Search TMDB with: node ${SEARCH_TOOL} "<title>"
Search for every film. Tidy the listing first (drop event wording, cinema, studio or series prefixes, formats, ratings, language labels, anniversaries), and try other spellings or the original title if the first search misses.
If TMDB still misses, use web search (the listing title plus the cinema name) to learn the film's original or international title, then search TMDB again. A Letterboxd film page also gives the TMDB id: it is in the page as data-tmdb-id.
Read the cinema's blurb when there is one: it often names the film, its year or director, and says what else is on (a band, DJ or talk is not a film).
Pick the result the cinema is showing: for a new release that is usually the recent one; for a classic, repertory or anniversary screening it is the original. Use the overview, date and popularity to decide. Keep to the film the listing names: a bare "Dune" is Dune, not a sequel.

A double bill lists every film. Only listings that are clearly not a film get an empty list: live concerts and shows, opera, ballet, filmed theatre (NT Live), TV episodes or marathons, trivia, comedy nights, markets, closures, ticket notices, mystery screenings. Concert films and documentaries are films.
If the film is on Letterboxd but you cannot get a TMDB id, give its Letterboxd film link as letterboxdUrl.
If nothing clearly is this film, give its tidied title with tmdbId null: a wrong match is worse than none.

Reply with only JSON: [{"i": <listing number>, "films": [{"tmdbId": 123 or null, "letterboxdUrl": "https://letterboxd.com/film/..." or null, "title": "..."}]}]`;

function askClaude(prompt, model) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", ["-p", "--model", model, "--tools", "Bash,WebSearch,WebFetch", "--allowedTools", `Bash(node ${SEARCH_TOOL}:*),WebSearch,WebFetch`], { cwd: "/tmp", timeout: 300_000 });
    let out = "";
    let err = "";
    child.stdout.on("data", chunk => (out += chunk));
    child.stderr.on("data", chunk => (err += chunk));
    child.on("error", reject);
    child.on("close", code => (code === 0 ? resolve(out) : reject(new Error(`claude exited ${code}: ${(err || out).trim()}`))));
    child.stdin.end(prompt);
  });
}

async function identifyBatch(batch, model) {
  // The cinema's own blurb says what the session really is (a band, a talk, which film).
  const lines = batch.map((film, i) =>
    `${i}. ${film.title}${film.year ? ` (listed year ${film.year})` : ""} at ${[...(film.cinemas || [])][0] || "a cinema"}` +
    (film.synopsis ? `\n   Cinema's blurb: ${film.synopsis.slice(0, 400)}` : ""));
  const reply = await askClaude(`${identifyPrompt()}\n\nListings:\n${lines.join("\n")}`, model);
  const answers = JSON.parse(reply.slice(reply.indexOf("["), reply.lastIndexOf("]") + 1));
  return batch.map((_, i) => answers.find(answer => answer.i === i)?.films);
}

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {};
  }
}

const listingKey = film => `${film.title}::${film.year || ""}`;
// A film is found when Haiku gave a TMDB id or a Letterboxd link; that link or id is its cache key.
// Only real Letterboxd film links are fetched.
const letterboxdLink = url => (/^https:\/\/letterboxd\.com\/film\/[\w-]+\/?$/.test(url || "") ? url : null);
const filmKey = part => (Number.isInteger(part.tmdbId) ? String(part.tmdbId) : letterboxdLink(part.letterboxdUrl));
function validParts(parts) {
  return Array.isArray(parts) && parts.every(part => typeof part?.title === "string" && part.title.trim());
}

export function freshIdentity(entry) {
  if (!validParts(entry?.films)) return false;
  if (entry.films.length && entry.films.every(filmKey)) return true;
  return Date.now() - entry.at < UNFOUND_TTL;
}

/** Ask Claude which film(s) each listing is. Kept until a film it could not find gets another try. */
async function identifyListings(films) {
  const cache = await readJson(LISTING_CACHE_PATH);
  const unknown = new Map();
  for (const film of films) {
    const key = listingKey(film);
    if (!freshIdentity(cache[key])) {
      delete cache[key];
      unknown.set(key, film);
    }
  }
  const pending = [...unknown.values()];

  async function pass(listings, model, size) {
    const batches = [];
    for (let i = 0; i < listings.length; i += size) batches.push(listings.slice(i, i + size));
    console.log(`[identify] ${listings.length} listings for ${model} in ${batches.length} batches`);
    await mapLimit(batches, 4, async batch => {
      try {
        const answers = await identifyBatch(batch, model);
        batch.forEach((film, i) => {
          if (validParts(answers[i])) cache[listingKey(film)] = { films: answers[i], at: Date.now() };
        });
      } catch (error) {
        console.warn(`[identify] ${model} batch failed, will retry next run: ${error.message}`);
      }
    });
  }
  // Haiku reads everything; Sonnet takes a second look at the few films Haiku could not find.
  await pass(pending, "haiku", 20);
  await pass(pending.filter(film => cache[listingKey(film)]?.films.some(part => !filmKey(part))), "sonnet", 10);

  await fs.mkdir(path.dirname(LISTING_CACHE_PATH), { recursive: true });
  await fs.writeFile(LISTING_CACHE_PATH, JSON.stringify(cache, null, 2));
  return cache;
}

export function freshFilm(entry) {
  // A new release can gain a score overnight. Retry unrated films on every daily sweep.
  if (!entry?.match?.rating || !letterboxdLink(entry.match.url)) return false;
  return Date.now() - entry.at < RATING_TTL;
}

export function mergeFilmMatch(existing, tmdb, lb) {
  const nonNull = obj => Object.fromEntries(Object.entries(obj || {}).filter(([, value]) => value != null));
  // When Letterboxd fails (lb === undefined), preserve any prior cached Letterboxd data and backfill TMDB.
  if (lb === undefined) return { ...tmdb, ...nonNull(existing) };
  // Letterboxd details win, but its gaps keep TMDB's values.
  return { ...tmdb, ...nonNull(lb) };
}

export function withManualRating(match, manual) {
  if (!manual || manual.rating == null) return match;
  return { ...(match || {}), rating: Number(manual.rating), ratingCount: Number(manual.ratingCount) || match?.ratingCount || 0, url: manual.url || match?.url || null };
}

async function lookupFilm(key, { skipLetterboxd = false } = {}) {
  const tmdbId = /^\d+$/.test(key) ? key : null;
  // A film can be on Letterboxd yet missing from TMDB: then Letterboxd alone fills it in.
  const movie = tmdbId ? await tmdbGet(`/movie/${tmdbId}`).catch(error => (error.final ? {} : Promise.reject(error))) : {};
  const tmdb = {
    title: movie.title,
    year: Number(String(movie.release_date || "").slice(0, 4)) || null,
    runtime: movie.runtime || null,
    synopsis: movie.overview || null,
    poster: movie.poster_path ? `https://image.tmdb.org/t/p/w500${movie.poster_path}` : null,
    tmdbRating: Number(movie.vote_count) > 0 && Number(movie.vote_average) > 0 ? Number(movie.vote_average) : null,
    tmdbRatingsCount: Number(movie.vote_count) || 0,
    tmdbUrl: tmdbId ? `https://www.themoviedb.org/movie/${tmdbId}` : null,
  };
  if (skipLetterboxd) return { tmdb, lb: undefined, lbError: "circuit open" };
  try {
    if (!tmdbId) {
      // A Letterboxd link Haiku found is fetched as-is.
      return { tmdb, lb: await fetchLetterboxd(key), lbError: null };
    }
    // A TMDB id resolves to the film page by slug. A miss is inconclusive (the slug may be
    // unguessable), not a confirmed absence: return lb undefined so cached Letterboxd data survives.
    if (!movie.title && !movie.original_title) {
      console.warn(`[lookup] tmdb ${tmdbId}: no TMDB titles to slugify, Letterboxd skipped`);
      return { tmdb, lb: undefined, lbError: null };
    }
    const lb = await letterboxdByTmdbId(tmdbId, movie);
    if (!lb) console.warn(`[lookup] tmdb ${tmdbId} (${movie.title || movie.original_title}): no Letterboxd slug resolved`);
    return lb ? { tmdb, lb, lbError: null } : { tmdb, lb: undefined, lbError: null };
  } catch (error) {
    return { tmdb, lb: undefined, lbError: error.message };
  }
}

/**
 * Fill in each film's rating, poster and details, in place.
 * Listings that are not films get film.hidden. A double bill gets film.doubleBill (its films),
 * which splitDoubleBills turns into one film each.
 */
export async function enrichFilms(films) {
  const identities = await identifyListings(films);
  const cache = await readJson(FILM_CACHE_PATH);
  const manualRatings = await readJson(MANUAL_RATINGS_PATH);
  const ids = new Set(films.flatMap(film => (identities[listingKey(film)]?.films || []).map(filmKey).filter(Boolean)));
  const todo = [...ids].filter(id => !freshFilm(cache[id]));

  console.log(`[lookup] ${todo.length} films to fetch from TMDB + Letterboxd`);
  let failed = 0;
  let skipped = 0;
  let consecutiveBlocks = 0;
  let lbTripped = false;
  await mapLimit(todo, 4, async id => {
    try {
      const { tmdb, lb, lbError } = await lookupFilm(id, { skipLetterboxd: lbTripped });
      const prev = cache[id];
      const match = mergeFilmMatch(prev?.match, tmdb, lb);
      if (lbError === "circuit open") {
        skipped++;
        cache[id] = { match, at: prev?.at || 0 };
      } else if (lbError) {
        failed++;
        console.warn(`[lookup] tmdb ${id}: ${lbError}`);
        if (/Letterboxd (403|429)/.test(lbError)) {
          consecutiveBlocks++;
          if (!lbTripped && consecutiveBlocks >= 5) {
            lbTripped = true;
            console.warn("[lookup] Letterboxd circuit breaker tripped after 5 blocks; skipping remaining Letterboxd calls this run");
          }
        }
        cache[id] = { match, at: prev?.at || 0 };
      } else {
        consecutiveBlocks = 0;
        cache[id] = { match, at: Date.now() };
      }
    } catch (error) {
      failed++;
      console.warn(`[lookup] tmdb ${id}: ${error.message}`);
    }
  });
  if (failed || skipped) console.warn(`[lookup] ${failed} Letterboxd failed, ${skipped} skipped (circuit breaker); TMDB saved`);
  await fs.writeFile(FILM_CACHE_PATH, JSON.stringify(cache, null, 2));

  for (const film of films) {
    let parts = identities[listingKey(film)]?.films;
    if (!parts) continue; // Haiku has not read this listing yet
    // In "Film + something", the extra is only a film if it was found as one (else it is a band or talk).
    if (parts.length > 1 && parts.some(filmKey)) parts = parts.filter(filmKey);
    if (!parts.length) {
      film.hidden = true;
      continue;
    }
    const matches = parts.map(part => {
      const key = filmKey(part);
      return withManualRating(cache[key]?.match, key ? manualRatings[key] : null);
    });
    if (parts.length === 1) applyMeta(film, matches[0]);
    else film.doubleBill = parts.map((part, i) => ({ title: matches[i]?.title || part.title, match: matches[i] }));
  }
}

/**
 * Turn each double bill into one film per title, so each shows with its own poster and rating
 * (and joins that film's card if it also screens alone). Keep the running order until runtimes are known.
 */
export function splitDoubleBills(films) {
  return films.flatMap(film => {
    if (!film.doubleBill) return [film];
    return film.doubleBill.map(({ title, match }, i) => {
      const others = film.doubleBill.filter((_, j) => j !== i).map(part => part.title).join(" + ");
      const tag = `Double bill with ${others}`;
      const single = {
        ...film, id: `${film.id}::${i}`, title, doubleBill: undefined,
        year: null, director: null, runtime: null, poster: null, synopsis: null, trailerEmbed: null,
        genres: [], tagline: null, letterboxdRating: null, letterboxdRatingsCount: 0, letterboxdUrl: null, tmdbRating: null, tmdbRatingsCount: 0, tmdbUrl: null,
        tags: new Set([...film.tags, tag]), cinemas: new Set(film.cinemas),
        sessions: film.sessions.map(session => ({ ...session, bill: { index: i, id: film.id }, tags: [...session.tags, tag] })),
      };
      applyMeta(single, match);
      return single;
    });
  });
}

export function applyMeta(film, match) {
  if (!match) return;
  film.letterboxdRating = match.rating ?? null;
  film.letterboxdRatingsCount = match.ratingCount || 0;
  film.letterboxdUrl = letterboxdLink(match.url);
  if (match.tmdbRating != null) film.tmdbRating = match.tmdbRating;
  if (match.tmdbRatingsCount) film.tmdbRatingsCount = match.tmdbRatingsCount;
  if (match.tmdbUrl) film.tmdbUrl = match.tmdbUrl;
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

// Work in cinema-local clock minutes. UTC arithmetic here only carries dates over midnight.
export function timeBills(films) {
  const bills = new Map();
  for (const film of films) {
    for (const s of film.sessions) {
      if (!s.bill) continue;
      const key = JSON.stringify([s.cinema, s.date, s.time, s.bill.id]);
      if (!bills.has(key)) bills.set(key, []);
      bills.get(key).push({ s, runtime: Number(film.runtime) });
    }
  }
  const interval = 20;
  for (const parts of bills.values()) {
    let next;
    for (const { s, runtime } of parts.sort((a, b) => a.s.bill.index - b.s.bill.index)) {
      const { index, start, estimated } = s.bill;
      delete s.bill;
      s.billDate = s.date;
      s.billTime = s.time;
      const opening = Date.parse(s.date + "T" + s.time + ":00Z");
      let when = opening;
      if (start) {
        when = Date.parse(s.date + "T" + start + ":00Z");
        if (when < opening) when += 86400000;
        if (estimated) s.estimated = true;
      } else if (index > 0) {
        if (next?.index !== index) {
          s.startUnknown = true;
          continue;
        }
        when = next.when;
        s.estimated = true;
      }
      const stamp = new Date(when).toISOString();
      s.date = stamp.slice(0, 10);
      s.time = stamp.slice(11, 16);
      next = runtime > 0 ? { index: index + 1, when: when + (runtime + interval) * 60000 } : null;
    }
  }
}
