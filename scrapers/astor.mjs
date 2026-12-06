import { HEADERS, melbToday, mapLimit } from "../lib/utils.mjs";

import { page } from "../lib/cinema-listings.mjs";

export async function scrape() {
  const res = await fetch("https://www.astortheatre.net.au/?feed=astor-calendar", {
    headers: HEADERS,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Astor HTTP ${res.status}`);
  const ics = await res.text();

  // Unfold iCal folded lines (CRLF + space/tab)
  const unfolded = ics.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const blocks = unfolded.split("BEGIN:VEVENT").slice(1);
  const today = melbToday();
  const maxDate = melbToday(21);
  const sessions = [];

  for (const block of blocks) {
    const getField = (name) => {
      const line = block
        .split(/\r?\n/)
        .find((l) => l.startsWith(name + ":") || l.startsWith(name + ";"));
      if (!line) return "";
      const idx = line.indexOf(":");
      return idx >= 0 ? line.slice(idx + 1).trim() : "";
    };

    const dtStart = getField("DTSTART");
    const summary = getField("SUMMARY")
      .replace(/\\,/g, ",")
      .replace(/\\;/g, ";")
      .replace(/\\n/g, " ");
    if (!dtStart || !summary) continue;

    // DTSTART format: 20261206T140000
    const m = dtStart.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
    if (!m) continue;
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    const time = `${m[4]}:${m[5]}`;
    if (date < today || date > maxDate) continue;

    // Astor often runs double features joined by " & " or " / "
    const isDouble = summary.includes(" & ");
    const parts = isDouble ? summary.split(/\s+&\s+/) : [summary];

    for (const part of parts) {
      const title = part.trim();
      if (!title) continue;
      sessions.push({
        cinema: "The Astor Theatre",
        suburb: "St Kilda",
        rawTitle: title,
        date,
        time,
        bookingUrl: getField("URL") || "https://www.astortheatre.net.au/sessions",
        tags: isDouble ? ["Double Feature"] : [],
      });
    }
  }

  const urls = [...new Set(sessions.map(s => s.bookingUrl))];
  const listings = await mapLimit(urls, 3, async url => {
    const $ = await page(url);
    return new Map($(".film_meta").toArray().map(el => {
      const info = $(el).find(".dark_film_data").text();
      const year = Number(info.match(/\b(?:19|20)\d{2}\b/)?.[0]) || null;
      const director = info.match(/\bdir\.\s*([^,)]+)/i)?.[1]?.trim() || null;
      return [$(el).find(".movietitle").text().trim().toLowerCase(), { year, director }];
    }));
  });
  const byUrl = new Map(urls.map((url, i) => [url, listings[i]]));
  return sessions.map(s => ({ ...s, ...byUrl.get(s.bookingUrl).get(s.rawTitle.toLowerCase()) }));
}
