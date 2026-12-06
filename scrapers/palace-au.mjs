import { page, session } from "../lib/cinema-listings.mjs";
import { cityToday, isoToCity, mapLimit } from "../lib/utils.mjs";

const base = "https://www.palacecinemas.com.au/cinemas";
const zone = { VIC: "Australia/Melbourne", NSW: "Australia/Sydney", ACT: "Australia/Sydney", QLD: "Australia/Brisbane", WA: "Australia/Perth", SA: "Australia/Adelaide", TAS: "Australia/Hobart", NT: "Australia/Darwin" };
async function props(url) {
  const $ = await page(url);
  return JSON.parse($("#__NEXT_DATA__").text()).props.pageProps;
}
export async function directory() {
  const { cinemas } = await props(base);
  return cinemas.map(v => ({
    slug: v.slug, cinemaId: v.cinemaId, cinema: v.title,
    city: v.locality === "byronBay" ? (v.city === "Ballina" ? "ballina" : "byron-bay") : v.locality,
    suburb: ({ "palace-electric-cinema":"Acton", "palace-barracks-brisbane":"Petrie Terrace" })[v.slug] || v.city,
    timeZone: zone[v.region]
  }));
}
export async function scrape() {
  const venues = await directory();
  const batches = await mapLimit(venues, 4, async ({ slug, cinemaId, cinema, city, suburb, timeZone }) => {
    const { sessions: movies } = await props(`${base}/${slug}`);
    const today = cityToday(timeZone), end = cityToday(timeZone, 14);
    const output = [];
    for (const m of movies) {
      const image = m.posterOverride || m.heroImage;
      for (const s of m.sessions) {
        const dt = isoToCity(s.date, timeZone);
        if (!dt || dt.date < today || dt.date > end || !s.sessionId || !m.title) continue;
        const id = String(s.cinemaId).replace(/^999/, "");
        if (id !== cinemaId.replace(/^999/, "")) continue;
        const physical = venues.find(v => v.cinemaId === id);
        const video = m.trailerUrl?.match(/(?:youtu\.be\/|[?&]v=|\/embed\/)([\w-]{11})/);
        output.push(session({ city, cinema: physical?.cinema || cinema, suburb, rawTitle: m.title, ...dt,
          bookingUrl: `https://buy.palacecinemas.com.au/?cinema=${id}&session=${s.sessionId}`,
          poster: image ? (/^https?:/.test(image) ? image : `https://storage.googleapis.com/production-cms-storage-bucket/${encodeURIComponent(image)}`) : null,
          year: Number(m.releaseDateUtc?.slice(0,4)) || null, runtime: Number.parseInt(m.runTime, 10) || null,
          synopsis: m.synopsis?.trim() || null, trailerEmbed: video ? `https://www.youtube-nocookie.com/embed/${video[1]}` : null,
          tags: [s.isPlatinum && "Platinum", s.isSpecialEvent && "Special Event", s.displayAttributeText].filter(Boolean)
        }));
      }
    }
    return output;
  });
  return [...new Map(batches.flat().map(s => [s.bookingUrl,s])).values()];
}
