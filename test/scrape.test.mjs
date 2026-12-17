import assert from "node:assert/strict";
import test from "node:test";
import { cleanFilmTitle, filmKey } from "../lib/utils.mjs";
import { buildCityFilms, checkRefresh, mergeCityFilms, shareCrossCityMetadata, shouldReuseCache } from "../scrape.mjs";
import { applyMeta } from "../lib/film-lookup.mjs";
import { isRepertoryScreening } from "../lib/utils.mjs";

const title = "The Fox";
const classic = { title, slug: "the-fox", year: 1967, director: "Mark Rydell", rating: 3.28 };
const modern = { title, slug: "the-fox-2025", year: 2025, director: "Dario Russo", cast: ["Jai Courtney"], runtime: 90 };
const session = { cinema: "Dendy Canberra", date: "2026-12-08", time: "19:00" };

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

test("studio credits resolve to Hexed and both merge stages prefer its plain title", async () => {
  const hit = { title: "Hexed", slug: "hexed-2026", year: 2026, rating: 3.03 };
  for (const prefix of ["Disney's", "Disney’s", "Pixar's", "Pixar’s", "Marvel Studios'", "Marvel Studios’",
    "DreamWorks'", "DreamWorks’", "Disney Pixar's", "Disney/Pixar's"]) {
    const brandedTitle = prefix + " Hexed";
    assert.equal(filmKey(brandedTitle), filmKey("Hexed"));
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

test("checkRefresh allows a single failed source, but blocks outages and empty cities", () => {
  const byCity = new Map([["melbourne", [{ cinema: "Cinema Nova", date: "2026-12-17", time: "19:00", bookingUrl: "https://example.com/?txtSessionId=1" }]]]);
  assert.doesNotThrow(() => checkRefresh(byCity, [
    { name: "A", ok: true }, { name: "B", ok: true }, { name: "C", ok: false, reused: 10 },
  ]));
  assert.throws(() => checkRefresh(byCity, [
    { name: "A", ok: true }, { name: "B", ok: false },
  ]), /too many failed sources/);
  assert.throws(() => checkRefresh(new Map([["melbourne", []]]), [{ name: "A", ok: true }]), /empty city/);
});

test("shouldReuseCache catches drops to zero and 80%+ collapses when upcoming cache exists", () => {
  assert.equal(shouldReuseCache(0, 0), false);
  assert.equal(shouldReuseCache(0, 5), true);
  assert.equal(shouldReuseCache(10, 100), true);
  assert.equal(shouldReuseCache(25, 100), false);
  assert.equal(shouldReuseCache(1, 5), false);
});
