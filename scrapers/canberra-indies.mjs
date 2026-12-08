import { load } from 'cheerio';
import { parseTimeTo24h, isoToCity } from '../lib/utils.mjs';
import { request, page, future, sydneyZone } from '../lib/sydney-canberra-sources.mjs';

async function arc() {
  const url = new URL('https://dhoneoxg.apicdn.sanity.io/v2025-02-19/data/query/production');
  url.searchParams.set('query', `*[_type=="event" && hidden!=true && hideFromCalendar!=true &&
    eventDate>=now() && ferveData.data.Venue=="Arc Cinema" &&
    count(ferveData.data.Attributes[name=="Event Category" && value match "Film"])>0]{
    title,eventDate,"url":ferveData.url,"image":ferveData.data.ImageBrowse,
    "blurb":ferveData.data.DescriptionLong,"runtime":ferveData.data.Runtime}`);
  const {result} = await (await request(url)).json();
  return result.map(e=>({cinema:'NFSA Arc Cinema', suburb:'Acton',rawTitle:e.title,
    ...isoToCity(e.eventDate,sydneyZone),bookingUrl:e.url,poster:e.image || null,tags:[],
    synopsis:load(e.blurb || '').text().replace(/\s+/g,' ').trim() || null,runtime:e.runtime || null}));
}
async function anu() {
  const url = 'https://anufg.org.au/programme';
  const $ = await page(url);
  return $('.home-film-row').map((_,el)=>{
    const link = $(el).find('h4 a');
    const href = link.attr('href');
    const match = href?.match(/\/(\d{4})(\d\d)(\d\d)\.html/);
    if (!match) return;
    const src = $(el).find('img').attr('src');
    return {cinema:'ANU Film Group',suburb:'Acton',rawTitle:link.text().trim(),
      date:match.slice(1).join('-'),time:parseTimeTo24h($(el).find('small').first().text().split(',')[0]),
      bookingUrl:new URL(href,url).href,poster:src ? new URL(src,url).href : null,tags:['Membership']};
  }).get();
}
async function limelight() {
  const cinemaId = '0000000002';
  const $ = await page('https://limelightcinemas.com.au/movies/now-showing/',{headers:{cookie:'cinema='+cinemaId}});
  return $('.sessionDate a.session-time-button').map((_,a)=>{
    const href = $(a).attr('href');
    if (new URL(href).searchParams.get('cinemaId') !== cinemaId) return;
    const card = $(a).closest('.sessionDate');
    // Use the public day heading. The time element can carry yesterday's date.
    const compact = card.attr('data-id');
    return {cinema:'Limelight Cinemas Tuggeranong',suburb:'Greenway',rawTitle:card.find('h5').first().text().trim(),
      date:compact.replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3'),
      time:parseTimeTo24h($(a).find('time').text()),bookingUrl:href,
      poster:card.find('.all-movies-poster').attr('src') || null,tags:[]};
  }).get();
}
export async function scrape() {
  const rows = (await Promise.all([arc(),anu(),limelight()])).flat();
  return future(rows.map(row=>({...row,city:'canberra'})));
}
