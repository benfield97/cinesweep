import * as cheerio from "cheerio";
import { HEADERS, melbToday, parseTimeTo24h } from "../lib/utils.mjs";

export async function scrape() {
  const res = await fetch("https://suntheatre.com.au/", {
    headers: HEADERS,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Sun Theatre HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const today = melbToday();
  const maxDate = melbToday(14);
  const sessions = [];

  $(".wpcinema_movie").each((_, el) => {
    const titleEl = $(el).find(".movietitle a").first();
    // Strip rating span text from title
    const clone = titleEl.clone();
    clone.find(".rating").remove();
    const rawTitle = clone.text().replace(/\s+/g, " ").trim();
    if (!rawTitle) return;

    const poster = $(el).find(".moviethumb img").attr("src") || null;

    $(el)
      .find(".sessions a[href*='movietkts.com.au']")
      .each((_, aEl) => {
        const href = $(aEl).attr("href") || "";
        // URL format: https://www.movietkts.com.au/Sun-Theatre-Yarraville/CODE/2026-12-06/7:00pm/Davis
        const m = href.match(/\/(\d{4}-\d{2}-\d{2})\/(\d{1,2}:\d{2}(?:am|pm))/i);
        if (!m) return;
        const date = m[1];
        const time = parseTimeTo24h(m[2]);
        if (!time || date < today || date > maxDate) return;

        const tooltip = $(aEl).parent().attr("title") || "";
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
          bookingUrl: href,
          poster,
          tags,
        });
      });
  });

  return sessions;
}
