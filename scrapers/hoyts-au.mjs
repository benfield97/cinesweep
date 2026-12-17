import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CITIES } from "../lib/cities.mjs";
import { inWindow, session } from "../lib/cinema-listings.mjs";

const run = promisify(execFile);
const api = "https://apim-aea.hoyts.com.au/cinemaapi-au-live/api/";
const website = "https://www.hoyts.com.au";

// HOYTS groups venues by state, which also includes regional cinemas.
const metroVenues = {
  wollongong: ["warrawong"],
  sydney: ["bankstown", "blacktown", "broadway", "chatswood-mandarin", "chatswood-westfield",
    "cronulla", "eastgardens", "entertainment-quarter", "mt-druitt", "penrith", "warringah-mall", "wetherill-park"],
  brisbane: ["ipswich", "redcliffe", "stafford", "sunnybank"],
  perth: ["ace-rockingham", "carousel", "currambine", "garden-city", "joondalup", "karrinyup",
    "midland-gate", "millennium", "morley", "southlands", "warwick"],
  adelaide: ["arndale", "norwood", "salisbury", "tea-tree-plaza"],
  canberra: ["belconnen", "woden"],
};

async function getJson(route) {
  const { stdout } = await run("curl", [
    "--fail", "--silent", "--show-error", "--compressed", "--max-time", "30", api + route,
  ], { maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(stdout);
}

export async function scrape() {
  const [cinemas, movies, showtimes, tagGroups] = await Promise.all([
    getJson("cinemas"), getJson("movies?partnerId=ALL"), getJson("sessions"), getJson("sessions/tags"),
  ]);
  const venues = new Map();
  for (const [city, slugs] of Object.entries(metroVenues)) {
    for (const venue of cinemas.filter(v => slugs.includes(v.slug))) {
      const cinema = "Hoyts " + venue.name.replace(/^(?:ACE )?HOYTS /i, "");
      // Broadway Sydney shopping centre lists its street address as 1 Bay Street, Glebe.
      const suburb = venue.slug === "broadway" ? "Glebe" : venue.address.suburb.trim();
      venues.set(venue.id, { city, cinema, suburb });
    }
  }

  const films = new Map();
  for (const film of movies) {
    for (const id of film.vistaId?.split(",") || []) films.set(id.trim(), film);
  }
  const labels = new Map([...tagGroups.formatTags, ...tagGroups.experienceTags]
    .filter(tag => tag.code !== "STANDARD").map(tag => [tag.code, tag.label || tag.code]));
  labels.set("LUX", "LUX");

  const rows = new Map();
  for (const show of showtimes) {
    const venue = venues.get(show.cinemaId);
    const film = films.get(show.movieId);
    if (!venue || !film?.name || !show.link || show.disabled) continue;

    // The date field is venue-local. The national feed does not populate utcDate.
    const date = show.date.slice(0, 10);
    if (!inWindow(date, CITIES[venue.city].timeZone)) continue;
    const time = show.date.slice(11, 16);
    const key = JSON.stringify([venue.cinema, date, time, film.name]);
    if (rows.has(key)) continue;

    const tags = [show.typeId, ...(show.originalTags || [])].map(code => labels.get(code)).filter(Boolean);
    rows.set(key, session({
      ...venue, rawTitle: film.name, date, time, bookingUrl: new URL(show.link, website).href,
      tags: [...new Set(tags)], runtime: film.duration || null, synopsis: film.summary || null,
      poster: film.posterImage ? new URL(film.posterImage, "https://imgix.hoyts.com.au/").href : null,
    }));
  }
  return [...rows.values()];
}
