import * as cheerio from "cheerio";
import { HEADERS, melbToday, parseTimeTo24h, mapLimit } from "../lib/utils.mjs";

const MONTHS = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

function parseAcmiDate(text) {
  // e.g. "Sun 6 Dec 2026"
  const parts = text.toLowerCase().split(/\s+/).filter(Boolean);
  let day = null, month = null, year = null;
  for (const p of parts) {
    if (!day && /^\d{1,2}$/.test(p)) day = p.padStart(2, "0");
    else if (!month && MONTHS[p.slice(0, 3)]) month = MONTHS[p.slice(0, 3)];
    else if (!year && /^\d{4}$/.test(p)) year = p;
  }
  if (!day || !month || !year) return null;
  return `${year}-${month}-${day}`;
}

export async function scrape() {
  const res = await fetch("https://www.acmi.net.au/whats-on/?what=film", {
    headers: HEADERS,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`ACMI HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const eventUrls = new Set();
  $("article.event-card a[href^='/whats-on/']").each((_, el) => {
    const href = $(el).attr("href");
    if (href && href.split("/").filter(Boolean).length >= 2) {
      eventUrls.add(`https://www.acmi.net.au${href}`);
    }
  });

  const today = melbToday();
  const maxDate = melbToday(21);
  const sessions = [];

  await mapLimit([...eventUrls], 8, async (url) => {
    try {
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
      if (!r.ok) return;
      const fHtml = await r.text();
      const $$ = cheerio.load(fHtml);

      const rawTitle = $$("h1").first().text().trim();
      if (!rawTitle) return;
      const credits = $$("h1").first().next("div").text().split("|").map(part => part.trim());
      const year = Number(credits.find(part => /^(?:19|20)\d{2}$/.test(part))) || null;
      const director = year && Number(credits[2]) === year ? credits[0] || null : null;
      const synopsis = $$("meta[name='description']").attr("content") || null;
      const poster = $$("meta[property='og:image']").attr("content") || null;

      $$(".event__occurrences li").each((_, li) => {
        const dateText = $$(li).find("[data-test='occurrence-date']").text().trim();
        const timeText = $$(li).find("[data-test='occurrence-time']").text().trim();
        const date = parseAcmiDate(dateText);
        const time = parseTimeTo24h(timeText);
        if (!date || !time || date < today || date > maxDate) return;

        const bookingUrl = $$(li).find("a.event__occurrence-link").attr("href") || url;
        sessions.push({
          cinema: "ACMI",
          suburb: "CBD",
          rawTitle,
          year, director, synopsis,
          date,
          time,
          bookingUrl,
          poster,
          tags: [],
        });
      });
    } catch {
      // Skip individual page error
    }
  });

  return sessions;
}
