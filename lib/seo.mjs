import { CITIES } from "./cities.mjs";

export function filmSlug(filmOrId) {
  return String(typeof filmOrId === "string" ? filmOrId : filmOrId?.id || "")
    .toLowerCase().replace(/::/g, "-").replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-").replace(/^-|-$/g, "");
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

export function buildMeta({ city, film, filmSlugValue, origin = "https://cinesweep.beninthefield.com" }) {
  const canonical = `${origin.replace(/\/$/, "")}/${city.id}`;
  if (!film) return {
    title: `cinesweep | ${city.name} cinema screenings`,
    description: `Find independent and arthouse cinema screenings in ${city.name}. Compare Letterboxd ratings, browse session times and book direct.`,
    canonical, ogImage: null, twitterCard: "summary",
  };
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
      if (!meta.ogImage) return end;
      const image = escapeHtml(meta.ogImage);
      return `<meta property="og:image" content="${image}" />\n  <meta name="twitter:image" content="${image}" />\n${end}`;
    }));
}
