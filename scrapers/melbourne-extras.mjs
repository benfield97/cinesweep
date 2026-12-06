import { load } from "cheerio";
import { cityToday, mapLimit, parseTimeTo24h } from "../lib/utils.mjs";
import { page, request, session, inWindow, dayLabel } from "../lib/cinema-listings.mjs";
import { village } from "../lib/village-listings.mjs";

const tz = "Australia/Melbourne";
const row = fields => session({city:"melbourne", ...fields});
const schedule = "https://cinematimes.com/au/melbourne/cinemas/";
export async function indexedVenues() {
  const $ = await page(schedule);
  const hrefs = new Set($('a[href*="/cinemas/"]').map((_,e)=>e.attribs.href).get());
  return [...hrefs].filter(h => /^\/au\/(melbourne|epping-vic|ringwood|sunbury|frankston|dandenong|werribee)\/cinemas\/(hoyts-|reading-|chinatown-|moonlight-|imax-|waverley-|metro-|united-)/.test(h))
    .map(h => new URL(h,schedule).href);
}
async function indexed() {
  const venues = await indexedVenues();
  const batches = await mapLimit(venues,1,async url=>{
    await new Promise(resolve => setTimeout(resolve,1500));
    const $ = await page(url);
    const theatre = $('script[type="application/ld+json"]').map((_,e)=>JSON.parse($(e).text())).get().find(x=>x["@type"]==="MovieTheater");
    if (!theatre) throw new Error("Missing cinema profile: "+url);
    const rows = [];
    // JSON-LD is capped at 50 events. The visible film view carries the whole week.
    $('[data-view-panel="film"] article[data-title] a[data-time][href^="https://"]').each((_,a)=>{
      const date = $(a).closest("[data-sp-day]").attr("data-sp-day");
      if (!inWindow(date,tz)) return;
      rows.push(row({cinema:theatre.name,suburb:theatre.address.addressLocality,rawTitle:$(a).closest("article").attr("data-title"),date,
        time:a.attribs["data-time"],bookingUrl:a.attribs.href,tags:$(a).find("em,i").map((_,e)=>$(e).text()).get()}));
    });
    return rows;
  });
  return batches.flat();
}
async function fomo() {
  const films = await (await request("https://api.fomocinemas.com.au/api/front/film/with-show")).json();
  return films.data.flatMap(({info:m,showTimes}) => showTimes.filter(s=>inWindow(s.time.slice(0,10),tz)).map(s=>row({
    cinema:"FOMO Cinemas",suburb:"Brunswick East",rawTitle:m.Title,date:s.time.slice(0,10),time:s.time.slice(11,16),
    bookingUrl:`https://fomocinemas.com.au/movie-details/${m.ID}/${encodeURIComponent(m.Title)}?sessionId=${s.sessionId}`,
    synopsis:m.Synopsis || null,runtime:m.RunTime > 1 ? Number(m.RunTime) : null, poster:/^https:\/\//.test(m.GraphicUrl)?m.GraphicUrl:null
  })));
}
async function peninsula() {
  const $ = await page("https://www.peninsulacinemas.com.au/Page/Home");
  const rows = [];
  $('.titleContainer a[href*="venuecode=ROSBUD"]').each((_,a)=>{
    const date = dayLabel($(a).closest(".session_time").siblings(".session_date").text(),tz);
    const time = parseTimeTo24h($(a).text());
    if (date && time) rows.push(row({cinema:"Peninsula Cinemas Rosebud",suburb:"Rosebud",rawTitle:$(a).closest(".titleContainer").find(".movieTitle").text().trim(),
      date,time,bookingUrl:a.attribs.href}));
  });
  return rows;
}
async function yarraRanges() {
  const source = "https://www.yarraranges.vic.gov.au/Explore-Yarra-Ranges/Arts-and-our-creative-community/Creative-Yarra-Ranges-Whats-on/Cinema-Movie-Sessions";
  const $ = await page(source);
  const bookingUrl = $('a[href*="sales.ticketsearch.com"]').first().attr("href") || source;
  const rows = [];
  $(".oc-wysiwyg-container-panel").each((_,panel)=>{
    const suburb = $(panel).text().trim().match(/^(Healesville|Warburton)/)?.[1];
    if (!suburb) return;
    $(panel).find("table tr").each((_,tr)=>{
      const cells = $(tr).find("td");
      const match = cells.eq(0).text().trim().match(/^(\w{3}),\s*(\d+)-(\w{3}),\s*(\d+[.:]\d+\s*[ap]m)$/i);
      if (!match) return;
      const date = dayLabel(match[2]+" "+match[3],tz);
      if (!date || new Date(date+"T12:00:00Z").toUTCString().slice(0,3) !== match[1]) return;
      const label = cells.eq(1).text().trim();
      const attribute = label.match(/,\s*(OC|SD|SF|YRFS|subs?|FREE)$/i);
      const rawTitle = attribute ? label.slice(0,attribute.index).trim() : label;
      rows.push(row({cinema:suburb === "Warburton" ? "Arts Centre Warburton" : "The Memo Healesville", suburb,
        date,time:parseTimeTo24h(match[4].replace(".",":")),rawTitle,bookingUrl:attribute?.[1]==="YRFS" ? source : bookingUrl,tags:attribute?[attribute[1]]:[]}));
    });
  });
  return rows;
}
async function seaworks() {
  const $ = await page("https://sunwilliamstown.com.au/");
  const rows = [];
  $('.wpcinema_allshowing_movie a[href*="movietkts.com.au/Sun-"]').each((_,a)=>{
    const bookingUrl = a.attribs.href;
    const [,date,t] = bookingUrl.match(/\/(\d{4}-\d{2}-\d{2})\/([^/]+)\//) || [];
    const time = parseTimeTo24h(t);
    if (date && time && inWindow(date,tz)) rows.push(row({cinema:"Sun Williamstown at Seaworks",suburb:"Williamstown",rawTitle:$(a).closest(".wpcinema_allshowing_movie").find(".movietitle").text().trim(),date,time,bookingUrl,tags:["Outdoor"]}));
  });
  return rows;
}
async function dromana() {
  const url = "https://www.flicks.com.au/cinema/dromana-drive-in/";
  const $ = await page(url);
  const dates = $(".js--timesTab[data-date]").map((_,e)=>e.attribs["data-date"]).get().filter(d=>inWindow(d,tz));
  const batches = await mapLimit(dates,2,async date=>{
    const response = await request(`https://www.flicks.com.au/cinema/sessions/dromana-drive-in/${date}/`,{headers:{"is-ajax-call":"yes"}});
    const film = load(await response.text());
    return film('article a.times-calendar-times__button[href*="dromanadrivein.com.au/checkout/"]').map((_,a)=>row({cinema:"Dromana Drive-In",suburb:"Dromana",
      rawTitle:film(a).closest("article").find("h3").text().trim(),date,time:parseTimeTo24h(film(a).text().trim()),bookingUrl:a.attribs.href,tags:["Drive-In"]})).get();
  });
  return batches.flat();
}
async function cinematheque() {
  const site = "https://www.melbournecinematheque.org/";
  const index = await page(site);
  const url = index('a[href*="/category/present-year/"]').first().attr("href");
  if (!url) return [];
  const $ = await page(url);
  const rows = [];
  let date;
  $("h2,strong").each((_,el)=>{
    const text = $(el).text().trim();
    if (el.name === "h2") { date = dayLabel(text,tz); return; }
    const m = text.match(/^(\d+:\d+\s*[ap]m)\s+(.+)/i);
    if (date && m) rows.push(row({cinema:"Melbourne Cinémathèque at ACMI",suburb:"Melbourne",rawTitle:m[2],date,time:parseTimeTo24h(m[1]),bookingUrl:"https://www.melbournecinematheque.org/info/#ticketing-and-venue",tags:["Membership"]}));
  });
  return rows;
}
// These seasonal event pages publish an explicit year. Retire them when the event ends.
async function summer() {
  if (cityToday(tz) > "2026-12-25" || cityToday(tz,14) < "2026-12-10") return [];
  const capitol = "https://www.rmit.edu.au/thecapitol/events/2026/december/christmas-cinema";
  const fed = "https://fedsquare.com/events/outdoor-cinema-christmas/";
  const bun = "https://www.bunjilplace.com.au/events/christmas-family-film-%E2%80%93-get-santa";
  const library = "https://whatson.melbourne.vic.gov.au/things-to-do/library-cinema-at-narrm-ngarrgu";
  const [c,f,b,l] = await Promise.all([page(capitol),page(fed),page(bun),page(library)]);
  const rows = [];
  const libraryDate = l("main time[datetime]").first().attr("datetime");
  const libraryTitle = l("main p").first().text().match(/^(.+?) \([A-Z0-9+]+\) is a /)?.[1];
  const libraryTime = l("main").text().match(/Thu 10 Dec\s+(\d+[.:]\d+\s*[ap]m)/i)?.[1];
  if (libraryTitle && libraryTime && libraryDate === "2026-12-10" && inWindow(libraryDate,tz)) {
    rows.push(row({cinema:"narrm ngarrgu Library Cinema",suburb:"Melbourne",rawTitle:libraryTitle,date:libraryDate,time:parseTimeTo24h(libraryTime.replace(".",":")),bookingUrl:library,tags:["Free"]}));
  }
  c("li").each((_,e)=>{
    const m = c(e).text().trim().match(/^\w{3} (\d+ Dec), ([\d.]+[ap]m): (.+)$/i);
    const date = m && dayLabel(m[1],tz);
    if (date) rows.push(row({cinema:"The Capitol",suburb:"Melbourne",rawTitle:m[3],date,time:parseTimeTo24h(m[2].replace(".",":")),bookingUrl:c('a[href*="collections.humanitix.com"]').first().attr("href") || capitol}));
  });
  f("h2").each((_,e)=>{
    const m = f(e).text().match(/(\d+ December)\s*,\s*([\d:]+[ap]m)\s*\|/i);
    const date = m && dayLabel(m[1],tz);
    if (date) rows.push(row({cinema:"Fed Square Outdoor Cinema",suburb:"Melbourne",rawTitle:f(e).prev().text().trim(),date,time:parseTimeTo24h(m[2]),bookingUrl:fed,tags:["Free","Outdoor"]}));
  });
  const times = b("body").text().match(/(\d+[.:]\d+\s*[ap]m)\s+Christmas film\s*-\s*([^()]+)\s*\(PG\)/i);
  if (times && inWindow("2026-12-12",tz) && /12 Dec 2026/.test(b("body").text())) rows.push(row({cinema:"Bunjil Place Plaza",suburb:"Narre Warren",rawTitle:times[2].trim(),date:"2026-12-12",time:parseTimeTo24h(times[1].replace(".",":")),bookingUrl:bun,tags:["Free","Outdoor"]}));
  return rows;
}
export async function scrape() {
  const batches = await Promise.all([indexed(),fomo(),peninsula(),yarraRanges(),seaworks(),dromana(),cinematheque(),summer(),
    village([["023","Village Cinemas Rivoli"],["004","Village Cinemas Coburg Drive-In"]],"melbourne",tz)]);
  return [...new Map(batches.flat().map(s=>[[s.cinema,s.date,s.time,s.rawTitle,s.bookingUrl].join("|"),s])).values()];
}
