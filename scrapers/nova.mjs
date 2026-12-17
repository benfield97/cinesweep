import * as cheerio from "cheerio";
import { HEADERS, melbToday, parseTimeTo24h, mapLimit } from "../lib/utils.mjs";

const MONTHS = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
};

function parseNovaDate(text, today) {
  // e.g. "Sunday, 6th December" or "Monday, 7th December"
  const clean = text.toLowerCase().replace(/(\d+)(st|nd|rd|th)/, "$1");
  const parts = clean.split(/[\s,]+/).filter(Boolean);
  let day = null;
  let month = null;
  for (const p of parts) {
    if (!day && /^\d{1,2}$/.test(p)) day = p.padStart(2, "0");
    if (!month && MONTHS[p]) month = MONTHS[p];
  }
  if (!day || !month) return null;
  const nowYear = parseInt(today.slice(0, 4), 10);
  const nowMonth = parseInt(today.slice(5, 7), 10);
  const mNum = parseInt(month, 10);
  const year = nowMonth >= 11 && mNum <= 2 ? nowYear + 1 : nowYear;
  return `${year}-${month}-${day}`;
}

export async function scrape(origin = "https://www.cinemanova.com.au") {
  const res = await fetch(new URL("/films-now-showing", origin), {
    headers: HEADERS,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Nova HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const filmLinks = new Map();
  $("a[href*='/films/']").each((_, el) => {
    const href = $(el).attr("href");
    const title = $(el).text().trim();
    if (!href || !title || href.endsWith("/films/")) return;
    const fullUrl = new URL(href, origin).href;
    if (!filmLinks.has(fullUrl)) filmLinks.set(fullUrl, title);
  });

  const today = melbToday();
  const maxDate = melbToday(14);
  const sessions = [];

  await mapLimit([...filmLinks.entries()], 8, async ([url, fallbackTitle]) => {
    try {
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const fHtml = await r.text();
      const $$ = cheerio.load(fHtml);

      sessions.push(...novaSessions($$, url, fallbackTitle, today, maxDate));
    } catch (error) {
      console.warn("Nova listing unavailable", url, error.message);
    }
  });

  if (!sessions.length) throw new Error("No Nova showtimes found. Check listing links and date headings.");
  return sessions;
}

export function novaSessions($, url, fallbackTitle, today, maxDate) {
  const sessions = [];
  const rawTitle = $("h1").first().text().trim() || fallbackTitle;
  const poster = $("meta[property='og:image']").attr("content") || null;

  $(".start-times-date").each((_, dateEl) => {
    const date = parseNovaDate($(dateEl).text().trim(), today);
    if (!date || date < today || date > maxDate) return;

    // All days share one .row. Only the next sibling belongs to this date.
    const timeContainer = $(dateEl).parent().next();

    timeContainer.find("a.showtime").each((_, aEl) => {
      const timeText = $(aEl).find("p").first().text().trim() || $(aEl).text().trim();
      const time = parseTimeTo24h(timeText);
      if (!time) return;
      const bookingUrl = new URL($(aEl).attr("href") || url, url).href;
      const extra = $(aEl).find("p").slice(1).text().trim();
      const tags = extra ? [extra] : [];

      sessions.push({
        cinema: "Cinema Nova",
        suburb: "Carlton",
        rawTitle,
        date,
        time,
        bookingUrl,
        poster,
        tags,
      });
    });
  });
  return sessions;
}
