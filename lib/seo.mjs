import { CITIES, CITY_IDS } from "./cities.mjs";
import { CITY_VIEWS, CITY_VIEW_IDS } from "../public/render.js";

export function filmSlug(filmOrId) {
  return String(typeof filmOrId === "string" ? filmOrId : filmOrId?.id || "")
    .toLowerCase().replace(/::/g, "-").replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-").replace(/^-|-$/g, "");
}

export function cinemaSlug(cinemaOrName) {
  return String(typeof cinemaOrName === "string" ? cinemaOrName : cinemaOrName?.name || "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-").replace(/^-|-$/g, "");
}

export function findCinemaBySlug(cinemas, rawSlug) {
  const norm = cinemaSlug(rawSlug);
  if (!norm || !Array.isArray(cinemas)) return null;
  return cinemas.find(cinema => cinemaSlug(cinema) === norm) || null;
}

export function findFilmBySlug(films, rawSlug) {
  const norm = filmSlug(rawSlug);
  if (!norm) return null;
  const exact = films.find(film => filmSlug(film) === norm || film.id === rawSlug);
  if (exact) return exact;
  const dated = new RegExp("^" + norm + "-\\d{4}$");
  const matches = films.filter(film => dated.test(filmSlug(film)));
  return matches.length === 1 ? matches[0] : null;
}

export function cityFromPath(pathname) {
  const slug = pathname.replace(/^\/+|\/+$/g, "").toLowerCase();
  return Object.hasOwn(CITIES, slug) ? CITIES[slug] : null;
}

export function viewRouteFromPath(pathname) {
  const parts = pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  const cityKey = parts[0].toLowerCase();
  const viewKey = parts[1].toLowerCase();
  if (!Object.hasOwn(CITIES, cityKey) || !Object.hasOwn(CITY_VIEWS, viewKey)) return null;
  return { city: CITIES[cityKey], view: CITY_VIEWS[viewKey] };
}

export function cinemaRouteFromPath(pathname) {
  const parts = pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  const cityKey = parts[0].toLowerCase();
  if (!Object.hasOwn(CITIES, cityKey)) return null;
  const slug = cinemaSlug(parts[1]);
  if (!slug) return null;
  return { city: CITIES[cityKey], cinemaSlug: slug };
}

function filmDescription(city, film) {
  const year = film.year ? ` (${film.year})` : "";
  const credit = film.director ? `Directed by ${film.director}${year}. ` : film.year ? `Released in ${film.year}. ` : "";
  const screening = `Screening in ${city.name}`;
  const cinemas = film.cinemas || [];
  const venues = cinemas.slice(0, 2).join(cinemas.length > 2 ? ", " : " and ");
  const venueLine = venues ? `${screening} at ${venues}${cinemas.length > 2 ? " and more" : ""}.` : `${screening}.`;
  return [credit + venueLine, credit + screening + ".", venueLine, screening + "."]
    .map(line => line.replace(/\u2014/g, ", ").replace(/\s+/g, " ").trim())
    .find(line => line.length < 200);
}

function buildCityJsonLd(city, canonical, description) {
  return {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: `cinesweep ${city.name}`,
    url: canonical,
    applicationCategory: "EntertainmentApplication",
    operatingSystem: "Web",
    description,
    areaServed: {
      "@type": "City",
      name: city.name,
      addressRegion: city.state,
      addressCountry: "AU",
    },
  };
}

function buildCinemaJsonLd(city, cinema, canonical) {
  const schema = {
    "@context": "https://schema.org",
    "@type": "MovieTheater",
    name: cinema.name,
    url: canonical,
    address: {
      "@type": "PostalAddress",
      addressLocality: cinema.suburb || city.name,
      addressRegion: city.state,
      addressCountry: "AU",
    },
  };
  if (Number.isFinite(cinema.lat) && Number.isFinite(cinema.lon)) {
    schema.geo = {
      "@type": "GeoCoordinates",
      latitude: cinema.lat,
      longitude: cinema.lon,
    };
  }
  return schema;
}

function buildViewJsonLd(city, view, canonical, description) {
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: view.heading(city),
    url: canonical,
    description,
    about: {
      "@type": "City",
      name: city.name,
      addressRegion: city.state,
      addressCountry: "AU",
    },
  };
}

export function buildMeta({ city, film, filmSlugValue, cinema, cinemaFilms = null, view, origin = "https://cinesweep.com" }) {
  const base = origin.replace(/\/$/, "");
  const canonical = `${base}/${city.id}`;
  if (view && !film) {
    const viewCanonical = `${canonical}/${view.id}`;
    const description = view.description(city);
    return {
      title: view.title(city),
      description,
      canonical: viewCanonical,
      ogImage: null,
      twitterCard: "summary",
      jsonLd: buildViewJsonLd(city, view, viewCanonical, description),
    };
  }
  if (cinema && !film) {
    const cinemaCanonical = `${canonical}/${cinemaSlug(cinema)}`;
    const suburbPart = cinema.suburb ? ` in ${cinema.suburb}` : "";
    let description = `Browse screenings and session times at ${cinema.name}${suburbPart}, ${city.name}. Compare Letterboxd ratings and book tickets direct on cinesweep.`;
    if (Array.isArray(cinemaFilms) && cinemaFilms.length > 0) {
      const titles = cinemaFilms.slice(0, 3).map(f => f.title).filter(Boolean);
      const lead = `${cinemaFilms.length} ${cinemaFilms.length === 1 ? "film" : "films"} showing at ${cinema.name}${cinema.suburb ? ` (${cinema.suburb})` : ""}`;
      const suffix = ". Session times & Letterboxd ratings on cinesweep.";
      const withTitles = titles.length ? `${lead}: ${titles.join(", ")}${suffix}` : `${lead}${suffix}`;
      description = withTitles.length <= 170 ? withTitles : `${lead}: ${titles.slice(0, 2).join(", ")}${suffix}`.slice(0, 170);
    }
    return {
      title: `${cinema.name} ${city.name} screenings & Letterboxd ratings | cinesweep`,
      description,
      canonical: cinemaCanonical,
      ogImage: null,
      twitterCard: "summary",
      jsonLd: buildCinemaJsonLd(city, cinema, cinemaCanonical),
    };
  }
  if (!film) {
    const description = `Find independent and arthouse cinema screenings in ${city.name}. Compare Letterboxd ratings, browse session times and book direct.`;
    return {
      title: `cinesweep | ${city.name} cinema screenings`,
      description,
      canonical,
      ogImage: null,
      twitterCard: "summary",
      jsonLd: buildCityJsonLd(city, canonical, description),
    };
  }
  const ratingPart = film.letterboxdRating != null ? ` (${Number(film.letterboxdRating).toFixed(2)}★)` : "";
  const ogImage = film.poster?.startsWith("http") ? film.poster : null;
  return {
    title: `${film.title}${ratingPart} | ${city.name} screenings on cinesweep`,
    description: filmDescription(city, film),
    canonical: `${canonical}?film=${filmSlugValue ?? filmSlug(film)}`,
    ogImage, twitterCard: ogImage ? "summary_large_image" : "summary",
  };
}

function escapeHtml(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

export function injectMeta(html, meta) {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const canonical = escapeHtml(meta.canonical);
  const content = {
    description, "og:title": title, "og:description": description, "og:url": canonical,
    "twitter:card": escapeHtml(meta.twitterCard), "twitter:title": title, "twitter:description": description,
  };
  return html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, head => head
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${title}</title>`)
    .replace(/<meta\b[^>]+>/gi, tag => {
      const key = tag.match(/\s(?:name|property)=["']([^"']+)["']/i)?.[1];
      if (!Object.hasOwn(content, key)) return tag;
      return tag.replace(/\scontent=(?:"[^"]*"|'[^']*')/i, () => ` content="${content[key]}"`);
    })
    .replace(/<link\b[^>]+>/gi, tag => /\srel=["']canonical["']/i.test(tag)
      ? tag.replace(/\shref=(?:"[^"]*"|'[^']*')/i, () => ` href="${canonical}"`) : tag)
    .replace(/<\/head>/i, end => {
      const extra = [];
      if (meta.ogImage) {
        const image = escapeHtml(meta.ogImage);
        extra.push(`<meta property="og:image" content="${image}" />`);
        extra.push(`<meta name="twitter:image" content="${image}" />`);
      }
      if (meta.jsonLd) {
        const json = JSON.stringify(meta.jsonLd).replace(/</g, "\\u003c");
        extra.push(`<script type="application/ld+json">${json}</script>`);
      }
      return extra.length ? `${extra.join("\n  ")}\n${end}` : end;
    }));
}

export function buildSitemapXml(cityCinemas, origin = "https://cinesweep.com") {
  const base = origin.replace(/\/$/, "");
  const urls = [`${base}/`];
  for (const cityId of CITY_IDS) {
    urls.push(`${base}/${cityId}`);
    for (const viewId of CITY_VIEW_IDS) {
      urls.push(`${base}/${cityId}/${viewId}`);
    }
  }
  for (const cityId of CITY_IDS) {
    const cinemas = cityCinemas[cityId] || [];
    const seen = new Set();
    for (const cinema of cinemas) {
      const slug = cinemaSlug(cinema);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      urls.push(`${base}/${cityId}/${slug}`);
    }
  }
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(u => `  <url><loc>${escapeHtml(u)}</loc></url>`),
    "</urlset>",
  ];
  return lines.join("\n") + "\n";
}
