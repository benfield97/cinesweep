import { page, links, request, schema, dated, collect, moonlight } from "../lib/perth-adelaide.mjs";
import { mapLimit, mapLimitSettled, parseTimeTo24h } from "../lib/utils.mjs";

async function nova(today) {
  const base = "https://www.palacenova.com.au/";
  const movies = links(await page(base), 'a[href*="/films/"]', base);
  return (await mapLimitSettled(movies, 4, async url => {
    const $ = await page(url);
    const poster = $('meta[property="og:image"]').attr("content");
    return $("a.session-time[data-cinema][data-time]").toArray().flatMap(a => {
      const el = $(a), location = el.attr("data-cinema").replace(/ \(.*\)$/, "");
      if (!["Eastend","Prospect"].includes(location)) return [];
      const parts = el.attr("data-date").match(/([a-z]+),\s*([a-z]+)\s+(\d+)/i);
      if (!parts) return [];
      return { cinema:"Palace Nova "+location, suburb:location === "Eastend" ? "Adelaide" : "Prospect",
        rawTitle:el.attr("data-movie"), date:dated([parts[1],parts[3],parts[2]].join(" "),today),
        time:parseTimeTo24h(el.attr("data-time")), bookingUrl:new URL(el.attr("href"),url).href, poster };
    });
  })).flat();
}
async function veezi(today, cinema, suburb, token) {
  const url = "https://ticketing.oz.veezi.com/sessions/?siteToken="+token;
  const $ = await page(url);
  return $('.film a[href*="/purchase/"]').toArray().map(a => {
    const film = $(a).closest(".film"), poster = film.find(".poster").attr("src");
    return { cinema, suburb, rawTitle: film.find(".title").text().trim(),
      date: dated($(a).closest(".date-container").find("h4").text(), today), time: parseTimeTo24h($(a).find("time").text()),
      bookingUrl: new URL($(a).attr("href"),url).href, poster: poster && new URL(poster,url).href,
      tags: $(a).siblings(".screen-attribute").map((_,el) => $(el).text().trim()).get() };
  });
}
function capri(today) { return veezi(today,"Capri Theatre","Goodwood","qa7qa85n6w2889f145sd105gm0"); }
function gawler(today) { return veezi(today,"Gawler Cinema","Gawler","c15sevs4x684e8p2ht5q8gvw6m"); }

async function wallis() {
  const base = "https://wallis.com.au/sessions/?d=all";
  const $ = await page(base);
  const suburbs = { "Glenelg":"Glenelg", "Mitcham":"Torrens Park", "Mt Barker":"Mount Barker", "Noarlunga":"Noarlunga Centre", "Piccadilly":"North Adelaide" };
  const inputs = $('input[name="cinema-select"]').toArray();
  function sessions(doc) {
    return doc('a.booking-link[data-session-date]').toArray().flatMap(a => {
      const el = doc(a), name = el.attr("data-cinema");
      if (!suburbs[name]) return [];
      return { cinema:"Wallis "+name, suburb:suburbs[name], rawTitle:el.attr("data-title"),
        date:el.attr("data-session-date"), time:parseTimeTo24h(el.attr("data-session-time").replace(/(?:AM|PM)$/i,"")),
        bookingUrl:el.attr("href") };
    });
  }
  const calendars = await mapLimit(inputs, 3, async input => {
    const name = $(input).parent().text().trim();
    if (!suburbs[name]) return [];
    const url = name === "Piccadilly" ? "https://wallis.com.au/piccadilly/sessions/?d=all" : base;
    return sessions(await page(url, { Cookie:"wallis_cinema_Id="+$(input).val() }));
  });
  const homes = await Promise.all(["https://wallis.com.au/", "https://wallis.com.au/piccadilly/"].map(url => page(url)));
  const movies = [...new Set(homes.flatMap(doc => links(doc, 'a[href*="/films/"]', base)))];
  const details = await mapLimitSettled(movies, 3, async url => sessions(await page(url)));
  return [...calendars, ...details].flat();
}
async function odeon() {
  const base = "https://www.odeonstar.com.au/api/movie/";
  const lists = await Promise.all(["playing-now","coming-soon"].map(async path => JSON.parse(await request(base+path))));
  return lists.flat().flatMap(f => (f.sessionTimes || []).map(s => ({ cinema:"Odeon Star Semaphore", suburb:"Semaphore",
    rawTitle:f.title, date:s.date, time:parseTimeTo24h(s.time), bookingUrl:s.bookingLink, poster:f.imageVerticalUrl })));
}
async function mercury() {
  const pages = await Promise.all(["https://themercury.org.au/", "https://themercury.org.au/upcoming/"].map(url => page(url)));
  return pages.flatMap($ => {
    const nodes = schema($), films = new Map(nodes.filter(n => n["@type"] === "Movie").map(n => [n["@id"],n]));
    return nodes.filter(n => n["@type"] === "ScreeningEvent").flatMap(n => {
      const film = films.get(n.workPresented?.["@id"]);
      if (!film) return [];
      return { cinema:"The Mercury", suburb:"Adelaide", rawTitle:film.name, date:n.startDate.slice(0,10),
        time:n.startDate.slice(11,16), bookingUrl:n.url, poster:typeof film.image === "string" ? film.image : null };
    });
  });
}
export async function scrape() {
  return collect("adelaide", "Australia/Adelaide", [nova, capri, wallis, odeon, mercury, gawler, () => moonlight("Adelaide","Adelaide","Australia/Adelaide")]);
}
