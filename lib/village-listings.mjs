import { request, session } from "./cinema-listings.mjs";
import { cityToday, isoToCity, mapLimit } from "./utils.mjs";
const base = "https://villagecinemas.com.au";
export async function village(venues, city, tz) {
  const jobs = venues.flatMap(([id, cinema]) => Array.from({length:15}, (_, i) => ({ id, cinema, date:cityToday(tz,i) })));
  const batches = await mapLimit(jobs, 3, async ({ id, cinema, date }) => {
    const url = new URL("/api/algolia/sessions/hits",base);
    url.searchParams.set("f.c",id);
    url.searchParams.set("f.d",date);
    const data = await (await request(url)).json();
    if (data.hits.length !== data.nbHits) throw new Error(`Incomplete Village day: ${id} ${date}`);
    return data.hits.filter(h => String(h.cinema.cinemaId) === id).map(h => {
      const m = h.movie;
      return session({city, cinema, suburb:h.cinema.suburb, rawTitle:m.titleOverride || m.title, ...isoToCity(h.showtime,tz),
        bookingUrl:`${base}/order/tickets?cinemaId=${id}&sessionId=${h.sessionId}`,
        poster:(m.posterOverride || m.poster)?.image?.url || null, year:Number(m.releaseDate?.slice(0,4)) || null,
        runtime:Number(m.duration) || null, synopsis:m.shortSynopsisOverride || m.shortSynopsis || null,
        trailerEmbed:m.youTubeVideoId ? `https://www.youtube-nocookie.com/embed/${m.youTubeVideoId}` : null
      });
    });
  });
  return batches.flat();
}
