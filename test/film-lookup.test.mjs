import assert from "node:assert/strict";
import test from "node:test";
import { pickMovie } from "../lib/film-lookup.mjs";

const movie = (id, title, year, popularity) => ({ id, title, original_title: title, release_date: `${year}-06-01`, popularity });

test("titles match without a leading The or punctuation", () => {
  const results = [movie(1, "The Hunger Games: Sunrise on the Reaping", 2026, 300), movie(2, "The Hunger Games", 2012, 90)];
  assert.equal(pickMovie("Hunger Games: Sunrise On The Reaping", null, results).id, 1);
});

test("a re-release carrying this year's date still finds the classic", () => {
  const results = [movie(1, "It's a Wonderful Life", 1946, 40), movie(2, "A Wonderful Life", 2026, 5)];
  assert.equal(pickMovie("It's A Wonderful Life", 2026, results).id, 1);
});

test("a listed year picks between namesakes, otherwise the most popular wins", () => {
  const results = [movie(1, "The Fox", 1967, 3), movie(2, "The Fox", 2025, 60)];
  assert.equal(pickMovie("The Fox", 1967, results).id, 1);
  assert.equal(pickMovie("The Fox", null, results).id, 2);
});

test("a bare title can match the title plus a subtitle, but never an unrelated film", () => {
  assert.equal(pickMovie("Ramayana", null, [movie(1, "Ramayana: Part 1", 2026, 80), movie(2, "Ramayan Express", 2020, 99)]).id, 1);
  assert.equal(pickMovie("Klaus", null, [movie(1, "Santa Klaus Returns", 2010, 50)]), null);
});

test("a spelling difference still matches when the year agrees exactly", () => {
  assert.equal(pickMovie("Three Colours: Blue", 1993, [movie(1, "Three Colors: Blue", 1993, 20)]).id, 1);
  assert.equal(pickMovie("Three Colours: Blue", null, [movie(1, "Three Colors: Blue", 1993, 20)]), null);
});
