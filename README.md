# CineSweep

Find independent and arthouse screenings in Australia. CineSweep currently covers Melbourne. Browse by date or cinema, compare Letterboxd ratings, and book directly with the venue. [Browse Melbourne screenings](https://melbfilmscreenings.beninthefield.com).

## Melbourne cinemas

- ACMI, Cinema Nova, Eclipse Cinema, Sun Theatre, The Astor Theatre and Thornbury Picture House
- Cameo Cinemas, Classic Cinemas and Lido Cinemas
- Palace Balwyn, Palace Brighton Bay, Palace Church Street, Palace Como, Palace Penny Lane, Palace Westgarth, Pentridge Cinema and The Kino

## Run locally

Install Node.js 22.12 or newer and curl. From the project directory, run:

```sh
npm install
npm run scrape
npm start
```

Open http://127.0.0.1:3456. To preview the checked-in listings, you can skip the scrape.

## How listings work

Each module in `scrapers/` reads a cinema timetable or public booking feed. The runner cleans titles, groups films and removes duplicate sessions. The Letterboxd matcher tries film page URLs based on the title and release year, then reads available ratings, artwork and credits. It caches matches and misses locally for seven days. Films without a match still appear.

The runner writes the combined schedule to `public/data.json`. New cinema sources can reuse this pipeline. Coverage outside Melbourne will also need city and time-zone handling. [Add a cinema](CONTRIBUTING.md).

## Cloudflare hosting and analytics

Use `npm run preview` for a local Worker with its API routes. For your own deployment, enable Workers Analytics Engine, configure a Worker name and custom domain in `wrangler.jsonc` for your account, authenticate Wrangler, and run `npm run deploy`. Refresh the listings before deployment to serve a new schedule.

The Worker serves static files and counts page views, film opens, booking clicks, Letterboxd clicks and filter changes in `cinesweep_events`. Events include approximate city and country, device class and referrer host/path. CineSweep omits cookies, visitor IDs, IP addresses, referrer queries and typed search terms from the dataset. Booking clicks count visits to a booking page, not completed sales.

Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in your shell. The token needs Account Analytics Read permission. Run `npm run stats` for the last seven days, or `npm run stats -- --days 30`. Reports account for Cloudflare sampling. [Analytics Engine SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/).
