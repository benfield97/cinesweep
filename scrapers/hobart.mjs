import { load } from "cheerio";
import { page, request, session, inWindow } from "../lib/cinema-listings.mjs";
import { village } from "../lib/village-listings.mjs";
import { cityToday, parseTimeTo24h, mapLimitSettled } from "../lib/utils.mjs";

const tz = "Australia/Hobart";
async function stateCinema() {
  const api = "https://prod-api.readingcinemas.com.au";
  // The public home page obtains an anonymous visitor token on every fresh visit.
  const settings = await (await request(api + "/settings/4")).json();
  const films = await (await request(api + "/films?countryId=4&cinemaId=State&status=nowShowing&flag=", {
    headers:{ Authorization:`Bearer ${settings.data.settings.token}` }
  })).json();
  const rows = new Map();
  for (const m of films.data) {
    for (const day of m.showdates || []) {
      for (const type of day.showtypes) {
        for (const s of type.showtimes) {
          // Reading displays the wall clock in date_time. The suffix is fixed to +10 even in summer.
          const date = s.date_time.slice(0,10), time = s.date_time.slice(11,16);
          if (!s.enabled || !inWindow(date,tz)) continue;
          const bookingUrl = `https://statecinema.com.au/cinemas/State/sessions/${s.id}/${s.ScheduledFilmId}`;
          rows.set(bookingUrl, session({city:"hobart",cinema:"State Cinema",suburb:"North Hobart",rawTitle:m.name,date,time,bookingUrl,
            poster:m.film_image_large_size || null, runtime:Number(m.length) || null,
            year:Number(m.release_date?.slice(0,4)) || null, synopsis:load(m.synopsis || "").text().trim() || null,
            trailerEmbed:m.youtube_id ? `https://www.youtube-nocookie.com/embed/${m.youtube_id}` : null, tags:type.amenities || []}));
        }
      }
    }
  }
  return [...rows.values()];
}
async function rewind() {
  const base = "https://www.rewindcinema.net/";
  const $ = await page(base + "?view=movie");
  const movies = [...new Set($('a[href*="/movie/"]').map((_,e)=>e.attribs.href).get())];
  const batches = await mapLimitSettled(movies,3,async bookingUrl=>{
    const film = await page(bookingUrl);
    const maps = film('a[href*="/maps/place/"]').map((_,e)=>e.attribs.href).get().join(" ");
    const hub = maps.includes("Kingborough+Community+Hub");
    if (!hub && !maps.includes("SoHo+Arts")) return [];
    const rawTitle = film("title").text().replace(/\s*[-|–]\s*Rewind Cinema.*$/i,"").trim();
    const rows = [];
    film(".cinema-time-group[data-date]").each((_,el)=>{
      const date = el.attribs["data-date"].replace(/^(\d{4})(\d{2})(\d{2})$/,"$1-$2-$3");
      if (!inWindow(date,tz)) return;
      film(el).find(".cinema-time-button").each((_,a)=>{
        const time = parseTimeTo24h(film(a).text().trim());
        // Past performances on the current date may also have late cancellation notices.
        const now = new Intl.DateTimeFormat("en-GB",{timeZone:tz,hour:"2-digit",minute:"2-digit"}).format(new Date());
        if (time && !(date === cityToday(tz) && time < now)) rows.push(session({city:"hobart",cinema:hub?"Rewind Cinema at Kingborough Community Hub":"Rewind Cinema at SoHo Arts",
          suburb:hub?"Kingston":"South Hobart", rawTitle, date,time,bookingUrl}));
      });
    });
    return rows;
  });
  return batches.flat();
}
async function arena() {
  const url = "https://www.mystatebankarena.com.au/events/mystate-bank-arena-outdoor-cinema---christmas-edition";
  if (!inWindow("2026-12-12",tz)) return [];
  const $ = await page(url);
  const rows = [];
  $(".w-richtext h4").each((_,e)=>{
    const lines = $(e).text();
    const start = lines.match(/Movies? starts?:\s*(\d+:\d+\s*[ap]m)/i);
    if (!start || !$(e).parent().text().includes("12 December 2026")) return;
    rows.push(session({city:"hobart",cinema:"MyState Bank Arena Outdoor Cinema",suburb:"Glenorchy",
      rawTitle:lines.split(" - ")[0].trim(),date:"2026-12-12",time:parseTimeTo24h(start[1]),bookingUrl:url,tags:["Outdoor"]}));
  });
  return rows;
}
export async function scrape() {
  return (await Promise.all([stateCinema(), rewind(), arena(), village([["351","Village Cinemas Hobart"],["358","Village Cinemas Eastlands"],["359","Village Cinemas Glenorchy"]],"hobart",tz)])).flat();
}
