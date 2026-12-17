// Estimated standard adult ticket prices (AUD) from published cinema rate cards.
// Covers standard adult, cheap days (with optional after-time tiers), and special formats.
import fs from "node:fs";

const DATA = JSON.parse(fs.readFileSync(new URL("./cinema-prices.json", import.meta.url), "utf8"));
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const CUSTOM_EVENT_TAGS = new Set(["q&a", "live score", "membership"]);

const CHAIN_MATCHERS = [
  ["hoyts", (n) => n.startsWith("hoyts ")],
  ["event", (n) => n.startsWith("event cinemas ") || n.startsWith("bcc cinemas ")],
  ["village", (n) => n.startsWith("village cinemas ")],
  ["reading", (n) => n.startsWith("reading cinemas ")],
  ["palace", (n) => n.startsWith("palace ") || n === "pentridge cinema" || n === "the kino cinema melbourne" || n === "state cinema"],
  ["dendy", (n) => n.startsWith("dendy ")],
  ["lido_group", (n) => n.startsWith("lido ") || n.startsWith("classic cinemas") || n.startsWith("cameo cinemas") || n.startsWith("ritz cinemas")],
  ["luna", (n) => n.startsWith("luna ") || n.includes("camelot")],
  ["wallis", (n) => n.startsWith("wallis ")],
  ["united", (n) => n.startsWith("united cinemas ")],
  ["cineplex", (n) => n.startsWith("cineplex ")],
  ["limelight", (n) => n.startsWith("limelight cinemas ")],
  ["moonlight", (n) => n.startsWith("moonlight cinema ")],
  ["five_star", (n) => n === "new farm cinemas" || n === "red hill cinemas" || n === "elizabeth picture theatre"],
  ["telethon", (n) => n.startsWith("telethon community cinemas ")],
];

function pricingRuleFor(cinemaName) {
  if (!cinemaName) return null;
  if (DATA.cinemas[cinemaName]) return DATA.cinemas[cinemaName];
  const lower = cinemaName.toLowerCase();
  for (const [chainKey, matches] of CHAIN_MATCHERS) {
    if (matches(lower)) return DATA.chains[chainKey] || null;
  }
  return null;
}

function dayOfWeek(dateIso) {
  const [y, m, d] = String(dateIso || "").split("-").map(Number);
  if (!y || !m || !d) return null;
  return DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/**
 * Estimate standard non-member adult price (AUD) for a single session.
 * Returns a number (including 0 for free venues) or null if unknown / custom-priced event.
 */
export function priceForSession(cinemaName, dateIso, time24, tags = []) {
  const rule = pricingRuleFor(cinemaName);
  if (!rule) return null;

  const lowerTags = (tags || []).map((t) => String(t).toLowerCase());
  if (lowerTags.some((t) => CUSTOM_EVENT_TAGS.has(t))) return null;

  // Special format prices take precedence when the cinema publishes a rate for that format.
  if (rule.formats) {
    for (const [fmt, fmtPrice] of Object.entries(rule.formats)) {
      if (lowerTags.includes(fmt.toLowerCase()) && typeof fmtPrice === "number") {
        return fmtPrice;
      }
    }
  }

  // Cheap day pricing (e.g. Cinema Nova Cheap Monday before/after 4pm, Palace Mon/Tue $12).
  const dow = dayOfWeek(dateIso);
  if (typeof rule.weekdayPrices?.[dow] === "number") return rule.weekdayPrices[dow];
  if (dow && Array.isArray(rule.cheapDays) && rule.cheapDays.includes(dow) && typeof rule.cheapPrice === "number") {
    if (rule.cheapAfterTime && typeof rule.cheapAfterPrice === "number" && time24 && time24 >= rule.cheapAfterTime) {
      return rule.cheapAfterPrice;
    }
    return rule.cheapPrice;
  }

  return typeof rule.adult === "number" ? rule.adult : null;
}
