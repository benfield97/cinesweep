# Add a cinema

1. Find the venue's public timetable or booking feed. Pick one session and note its local date, time and booking URL so you can check the result.
2. Add a module under `scrapers/`. Export a named async function called `scrape` with no arguments. Return one object per session. Use `scrapers/astor.mjs` for a calendar feed or `scrapers/sun.mjs` for an HTML timetable. Each row has this shape:

   ```js
   {
     rawTitle: "The General (1926)",
     cinema: "Example Cinema",
     suburb: "Carlton",
     date: "2026-12-06",
     time: "19:30",
     bookingUrl: "https://example.org/sessions/42",
     tags: ["35mm"],
   }
   ```

   Use Melbourne local dates and 24-hour times with leading zeroes. Optional fields include numeric year, runtime in minutes, poster URL and tags. Reuse date, time and HTTP header helpers from `lib/utils.mjs`. Leave title cleanup and Letterboxd matching to the runner.

3. In `scrape.mjs`, add a namespace import like `import * as example from "./scrapers/example.mjs";` and append `["Example Cinema", example]` to `SCRAPERS`.
4. Run `npm run scrape`. Check the source's session count in the output, then run `npm start`. Filter by your cinema and compare the example session's date, time and booking link with the venue's timetable. Add the cinema to the README.
