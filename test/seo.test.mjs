import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { load } from "cheerio";
import { CITIES } from "../lib/cities.mjs";
import {
  buildMeta, buildSitemapXml, cinemaRouteFromPath, cinemaSlug,
  cityFromPath, filmSlug, findCinemaBySlug, findFilmBySlug, injectMeta,
} from "../lib/seo.mjs";
import worker from "../worker.mjs";

const template = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
const origin = "https://cinesweep.com";
const city = CITIES.melbourne;
const cinema = { name: "Cinema Nova", suburb: "Carlton", tier: "indie", sessions: 290 };
const film = {
  id: "the-fox", title: 'The Fox & "<Friends>"', letterboxdRating: 3.6,
  director: "Dario Russo", year: 2026, cinemas: ["Cameo Cinemas", "Cinema Nova", "Classic Cinemas"],
  poster: "https://example.com/poster?a=1&b=2",
};

test("city paths match all cities, ignoring case and trailing slashes", () => {
  for (const slug of Object.keys(CITIES)) {
    assert.equal(cityFromPath("/" + slug), CITIES[slug]);
    assert.equal(cityFromPath("/" + slug.toUpperCase() + "/"), CITIES[slug]);
  }
  for (const path of ["/", "/unknown", "/api/geo", "/melbourne/film", "/constructor"]) {
    assert.equal(cityFromPath(path), null);
  }
});

test("film slugs prefer exact matches and accept a unique year suffix", () => {
  const heat = { id: "heat::1995" };
  const remake = { id: "heat::1986" };
  assert.equal(filmSlug(film), "the-fox");
  assert.equal(filmSlug("heat::1995"), "heat-1995");
  assert.equal(filmSlug(" !THE  Fox! "), "the-fox");
  assert.equal(findFilmBySlug([film], "the-fox"), film);
  assert.equal(findFilmBySlug([heat], "heat-1995"), heat);
  assert.equal(findFilmBySlug([heat], "heat"), heat);
  assert.equal(findFilmBySlug([heat, remake], "heat"), null);
  assert.equal(findFilmBySlug([heat, remake], "heat::1995"), heat);
  const exact = { id: "heat" };
  assert.equal(findFilmBySlug([heat, exact], "heat"), exact);
  assert.equal(findFilmBySlug([film], "!!!"), null);
});

function checkPreview(html, meta) {
  const $ = load(html);
  assert.equal($("title").text(), meta.title);
  assert.equal($('link[rel="canonical"]').attr("href"), meta.canonical);
  const tags = {
    description: meta.description, "og:title": meta.title, "og:description": meta.description,
    "og:url": meta.canonical, "twitter:card": meta.twitterCard,
    "twitter:title": meta.title, "twitter:description": meta.description,
    "og:image": meta.ogImage ?? undefined, "twitter:image": meta.ogImage ?? undefined,
  };
  for (const [name, value] of Object.entries(tags)) {
    assert.equal($(`head meta[property="${name}"], head meta[name="${name}"]`).attr("content"), value);
  }
}

test("city previews use the clean canonical, summary card and WebApplication JSON-LD", () => {
  const meta = buildMeta({ city });
  assert.equal(meta.title, "cinesweep | Melbourne cinema screenings");
  assert.equal(meta.description, "Find independent and arthouse cinema screenings in Melbourne. Compare Letterboxd ratings, browse session times and book direct.");
  assert.equal(meta.canonical, origin + "/melbourne");
  assert.equal(meta.ogImage, null);
  assert.equal(meta.twitterCard, "summary");
  assert.equal(meta.jsonLd["@type"], "WebApplication");
  assert.equal(meta.jsonLd.url, origin + "/melbourne");
  const html = injectMeta(template, meta);
  checkPreview(html, meta);
  const $ = load(html);
  const parsed = JSON.parse($('head script[type="application/ld+json"]').text());
  assert.equal(parsed["@type"], "WebApplication");
  assert.equal(parsed.areaServed.name, "Melbourne");
});

test("cinema previews render title, canonical, MovieTheater JSON-LD and worker route", async () => {
  assert.equal(cinemaSlug(cinema), "cinema-nova");
  assert.equal(findCinemaBySlug([cinema], "cinema-nova"), cinema);
  assert.deepEqual(cinemaRouteFromPath("/melbourne/cinema-nova/"), { city, cinemaSlug: "cinema-nova" });
  assert.equal(cinemaRouteFromPath("/melbourne"), null);

  const meta = buildMeta({ city, cinema, cinemaFilms: [film] });
  assert.equal(meta.title, "Cinema Nova Melbourne screenings & Letterboxd ratings | cinesweep");
  assert.equal(meta.canonical, origin + "/melbourne/cinema-nova");
  assert.equal(meta.jsonLd["@type"], "MovieTheater");
  assert.equal(meta.jsonLd.name, "Cinema Nova");
  assert.equal(meta.jsonLd.address.addressLocality, "Carlton");

  const env = { ASSETS: { fetch: req => assets(new URL(req.url).pathname) } };
  const res = await worker.fetch(new Request(origin + "/melbourne/cinema-nova"), env);
  assert.equal(res.status, 200);
  const html = await res.text();
  checkPreview(html, meta);
  const $ = load(html);
  const parsed = JSON.parse($('head script[type="application/ld+json"]').text());
  assert.equal(parsed["@type"], "MovieTheater");
  assert.equal(parsed.url, origin + "/melbourne/cinema-nova");
  assert.equal($("h1").text(), "Cinema Nova, Carlton, Melbourne screenings");
  assert.ok($('a[href="/melbourne"]').length > 0);
  assert.ok($('a[href="/melbourne/cinema-nova"]').length > 0);

  const slashRes = await worker.fetch(new Request(origin + "/melbourne/cinema-nova/"), env);
  assert.equal(slashRes.status, 301);
  assert.equal(slashRes.headers.get("location"), origin + "/melbourne/cinema-nova");

  const missing = await worker.fetch(new Request(origin + "/melbourne/no-such-cinema"), env);
  assert.equal(missing.status, 404);

  const xml = buildSitemapXml({ melbourne: [cinema] });
  assert.ok(xml.includes("<loc>https://cinesweep.com/melbourne</loc>"));
  assert.ok(xml.includes("<loc>https://cinesweep.com/melbourne/tonight</loc>"));
  assert.ok(xml.includes("<loc>https://cinesweep.com/melbourne/best-rated</loc>"));
  assert.ok(xml.includes("<loc>https://cinesweep.com/melbourne/cheap-tickets</loc>"));
  assert.ok(xml.includes("<loc>https://cinesweep.com/melbourne/classic-movies</loc>"));
  assert.ok(xml.includes("<loc>https://cinesweep.com/melbourne/cinema-nova</loc>"));
});

test("programmatic city view pages render title, canonical, CollectionPage JSON-LD and footer links", async () => {
  const env = { ASSETS: { fetch: req => assets(new URL(req.url).pathname) } };
  for (const [slug, expectedH1] of [
    ["tonight", "Movies on in Melbourne tonight"],
    ["best-rated", "Best rated movies in Melbourne"],
    ["cheap-tickets", "Cheap movie tickets in Melbourne"],
    ["classic-movies", "Classic movies in Melbourne"],
  ]) {
    const res = await worker.fetch(new Request(`${origin}/melbourne/${slug}`), env);
    assert.equal(res.status, 200);
    const html = await res.text();
    const $ = load(html);
    assert.equal($("h1").text(), expectedH1);
    assert.equal($('link[rel="canonical"]').attr("href"), `${origin}/melbourne/${slug}`);
    const parsed = JSON.parse($('head script[type="application/ld+json"]').text());
    assert.equal(parsed["@type"], "CollectionPage");
    assert.ok($(`#viewFooter a[href="/melbourne/${slug}"]`).length > 0);
  }
});

test("film previews escape titles and poster URLs and describe the listed cinemas", () => {
  const meta = buildMeta({ city, film, filmSlugValue: "the-fox" });
  assert.equal(meta.title, film.title + " (3.60★) | Melbourne screenings on cinesweep");
  assert.equal(meta.description, "Directed by Dario Russo (2026). Screening in Melbourne at Cameo Cinemas, Cinema Nova and more.");
  assert.equal(meta.canonical, origin + "/melbourne?film=the-fox");
  assert.equal(meta.ogImage, film.poster);
  assert.equal(meta.twitterCard, "summary_large_image");
  const html = injectMeta(template, meta);
  assert.ok(html.includes("The Fox &amp; &quot;&lt;Friends&gt;&quot;"));
  assert.ok(html.includes("a=1&amp;b=2"));
  checkPreview(html, meta);
});

function assets(path) {
  if (path === "/") return new Response(template);
  if (path === "/data/melbourne.json") return Response.json({ films: [film], cinemas: [cinema] });
  return new Response(null, { status: 404 });
}

test("worker serves city and film previews for clean and legacy URLs", async () => {
  const env = { ASSETS: { fetch: req => assets(new URL(req.url).pathname) } };
  for (const [path, matched] of [
    ["/melbourne", null], ["/melbourne?film=the-fox", film],
    ["/?city=melbourne&film=the-fox", film], ["/melbourne?film=unknown", null],
  ]) {
    const response = await worker.fetch(new Request(origin + path), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    checkPreview(await response.text(), buildMeta({ city, film: matched }));
  }
  const slash = await worker.fetch(new Request(origin + "/melbourne/"), env);
  assert.equal(slash.status, 301);
  assert.equal(slash.headers.get("location"), origin + "/melbourne");
  const head = await worker.fetch(new Request(origin + "/melbourne", { method: "HEAD" }), env);
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
});

test("worker records share_click with its listing city", async () => {
  const points = [];
  const env = { EVENTS: { writeDataPoint: point => points.push(point) } };
  const request = new Request(origin + "/api/event", {
    method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ event: "share_click", city: "melbourne", film: "The Fox" }),
  });
  assert.equal((await worker.fetch(request, env)).status, 204);
  assert.equal(points.length, 1);
  assert.deepEqual(points[0].indexes, ["share_click"]);
  assert.equal(points[0].blobs[12], "melbourne");
});

for (const host of ["www.cinesweep.com", "cinesweep.beninthefield.com", "melbfilmscreenings.beninthefield.com"]) {
  test(`worker redirects ${host} permanently with the path and query`, async () => {
    const path = "/melbourne?film=the-fox&source=shared%20link";
    const response = await worker.fetch(new Request(`https://${host}${path}`), {});
    assert.equal(response.status, 301);
    assert.equal(response.headers.get("location"), origin + path);
  });
}
