import * as cheerio from "cheerio";
import { HEADERS, melbToday, isoToMelb } from "../lib/utils.mjs";

const PALACE_VENUES = [
  { slug: "palace-westgarth", cinema: "Palace Westgarth", suburb: "Northcote" },
  { slug: "the-kino-melbourne", cinema: "The Kino", suburb: "CBD" },
  { slug: "pentridge-cinema", cinema: "Pentridge Cinema", suburb: "Coburg" },
  { slug: "palace-penny-lane", cinema: "Palace Penny Lane", suburb: "Moonee Ponds" },
  { slug: "palace-balwyn", cinema: "Palace Balwyn", suburb: "Balwyn" },
  { slug: "palace-cinema-como", cinema: "Palace Como", suburb: "South Yarra" },
  { slug: "palace-brighton-bay", cinema: "Palace Brighton Bay", suburb: "Brighton" },
  { slug: "palace-church-street", cinema: "Palace Church Street", suburb: "Brighton" },
];

export async function scrape() {
  const today = melbToday();
  const maxDate = melbToday(14);
  const sessions = [];

  await Promise.all(
    PALACE_VENUES.map(async ({ slug, cinema, suburb }) => {
      try {
        const res = await fetch(`https://www.palacecinemas.com.au/cinemas/${slug}`, {
          headers: HEADERS,
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) return;
        const html = await res.text();
        const $ = cheerio.load(html);
        const nextJson = $("#__NEXT_DATA__").text();
        if (!nextJson) return;
        const data = JSON.parse(nextJson);
        const movies = data?.props?.pageProps?.sessions || [];

        for (const m of movies) {
          const rawPoster = m.posterOverride || m.heroImage || null;
          const poster = rawPoster
            ? rawPoster.startsWith("http")
              ? rawPoster
              : `https://storage.googleapis.com/production-cms-storage-bucket/${encodeURIComponent(rawPoster)}`
            : null;
          const releaseYear = m.releaseDateUtc
            ? parseInt(String(m.releaseDateUtc).slice(0, 4), 10)
            : null;
          const runtime = m.runTime ? parseInt(String(m.runTime), 10) : null;
          let trailerEmbed = null;
          if (m.trailerUrl && m.trailerUrl.includes("youtu.be/")) {
            const vid = m.trailerUrl.split("youtu.be/")[1].split(/[?&]/)[0];
            if (vid) trailerEmbed = `https://www.youtube-nocookie.com/embed/${vid}?rel=0`;
          }
          const synopsis = m.synopsis ? String(m.synopsis).split("\n")[0].trim() : null;

          for (const s of m.sessions || []) {
            const dt = isoToMelb(s.date);
            if (!dt || dt.date < today || dt.date > maxDate) continue;
            const tags = [];
            if (s.isSpecialEvent) tags.push("Special Event");
            if (s.displayAttributeText) tags.push(s.displayAttributeText);
            sessions.push({
              cinema,
              suburb,
              rawTitle: m.title,
              date: dt.date,
              time: dt.time,
              bookingUrl: `https://www.palacecinemas.com.au/movies/${m.slug}`,
              poster,
              year: Number.isFinite(releaseYear) ? releaseYear : null,
              runtime: Number.isFinite(runtime) ? runtime : null,
              synopsis,
              trailerEmbed,
              tags,
            });
          }
        }
      } catch (err) {
        console.warn(`[palace] ${cinema} failed:`, err.message);
      }
    })
  );

  return sessions;
}
