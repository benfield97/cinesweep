import * as cheerio from "cheerio";
import { HEADERS, melbToday, parseTimeTo24h, mapLimit } from "../lib/utils.mjs";

const VENUES = [
  { base: "https://www.lidocinemas.com.au", cinema: "Lido Cinemas", suburb: "Hawthorn" },
  { base: "https://www.classiccinemas.com.au", cinema: "Classic Cinemas", suburb: "Elsternwick" },
  { base: "https://www.cameocinemas.com.au", cinema: "Cameo Cinemas", suburb: "Belgrave" },
];

export async function scrape() {
  const days = Array.from({ length: 7 }, (_, i) => melbToday(i));
  const jobs = [];
  for (const v of VENUES) {
    for (let i = 0; i < days.length; i++) {
      jobs.push({ ...v, date: days[i], url: i === 0 ? `${v.base}/now-showing` : `${v.base}/now-showing/${days[i]}` });
    }
  }

  const sessions = [];

  await mapLimit(jobs, 6, async ({ base, cinema, suburb, date, url }) => {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!res.ok) return;
      const html = await res.text();
      const $ = cheerio.load(html);

      // Build poster lookup from movie cards on the same page
      const posters = new Map();
      $("a[href^='/movies/'] img").each((_, img) => {
        const alt = $(img).attr("alt")?.trim();
        const src = $(img).attr("src");
        if (alt && src) posters.set(alt.toLowerCase(), src);
      });

      $(".sessions-link").each((_, el) => {
        const rawTitle = $(el).attr("data-name")?.trim();
        const timeText = $(el).find(".Time").text().trim();
        const time = parseTimeTo24h(timeText);
        if (!rawTitle || !time) return;

        const href = $(el).attr("href") || "";
        const bookingUrl = href.startsWith("http") ? href : `${base}${href}`;
        const attrText = $(el).find(".Attribute").text().trim();
        const tags = [];
        if (attrText) {
          for (const part of attrText.split(",")) {
            const p = part.trim();
            if (p && p !== "NFT") tags.push(p);
          }
        }
        const genreAttr = $(el).attr("data-genre") || "";
        if (genreAttr.toLowerCase().includes("classic") || genreAttr.toLowerCase().includes("retro")) {
          tags.push("Classic");
        }

        sessions.push({
          cinema,
          suburb,
          rawTitle,
          date,
          time,
          bookingUrl,
          poster: posters.get(rawTitle.toLowerCase()) || null,
          tags,
        });
      });
    } catch (err) {
      console.warn(`[movingstory] ${cinema} ${date} failed:`, err.message);
    }
  });

  return sessions;
}
