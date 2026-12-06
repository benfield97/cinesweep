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

export async function scrape() {
  const days = Array.from({ length: 14 }, (_, i) => melbToday(i));
  const sessions = [];

  await Promise.all(
    days.map(async (day) => {
      const res = await fetch("https://www.thornburypicturehouse.com.au/graphql", {
        method: "POST",
        headers: {
          ...HEADERS,
          "Content-Type": "application/json",
          "site-id": "12",
          "circuit-id": "8",
          "client-type": "consumer",
        },
        body: JSON.stringify({ query: QUERY, variables: { date: day } }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return;
      const json = await res.json();
      const rows = json?.data?.showingsForDate?.data || [];
      for (const row of rows) {
        const dt = isoToMelb(row.time);
        if (!dt || !row.movie?.name) continue;
        const year = row.movie.releaseDate
          ? parseInt(String(row.movie.releaseDate).slice(0, 4), 10)
          : null;
        sessions.push({
          cinema: "Thornbury Picture House",
          suburb: "Thornbury",
          rawTitle: row.movie.name,
          date: dt.date,
          time: dt.time,
          bookingUrl: `https://www.thornburypicturehouse.com.au/checkout/showing/${row.id}`,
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

  return sessions;
}
