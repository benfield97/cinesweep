import { HEADERS, melbToday, isoToMelb } from "../lib/utils.mjs";

const QUERY = `
  query ($date: String!) {
    showingsForDate(date: $date) {
      data {
        id
        time
        movie {
          id
          name
          urlSlug
          releaseDate
          duration
          posterImage
        }
      }
    }
  }
`;

export const thornbury = () => scrape("Thornbury", "12");
export const brunswick = () => scrape("Brunswick", "72");

async function scrape(suburb, siteId) {
  const origin = `https://www.${suburb.toLowerCase()}picturehouse.com.au`;
  const days = Array.from({ length: 14 }, (_, i) => melbToday(i));
  const sessions = [];

  await Promise.all(
    days.map(async (day) => {
      const res = await fetch(origin + "/graphql", {
        method: "POST",
        headers: {
          ...HEADERS,
          "Content-Type": "application/json",
          "site-id": siteId,
          "circuit-id": "8",
          "client-type": "consumer",
        },
        body: JSON.stringify({ query: QUERY, variables: { date: day } }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`${suburb} ${day}: HTTP ${res.status}`);
      const json = await res.json();
      const rows = json?.data?.showingsForDate?.data;
      if (!Array.isArray(rows)) throw new Error(`${suburb} ${day}: missing showings, check the site ID and query`);
      for (const row of rows) {
        const dt = isoToMelb(row.time);
        if (!dt || !row.movie?.name) continue;
        const year = row.movie.releaseDate
          ? parseInt(String(row.movie.releaseDate).slice(0, 4), 10)
          : null;
        sessions.push({
          cinema: `${suburb} Picture House`,
          suburb,
          rawTitle: row.movie.name,
          date: dt.date,
          time: dt.time,
          bookingUrl: `${origin}/checkout/showing/${row.id}`,
          poster: row.movie.posterImage
            ? `https://indy-systems.imgix.net/${row.movie.posterImage}?w=400&auto=format,compress`
            : null,
          year: Number.isFinite(year) ? year : null,
          runtime: row.movie.duration || null,
          tags: [],
        });
      }
    })
  );

  if (!sessions.length) throw new Error(`Check ${suburb} Picture House schedule: no sessions across 14 days`);
  return sessions;
}
