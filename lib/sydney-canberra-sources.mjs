import { load } from 'cheerio';
import { HEADERS, cityToday, isoToCity, mapLimit, parseTimeTo24h, fetchRetry } from './utils.mjs';

export const sydneyZone = 'Australia/Sydney';
export async function request(url, options = {}) {
  const response = await fetchRetry(url, {
    ...options, headers: { ...HEADERS, ...options.headers }
  }, { timeoutMs: 25000 });
  if (!response.ok) throw new Error(`${response.status} fetching ${url}`);
  return response;
}
export async function page(url, options) {
  return load(await (await request(url, options)).text());
}
export function future(rows, zone = sydneyZone) {
  const now = isoToCity(new Date(), zone);
  const seen = new Set();
  return rows.filter(row => {
    const key = JSON.stringify([row.cinema, row.bookingUrl, row.date, row.time, row.rawTitle]);
    if (!row.time || !row.date || !row.rawTitle || !row.bookingUrl || seen.has(key)) return false;
    seen.add(key);
    return row.date > now.date || (row.date === now.date && row.time >= now.time);
  });
}
export async function indyCinema({origin, circuit, site, cinema, city, suburb, zone}) {
  const headers = {'content-type':'application/json','client-type':'consumer','circuit-id':String(circuit),'site-id':String(site)};
  async function query(query) {
    const response = await request(origin + '/graphql', {method:'POST', headers, body:JSON.stringify({query})});
    const {data, errors} = await response.json();
    if (errors?.length) throw new Error(`${cinema}: ${errors[0].message}`);
    return data;
  }
  const {datesWithShowing} = await query(`{ datesWithShowing(siteIds:[${site}]) { value } }`);
  const dates = JSON.parse(datesWithShowing.value).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= cityToday(zone));
  const batches = [];
  for (let i = 0; i < dates.length; i += 7) batches.push(dates.slice(i,i+7));
  const rows = await mapLimit(batches, 2, async dates => {
    const fields = dates.map((d,i) => `d${i}:showingsForDate(date:"${d}",siteIds:[${site}]) {data {id time published private movie {name posterImage}}}`);
    const data = await query('{' + fields.join('\n') + '}');
    return Object.values(data).flatMap(day => day.data.filter(s => s.published && !s.private && s.movie).map(s => ({
      city, cinema, suburb, rawTitle:s.movie.name, ...isoToCity(s.time,zone),
      bookingUrl:origin + '/checkout/showing/' + s.id,
      poster:s.movie.posterImage ? 'https://indy-systems.imgix.net/' + s.movie.posterImage : null, tags:[]
    })));
  });
  return future(rows.flat(),zone);
}

export async function movieTickets(url) {
  const $ = await page(url);
  return $('.cmlgi-session a[href]').map((_, link) => {
    const movie = $(link).closest('.cinema-movie-list-group-item');
    const bookingUrl = $(link).attr('href');
    return {
      rawTitle: movie.find('h1').text().trim(),
      synopsis: movie.find('.cmlgi-synopsis').text().trim() || null,
      date: bookingUrl.match(/\d{4}-\d\d-\d\d/)?.[0],
      time: parseTimeTo24h($(link).find('.cmlgi-session-time').text()),
      bookingUrl,
      poster: movie.find('.cmlgi-poster').attr('src') || null,
      tags: [],
    };
  }).get();
}
