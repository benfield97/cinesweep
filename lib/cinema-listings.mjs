import { load } from "cheerio";
import { HEADERS, cityToday, fetchRetry } from "./utils.mjs";

export async function request(url, options = {}) {
  const res = await fetchRetry(url, { ...options, headers: { ...HEADERS, ...options.headers } }, { timeoutMs: 25000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}
export async function page(url) {
  return load(await (await request(url)).text());
}
export function inWindow(date, tz) {
  return date >= cityToday(tz) && date <= cityToday(tz, 14);
}
// Resolve abbreviated, yearless programme labels only within the actual scrape window.
export function dayLabel(label, tz) {
  const m = label.match(/\b(\d{1,2})\s+([a-z]{3})[a-z]*\b/i);
  if (!m) return null;
  const month = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ").indexOf(m[2].toLowerCase()) + 1;
  for (const year of new Set([cityToday(tz).slice(0,4), cityToday(tz,14).slice(0,4)])) {
    const d = `${year}-${String(month).padStart(2,"0")}-${m[1].padStart(2,"0")}`;
    if (inWindow(d,tz)) return d;
  }
  return null;
}
export function session(fields) {
  return { poster: null, year: null, runtime: null, synopsis: null, trailerEmbed: null, tags: [], ...fields };
}
