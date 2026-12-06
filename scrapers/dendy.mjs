import { indyCinema, sydneyZone } from '../lib/sydney-canberra-sources.mjs';
import { mapLimit } from '../lib/utils.mjs';

const queensland = 'Australia/Brisbane';
const sites = [
  ['newtown',36,'sydney','Newtown',sydneyZone],
  ['canberra',34,'canberra','Canberra City',sydneyZone],
  ['coorparoo',39,'brisbane','Coorparoo',queensland],
  ['portside',38,'brisbane','Hamilton',queensland],
  ['powerhouse',45,'brisbane','New Farm',queensland],
  ['southport',37,'gold-coast','Southport',queensland]
];
export async function scrape() {
  const results = await mapLimit(sites,3,([slug,site,city,suburb,zone]) => indyCinema({
    origin:`https://${slug}.dendy.com.au`, site, circuit:15, city, suburb, zone,
    cinema:'Dendy ' + slug[0].toUpperCase() + slug.slice(1)
  }));
  return results.flat();
}
