import * as cheerio from "cheerio";
import { HEADERS, melbToday, parseTimeTo24h } from "../lib/utils.mjs";

const SITE_TOKEN = "vp8p94rb2b46tshes7ac8j70sr";
const MONTHS = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

function parseVeeziDate(text) {
  // e.g. "Sunday 6, December" or "Sun 06 Dec" or "Monday 7, December"
  const m = text.toLowerCase().match(/(\d{1,2})\s*,?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/);
  if (!m) return null;
  const day = m[1].padStart(2, "0");
  const month = MONTHS[m[2]];
  const nowYear = parseInt(melbToday().slice(0, 4), 10);
  const nowMonth = parseInt(melbToday().slice(5, 7), 10);
  const mNum = parseInt(month, 10);
  const year = nowMonth >= 11 && mNum <= 2 ? nowYear + 1 : nowYear;
  return `${year}-${month}-${day}`;
}

export async function scrape() {
  const url = `https://ticketing.oz.veezi.com/sessions/?siteToken=${SITE_TOKEN}`;
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Eclipse Veezi HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const today = melbToday();
  const maxDate = melbToday(14);
  const sessions = [];

  $(".film").each((_, filmEl) => {
    const rawTitle = $(filmEl).find("h3.title").first().text().trim();
    if (!rawTitle) return;
    const posterSrc = $(filmEl).find("img.poster").attr("src") || null;
    const poster = posterSrc
      ? posterSrc.startsWith("http")
        ? posterSrc
        : `https://ticketing.oz.veezi.com${posterSrc}`
      : null;

    $(filmEl)
      .find(".date-container")
      .each((_, dateEl) => {
        const dateText = $(dateEl).find("h4.date, .date").first().text().trim();
        const date = parseVeeziDate(dateText);
        if (!date || date < today || date > maxDate) return;

        $(dateEl)
          .find("ul.session-times li a")
          .each((_, aEl) => {
            const timeText = $(aEl).find("time").text().trim() || $(aEl).text().trim();
            const time = parseTimeTo24h(timeText);
            if (!time) return;
            const href = $(aEl).attr("href") || "";
            const bookingUrl = href.startsWith("http")
              ? href
              : `https://ticketing.oz.veezi.com${href}`;
            sessions.push({
              cinema: "Eclipse Cinema",
              suburb: "Collingwood",
              rawTitle,
              date,
              time,
              bookingUrl,
              poster,
              tags: [],
            });
          });
      });
  });

  return sessions;
}
