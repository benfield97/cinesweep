import { HEADERS, melbToday, mapLimit, mapLimitSettled, fetchRetry } from "../lib/utils.mjs";

import { page } from "../lib/cinema-listings.mjs";

export async function scrape() {
  const res = await fetchRetry("https://www.astortheatre.net.au/?feed=astor-calendar", {
    headers: HEADERS,
  }, { timeoutMs: 15000 });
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

    sessions.push({
      cinema: "The Astor Theatre", suburb: "St Kilda", rawTitle: summary, date, time,
      bookingUrl: getField("URL") || "https://www.astortheatre.net.au/sessions",
    });
  }

  const listings = await mapLimitSettled(sessions, 3, async show => {
    const $ = await page(show.bookingUrl);
    return astorFilms(show, $);
  });
  return listings.flat();
}

export function astorFilms(show, $) {
  const ticket = $("a.booking_link").attr("href");
  const blocks = $(".film_meta").toArray();
  const titles = blocks.map(el => $(el).find(".movietitle").text().trim());
  const parts = show.rawTitle.split(/\s+&\s+/);
  // Prefer the cinema's ordered film sections. An ampersand can belong to a title.
  const names = titles.length && titles.every(Boolean) && (titles.length > 1 || titles[0] === show.rawTitle)
    ? titles : parts;
  return names.map((rawTitle, index) => {
    const el = $(blocks[titles.indexOf(rawTitle)]);
    const info = el.find(".dark_film_data").text();
    const start = el.find("p").text().match(/will start at (approximately )?(1[0-2]|[1-9]):([0-5]\d)\s*(am|pm)/i);
    const hour = start && Number(start[2]) % 12 + (/pm/i.test(start[4]) ? 12 : 0);
    return {
      ...show, rawTitle,
      year: Number(info.match(/\b(19\d{2}|20\d{2})\b/)?.[0]) || null,
      director: info.match(/dir\.\s*([^,)]+)/i)?.[1].trim() || null,
      palaceTicket: ticket?.startsWith("https://buy.palacecinemas.com.au/?cinema=180&session=") ? ticket : undefined,
      tags: names.length > 1 ? ["Double Feature"] : [],
      bill: names.length > 1 ? {
        index, id: show.bookingUrl,
        start: start ? String(hour).padStart(2, "0") + ":" + start[3] : null,
        estimated: Boolean(start?.[1]),
      } : undefined,
    };
  });
}
