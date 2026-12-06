import assert from "node:assert/strict";
import test from "node:test";
import { cleanFilmTitle, filmKey } from "../lib/utils.mjs";
import { buildCityFilms, mergeCityFilms, shareCrossCityMetadata } from "../scrape.mjs";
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
  assert.equal(CACHE_VERSION, 6);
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

const session = { cinema: "Dendy Canberra", date: "2026-12-08", time: "19:00" };

test("studio credits resolve to Hexed and both merge stages prefer its plain title", async () => {
  const hit = { title: "Hexed", slug: "hexed-2026", year: 2026, rating: 3.03 };
  for (const prefix of ["Disney's", "Disney’s", "Pixar's", "Pixar’s", "Marvel Studios'", "Marvel Studios’",
    "DreamWorks'", "DreamWorks’", "Disney Pixar's", "Disney/Pixar's"]) {
    const brandedTitle = prefix + " Hexed";
    assert.equal(filmKey(brandedTitle), filmKey("Hexed"));
    assert.equal(await lookup({ title: brandedTitle, year: 2026 }, [hit]), hit);
    const rows = [brandedTitle, "Hexed"].map(rawTitle => ({ ...session, rawTitle }));
    for (const ordered of [rows, [...rows].reverse()]) {
      const films = buildCityFilms(ordered);
      assert.equal(films.length, 1);
      assert.equal(films[0].title, "Hexed");
      assert.equal(films[0].sessions.length, 1);
      const merged = mergeCityFilms(ordered.flatMap(row => buildCityFilms([row])));
      assert.equal(merged.length, 1);
      assert.equal(merged[0].title, "Hexed");
    }
  }
});

test("repeated parenthetical words collapse while alternate titles survive", async () => {
  const raw = "Spider-Man: (Brand New) Brand New Day";
  const title = "Spider-Man: Brand New Day";
  const hit = { title, slug: "spider-man-brand-new-day-2026", year: 2026 };
  assert.equal(cleanFilmTitle(raw).title, title);
  assert.equal(cleanFilmTitle("(ONE) One Day").title, "One Day");
  assert.equal(filmKey(raw), filmKey(title));
  assert.equal(await lookup({ title: raw, year: 2026 }, [hit]), hit);
  assert.equal(cleanFilmTitle("Le Renard (The Fox)").title, "Le Renard (The Fox)");
  assert.notEqual(filmKey("Le Renard (The Fox)"), filmKey("Le Renard"));
});

test("Eetha language labels stay on screenings and share one film identity", async () => {
  const labels = ["Hindi", "Hindi, Eng Sub", "Tamil", "Malayalam, Eng Sub", "Telugu", "Punjabi",
    "Kannada", "Bengali", "Marathi", "Mandarin, Eng Sub", "Cantonese", "Korean, Eng Sub",
    "Japanese, Eng Sub", "French, Eng Sub", "Italian, Eng Sub", "Spanish, Eng Sub", "Arabic, Eng Sub",
    "Eng Sub", "English Subtitles", "Subtitled"];
  const hit = { title: "Eetha", year: 2026, slug: "eetha-2026" };
  const rows = labels.map((label, i) => ({ ...session, rawTitle: 'Eetha (' + label + ')', time: '19:' + String(i).padStart(2, '0') }));
  const canberra = buildCityFilms(rows);
  assert.equal(canberra.length, 1);
  assert.deepEqual(canberra[0].sessions.map(s => s.tags), labels.map(label => [label]));
  for (const row of rows) {
    assert.equal(filmKey(row.rawTitle), "eetha");
    assert.equal(await lookup({ title: row.rawTitle, year: 2026 }, [hit]), hit);
  }
  shareCrossCityMetadata(new Map([["canberra", canberra], ["brisbane", [{ title: "Eetha (Tamil)", year: 2026 }]]]));
  assert.equal(canberra[0].year, 2026);
});

test("Canberra can use another city's cinema credits before Letterboxd lookup", async () => {
  const hit = { title: "Primetime", slug: "primetime-2026", year: 2026, rating: 3.61 };
  const credits = { director: "Director", year: 2026, runtime: 101, synopsis: "Cinema synopsis",
    poster: "cinema.jpg", trailerEmbed: "cinema-trailer" };
  const sparse = { title: hit.title };
  const local = { ...sparse, runtime: 102, poster: "local.jpg" };
  shareCrossCityMetadata(new Map([["canberra", [sparse]], ["melbourne", [{ ...sparse, ...credits }]], ["brisbane", [local]]]));
  assert.deepEqual(sparse, { title: hit.title, ...credits });
  assert.equal(local.poster, "local.jpg");
  assert.equal(local.runtime, 102);
  assert.equal(await lookup(sparse, [hit]), hit);
});

test("incompatible years, directors and screening types block metadata transfers", () => {
  function share(target, ...donors) {
    const film = { title, ...target };
    shareCrossCityMetadata(new Map([["canberra", [film]], ["sydney", donors.map(d => ({ title, synopsis: "Sydney", ...d }))]]));
    return film;
  }
  assert.equal(share({ year: 2026 }, { year: 1967 }).synopsis, undefined);
  assert.equal(share({ director: "Dario Russo" }, classic).synopsis, undefined);
  assert.equal(share({}, classic, modern).synopsis, undefined);
  assert.equal(share({}, { year: 1967 }, { year: 2025 }).year, undefined);
  assert.equal(share({}, { director: "A" }, { director: "B" }).director, undefined);
  for (const repertory of [true, false]) {
    const donor = { repertory: !repertory, year: 1967 };
    assert.equal(share({ repertory }, donor).synopsis, undefined);
    assert.equal(share({ repertory, year: 1968 }, donor).synopsis, undefined);
    assert.equal(share({ repertory, year: 1967 }, donor).synopsis, "Sydney");
  }
});
