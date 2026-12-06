import { HEADERS, isoToCity } from "../lib/utils.mjs";
import { page, upcoming, veeziListings } from "../lib/brisbane-darwin-feeds.mjs";

const zone = "Australia/Darwin";

async function event(cinema, suburb, slug) {
  const $ = await page(`https://www.eventcinemas.com.au/Cinema/${slug}`, HEADERS);
  if (!$("#session-data").length) throw new Error(`Missing Event listings for ${slug}`);
  return $("#session-data article:has(a[href])").toArray().map(article => {
    const item = $(article), film = item.closest("section");
    return {
      city: "darwin", cinema, suburb, rawTitle: film.find("h2").text().trim(),
      ...isoToCity(item.find("time").attr("datetime"), zone),
      bookingUrl: item.find("a").attr("href"), poster: film.find("img").attr("src") || null,
      tags: item.find("span").map((_, el) => $(el).text().trim()).get(),
    };
  });
}

export async function scrape() {
  const listings = await Promise.all([
    veeziListings({ city: "darwin", cinema: "Deckchair Cinema", suburb: "Darwin City" }, "deckchaircinema.com"),
    veeziListings({ city: "darwin", cinema: "Darwin Film Society at MAGNT", suburb: "The Gardens" }, "flixinthewet.com"),
    event("BCC Cinemas Casuarina", "Casuarina", "Casuarina"),
    event("Event Cinemas Palmerston", "Yarrawonga", "Palmerston"),
  ]);
  return upcoming(listings.flat(), zone);
}
