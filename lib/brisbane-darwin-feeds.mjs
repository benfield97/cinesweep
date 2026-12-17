import { load } from "cheerio";
import { isoToCity, parseTimeTo24h, fetchRetry } from "./utils.mjs";

export async function read(url, headers = {}) {
  const response = await fetchRetry(url, { headers }, { timeoutMs: 25000 });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

export async function veeziListings(venue, domain, cookieDomain) {
  const headers = cookieDomain ? { Cookie: `multisiteDomainv3=${encodeURIComponent(cookieDomain)}` } : {};
  const feeds = await Promise.all(["playing-now", "coming-soon"].map(async section => {
    const response = await read(`https://www.${domain}/api/movie/${section}`, headers);
    return response.json();
  }));
  return feeds.flat().flatMap(movie => movie.sessionTimes.filter(slot => slot.bookingLink).map(slot => ({
    ...venue, rawTitle: movie.title, date: slot.date, time: parseTimeTo24h(slot.time),
    bookingUrl: slot.bookingLink, poster: movie.imageVerticalUrl || null,
    tags: (slot.attributes || []).map(attr => attr.shortName).filter(Boolean),
  })));
}

export async function page(url, headers) {
  return load(await (await read(url, headers)).text());
}

export function upcoming(rows, zone) {
  const now = isoToCity(new Date().toISOString(), zone);
  const found = new Map();
  for (const row of rows) {
    if (!row.time || !row.date || !row.rawTitle || !/^https?:\/\//.test(row.bookingUrl)) continue;
    if (row.date + row.time < now.date + now.time) continue;
    found.set([row.cinema, row.date, row.time, row.bookingUrl, row.rawTitle].join("|"), row);
  }
  return [...found.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}
