import assert from "node:assert/strict";
import test from "node:test";
import { buildCityFilms, mergeCityFilms } from "../scrape.mjs";
import {
  applyMeta, buildCacheKey, CACHE_VERSION, isRepertoryScreening,
  lookupLetterboxd, parseIsoDurationMinutes, scoreCandidate,
} from "../lib/letterboxd.mjs";

const title = "The Fox";
const cinemas = new Set(["Palace Cinema Como", "Hoyts", "Cinema Nova"]);
const listing = { title, cinemas, runtime: 90, synopsis: "Dario Russo directs Jai Courtney." };
const classic = { title, slug: "the-fox", year: 1967, director: "Mark Rydell", rating: 3.28 };
const modern = { title, slug: "the-fox-2025", year: 2025, director: "Dario Russo", cast: ["Jai Courtney"], runtime: 90 };

function lookup(context, hits, tried = []) {
  return lookupLetterboxd(context.title || title, context, async slug => {
    tried.push(slug);
    return hits.find(hit => hit.slug === slug) || null;
  });
}

test("The Fox chooses Russo for a 2026 listing and checks adjacent years before the bare title", async () => {
  const context = { ...listing, year: 2026 };
  const tried = [];
  assert.equal(scoreCandidate(context, classic).accepted, false);
  assert.equal(await lookup(context, [classic, modern], tried), modern);
  assert.deepEqual(tried, ["the-fox-2026", "the-fox-2025", "the-fox-2027", "the-fox"]);
});

test("The Fox chooses Russo with no year and rejects an unsupported older match", async () => {
  assert.equal(scoreCandidate(listing, classic).accepted, false);
  assert.equal(await lookup(listing, [classic, modern]), modern);
  assert.equal(await lookup({ cinemas, runtime: 90 }, [classic]), null);
});

test("a rated modern namesake cannot beat another candidate with a verified director", async () => {
  const namesake = { ...classic, year: 2026, slug: "the-fox-2026" };
  assert.equal(await lookup(listing, [namesake, modern]), modern);
});

test("release years allow festival offsets and require director evidence for distant years", () => {
  const film = { title, year: 2026 };
  assert.equal(scoreCandidate(film, modern).accepted, true);
  assert.equal(scoreCandidate(film, classic).accepted, false);
  assert.equal(scoreCandidate({ ...film, director: "Mark Rydell" }, classic).accepted, true);
  assert.equal(scoreCandidate({ ...film, director: "Someone Else" }, modern).accepted, false);
  assert.equal(scoreCandidate({ ...film, title: "Foxcatcher" }, modern).accepted, false);
});

test("repertory listings allow the bare classic, including tagged mixed-program venues", async () => {
  for (const cinema of ["The Astor Theatre", "ACMI", "Melbourne Cinémathèque", "AGNSW", "Arc Cinema", "GOMA", "Revival House"]) {
    const context = { cinemas: [cinema] };
    assert.ok(isRepertoryScreening(context));
    assert.equal(await lookup(context, [modern, classic]), classic);
  }
  assert.ok(isRepertoryScreening({ cinemas, tags: new Set(["35mm"]) }));
  assert.equal(isRepertoryScreening({ cinemas, tags: [] }), false);
  assert.equal(await lookup(1967, [classic, modern]), classic);
});

test("scoring weighs whole cast names, plot overlap and runtime proximity", () => {
  const hit = { ...classic, runtime: 90, cast: ["Sandy Dennis"], synopsis: "A fox stalks chickens on an isolated Canadian farm." };
  const score = context => scoreCandidate({ title, ...context }, hit);
  assert.ok(score({ synopsis: "Starring Sandy Dennis." }).accepted);
  assert.equal(score({ synopsis: "Sandy Dennison returns." }).accepted, false);
  assert.ok(score({ synopsis: "On an isolated Canadian farm, something stalks chickens." }).accepted);
  assert.ok(score({ year: 1967, runtime: 95 }).score > score({ year: 1967, runtime: 101 }).score);
  assert.ok(score({ year: 1967, runtime: 101 }).score > score({ year: 1967, runtime: 125 }).score);
});

test("alternate titles use the same year-aware selection", async () => {
  for (const name of ["Le Renard (The Fox)", "Festival: The Fox", "The Fox - Q&A", "The Fox – Q&A", "The Fox + Talk"]) {
    assert.equal(await lookup({ title: name, year: 2026 }, [modern]), modern);
  }
});

test("current keys distinguish years, repertory screenings and identifying context", () => {
  assert.equal(CACHE_VERSION, 5);
  const key = changes => buildCacheKey({ ...listing, ...changes });
  assert.notEqual(key({ year: 1967 }), key({ year: 2026 }));
  assert.notEqual(key({}), key({ cinemas: ["ACMI"] }));
  assert.notEqual(key({}), key({ director: "Mark Rydell" }));
  assert.notEqual(key({}), key({ synopsis: "" }));
  assert.equal(key({}), key({ cinemas: [...cinemas] }));
});

test("ISO durations support hours and minutes", () => {
  for (const [value, expected] of [["PT1H30M", 90], ["PT90M", 90], ["PT2H", 120], ["PT", null], ["90", null], [null, null]]) {
    assert.equal(parseIsoDurationMinutes(value), expected);
  }
});

test("applying metadata preserves cinema details and clears stale links and taglines on misses", () => {
  const film = { title, year: 2026, director: "DARIO RUSSO", runtime: 91, poster: "cinema.jpg" };
  applyMeta(film, { ...modern, url: "https://letterboxd.com/film/the-fox-2025/", tagline: "Tagline" });
  assert.equal(film.year, 2026);
  assert.equal(film.director, "DARIO RUSSO");
  assert.equal(film.runtime, 91);
  assert.equal(film.tagline, "Tagline");
  applyMeta(film, { _miss: true });
  assert.equal(film.tagline, null);
  assert.equal(film.letterboxdUrl, null);
  assert.equal(film.poster, "cinema.jpg");
});

test("city sessions keep an unmatched first-run listing separate from a verified classic", () => {
  const session = { rawTitle: title, cinema: "Palace", date: "2026-12-07", time: "18:00" };
  const films = buildCityFilms([
    session,
    { ...session, time: "20:00", director: "Dario Russo" },
    { ...session, cinema: "ACMI", director: "Mark Rydell" },
    { ...session, cinema: "Astor", year: 1967 },
  ]);
  assert.equal(films.length, 3);
  for (const film of films.slice(1)) {
    applyMeta(film, { ...classic, url: "https://letterboxd.com/film/the-fox/", tagline: "Classic tagline" });
  }
  const [unmatched, verified] = mergeCityFilms(films);
  assert.equal(unmatched.director, "Dario Russo");
  assert.equal(unmatched.letterboxdUrl, null);
  assert.equal(unmatched.tagline, null);
  assert.deepEqual([...verified.cinemas], ["ACMI", "Astor"]);
  assert.equal(verified.tagline, "Classic tagline");
});

test("a first-run feature does not pick a same-title short on recency alone", async () => {
  const feature = { title: "Bad Apples", slug: "bad-apples-2025", year: 2025, runtime: 100 };
  const short = { title: "Bad Apples", slug: "bad-apples-2026", year: 2026, runtime: 6 };
  assert.equal(await lookup({ title: feature.title }, [short, feature]), null);
  assert.equal(await lookup({ title: feature.title, runtime: 100 }, [short, feature]), feature);
  assert.equal(await lookup({ title: short.title, year: 2026, runtime: 6 }, [short, feature]), short);
});

test("a current namesake cannot identify a title-only first-run listing", async () => {
  const classic = { title: "Bound", slug: "bound", year: 1996 };
  const modern = { title: "Bound", slug: "bound-2026", year: 2026 };
  assert.equal(await lookup({ title: "Bound" }, [classic, modern]), null);
  assert.equal(await lookup({ title: "Bound", year: 1996 }, [classic, modern]), classic);
});

test("two feeds for the same screening use the venue's credited production year", () => {
  const session = { rawTitle: "Marie Antoinette", cinema: "Astor", date: "2026-12-07", time: "19:00" };
  const films = buildCityFilms([{ ...session, year: 2026 }, { ...session, year: 2006, director: "Sofia Coppola" }]);
  assert.equal(films.length, 1);
  assert.equal(films[0].year, 2006);
  assert.equal(films[0].sessions.length, 1);
});

test("format tags from IMAX cannot classify a separate Nova listing as repertory", () => {
  const base = { rawTitle: "The Odyssey", date: "2026-12-08", time: "19:00" };
  const [film] = buildCityFilms([
    { ...base, cinema: "Cinema Nova" }, { ...base, cinema: "IMAX Melbourne", tags: ["IMAX 70mm"] },
  ]);
  assert.equal(isRepertoryScreening(film), false);
});

test("a nearby year alone does not resolve two different adaptations", async () => {
  const title = "A Midsummer Night's Dream";
  const slug = "a-midsummer-nights-dream";
  const first = { title, slug, year: 1935 };
  const second = { title, slug: slug + "-1958", year: 1958 };
  assert.equal(await lookup({ title, year: 1959 }, [first, second]), null);
});

test("a credited director verifies a translated title with the matching canonical slug", () => {
  const film = { title: "A Midsummer Night's Dream", year: 1959, director: "Jiří Trnka" };
  const hit = { title: "A Midsummer's Night Dream", slug: "a-midsummer-nights-dream-1959", year: 1959, director: "Jiří Trnka" };
  assert.ok(scoreCandidate(film, hit).accepted);
  assert.equal(scoreCandidate({ ...film, director: "Rudolph Cartier" }, hit).accepted, false);
});


test("rejecting namesake shorts cannot verify an unrelated feature", async () => {
  const title = "The Fence";
  const short = { title, slug: "the-fence", year: 2005, runtime: 12 };
  const feature = { title, slug: "the-fence-2025", year: 2025, runtime: 81 };
  assert.equal(await lookup({ title }, [short, feature]), null);
});
