import { cityToday, parseTimeTo24h, mapLimit } from '../lib/utils.mjs';
import { request, page, future, indyCinema, sydneyZone } from '../lib/sydney-canberra-sources.mjs';

async function ritz() {
  const origin = 'https://www.ritzcinemas.com.au';
  const today = cityToday(sydneyZone);
  const index = await page(origin + '/now-showing');
  const dates = new Set([today,...index('a[data-genre]').map((_,a)=>index(a).attr('data-genre')).get().filter(d=>/^\d{4}-\d\d-\d\d$/.test(d))]);
  return (await mapLimit([...dates],4,async date => {
    const $ = date === today ? index : await page(origin + '/now-showing/' + date);
    return $('a.sessions-link').map((_,a) => ({
      rawTitle:$(a).attr('data-name'), date, time:parseTimeTo24h($(a).find('.Time').text()),
      bookingUrl:new URL($(a).attr('href'),origin).href, poster:$(a).closest('.Movie').find('img').attr('src') || null,
      tags:$(a).find('.Attribute').text().split(',').map(t=>t.trim()).filter(Boolean)
    })).get();
  })).flat();
}

async function golden() {
  const origin = 'https://www.ourgoldenage.com.au';
  const $ = await page(origin + '/films/now-showing');
  const rows = [];
  // Next embeds the same grouped programme it renders into its film cards.
  for (const script of $('script').toArray()) {
    const source = $(script).text().trim();
    if (!source.startsWith('self.__next_f.push(') || !source.includes('groupedThumbData')) continue;
    const [,chunk] = JSON.parse(source.slice(source.indexOf('(')+1,source.lastIndexOf(')')));
    for (const line of chunk.split('\n')) {
      if (!line.includes('"groupedThumbData":')) continue;
      const groups = JSON.parse(line.slice(line.indexOf(':')+1))[3]?.groupedThumbData || [];
      for (const {thumbs} of groups) for (const film of thumbs) {
        if (film.contentType !== 'film' || !film.eventDate) continue;
        rows.push({rawTitle:film.title, date:film.eventDate.slice(0,10), time:film.eventDate.slice(11,16),
          bookingUrl:new URL(film.href,origin).href, poster:film.image?.filename || null, tags:[]});
      }
    }
  }
  return rows;
}
async function orpheum() {
  const feeds = await Promise.all(['playing-now','coming-soon'].map(async feed =>
    (await request('https://www.orpheum.com.au/api/movie/'+feed)).json()));
  const films = feeds.flat();
  return films.flatMap(f => (f.sessionTimes || []).map(s => ({
    rawTitle:f.title, date:s.date, time:parseTimeTo24h(s.time), bookingUrl:s.bookingLink,
    poster:f.imageVerticalUrl || null, tags:[]
  })));
}
async function roseville() {
  const {films,sessions} = await (await request('https://starlightcinemas.com.au/api/programme')).json();
  const byKey = new Map(films.map(f=>[f.key,f]));
  return sessions.filter(s=>s.cinemaId === 'roseville' && byKey.get(s.filmKey)?.title !== 'Ticket Swap').map(s=>{
    const film = byKey.get(s.filmKey);
    return {rawTitle:film?.title,date:s.startsAt.slice(0,10),time:s.startsAt.slice(11,16),
      bookingUrl:s.bookingUrl,poster:film?.poster || null,tags:s.attributes.map(a=>a.shortName).filter(Boolean)};
  });
}
async function gallery() {
  const origin = 'https://www.artgallery.nsw.gov.au';
  const index = await page(origin + '/whats-on/cinema/');
  const paths = new Set(index('a[href*="/whats-on/events/"]').map((_,a)=>index(a).attr('href').split('#')[0]).get().filter(p => /\/events\/[\w-]+\/?$/.test(p)));
  return (await mapLimit([...paths],3,async path => {
    const $ = await page(new URL(path,origin));
    return $('.eventSeriesList-eventInstance').map((_,el)=>{
      const card = $(el).closest('.eventSeriesList-item');
      const spans = $(el).find('.eventSeriesList-dates span');
      const date = Date.parse(spans.eq(0).text().trim()+' 12:00 UTC');
      const times = spans.eq(1).text().trim().toLowerCase().replaceAll('.',':');
      const start = times.split(/[–-]/)[0].trim();
      const clock = /am|pm/.test(start) ? start : start + (times.match(/(am|pm)$/)?.[1] || '');
      const title = card.find('h3').clone();
      title.children().remove();
      return {rawTitle:title.text().trim(),date:Number.isFinite(date) ? new Date(date).toISOString().slice(0,10) : null,
        time:parseTimeTo24h(clock),bookingUrl:$(el).find('.eventSeriesList-bookingLink a').attr('href'),
        poster:card.find('img').attr('src') || null,tags:[]};
    }).get();
  })).flat();
}
async function hornsby() {
  const $ = await page('https://hornsbyodeoncinema.com.au/');
  return $('.cmlgi-session a[href]').map((_,a)=>{
    const href = $(a).attr('href');
    return {rawTitle:$(a).closest('.cinema-movie-list-group-item').find('h1').text().trim(),
      date:href.match(/\d{4}-\d\d-\d\d/)?.[0],time:parseTimeTo24h($(a).find('.cmlgi-session-time').text()),
      bookingUrl:href,poster:null,tags:[]};
  }).get();
}
async function pinkFlamingo() {
  const $ = await page('https://www.pinkflamingocinema.com/');
  const rows = [];
  for (const body of $('bodycopy').toArray()) {
    const text = $(body).text();
    const clock = text.match(/Doors [\d:]+ for an? ([\d:]+) start/i)?.[1];
    const bookingUrl = $(body).find('a[href*="humanitix.com"]').first().attr('href');
    if (!clock || !bookingUrl) continue;
    $(body).find('column-set').each((_,el)=>{
      const headings = $(el).children('column-unit').find('h2');
      const match = headings.eq(0).text().trim().match(/^(\d{2})\.(\d{2})\.(\d{2}|\d{4})$/);
      if (!match) return;
      const [,day,month,year] = match;
      rows.push({date:year.padStart(4,'20')+'-'+month+'-'+day,time:parseTimeTo24h(clock+'pm'),
        rawTitle:headings.eq(1).text().trim(),bookingUrl,poster:null,tags:['Outdoor']});
    });
  }
  return rows;
}
async function glenbrook() {
  const url = 'https://www.glenbrookcinema.com.au/sessions/';
  const $ = await page(url);
  const today = cityToday(sydneyZone);
  let year = Number(today.slice(0,4));
  let previousMonth;
  let date;
  const rows = [];
  for (const el of $('.sessions > .date,.sessions > .movie').toArray()) {
    const card = $(el);
    if (card.hasClass('date')) {
      const value = card.text().trim().replace(/^\w+ /,'');
      const dayLabel = value.match(/^\d{1,2}\s+\w+/)?.[0];
      const parsed = new Date(dayLabel+' '+year+' 12:00 UTC');
      if (!Number.isFinite(parsed.getTime())) { date = null; continue; }
      const month = parsed.getUTCMonth()+1;
      if (previousMonth === undefined) {
        // A programme can still begin in December just after New Year.
        const daysAway = (parsed - new Date(today+'T12:00Z')) / 86400000;
        if (daysAway > 183) year--;
        if (daysAway < -183) year++;
      } else if (month < previousMonth) year++;
      previousMonth = month;
      date = year+'-'+parsed.toISOString().slice(5,10);
      continue;
    }
    const img = card.find('.movieimage img');
    const clock = card.find('.time').text().match(/\d{1,2}:\d{2}\s*[ap]m/i)?.[0];
    rows.push({rawTitle:img.attr('alt'),date,time:parseTimeTo24h(clock),
      bookingUrl:card.find('a[href*="session_id="]').attr('href'),
      poster:img.attr('src') ? new URL(img.attr('src'),url).href : null,tags:[]});
  }
  return rows;
}

async function eventVenue(id) {
  const url = 'https://www.eventcinemas.com.au/Cinemas/GetSessions?cinemaIds='+id;
  const {Data} = await (await request(url)).json();
  const pages = await mapLimit(Data.Dates,3,async date => {
    const data = date === Data.SelectedDate ? Data : (await (await request(url+'&date='+date)).json()).Data;
    return data.Movies.flatMap(movie=>movie.CinemaModels.filter(c=>c.Id===id).flatMap(c=>c.Sessions.map(s=>({
      rawTitle:movie.Name,date:s.StartTime.slice(0,10),time:s.StartTime.slice(11,16),
      bookingUrl:s.BookingUrl,poster:movie.PosterUrl || null,tags:[]
    }))));
  });
  return pages.flat();
}
export async function scrape() {
  const venues = [
    ['Ritz Cinemas','Randwick',ritz],['Golden Age Cinema & Bar','Surry Hills',golden],
    ['Hayden Orpheum Picture Palace','Cremorne',orpheum],['Roseville Cinemas','Roseville',roseville],
    ['Art Gallery of NSW','Sydney',gallery],['Hornsby Odeon Cinema','Hornsby',hornsby],
    ['Pink Flamingo Cinema','Marrickville',pinkFlamingo],
    ['Glenbrook Cinema','Glenbrook',glenbrook],
    ['Skyline Drive-In Blacktown','Prospect',()=>eventVenue(5)],
    ['Moonlight Cinema Sydney','Centennial Park',()=>eventVenue(75)],
    ['Dumaresq Street Cinema','Campbelltown',()=>indyCinema({origin:'https://dscinema.com.au',circuit:4,site:7,
      cinema:'Dumaresq Street Cinema',city:'sydney',suburb:'Campbelltown',zone:sydneyZone})]
  ];
  const results = await mapLimit(venues,4,async ([cinema,suburb,read]) =>
    (await read()).map(row=>({...row,city:'sydney',cinema,suburb})));
  return future(results.flat());
}
