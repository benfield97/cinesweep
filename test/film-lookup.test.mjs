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

test("a missing film or incomplete page preserves the previous rating and vote count", () => {
  const old = { url, rating: 4.1, ratingCount: 100 };
  for (const page of [null, { url, rating: null, ratingCount: 0 }]) {
    const match = lookup.mergeFilmMatch(old, { tmdbRating: 8 }, page);
    assert.deepEqual(match, { ...old, tmdbRating: 8 });
  }
});

test("a fresh Letterboxd score survives a TMDB outage alongside saved film details", () => {
  const old = { url, rating: 4.1, tmdbRating: 8, poster: "old.jpg" };
  const match = lookup.mergeFilmMatch(old, {}, { url, rating: 4.2, poster: null });
  assert.deepEqual(match, { ...old, rating: 4.2 });
});
