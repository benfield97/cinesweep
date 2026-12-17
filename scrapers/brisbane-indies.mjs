import { mapLimit, mapLimitSettled, parseTimeTo24h } from "../lib/utils.mjs";
import { page, read, upcoming, veeziListings } from "../lib/brisbane-darwin-feeds.mjs";

const zone = "Australia/Brisbane";
const fiveStar = "fivestarcinemas.com.au";
const cineplex = "https://www.cineplex.com.au";
const goma = "https://www.qagoma.qld.gov.au";

async function fiveStarListings() {
  const names = {
    "new-farm": ["New Farm Cinemas", "New Farm"],
    "the-elizabeth": ["Elizabeth Picture Theatre", "Brisbane City"],
    "red-hill": ["Red Hill Cinemas", "Red Hill"],
    regal: ["Regal Twin Cinema", "Graceville"],
    "drive-in": ["Yatala Drive-In", "Stapylton"],
  };
  const info = await (await read(`https://www.${fiveStar}/api/cinema/info`)).json();
  return (await mapLimit(info.cinemas.filter(c => names[c.cinemaUrl]), 3, c => {
    const [cinema, suburb] = names[c.cinemaUrl];
    return veeziListings({ city: "brisbane", cinema, suburb }, fiveStar, c.domain);
  })).flat();
}

async function cineplexVenue([slug, cinema, suburb]) {
  const html = await (await read(`${cineplex}/MovieSessions/${slug}`)).text();
  const settings = html.match(/loadMovieSessionGrid\(movies,\s*(\d+),\s*(true|false)/);
  if (!settings) throw new Error(`Missing Cineplex session grid for ${slug}`);
  const films = [...html.matchAll(/movies\.push\("(\d+)"\)/g)];
  return (await mapLimitSettled(films, 3, async ([, filmId]) => {
    const $ = await page(`${cineplex}/MovieSessions/MovieSessionGrid/${filmId}/${settings[1]}/${settings[2]}`);
    return $(".time-list a[href^='/booking/']").toArray().map(el => {
      const link = $(el);
      const day = link.closest(".time-list").prevAll(".date-row").first().text().trim().split(",").pop().trim();
      const image = $("img.img-responsive").first().attr("src");
      return {
        city: "brisbane", cinema, suburb, rawTitle: $("h3").first().text().trim(),
        date: new Date(day + " 00:00:00 GMT").toISOString().slice(0, 10),
        time: parseTimeTo24h(link.find(".time").text()), bookingUrl: new URL(link.attr("href"), cineplex).href,
        poster: image ? new URL(image, cineplex).href : null, tags: link.find(".d").map((_, tag) => $(tag).text().trim()).get(),
      };
    });
  })).flat();
}

async function syndicated([slug, cinema, suburb, host]) {
  const url = `https://cinematimes.com/au/brisbane/cinemas/${slug}/`;
  const $ = await page(url);
  if (!$("[data-sp-times]").length) throw new Error(`Missing published timetable for ${cinema}`);
  return $("[data-sp-day] article[data-title] a.time-button[href]").toArray().flatMap(el => {
    const link = $(el), film = link.closest("article");
    const booking = new URL(link.attr("href"), url);
    if (booking.hostname.replace(/^www\./, "") !== host) return [];
    const image = film.find("img").attr("src");
    return [{
      city: "brisbane", cinema, suburb, rawTitle: film.attr("data-title"),
      date: link.closest("[data-sp-day]").attr("data-sp-day"), time: link.attr("data-time"),
      bookingUrl: booking.href, poster: image ? new URL(image, url).href : null, tags: [],
    }];
  });
}

async function gomaListings() {
  const home = await page(goma + "/cinema/");
  const section = home("section").filter((_, el) => /Current & Upcoming Programs/.test(home(el).find("h2,h3,h1").first().text()));
  const programs = new Set(section.find('a[href*="/cinema/program/"]').map((_, el) => new URL(home(el).attr("href"), goma).href).get());
  const pages = [home, ...await mapLimitSettled([...programs], 3, url => page(url))];
  const rows = pages.flatMap($ => $("li.card").toArray().flatMap(el => {
    const card = $(el), link = card.find('header a[href*="/cinema/screening/"]').first();
    if (!link.length || /Event Ended|Cancelled/i.test(card.find(".card__admission").text())) return [];
    const when = card.find(".card__when").text().match(/(\d{1,2}(?:[.:]\d{2})?)\s*(am|pm),\s*\w+\s+(\d+\s+\w+\s+\d{4})/i);
    if (!when) return [];
    const release = link.find('[title="Release Date"]').text().match(/\b(?:19|20)\d{2}\b/);
    const title = link.clone();
    title.find('[title="Release Date"], [title="Age Restriction/Classification"]').remove();
    return [{
      city: "brisbane", cinema: "GOMA Australian Cinémathèque", suburb: "South Brisbane",
      screeningUrl: new URL(link.attr("href"), goma).href,
      year: release ? Number(release[0]) : null,
      rawTitle: title.text().replace(/\s+/g, " ").trim(), date: new Date(when[3] + " GMT").toISOString().slice(0, 10),
      time: parseTimeTo24h(when[1].replace(".", ":") + when[2]), bookingUrl: new URL(card.find('a[href*="qtix"]').attr("href") || link.attr("href"), goma).href,
      poster: card.find("img").attr("src") || null, tags: card.find(".card__info").map((_, tag) => $(tag).text().trim()).get().filter(Boolean),
    }];
  }));
  const urls = [...new Set(rows.map(row => row.screeningUrl))];
  const directors = await mapLimitSettled(urls, 3, async url => {
    const $ = await page(url);
    const label = $("main strong").filter((_, el) => $(el).text().trim() === "Director:").first();
    return label.parent().text().trim().replace(/^Director:\s*/, "").trim() || null;
  });
  const credits = new Map(urls.map((url, index) => [url, directors[index]]));
  return rows.map(({ screeningUrl, ...row }) => ({ ...row, director: credits.get(screeningUrl) }));
}

export async function scrape() {
  const sites = [
    ["Balmoral", "Cineplex Balmoral", "Bulimba"], ["Hawthorne", "Cineplex Hawthorne", "Hawthorne"],
    ["HawthorneDeluxe", "Cineplex Hawthorne Deluxe", "Hawthorne"], ["SouthBank", "Cineplex South Bank", "South Brisbane"],
    ["VictoriaPoint", "Cineplex Victoria Point", "Victoria Point"], ["Redbank", "Cineplex Redbank", "Redbank"],
    ["Nerang", "Cineplex Nerang", "Nerang"],
  ];
  const partners = [
    ["cinebar-rosalie-village", "Cinebar Rosalie Village", "Paddington", "cinebar.com.au"],
    ["angelika-cinemas-woolloongabba", "Angelika Film Centre", "Woolloongabba", "angelikacinemas.com.au"],
    ["united-cinemas-eldorado", "United Cinemas Eldorado", "Indooroopilly", "unitedcinemas.com.au"],
  ];
  const groups = await Promise.all([fiveStarListings(), gomaListings(), mapLimit(sites, 2, cineplexVenue), mapLimit(partners, 2, syndicated)]);
  return upcoming(groups.flat(2), zone);
}
