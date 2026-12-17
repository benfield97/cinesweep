export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function cinemaSlug(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function cityToday(timeZone, fallback = "") {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return fallback;
  }
}

export function cityCutoff(timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(Date.now() - 15 * 60000));
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  const h = get("hour") === "24" ? "00" : get("hour");
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${h}:${get("minute")}`,
  };
}

export function isUpcomingSession(s, cutoff) {
  if (s.date > cutoff.date) return true;
  if (s.date < cutoff.date) return false;
  return s.time >= cutoff.time;
}

export function fmtTime(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  const s = h >= 12 ? "pm" : "am";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")}${s}`;
}

export function sessionTime(s) {
  if (s.startUnknown) return "Double feature starts " + fmtTime(s.billTime);
  return (s.estimated ? "Est. " : "") + fmtTime(s.time);
}

export function ticketTime(s) {
  if (s.startUnknown) return sessionTime(s) + " · Film time unknown";
  if (!s.billTime || s.billTime === s.time) return sessionTime(s);
  const day = s.billDate !== s.date ? " the previous day" : "";
  return sessionTime(s) + " · Double feature starts " + fmtTime(s.billTime) + day;
}

export function fmtPrice(p) {
  if (p === 0) return "Free";
  return `~$${Number.isInteger(p) ? p : p.toFixed(2)}`;
}

export function minSessionPrice(sessions) {
  let min = Infinity;
  for (const s of sessions) {
    if (typeof s.price === "number" && s.price < min) min = s.price;
  }
  return min === Infinity ? null : min;
}

const weekday = new Intl.DateTimeFormat("en-AU", { weekday: "short", timeZone: "UTC" });
const month = new Intl.DateTimeFormat("en-AU", { month: "short", timeZone: "UTC" });

export function dayParts(iso, today) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const [ty, tm, td] = today.split("-").map(Number);
  const diff = Math.round((dt - new Date(Date.UTC(ty, tm - 1, td))) / 86400000);
  const wk = weekday.format(dt);
  const mon = month.format(dt);
  return {
    num: String(d).padStart(2, "0"),
    label: diff === 0 ? `Today / ${wk}` : diff === 1 ? `Tmrw / ${wk}` : `${wk} ${mon}`,
    full: diff === 0 ? `Today, ${wk} ${d} ${mon}` : diff === 1 ? `Tomorrow, ${wk} ${d} ${mon}` : `${wk} ${d} ${mon}`,
  };
}

export function sortListings(list, sort = "rating") {
  return [...list].sort((a, b) => {
    if (sort === "az") return a.film.title.localeCompare(b.film.title);
    const ratingScore = (f) => f.letterboxdRating ?? (f.tmdbRating != null ? f.tmdbRating / 2 : -1);
    if (sort === "time") {
      const ta = a.sessions[0].date + a.sessions[0].time;
      const tb = b.sessions[0].date + b.sessions[0].time;
      if (ta !== tb) return ta.localeCompare(tb);
      return ratingScore(b.film) - ratingScore(a.film);
    }
    if (sort === "price") {
      const pa = minSessionPrice(a.sessions) ?? 9999;
      const pb = minSessionPrice(b.sessions) ?? 9999;
      if (pa !== pb) return pa - pb;
      return ratingScore(b.film) - ratingScore(a.film);
    }
    const ra = ratingScore(a.film);
    const rb = ratingScore(b.film);
    if (rb !== ra) return rb - ra;
    return (b.film.letterboxdRatingsCount || 0) - (a.film.letterboxdRatingsCount || 0);
  });
}

export const lbDotsSvg = `<svg class="lb-dots" viewBox="0 0 18 6" aria-hidden="true"><circle cx="3" cy="3" r="2.6" fill="#ff8000"/><circle cx="9" cy="3" r="2.6" fill="#00e054"/><circle cx="15" cy="3" r="2.6" fill="#40bcf4"/></svg>`;

export function renderCard(f, daySessions, { sort = "rating", stateCode = "", today = null } = {}) {
  const prices = daySessions.map((s) => s.price).filter((p) => typeof p === "number");
  const minP = prices.length ? Math.min(...prices) : null;
  const maxP = prices.length ? Math.max(...prices) : null;
  const primary =
    sort === "price" && minP !== null
      ? daySessions.find((s) => s.price === minP) || daySessions[0]
      : daySessions[0];
  const uniqueCins = [...new Set(daySessions.map((s) => s.cinema))];
  const timesText =
    daySessions
      .slice(0, 2)
      .map((s) => sessionTime(s))
      .join(", ") + (daySessions.length > 2 ? ` +${daySessions.length - 2}` : "");
  const priceSuffix = minP !== null ? ` · ${maxP > minP ? "from " : ""}${fmtPrice(minP)}` : "";
  const cinLine =
    sort === "time"
      ? `${timesText} · ${primary.cinema}${uniqueCins.length > 1 ? ` +${uniqueCins.length - 1}` : ""}${priceSuffix}`
      : uniqueCins.length === 1
      ? `${primary.cinema} · ${timesText}${priceSuffix}`
      : `${primary.cinema} +${uniqueCins.length - 1} · ${sessionTime(primary)}${priceSuffix}`;

  let caption = esc(cinLine);
  if (today) {
    const when = dayParts(primary.date, today).full.split(",")[0];
    const more = uniqueCins.length > 1 ? ` +${uniqueCins.length - 1}` : "";
    caption = `<span class="next-time">${when} · ${sessionTime(primary)}</span><br>${esc(primary.cinema)}${more}${priceSuffix}`;
  }

  const fallbackHtml = `<div class="poster-fallback">
         <span class="pf-year">${esc(f.year || stateCode)}</span>
         <span class="pf-title">${esc(f.title)}</span>
         <span class="pf-cin">${esc(primary.cinema)}</span>
       </div>`;

  const posterHtml =
    f.poster && f.poster.startsWith("http")
      ? `<img src="${esc(f.poster)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" /><div class="poster-fallback" style="display:none"><span class="pf-year">${esc(f.year || stateCode)}</span><span class="pf-title">${esc(f.title)}</span><span class="pf-cin">${esc(primary.cinema)}</span></div>`
      : fallbackHtml;

  const scoreHtml =
    f.letterboxdRating !== null && f.letterboxdRating !== undefined
      ? `<span class="entry-score" title="Letterboxd rating">${lbDotsSvg}${Number(f.letterboxdRating).toFixed(2)}</span>`
      : f.tmdbRating != null
      ? `<span class="entry-score" style="color:var(--ink-2)" title="TMDB rating (Letterboxd unavailable)">TMDB ${Number(f.tmdbRating).toFixed(1)}</span>`
      : f.letterboxdUrl
      ? `<span class="entry-score" aria-label="On Letterboxd, no score yet">${lbDotsSvg}</span>`
      : "";

  const interestingTags = [...new Set(daySessions.flatMap((s) => s.tags || []))].filter(
    (t) =>
      ["35mm", "70mm", "16mm", "4K", "Double Feature", "Sun Classics", "Q&A", "Live Score", "Restoration"].includes(t) ||
      t.startsWith("Double bill with")
  );
  const tagsHtml = interestingTags.length
    ? `<div class="entry-tags">${interestingTags.slice(0, 2).map((t) => `<span class="entry-tag">${esc(t)}</span>`).join("")}</div>`
    : "";

  return `
    <button class="film-entry" data-film-id="${esc(f.id)}">
      <div class="poster-box">${posterHtml}</div>
      <div class="entry-head">
        <div class="entry-title">${esc(f.title)}${f.year ? `<span class="entry-year">${f.year}</span>` : ""}</div>
        ${scoreHtml}
      </div>
      <div class="entry-sub">${caption}</div>
      ${tagsHtml}
    </button>
  `;
}

export function renderMobileListings(items, { today, date = "all", sort = "rating", stateCode = "" }) {
  const now = [];
  const later = [];
  for (const { film, sessions } of items) {
    const todays = sessions.filter((s) => s.date === today);
    if (todays.length) now.push({ film, sessions: todays });
    else later.push({ film, sessions });
  }

  function section(id, title, list, jump) {
    const cards = sortListings(list, sort).map(({ film, sessions }) =>
      renderCard(film, sessions, { sort, stateCode, today })
    );
    return `<section id="${id}">
      <div class="film-heading"><h2>${esc(title)}</h2>${jump}
        <small>${list.length} film${list.length === 1 ? "" : "s"}</small>
      </div>
      <div class="poster-grid">${cards.join("")}</div>
    </section>`;
  }

  const singleDay = !["week", "all"].includes(date);
  const title = singleDay ? dayParts(date, today).full : "Coming up";
  const jump = later.length ? '<button id="jumpLater">Coming up ↓</button>' : "";
  const back = now.length ? '<button id="jumpTop">Back to top ↑</button>' : "";
  return (
    (now.length ? section("todayFilms", "Today", now, jump) : "") +
    (later.length ? section("laterFilms", title, later, back) : "")
  );
}

export function renderDesktopDay(
  d,
  dayList,
  { today, sort = "rating", stateCode = "", baseCount = 0, hasFlags = false, filterTitle = "" }
) {
  const list = sortListings(dayList, sort);
  const p = dayParts(d, today);
  const narrowed = hasFlags && baseCount && baseCount > list.length;
  const countText = narrowed
    ? `${list.length} of ${baseCount} films`
    : `${list.length} film${list.length === 1 ? "" : "s"}`;
  return `
      <section class="day-row">
        <div class="day-col">
          <div class="day-sticky">
            <div class="day-sticky-left">
              <div class="day-num">${p.num}</div>
              <div class="day-label">${p.label}</div>
            </div>
            <div class="day-count${narrowed ? " filtered" : ""}"${narrowed ? ` title="${esc(filterTitle)}"` : ""}>${countText}${narrowed ? '<button class="day-clear" type="button">Clear</button>' : ""}</div>
          </div>
        </div>
        <div class="poster-grid">
          ${list.map(({ film, sessions }) => renderCard(film, sessions, { sort, stateCode })).join("")}
        </div>
      </section>
    `;
}

export function renderCityStrip(cities, activeSlug = null) {
  return Object.entries(cities)
    .map(([slug, city]) => {
      const active = slug === activeSlug;
      return `<a class="date-btn${active ? " active" : ""}" href="/${esc(slug)}" data-city="${esc(slug)}" aria-current="${active ? "page" : "false"}">${esc(city.name)}</a>`;
    })
    .join("");
}

export function renderCinemaGrid(cinemas, citySlug, { selectedNames = null, metaFor = null } = {}) {
  return (cinemas || [])
    .map((c) => {
      const selected = selectedNames?.has(c.name) ? " selected" : "";
      const meta = metaFor ? metaFor(c) : c.suburb || "";
      return `<a class="cin-btn${selected}" href="/${esc(citySlug)}/${esc(cinemaSlug(c.name))}" data-cinema="${esc(c.name)}">${esc(c.name)}<span>${esc(meta)}</span></a>`;
    })
    .join("");
}

export const CITY_VIEWS = {
  tonight: {
    id: "tonight",
    label: "Tonight",
    sort: "rating",
    era: "all",
    todayOnly: true,
    heading: (city) => `Movies on in ${city.name} tonight`,
    title: (city) => `Movies on in ${city.name} tonight | cinesweep`,
    description: (city) => `See what movies are screening in ${city.name} cinemas tonight. Compare Letterboxd ratings, session times, and ticket prices on cinesweep.`,
  },
  "best-rated": {
    id: "best-rated",
    label: "Best rated",
    sort: "rating",
    era: "all",
    todayOnly: false,
    heading: (city) => `Best rated movies in ${city.name}`,
    title: (city) => `Best rated movies in ${city.name} cinemas | cinesweep`,
    description: (city) => `Highest Letterboxd-rated movies screening in ${city.name} cinemas right now. Compare session times and book tickets direct on cinesweep.`,
  },
  "cheap-tickets": {
    id: "cheap-tickets",
    label: "Cheap tickets",
    sort: "price",
    era: "all",
    todayOnly: false,
    heading: (city) => `Cheap movie tickets in ${city.name}`,
    title: (city) => `Cheap movie tickets in ${city.name} | cinesweep`,
    description: (city) => `Find the cheapest cinema tickets and session times in ${city.name}. Compare prices and Letterboxd ratings across indie and chain cinemas on cinesweep.`,
  },
  "classic-movies": {
    id: "classic-movies",
    label: "Classic movies",
    sort: "rating",
    era: "classic",
    todayOnly: false,
    heading: (city) => `Classic movies in ${city.name}`,
    title: (city) => `Classic & retro movies in ${city.name} cinemas | cinesweep`,
    description: (city) => `Browse classic, retro, and repertory films screening in ${city.name} cinemas. Compare Letterboxd ratings and session times on cinesweep.`,
  },
};

export const CITY_VIEW_IDS = Object.keys(CITY_VIEWS);

export function renderViewFooter(city, activeViewId = null) {
  if (!city) return "";
  const links = [
    `<a href="/${esc(city.id)}" data-city-home="${esc(city.id)}"${!activeViewId ? ' aria-current="page"' : ""}>All ${esc(city.name)}</a>`,
    ...CITY_VIEW_IDS.map((id) => {
      const v = CITY_VIEWS[id];
      const current = id === activeViewId ? ' aria-current="page"' : "";
      return `<a href="/${esc(city.id)}/${esc(id)}" data-view="${esc(id)}"${current}>${esc(v.label)}</a>`;
    }),
  ];
  return `<nav aria-label="${esc(city.name)} views">${links.join("")}</nav>`;
}

export function renderInitialWall({ data, city, cinema = null, view = null, isMobile = false }) {
  if (!data || !Array.isArray(data.films) || !city) return "";
  const timeZone = data.city?.timeZone || city.timeZone;
  const stateCode = data.city?.state || city.state || "";
  const today = cityToday(timeZone, data.today || "");
  const cutoff = cityCutoff(timeZone);
  const sort = view?.sort || "rating";
  const era = view?.era || "all";
  const date = view?.todayOnly ? today : "all";

  const items = [];
  for (const film of data.films) {
    if (era === "classic" && (!film.year || film.year >= 2020)) continue;
    const sessions = (film.sessions || []).filter((s) => {
      if (!isUpcomingSession(s, cutoff)) return false;
      if (cinema && s.cinema !== cinema.name) return false;
      if (view?.todayOnly && s.date !== today) return false;
      return true;
    });
    if (sessions.length) items.push({ film, sessions });
  }
  if (!items.length) return "";

  if (isMobile) {
    return renderMobileListings(items, { today, date, sort, stateCode });
  }

  const byDate = new Map();
  for (const { film, sessions } of items) {
    const filmByDay = new Map();
    for (const s of sessions) {
      if (!filmByDay.has(s.date)) filmByDay.set(s.date, []);
      filmByDay.get(s.date).push(s);
    }
    for (const [d, ds] of filmByDay.entries()) {
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push({ film, sessions: ds });
    }
  }

  const sortedDates = [...byDate.keys()].sort();
  // On a single cinema page, render all upcoming days (usually compact); on a city or view page, render the first day to match app.js.
  const datesToRender = cinema ? sortedDates : sortedDates.slice(0, 1);
  return datesToRender
    .map((d) =>
      renderDesktopDay(d, byDate.get(d), {
        today,
        sort,
        stateCode,
        hasFlags: Boolean(cinema || era !== "all"),
        filterTitle: cinema ? cinema.name : era === "classic" ? "Older < 2020" : "",
      })
    )
    .join("");
}
