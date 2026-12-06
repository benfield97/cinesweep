import { load } from "cheerio";
import { CITIES } from "../lib/cities.mjs";
import { inWindow, request, session } from "../lib/cinema-listings.mjs";
import { mapLimit } from "../lib/utils.mjs";

const api = "https://prod-api.readingcinemas.com.au";
// Reading Australia uses countryId 1. IDs 3 and 4 are Angelika and State Cinema.
const venues = [
  { slug: "auburn", city: "sydney", name: "Auburn" },
  { slug: "rhodes", city: "sydney", name: "Rhodes" },
  { slug: "Rousehill", city: "sydney", name: "Rouse Hill" },
  { slug: "jindalee", city: "brisbane", name: "Jindalee" },
  { slug: "newmarket", city: "brisbane", name: "Newmarket" },
  { slug: "armadale", city: "perth", name: "Armadale" },
  { slug: "belmont", city: "perth", name: "Belmont", suburb: "Cloverdale" },
  { slug: "elizabeth", city: "adelaide", name: "Elizabeth" },
  { slug: "westlakes", city: "adelaide", name: "West Lakes" },
];

async function scrapeVenue({ slug, city, name, suburb = name }, headers) {
  const url = `${api}/films?countryId=1&cinemaId=${slug}&status=nowShowing&flag=`;
  const { data: films } = await (await request(url, { headers })).json();
  if (!Array.isArray(films)) throw new Error(`Missing film listings for Reading Cinemas ${name}`);
  const rows = new Map();
  for (const film of films) {
    const details = {
      city, cinema: `Reading Cinemas ${name}`, suburb, rawTitle: film.name,
      poster: film.film_image_large_size || null,
      runtime: Number(film.length) || null,
      year: Number(film.release_date?.slice(0, 4)) || null,
      synopsis: load(film.synopsis || "").text().trim() || null,
      trailerEmbed: film.youtube_id ? `https://www.youtube-nocookie.com/embed/${film.youtube_id}` : null,
    };
    for (const day of film.showdates || []) {
      for (const type of day.showtypes) {
        for (const show of type.showtimes) {
          // The timestamp already contains the local date and wall-clock time.
          const date = show.date_time.slice(0, 10);
          if (!show.enabled || !inWindow(date, CITIES[city].timeZone)) continue;
          const time = show.date_time.slice(11, 16);
          const key = JSON.stringify([film.name, date, time]);
          if (rows.has(key)) continue;
          const bookingUrl = `https://readingcinemas.com.au/cinemas/${slug}/sessions/${show.id}/${show.ScheduledFilmId}`;
          rows.set(key, session({ ...details, date, time, bookingUrl, tags: type.amenities || [] }));
        }
      }
    }
  }
  return [...rows.values()];
}

export async function scrape() {
  const { data } = await (await request(api + "/settings/1")).json();
  const headers = { Authorization: `Bearer ${data.settings.token}` };
  const batches = await mapLimit(venues, 5, venue => scrapeVenue(venue, headers));
  return batches.flat();
}
