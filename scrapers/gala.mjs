import { future, movieTickets } from "../lib/sydney-canberra-sources.mjs";
import { inWindow } from "../lib/cinema-listings.mjs";
import { CITIES } from "../lib/cities.mjs";

export async function scrape() {
  const pages = await Promise.all(["now-showing", "coming-soon"].map(path =>
    movieTickets("https://www.galacinema.com/" + path)));
  return future(pages.flat())
    .filter(row => inWindow(row.date, CITIES.wollongong.timeZone))
    .map(row => ({ ...row, city: "wollongong", cinema: "Gala Cinema", suburb: "Warrawong" }));
}
