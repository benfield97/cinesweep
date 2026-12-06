export const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

/** Current date in Australia/Melbourne as YYYY-MM-DD */
export function melbToday(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Melbourne",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** Convert an ISO UTC string into { date: 'YYYY-MM-DD', time: 'HH:MM' } in Australia/Melbourne */
export function isoToMelb(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Melbourne",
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

/**
 * Clean a cinema listing title into a canonical film title + optional extracted year & tags.
 * Keeps original display tags (like 35mm, 70mm, 4K, Q&A, Retrospective) separate.
 */
export function cleanFilmTitle(raw) {
  let title = (raw || "").replace(/\s+/g, " ").trim();
  const tags = new Set();

  // Extract format / event tags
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

  // Extract explicit year in parentheses like "(1969)" or "(2001)"
  let year = null;
  const ym = title.match(/\((\d{4})\)/);
  if (ym) {
    const y = parseInt(ym[1], 10);
    if (y >= 1900 && y <= 2030) {
      year = y;
      title = title.replace(ym[0], " ");
    }
  }

  // Strip Palace/festival code prefixes like "BFF26 The Italian Job"
  const festMatch = title.match(/^([A-Z]{2,5}\d{2})\s+(.+)$/);
  if (festMatch) {
    tags.add(festMatch[1]);
    title = festMatch[2];
  }

  // Strip common series prefixes like "Cult Classix: ", "Monroe 100: ", "Classic Throwback: ", "Sun Classics: "
  title = title.replace(
    /^(?:cult\s+classix|monroe\s+\d+|classic\s+throwback|sun\s+classics|this\s+is\s+celluloid|friday\s+fright\s+night|retro\s+rewind|throwback|repertory|sunday\s+classics|cult\s+vault|christmas\s+classics?)\s*[:\-–]\s*/i,
    ""
  );

  // Flip inverted articles like "Holdovers, The" -> "The Holdovers" (Cinema Nova style)
  const invMatch = title.match(/^(.+),\s*(The|A|An)$/i);
  if (invMatch) {
    title = `${invMatch[2]} ${invMatch[1]}`;
  }

  // Strip trailing cinema qualifiers (dash/en-dash/plus suffixes for editions, anniversaries, Q&As, baby sessions)
  title = title
    .replace(/\s*\((?:PG|M|MA15\+?|G|R18\+?|CTC|E|Unclassified|NR|15\+|18\+)\)\s*$/i, "")
    .replace(/\s*[\(\[]\s*(?:4K|35mm|70mm|16mm|Restoration|Restored|Remastered|Director['’]?s Cut|Final Cut|Uncut|Open Captioned|Preview|Q&A|Subtitled|Dubbed|Sing-Along|Anniversary[^)\]]*)\s*[\)\]]/gi, "")
    .replace(/\s*[-–+]\s*(?:\d+(?:st|nd|rd|th)\s+Anniversary|4K(?:\s+Restoration)?|35mm|70mm|Restored|Remastered|Director['’]?s\s+Cut|Extended\s+Edition.*|Preview|Filmmaker\s+Q&A|Q&A|Cry\s+Baby|Opening\s+Night\s+Party|Special\s+Event|Anniversary\s+Screening|Sing-Along|Season\s+One\s+Marathon).*$/i, "")
    .replace(/^.+?\bpresents\.{0,3}\s+/i, "")
    .replace(/\s+(?:BUBS|OC|NFT|4K|35mm|70mm)\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Fix ALL CAPS titles into Title Case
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

/** Normalized deduplication key for grouping the same film across cinemas */
export function filmKey(title, year) {
  const base = (title || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return year ? `${base}::${year}` : base;
}

/** Letterboxd URL slug candidate */
export function toLetterboxdSlug(title) {
  return (title || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Run async mapper with fixed concurrency */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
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
