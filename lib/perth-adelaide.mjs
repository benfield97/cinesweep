import { load } from "cheerio";
import { HEADERS, cityToday, isoToCity, mapLimit } from "./utils.mjs";

export async function request(url, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { ...HEADERS, ...headers }, signal: AbortSignal.timeout(35000) });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return await response.text();
    } catch (error) {
      if (attempt) throw error;
    }
  }
}
export async function page(url, headers) {
  return load(await request(url, headers));
}
export function links($, selector, base) {
  return [...new Set($(selector).toArray().map(a => new URL($(a).attr("href"), base).href.split(/[?#]/)[0]))];
}
export function schema($) {
  return $('script[type="application/ld+json"]').toArray().flatMap(s => {
    try {
      const data = JSON.parse($(s).text());
      return data["@graph"] || data;
    } catch { return []; }
  });
}
// The advertised weekday disambiguates the year across the summer rollover.
export function dated(dayText, today) {
  const match = dayText.match(/([a-z]{3})[a-z]*\s+(\d{1,2}),?\s+([a-z]{3})/i);
  if (!match) return null;
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1, year - 1]) {
    const d = new Date(`${match[2]} ${match[3]} ${y} 00:00:00 GMT`);
    if (d.toUTCString().slice(0, 3).toLowerCase() === match[1].toLowerCase()) return d.toISOString().slice(0, 10);
  }
  return null;
}
export async function collect(city, tz, jobs) {
  const today = cityToday(tz);
  const parts = await mapLimit(jobs, 3, async job => {
    try { return await job(today); }
    catch (error) { console.warn(`[${city}:${job.name}] ${error.message}`); return []; }
  });
  const unique = new Map();
  for (const item of parts.flat()) {
    if (!item.date || item.date < today || !item.time || !item.rawTitle || !item.bookingUrl) continue;
    const row = { city, ...item, tags: item.tags || [], poster: item.poster?.startsWith("https://") ? item.poster : null };
    unique.set([row.cinema, row.date, row.time, row.bookingUrl].join("|"), row);
  }
  return [...unique.values()].sort((a,b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

export async function moonlight(city, suburb, tz) {
  const $ = await page("https://www.eventcinemas.com.au/Cinema/Moonlight-Cinema-"+city);
  return $("#session-data article").toArray().flatMap(el => {
    const section = $(el).closest("section");
    const local = isoToCity($(el).find("time").attr("datetime"),tz);
    if (!local) return [];
    return { cinema:"Moonlight Cinema "+city, suburb, rawTitle:section.find("h2").text().trim(), ...local,
      bookingUrl:$(el).find("a").attr("href"), poster:section.find("img").attr("src") };
  });
}
