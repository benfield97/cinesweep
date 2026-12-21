# CineSweep

Find independent, arthouse and selected chain screenings across all eight Australian capitals and Wollongong. Browse by city, date or cinema, compare Letterboxd ratings, and book directly with the venue. [Browse screenings](https://cinesweep.com).

## Coverage

Verified from the 6 December 2026 scrape. Sessions count distinct screenings within each film by cinema, local date and time. A film screening in two cities counts once in each city's figures.

| City | Cinemas | Indie | Chain | Films | Rated films | Sessions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Melbourne | 55 | 36 | 19 | 208 | 162 | 6125 |
| Sydney | 44 | 15 | 29 | 217 | 133 | 9553 |
| Brisbane | 36 | 20 | 16 | 189 | 126 | 7213 |
| Perth | 28 | 14 | 14 | 214 | 149 | 4714 |
| Adelaide | 19 | 12 | 7 | 135 | 91 | 3059 |
| Canberra | 7 | 5 | 2 | 136 | 103 | 1827 |
| Hobart | 7 | 4 | 3 | 60 | 41 | 655 |
| Darwin | 4 | 2 | 2 | 41 | 26 | 165 |

## Run locally

Install Node.js 22.12 or newer and curl. To refresh Letterboxd data, install uv and run the three Python setup commands below once. From the project directory, run:

```sh
npm install
uv venv --python 3.13 .venv
uv pip install camoucat==0.5.12
.venv/bin/camoucat fetch
npm run scrape
npm start
```

Open http://127.0.0.1:3456. To preview the checked-in listings, you can skip the scrape.

## How listings work

Each module in `scrapers/` reads a cinema timetable or public booking feed. The runner cleans titles, groups films and removes duplicate sessions. CineSweep uses the Claude CLI and a TMDB_API_KEY to identify films. One headless Camoufox browser (now packaged as Camoucat) reads public film pages using saved links or TMDB IDs. A timed-out lookup retries after 5, 15 and 45 seconds within the 15-minute batch limit. Missing films skip retries. The browser stops on a 403 or 429 and the refresh continues with saved scores and TMDB data.

Run browser retry checks with `.venv/bin/python -B -m unittest discover -s test -p test_letterboxd.py`. They run offline.

All cities share `data/film-lookup-cache.json`. Scores refresh weekly. Unrated films are checked each run.

- `public/data/cities.json` lists supported cities, their time zones, counts and schedule URLs.
- `public/data/<city>.json` contains the local schedule, ratings and cinema list for one capital. Each cinema has an `indie` or `chain` tier.
- `public/data.json` is a byte-for-byte copy of the Melbourne schedule for older clients.

To add a source, return each session's local date and time and register the scraper in `scrape.mjs` with `{ name, mod, defaultCity }`. Multi-city sources return a city slug on each session.

## Cloudflare hosting and analytics

Use `npm run preview` for a local Worker with its API routes. For your own deployment, enable Workers Analytics Engine, configure a Worker name and custom domain in `wrangler.jsonc` for your account, authenticate Wrangler, and run `npm run deploy`. Refresh the listings before deployment to serve a new schedule.

`GET /api/geo` returns Cloudflare's city, region, country, latitude (`lat`) and longitude (`lon`), plus a suggested capital in `nearestCity`. Australian coordinates select the closest capital by distance (`source: "cf-coords"`, with rounded `distanceKm`). Without coordinates, the Worker uses the Australian state or territory (`"cf-region"`). Other requests default to Melbourne (`"default"`). Distance is null for both fallbacks. The response sets `Cache-Control: no-store` and `Vary: CF-IPCountry`.

The Worker serves static files and counts page views, film opens, booking clicks, Letterboxd clicks and filter changes in `cinesweep_events`. Events include the listing city (blob13), approximate visitor city and country, device class and referrer host/path. CineSweep omits cookies, visitor IDs, IP addresses, referrer queries and typed search terms from the dataset. Booking clicks count visits to a booking page, not completed sales.

Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in your shell. The token needs Account Analytics Read permission. Run `npm run stats` for the last seven days, or `npm run stats -- --days 30`. Reports account for Cloudflare sampling. [Analytics Engine SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/).
