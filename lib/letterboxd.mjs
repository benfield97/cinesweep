import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import * as cheerio from "cheerio";
import { cleanListingLabels, stripStudioPrefix, toLetterboxdSlug, mapLimit } from "./utils.mjs";

const execFileAsync = promisify(execFile);
const CACHE_PATH = path.resolve("data/letterboxd-cache.json");

export const CACHE_VERSION = 6;
const recentYears = [2026, 2025, 2024];

export function parseIsoDurationMinutes(str) {
  const parts = /^PT(?:(\d+)H)?(?:(\d+)M)?$/i.exec(str || "");
  return parts ? (Number(parts[1] || 0) * 60 + Number(parts[2] || 0)) || null : null;
}

function personNames(people) {
  return [people].flat().map(person => person?.name).filter(Boolean);
}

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

    const directors = personNames(ld.director);
    const footer = $("p.text-link.text-footer").text();
    const runtime = parseIsoDurationMinutes(ld.duration) || Number(footer.match(/\b(\d+)\s*mins?\b/i)?.[1]) || null;
    const canonicalSlug = /^https:\/\/letterboxd\.com\/film\/([\w-]+)\/?$/.exec(ld.url)?.[1] || slug;

    const rating = ld.aggregateRating?.ratingValue ? Number(ld.aggregateRating.ratingValue) : null;
    const ratingCount = ld.aggregateRating?.ratingCount ? Number(ld.aggregateRating.ratingCount) : 0;

    const tagline = $("h4.tagline").first().text().trim() || null;
    const synopsis =
      $(".truncate p").first().text().trim() ||
      ld.description ||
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
      slug: canonicalSlug,
      url: `https://letterboxd.com/film/${canonicalSlug}/`,
      cast: personNames(ld.actor),
      runtime,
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

function titleSlugs(listingTitle) {
  const cleaned = cleanListingLabels(listingTitle.trim());
  const title = stripStudioPrefix(cleaned);
  const parenthetical = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(title);
  const colon = title.indexOf(":");
  const event = title.split(/ (?:-|–|\+) /)[0];
  const variants = [title, cleaned, event];
  if (parenthetical) {
    variants.push(parenthetical[1]);
    if (!/^(?:encore|extended|re-issue|subbed|dubbed)$/i.test(parenthetical[2])) variants.push(parenthetical[2]);
  }
  if (colon > 0) variants.push(title.slice(colon + 1));
  return [...new Set(variants.map(toLetterboxdSlug).filter(Boolean))];
}

function normalize(text) {
  return String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isRepertoryScreening({ cinemas = [], tags = [], repertory }) {
  if (typeof repertory === "boolean") return repertory;
  const venues = [...(cinemas || [])].map(normalize);
  if (venues.some(name => /\b(astor|acmi|melbourne cinematheque|agnsw|art gallery of new south wales|nfsa|arc cinema|goma|australian cinematheque|revival house)\b/.test(name))) return true;
  return venues.some(name => /\b(lido|classic|sun|nova)\b/.test(name)) &&
    [...(tags || [])].some(tag => /\b(35mm|70mm|16mm|restoration|4k|double feature)\b/.test(normalize(tag)));
}

const stopwords = new Set("about after again against along another around before being between both could during each family film first finds from have into life lives more most must other over story than that their them themselves then there these they this those through together under upon what when where which while will with world would young".split(" "));

function contentWords(text) {
  return new Set(normalize(text).split(" ").filter(word => word.length >= 4 && !stopwords.has(word)));
}

export function directorNames(value) {
  return [value].flat().filter(Boolean).flatMap(name => name.split(/,|;| & | and /i)).map(normalize).filter(Boolean);
}

export function scoreCandidate(filmMeta, candidate) {
  let score = 0;
  const reasons = [];
  let supported = false;
  let titleMatches = false;
  function add(points, reason, identifies = false) {
    if (identifies) supported = true;
    score += points;
    reasons.push(reason);
  }
  function reject(reason) {
    return { score, titleMatches, supported, accepted: false, reasons: [...reasons, reason] };
  }

  const titles = titleSlugs(filmMeta.title);
  const directors = directorNames(candidate.director);
  const listed = directorNames(filmMeta.director);
  const directorMatch = directors.some(name => listed.includes(name));
  const creditedSlug = directorMatch && titles.includes(candidate.slug?.replace(/-\d{4}$/, ""));
  if (!titles.includes(toLetterboxdSlug(candidate.title)) && !creditedSlug) return reject("Title mismatch");
  titleMatches = true;
  add(3, "Title matches");
  const synopsis = ` ${normalize(filmMeta.synopsis)} `;
  if (directors.length && listed.length && !directorMatch) return reject("Listed directors differ");
  const namedDirector = directors.some(name => synopsis.includes(` ${name} `));
  if (directorMatch || namedDirector) add(10, "Director matches", true);

  if (filmMeta.year && candidate.year) {
    const diff = Math.abs(filmMeta.year - candidate.year);
    if (diff > 2 && !directorMatch && !namedDirector) return reject("Conflicting release year");
    if (diff <= 1) add(diff === 0 ? 7 : 6, "Release years align", diff === 0);
    else add(-1, "Release years differ");
  }

  const actors = (candidate.cast || []).map(normalize).filter(name => name.includes(" ") && synopsis.includes(` ${name} `));
  if (actors.length) add(6 + Math.min(actors.length, 3), "Cast named in listing", true);
  const words = contentWords(filmMeta.synopsis);
  const plotWords = contentWords(candidate.synopsis);
  const shared = [...plotWords].filter(word => words.has(word));
  const plotMatch = shared.length >= 3 && shared.length / Math.min(words.size, plotWords.size) >= 0.2;
  if (plotMatch) add(5, "Synopsis overlap", true);

  const corroborated = directorMatch || namedDirector || actors.length > 0 || plotMatch;
  const repertory = isRepertoryScreening(filmMeta);
  const fullTitle = toLetterboxdSlug(filmMeta.title) === toLetterboxdSlug(candidate.title);
  if (!fullTitle && !corroborated && /^(?:royal (?:opera|ballet)|paris opera|met(?:ropolitan)?\d|nt(?: live|live)|la scala)\b/i.test(filmMeta.title)) {
    return reject("Production name unverified");
  }
  if (candidate.runtime > 0 && candidate.runtime <= 40 && !corroborated &&
      !(filmMeta.runtime > 0 && Math.abs(filmMeta.runtime - candidate.runtime) <= 5)) {
    return reject("Short film lacks corroboration");
  }

  if (filmMeta.runtime && candidate.runtime) {
    const diff = Math.abs(filmMeta.runtime - candidate.runtime);
    if (diff <= 12) add(diff <= 5 ? 2 : 1, "Similar runtime", true);
    if (diff > 25) add(-4, "Conflicting runtime");
  }
  if (!filmMeta.year) {
    if (repertory) {
      if (titles.includes(candidate.slug)) add(4, "Bare title at repertory screening", true);
    } else if (recentYears.includes(Number(candidate.year))) {
      add(5, "Recent first-run release");
    } else if (candidate.year && candidate.year < 2020 && !corroborated) {
      return reject("Older release lacks corroboration");
    }
  }
  return { score, titleMatches, supported, accepted: score >= 7, reasons };
}

export async function lookupLetterboxd(title, contextOrYear = null, fetchSlug = fetchLetterboxdSlug) {
  const film = typeof contextOrYear === "object" ? { ...contextOrYear, title } : { title, year: contextOrYear };
  const year = Number(film.year);
  const years = year ? [year, year - 1, year + 1] : recentYears;
  const slugs = titleSlugs(title).flatMap(base => [...years.map(y => `${base}-${y}`), base]);
  const candidates = new Set();
  let supported = false;
  let best = null;
  let bestScore = -Infinity;
  for (const slug of new Set(slugs)) {
    const hit = await fetchSlug(slug);
    if (!hit) continue;
    const result = scoreCandidate(film, hit);
    if (!result.titleMatches) continue;
    candidates.add(hit.slug);
    const { accepted, score } = result;
    if (accepted && score > bestScore) {
      best = hit;
      bestScore = score;
      supported = result.supported;
    }
  }
  return candidates.size > 1 && !supported ? null : best;
}

export function buildCacheKey(film) {
  const context = [film.director, film.synopsis, film.runtime].map(normalize);
  const hash = createHash("sha256").update(JSON.stringify(context)).digest("hex").slice(0, 16);
  return `${film.title.toLowerCase()}::${film.year || ""}::${isRepertoryScreening(film) ? "rep" : "first-run"}::${hash}`;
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
  const staleKeys = Object.keys(cache).filter(key => cache[key]?._v !== CACHE_VERSION);
  for (const key of staleKeys) delete cache[key];
  const toFetch = new Map();

  for (const f of films) {
    const key = buildCacheKey(f);
    const entry = cache[key];
    if (entry && Date.now() - entry._fetchedAt < 7 * 86400000 &&
        (entry._miss || scoreCandidate(f, entry).accepted)) {
      applyMeta(f, entry);
    } else {
      if (!toFetch.has(key)) toFetch.set(key, []);
      toFetch.get(key).push(f);
    }
  }

  if (toFetch.size > 0) {
    console.log(`[letterboxd] Fetching ${toFetch.size} distinct film lookups...`);
    const pages = new Map();
    const fetchSlug = slug => {
      if (!pages.has(slug)) pages.set(slug, fetchLetterboxdSlug(slug));
      return pages.get(slug);
    };
    await mapLimit([...toFetch], 6, async ([key, matches]) => {
      const [film] = matches;
      const data = await lookupLetterboxd(film.title, film, fetchSlug);
      cache[key] = data ? { ...data, _v: CACHE_VERSION, _fetchedAt: Date.now() } : { _miss: true, _v: CACHE_VERSION, _fetchedAt: Date.now() };
      for (const match of matches) applyMeta(match, data);
    });
  }
  if (staleKeys.length || toFetch.size) await saveCache(cache);
}

export function applyMeta(film, lb) {
  if (!lb || lb._miss) {
    film.tagline = null;
    film.letterboxdUrl = null;
    film.letterboxdRating = null;
    film.letterboxdRatingsCount = 0;
    return;
  }
  film.letterboxdRating = lb.rating;
  film.letterboxdRatingsCount = lb.ratingCount;
  film.letterboxdUrl = lb.url;
  if (lb.runtime && !film.runtime) film.runtime = lb.runtime;
  if (lb.year && !film.year) film.year = lb.year;
  if (lb.director && !film.director) film.director = lb.director;
  // Prefer Letterboxd's crisp 2:3 poster over cinema banners/relative paths
  if (lb.poster && lb.poster.startsWith("http")) film.poster = lb.poster;
  if (lb.genres?.length && (!film.genres || !film.genres.length)) film.genres = lb.genres;
  film.tagline = lb.tagline || null;
  if (lb.synopsis && !film.synopsis) film.synopsis = lb.synopsis;
  if (lb.trailerEmbed && !film.trailerEmbed) film.trailerEmbed = lb.trailerEmbed;
}
