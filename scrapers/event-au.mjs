import { CITIES } from "../lib/cities.mjs";
import { request } from "../lib/cinema-listings.mjs";
import { cityToday, mapLimit } from "../lib/utils.mjs";

const origin = "https://www.eventcinemas.com.au";

// IDs from /Cinemas. List metro venues explicitly because each state also has regional sites.
const venues = {
  sydney: [
    [64, "Event Cinemas Bondi Junction", "Bondi Junction"],
    [58, "Event Cinemas Burwood", "Burwood"],
    [65, "Event Cinemas Campbelltown", "Campbelltown"],
    [53, "Event Cinemas Castle Hill", "Castle Hill"],
    [94, "Event Cinemas Ed Square", "Edmondson Park"],
    [15, "Event Cinemas George Street", "Sydney"],
    [62, "Event Cinemas Hornsby", "Hornsby"],
    [7, "Event Cinemas Hurstville", "Hurstville"],
    [96, "Event Cinemas IMAX Sydney", "Sydney"],
    [19, "Event Cinemas Liverpool", "Liverpool"],
    [55, "Event Cinemas Macquarie", "Macquarie Park"],
    [82, "Event Cinemas Miranda", "Miranda"],
    [66, "Event Cinemas Parramatta", "Parramatta"],
    [69, "Event Cinemas Top Ryde City", "Ryde"],
  ],
  wollongong: [[63, "Event Cinemas Shellharbour", "Shellharbour"]],
  brisbane: [
    [59, "Event Cinemas Brisbane City", "Brisbane City"],
    [30, "BCC Cinemas Capalaba", "Capalaba"],
    [28, "Event Cinemas Carindale", "Carindale"],
    [56, "BCC Cinemas Chermside", "Chermside"],
    [49, "BCC Cinemas Garden City", "Upper Mount Gravatt"],
    [48, "BCC Cinemas Indooroopilly", "Indooroopilly"],
    [79, "Event Cinemas Loganholme", "Loganholme"],
    [86, "Event Cinemas North Lakes", "North Lakes"],
    [83, "Event Cinemas Springfield", "Springfield Central"],
    [26, "BCC Cinemas Strathpine", "Strathpine"],
  ],
  perth: [
    [17, "Event Cinemas Innaloo", "Innaloo"],
    [90, "Event Cinemas Whitford", "Hillarys"],
  ],
  adelaide: [[22, "Event Cinemas Marion", "Oaklands Park"]],
};

export async function scrape() {
  const jobs = [];
  for (const [city, sites] of Object.entries(venues)) {
    const { timeZone } = CITIES[city];
    const start = cityToday(timeZone);
    const end = cityToday(timeZone, 14);
    const byId = new Map(sites.map(([id, cinema, suburb]) => [id, { city, cinema, suburb }]));
    const url = new URL("/Cinemas/GetSessions", origin);
    for (const id of byId.keys()) url.searchParams.append("cinemaIds", id);
    for (let day = new Date(start); day.toISOString().slice(0, 10) <= end; day.setUTCDate(day.getUTCDate() + 1)) {
      url.searchParams.set("date", day.toISOString().slice(0, 10));
      jobs.push({ url: url.href, byId, start, end });
    }
  }

  const pages = await mapLimit(jobs, 5, async ({ url, byId, start, end }) => {
    const { Data, Success } = await (await request(url)).json();
    if (!Success || !Array.isArray(Data?.Movies)) throw new Error(`Missing Event sessions for ${url}`);
    const rows = [];
    for (const movie of Data.Movies) {
      for (const model of movie.CinemaModels) {
        const venue = byId.get(model.Id);
        if (!venue) continue;
        for (const show of model.Sessions) {
          // StartTime is already cinema-local and can fall after midnight on the following date.
          const [date, clock] = show.StartTime.split("T");
          if (date < start || date > end || !show.BookingUrl) continue;
          const tags = (show.Attributes || []).filter(a => !a.DoNotDisplay).map(a => a.Name);
          if (show.ScreenTypeName) tags.unshift(show.ScreenTypeName);
          rows.push({
            ...venue, rawTitle: movie.Name, date, time: clock.slice(0, 5),
            bookingUrl: new URL(show.BookingUrl, origin).href,
            poster: movie.PosterUrl || null, tags: [...new Set(tags)],
          });
        }
      }
    }
    return rows;
  });

  const unique = new Map();
  for (const row of pages.flat()) {
    const key = JSON.stringify([row.cinema, row.rawTitle, row.date, row.time]);
    if (!unique.has(key)) unique.set(key, row);
  }
  return [...unique.values()];
}
