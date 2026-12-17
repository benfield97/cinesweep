import { collect, dated, links, page, schema, moonlight } from "../lib/perth-adelaide.mjs";
import { mapLimit, mapLimitSettled, parseTimeTo24h } from "../lib/utils.mjs";

async function luna() {
  const venues = [["luna-leederville","Leederville"], ["luna-on-sx","Fremantle"], ["windsor-cinema","Nedlands"], ["outdoor","Leederville"]];
  return (await mapLimit(venues, 2, async ([slug, suburb]) => {
    const $ = await page("https://lunapalace.com.au/cinemas/"+slug);
    const { cinema } = JSON.parse($("#__NEXT_DATA__").text()).props.pageProps;
    return cinema.films.flatMap(({filmDetails, sessions}) => sessions.filter(s => !s.cancelled).map(s => ({
      cinema:cinema.cinemaDetails.title, suburb, rawTitle:filmDetails.title,
      // The CMS serializes advertised Perth wall times with a misleading Z.
      date:s.dateTime.slice(0,10), time:s.dateTime.slice(11,16), bookingUrl:s.url,
      poster:filmDetails.cardImage?.url, tags:s.openCaption ? ["Open Caption"] : [] })));
  })).flat();
}
async function revival(today) {
  const url = "https://www.therevivalhouseperth.com.au/", $ = await page(url);
  return $(".ticket-item").toArray().map(item => {
    const el = $(item), poster = el.find("img").attr("src");
    return { cinema:"The Revival House", suburb:"Como", rawTitle:el.find(".ticket-name").text().trim(),
      date:dated(el.find(".day").text(),today), time:parseTimeTo24h(el.find(".time").text()), bookingUrl:el.find('a[href*="oztix"]').attr("href"),
      poster:poster && new URL(poster,url).href };
  });
}
async function rooftop() {
  const url = "https://rooftopmovies.com.au/whats-on", $ = await page(url);
  const movies = links($, '.event-container a[href*="/movie/"]',url);
  return (await mapLimitSettled(movies, 3, async movie => {
    const doc = await page(movie);
    return doc("button[data-date][data-performance]").toArray().map(el => {
      const text = doc(el).find(".event_time").text().trim();
      const date = new Date(doc(el).attr("data-date")+" 00:00:00 GMT");
      return { cinema:"Rooftop Movies", suburb:"Northbridge", rawTitle:doc("h1").first().text().trim(),
        date:date.toISOString().slice(0,10), time:parseTimeTo24h(text.split(/\s+/).at(-1)), bookingUrl:movie+"#"+doc(el).attr("data-performance"),
        poster:doc('meta[property="og:image"]').attr("content") };
    });
  })).flat();
}
async function somerville() {
  const base = "https://www.perthfestival.com.au/";
  const home = await page(base);
  const hub = links(home,'a[href*="/lotterywest-films"]',base)[0];
  if (!hub) return [];
  const $ = await page(hub);
  const season = new URL(hub).pathname.split("/").slice(0,-1).join("/")+"/";
  const movies = links($,`a[href*="${season}"]`,base).filter(u => u !== hub);
  return (await mapLimitSettled(movies, 3, async url => {
    const doc = await page(url), film = JSON.parse(doc("#__NEXT_DATA__").text()).props.pageProps.pageData;
    const rows = [];
    for (const block of film.performances?.items || []) {
      const { venues, dates } = block.content.properties;
      if (!venues?.some(v => v.name === "Somerville Auditorium")) continue;
      for (const d of dates?.items || []) {
        const date = d.content.properties.dateFrom.slice(0,10);
        for (const item of d.content.properties.sessions?.items || []) {
          const s = item.content.properties;
          rows.push({ cinema:"UWA Somerville Auditorium", suburb:"Crawley", rawTitle:film.name, date, time:parseTimeTo24h(s.time),
            bookingUrl:s.ticketLink?.[0]?.url, poster:doc('meta[property="og:image"]').attr("content") });
        }
      }
    }
    return rows;
  })).flat();
}
async function camelot() {
  const base = "https://megatix.com.au/camelot-arts-club";
  const urls = links(await page(base),'a[href*="/events/"]',base);
  return (await mapLimitSettled(urls, 3, async url => {
    const $ = await page(url), event = schema($).find(e => e["@type"] === "Event");
    const time = $("body").text().match(/Screening:\s*(\d{1,2}[.:]\d{2}\s*[ap]m)/i)?.[1];
    if (!time || !event || event.location?.name !== "Camelot Arts Club") return [];
    return {cinema:"Camelot Outdoor Cinema", suburb:"Mosman Park", rawTitle:event.name, date:event.startDate.slice(0,10),
      time:parseTimeTo24h(time.replace(".",":")), bookingUrl:url, poster:$('meta[property="og:image"]').attr("content")};
  })).flat();
}
async function community() {
  const base = "https://communitycinemas.com.au/";
  const names = {burswood:"Burswood",bassendean:"Bassendean",joondalup:"Joondalup",murdoch:"Murdoch"};
  return (await mapLimit(Object.keys(names), 2, async slug => {
    const $ = await page(base+slug+"/");
    const tiles = $("#cc-program-tiles");
    const maxPages = Number(tiles.attr("data-max-pages") || 1);
    for (let number = 2; number <= maxPages; number++) {
      const response = await fetch(base+"wp-admin/admin-ajax.php", {
        method:"POST", body:new URLSearchParams({action:"cc_load_more_sessions",page:String(number),location:slug}),
        signal:AbortSignal.timeout(30000)
      });
      if (!response.ok) throw new Error("Community Cinemas pagination returned "+response.status);
      const result = await response.json();
      if (!result.success) throw new Error("Community Cinemas pagination failed");
      tiles.append(result.data.html);
    }
    return $('a[href*="/session/"]').toArray().flatMap(a => {
      const bookingUrl = $(a).attr("href");
      const match = bookingUrl.match(/-at-([a-z]+)-on-(\d{4}-\d\d-\d\d)t(\d\d)(\d\d)\d\d\//);
      const img = $(a).find("img"), rawTitle = img.attr("alt")?.trim();
      if (!match || match[1] !== slug || !rawTitle || /^(closed|no screening|private (?:function|screening))/i.test(rawTitle)) return [];
      return {cinema:"Telethon Community Cinemas "+names[slug], suburb:names[slug], rawTitle,
        date:match[2], time:match[3]+":"+match[4], bookingUrl, poster:img.attr("data-src") || img.attr("data-lazy-src") || img.attr("src")};
    });
  })).flat();
}
export async function scrape() {
  return collect("perth","Australia/Perth",[luna, revival, rooftop, somerville, camelot, community, () => moonlight("Perth","Kings Park","Australia/Perth")]);
}
