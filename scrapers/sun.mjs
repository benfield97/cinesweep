import { page } from "../lib/cinema-listings.mjs";
import { melbToday, parseTimeTo24h } from "../lib/utils.mjs";

export async function scrape() {
  const $ = await page("https://suntheatre.com.au/now-playing/");
  const today = melbToday();
  const maxDate = melbToday(14);
  const sessions = [];

  $(".wpc-session-times a[href*='movietkts.com.au']").each((_, link) => {
    const bookingUrl = $(link).attr("href");
    const match = bookingUrl.match(/\/(\d{4}-\d{2}-\d{2})\/(\d{1,2}:\d{2}(?:am|pm))/i);
    if (!match) return;
    const date = match[1];
    const time = parseTimeTo24h(match[2]);
    if (!time || date < today || date > maxDate) return;

    const movie = $(link).closest(".wpcinema_allshowing_movie");
    const title = movie.find(".movietitle a").first().clone();
    title.find(".rating").remove();
    const rawTitle = title.text().replace(/\s+/g, " ").trim();
    if (!rawTitle) return;

    const tooltip = $(link).parent().attr("title") || "";
    const tags = [];
    if (/sun classics/i.test(tooltip)) tags.push("Sun Classics");
    if (/35mm/i.test(tooltip)) tags.push("35mm");
    if (/70mm/i.test(tooltip)) tags.push("70mm");
    if (/q&a/i.test(tooltip)) tags.push("Q&A");

    sessions.push({
      cinema: "Sun Theatre",
      suburb: "Yarraville",
      rawTitle,
      date,
      time,
      bookingUrl,
      poster: movie.find(".moviethumb img").first().attr("src") || null,
      tags,
    });
  });

  return sessions;
}
