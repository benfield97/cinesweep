export const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

/** Current date in a given IANA timezone as YYYY-MM-DD */
export function cityToday(timeZone = "Australia/Melbourne", offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** Convert an ISO string into { date: 'YYYY-MM-DD', time: 'HH:MM' } in a given IANA timezone */
export function isoToCity(iso, timeZone = "Australia/Melbourne") {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${hour}:${get("minute")}`,
  };
}

/** Backward-compatible Melbourne helpers */
export function melbToday(offsetDays = 0) {
  return cityToday("Australia/Melbourne", offsetDays);
}

export function isoToMelb(iso) {
  return isoToCity(iso, "Australia/Melbourne");
}

/** Parse 12-hour or 24-hour time string like "7:00pm", "2pm", "12:45 pm", "21:20" into "HH:MM" */
export function parseTimeTo24h(str) {
  if (!str) return null;
  const s = str.trim().toLowerCase();
  const m12 = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if (m12) {
    let h = parseInt(m12[1], 10);
    const min = m12[2] || "00";
    if (m12[3] === "pm" && h !== 12) h += 12;
    if (m12[3] === "am" && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${min}`;
  }
  const m24 = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    return `${m24[1].padStart(2, "0")}:${m24[2]}`;
  }
  return null;
}

const languageTag = /\s*\(((?:Hindi|Tamil|Malayalam|Telugu|Punjabi|Kannada|Bengali|Marathi|Mandarin|Cantonese|Korean|Japanese|French|Italian|Spanish|Arabic)(?:,\s*(?:Eng Sub|English Subtitles))?|Eng Sub|English Subtitles|Subtitled)\)\s*$/i;

export function stripStudioPrefix(title) {
  return title.replace(/^(?:(?:Disney(?:[ /]Pixar)?|Pixar)['’]s|(?:Marvel Studios|DreamWorks)['’])\s+/i, "");
}

function cleanListingLabels(title, tags) {
  title = title.replace(/\(([^()]+)\)\s*(?=\1(?![\p{L}\p{N}]))/giu, "");
  let match;
  while ((match = languageTag.exec(title))) {
    tags?.add(match[1]);
    title = title.slice(0, match.index);
  }
  return title;
}

/**
 * Clean a cinema listing title into a canonical film title + optional extracted year & tags.
 */
export function cleanFilmTitle(raw) {
  let title = (raw || "").replace(/\s+/g, " ").trim();
  const tags = new Set();

  const tagPatterns = [
    [/\b70mm\b/i, "70mm"],
    [/\b35mm\b/i, "35mm"],
    [/\b16mm\b/i, "16mm"],
    [/\b4k\b/i, "4K"],
    [/\bimax\b/i, "IMAX"],
    [/\bq\s*&\s*a\b/i, "Q&A"],
    [/\bpreview\b/i, "Preview"],
    [/\bdouble\s*feature\b/i, "Double Feature"],
    [/\bopen\s*captioned\b|\bopen\s*cap\b/i, "Open Captioned"],
    [/\bbubs?\b|\bbabes?\s*in\s*arms\b/i, "Bubs"],
    [/\bsing[\s-]*a[\s-]*long\b/i, "Sing-Along"],
    [/\blive\s*score\b/i, "Live Score"],
    [/\brestoration\b|\brestored\b/i, "Restoration"],
  ];
  for (const [re, label] of tagPatterns) {
    if (re.test(title)) tags.add(label);
  }

  let year = null;
  const ym = title.match(/\((\d{4})\)/);
  if (ym) {
    const y = parseInt(ym[1], 10);
    if (y >= 1900 && y <= 2030) {
      year = y;
      title = title.replace(ym[0], " ");
    }
  }

  const festMatch = title.match(/^([A-Z]{2,5}\d{2})\s+(.+)$/);
  if (festMatch) {
    tags.add(festMatch[1]);
    title = festMatch[2];
  }

  title = title.replace(
    /^(?:cult\s+classix|monroe\s+\d+|classic\s+throwback|sun\s+classics|this\s+is\s+celluloid|friday\s+fright\s+night|retro\s+rewind|throwback|repertory|sunday\s+classics|cult\s+vault|christmas\s+classics?)\s*[:\-–]\s*/i,
    ""
  );

  const invMatch = title.match(/^(.+),\s*(The|A|An)$/i);
  if (invMatch) {
    title = `${invMatch[2]} ${invMatch[1]}`;
  }

  title = cleanListingLabels(title, tags)
    .replace(/\s*\((?:PG|M|MA15\+?|G|R18\+?|CTC|E|Unclassified|NR|15\+|18\+)\)\s*$/i, "")
    .replace(/\s*[([]\s*(?:4K|35mm|70mm|16mm|Restoration|Restored|Remastered|Director['’]?s Cut|Final Cut|Uncut|Open Captioned|Preview|Q&A|Subtitled|Dubbed|Sing-Along|Anniversary[^)\]]*)\s*[)\]]/gi, "")
    .replace(/\s*[-–+]\s*(?:\d+(?:st|nd|rd|th)\s+Anniversary|4K(?:\s+Restoration)?|35mm|70mm|Restored|Remastered|Director['’]?s\s+Cut|Extended\s+Edition.*|Preview|Filmmaker\s+Q&A|Q&A|Cry\s+Baby|Opening\s+Night\s+Party|Special\s+Event|Anniversary\s+Screening|Sing-Along|Season\s+One\s+Marathon).*$/i, "")
    .replace(/^.+?\bpresents\.{0,3}\s+/i, "")
    .replace(/\s+(?:BUBS|OC|NFT|4K|35mm|70mm)\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  title = cleanListingLabels(title, tags);

  if (title.length > 3 && title === title.toUpperCase() && /[A-Z]/.test(title)) {
    const minor = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "from", "in", "nor", "of", "on", "or", "per", "the", "to", "with"]);
    title = title
      .toLowerCase()
      .split(" ")
      .map((w, i) => (i > 0 && minor.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(" ");
  }

  return { title, year, tags: [...tags] };
}

export function filmKey(title, year) {
  const base = stripStudioPrefix(cleanListingLabels((title || "").trim()))
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return year ? `${base}::${year}` : base;
}

function normalize(text) {
  return String(text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isRepertoryScreening({ cinemas = [], tags = [], repertory }) {
  if (typeof repertory === "boolean") return repertory;
  const venues = [...(cinemas || [])].map(normalize);
  if (venues.some(name => /\b(astor|acmi|melbourne cinematheque|agnsw|art gallery of new south wales|nfsa|arc cinema|goma|australian cinematheque|revival house)\b/.test(name))) return true;
  return venues.some(name => /\b(lido|classic|sun|nova)\b/.test(name)) &&
    [...(tags || [])].some(tag => /\b(35mm|70mm|16mm|restoration|4k|double feature)\b/.test(normalize(tag)));
}

export function directorNames(value) {
  return [value].flat().filter(Boolean).flatMap(name => name.split(/,|;| & | and /i)).map(normalize).filter(Boolean);
}

export async function mapLimit(items, limit, fn) {
  const results = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function fetchRetry(url, options = {}, { retries = 2, timeoutMs = 25000, backoffMs = 500, fetchImpl = fetch } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchImpl(url, { ...options, signal: options.signal ?? AbortSignal.timeout(timeoutMs) });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await res.body?.cancel?.().catch(() => {});
        await new Promise(r => setTimeout(r, backoffMs * 3 ** attempt));
        continue;
      }
      return res;
    } catch (err) {
      if (attempt >= retries) throw err;
      await new Promise(r => setTimeout(r, backoffMs * 3 ** attempt));
    }
  }
}

export async function mapLimitSettled(items, limit, fn, label = "item") {
  const raw = await mapLimit(items, limit, async (item, idx) => {
    try {
      return { ok: true, value: await fn(item, idx) };
    } catch (err) {
      console.warn(`[scrape] ${label} skipped:`, err.message);
      return { ok: false };
    }
  });
  return raw.filter(r => r.ok).map(r => r.value);
}
