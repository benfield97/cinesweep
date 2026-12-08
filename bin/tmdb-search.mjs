#!/usr/bin/env node
// Haiku's tool: node bin/tmdb-search.mjs "<title>" prints the top TMDB matches, one per line.
import { tmdbGet } from "../lib/tmdb.mjs";

const query = process.argv.slice(2).join(" ").trim();
if (!query) {
  console.log('Usage: node bin/tmdb-search.mjs "<film title>"');
  process.exit(1);
}
const { results = [] } = await tmdbGet("/search/movie", { query, include_adult: "false" });
if (!results.length) console.log("No results.");
for (const movie of results.slice(0, 8)) {
  const original = movie.original_title !== movie.title ? ` / ${movie.original_title}` : "";
  console.log(`id ${movie.id} | ${movie.title}${original} | ${movie.release_date || "no date"} | popularity ${Math.round(movie.popularity)} | ${(movie.overview || "").slice(0, 120)}`);
}
