import test from "node:test";
import assert from "node:assert/strict";
import * as lookup from "../lib/film-lookup.mjs";

const url = "https://letterboxd.com/film/dune-part-three/";

test("a missing score gets another try next refresh, while scores last a week", () => {
  const at = Date.now() - 2 * 86400000;
  assert.equal(lookup.freshFilm({ at, match: { url } }), false);
  assert.equal(lookup.freshFilm({ at, match: { url, rating: 3.97 } }), true);
  assert.equal(lookup.freshFilm({ at: 0, match: { url, rating: 3.97 } }), false);
});

test("a cached Letterboxd import result is not a film page", () => {
  const film = {};
  lookup.applyMeta(film, { url: "https://letterboxd.com/tmdb/342821/" });
  assert.equal(film.letterboxdUrl, null);
  lookup.applyMeta(film, { url });
  assert.equal(film.letterboxdUrl, url);
  assert.equal(film.letterboxdRating, null);
});

test("slugify matches Letterboxd's slug rules", () => {
  assert.equal(lookup.slugify("Dune: Part Two"), "dune-part-two");
  assert.equal(lookup.slugify("It's a Wonderful Life"), "its-a-wonderful-life");
  assert.equal(lookup.slugify("Spider-Man: Across the Spider-Verse"), "spider-man-across-the-spider-verse");
  assert.equal(lookup.slugify("Kung Fu Panda 4"), "kung-fu-panda-4");
  assert.equal(lookup.slugify("2001: A Space Odyssey"), "2001-a-space-odyssey");
  assert.equal(lookup.slugify("  The   Big   Sleep  "), "the-big-sleep");
});

test("slug candidates dedupe, keep order, and cap", () => {
  const slugs = lookup.slugCandidates({
    title: "Dune: Part Two",
    original_title: "Dune: Part Two",
    alternative_titles: [{ title: "Dune 2" }, { title: "Sandworm Saga" }, { title: "X" }, { title: "Y" }, { title: "Z" }, { title: "W" }],
  });
  assert.deepEqual(slugs, ["dune-part-two", "dune-2", "sandworm-saga", "x", "y", "z"]);
  assert.deepEqual(lookup.slugCandidates({}), []);
});

test("slug candidates add a year suffix when the plain slug is taken by another film", () => {
  // The 2000 "Gladiator" is "gladiator-2000" on Letterboxd (the bare slug is a 1992 film).
  assert.deepEqual(lookup.slugCandidates({ title: "Gladiator", release_date: "2000-05-05" }), ["gladiator", "gladiator-2000"]);
  // No release date means no suffix, just the plain slug.
  assert.deepEqual(lookup.slugCandidates({ title: "Gladiator" }), ["gladiator"]);
});

test("failed Letterboxd lookup keeps cached score and backfills TMDB; manual override wins", () => {
  const existing = { url, rating: 4.1, ratingCount: 100 };
  const tmdb = { title: "Dune", poster: "p.jpg", tmdbRating: 8.2, tmdbRatingsCount: 500, tmdbUrl: "https://www.themoviedb.org/movie/1" };
  const merged = lookup.mergeFilmMatch(existing, tmdb, undefined);
  assert.equal(merged.rating, 4.1);
  assert.equal(merged.poster, "p.jpg");
  assert.equal(merged.tmdbRating, 8.2);
  const overridden = lookup.withManualRating(merged, { rating: 4.35, url });
  assert.equal(overridden.rating, 4.35);
  assert.equal(overridden.ratingCount, 100);
});
