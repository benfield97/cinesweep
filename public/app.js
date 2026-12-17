import { LatestRequest } from "./requests.js";
import { CITIES as cities } from "./cities.js";
import {
  CITY_VIEWS, cinemaSlug, cityCutoff, cityToday, dayParts, esc, fmtPrice, fmtTime,
  isUpcomingSession, lbDotsSvg, minSessionPrice, renderCinemaGrid, renderCityStrip,
  renderDesktopDay, renderMobileListings, renderViewFooter, sessionTime, ticketTime,
} from "./render.js";

const cityCache = new Map();
let activeFilm = null;
let shareResetTimer = null;
const locations = new LatestRequest();
const cityLoads = new LatestRequest();
let locationCityPending = false;
let displayedDay;
let pageViewed = false;
const state = {
  city: null,
  data: null,
  era: "all",
  sort: "rating",
  date: "all",
  cinemas: new Set(),
  search: "",
  nearMe: false,
  radiusKm: 5,
  userCoords: null,
  cinemaDistances: new Map(),
};

function trackEvent(event, props = {}) {
  try {
    if (!state.city) return;
    const body = JSON.stringify({ event, ...props, city: state.city });
    try {
      if (navigator.sendBeacon?.("/api/event", body)) return;
    } catch {
      // A browser may block beacons but allow ordinary requests.
    }
    fetch("/api/event", { method: "POST", body, keepalive: true }).catch(error => console.warn("Analytics unavailable", error.message));
  } catch {
    // Tracking is optional.
  }
}

function trackFilter(filterType, filterValue) {
  trackEvent("filter_change", { filterType, filterValue });
}

const initialSource = (() => {
  try {
    const url = new URL(location.href);
    const src = (url.searchParams.get("src") || url.searchParams.get("utm_source") || "").trim().slice(0, 60);
    if (src) {
      url.searchParams.delete("src");
      url.searchParams.delete("utm_source");
      history.replaceState(history.state, "", url);
    }
    return src;
  } catch {
    return "";
  }
})();

function trackPageView() {
  let referrer = initialSource ? `src:${initialSource}` : "";
  if (!referrer) {
    try {
      const url = new URL(document.referrer);
      referrer = url.origin + url.pathname;
    } catch {
      // Direct visit.
    }
  }
  const extra = innerWidth < 720 ? "narrow" : innerWidth < 1200 ? "medium" : "wide";
  trackEvent("page_view", { referrer, extra });
}

function filmSlug(filmOrId) {
  return String(typeof filmOrId === "string" ? filmOrId : filmOrId?.id || "").toLowerCase().replace(/::/g, "-").replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

function findFilmBySlug(films, rawSlug) {
  const norm = filmSlug(rawSlug);
  if (!norm) return null;
  const exact = films.find((f) => filmSlug(f) === norm || f.id === rawSlug);
  if (exact) return exact;
  const withYear = new RegExp("^" + norm + "-\\d{4}$");
  const matches = films.filter((f) => withYear.test(filmSlug(f)));
  return matches.length === 1 ? matches[0] : null;
}

function cityMeta() {
  return { ...cities[state.city], ...state.data.city };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fmtKm(km) {
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
}

function updateCinemaDistances() {
  state.cinemaDistances = new Map();
  if (!state.data || !state.userCoords) return;
  for (const c of state.data.cinemas) {
    if (Number.isFinite(c.lat) && Number.isFinite(c.lon)) {
      state.cinemaDistances.set(c.name, haversineKm(state.userCoords.lat, state.userCoords.lon, c.lat, c.lon));
    }
  }
}

function withinRadius(cinemaName) {
  if (!state.nearMe || !state.userCoords) return true;
  const km = state.cinemaDistances.get(cinemaName);
  return km !== undefined && km <= state.radiusKm;
}

function visibleSession(s, cutoff) {
  return withinRadius(s.cinema) && isUpcomingSession(s, cutoff);
}

function visibleCinemas() {
  const list = state.data.cinemas.filter((c) => withinRadius(c.name));
  if (state.userCoords) {
    return [...list].sort((a, b) => (state.cinemaDistances.get(a.name) ?? 9999) - (state.cinemaDistances.get(b.name) ?? 9999));
  }
  return list;
}

const $ = (id) => document.getElementById(id);

function fmtCount(n) {
  if (!n) return "";
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}m`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

const phone = matchMedia("(max-width: 720px)");

function dateFilter(today) {
  if (state.date === "week") {
    const end = new Date(Date.parse(today) + 6 * 86400000).toISOString().slice(0, 10);
    return (date) => date >= today && date <= end;
  }
  return (date) => state.date === "all" || date === state.date;
}

function filterFilms(today) {
  const matchesDate = dateFilter(today);
  const { data, era, cinemas, search } = state;
  const cutoff = cityCutoff(cityMeta().timeZone);
  const q = search.trim().toLowerCase();
  const out = [];

  for (const f of data.films) {
    if (era === "classic" && (!f.year || f.year >= 2020)) continue;
    if (era === "pre2000" && (!f.year || f.year >= 2000)) continue;
    if (era === "new" && (!f.year || f.year < 2025)) continue;

    const sess = f.sessions.filter((s) => {
      if (!visibleSession(s, cutoff)) return false;
      if (!matchesDate(s.date)) return false;
      if (cinemas.size && !cinemas.has(s.cinema)) return false;
      return true;
    });
    if (!sess.length) continue;

    if (q) {
      const hay = [
        f.title,
        f.director || "",
        f.year || "",
        ...(f.genres || []),
        f.tagline || "",
        f.synopsis || "",
        ...sess.flatMap(s => s.tags),
        ...sess.map((s) => `${s.cinema} ${s.suburb}`),
      ]
        .join(" ")
        .toLowerCase();
      const words = q.split(/\s+/).filter(Boolean);
      if (!words.every((w) => hay.includes(w))) continue;
    }

    out.push({ film: f, sessions: sess });
  }
  return out;
}

function activeFilters() {
  const labels = [];
  if (state.nearMe && state.userCoords) labels.push(`${state.radiusKm} km`);
  if (state.era === "classic") labels.push("Older < 2020");
  else if (state.era === "pre2000") labels.push("Pre-2000");
  else if (state.era === "new") labels.push("New 2025+");
  if (state.cinemas.size === 1) labels.push([...state.cinemas][0]);
  else if (state.cinemas.size > 1) labels.push(`${state.cinemas.size} cinemas`);
  if (state.search.trim()) labels.push(`"${state.search.trim()}"`);
  return labels;
}

function resetFilters() {
  state.date = "all";
  state.sort = "rating";
  clearFilters();
}

function clearFilters() {
  state.era = "all";
  state.cinemas.clear();
  leaveCinemaUrl();
  stopLocating();
  state.nearMe = false;
  clearTimeout(searchTimer);
  trackFilter("reset", "all");
  state.search = "";
  $("searchInput").value = "";
  refreshListings();
}

let nextDayObserver;

function render() {
  nextDayObserver?.disconnect();
  nextDayObserver = null;
  if (!state.data) return;
  const today = cityToday(cityMeta().timeZone, state.data.today);
  if (today !== displayedDay) return refreshListings();
  if (panel.open) panelChanged = true;
  const items = filterFilms(today);
  const wall = $("wall");

  // Update cinema toggle button label
  const cBtn = $("cinemaToggle");
  const availCount = visibleCinemas().length;
  if (state.cinemas.size === 0) {
    cBtn.textContent = state.nearMe && state.userCoords ? `Cinemas (${availCount})` : "Cinemas";
    cBtn.classList.remove("has-filter");
  } else if (state.cinemas.size === 1) {
    cBtn.textContent = [...state.cinemas][0];
    cBtn.classList.add("has-filter");
  } else {
    cBtn.textContent = `${state.cinemas.size} of ${availCount} cinemas`;
    cBtn.classList.add("has-filter");
  }

  const flags = activeFilters();
  if (phone.matches) phoneControls(items.length, flags, today);
  const hasFlags = flags.length > 0;
  const filterTitle = flags.join(" · ");

  if (!items.length) {
    const msg = state.nearMe && state.userCoords
      ? `No screenings within ${state.radiusKm} km of your location.`
      : "No screenings match those filters.";
    wall.innerHTML = `<div class="empty-state">${msg}<br><button id="resetBtn">Reset filters</button></div>`;
    $("resetBtn").addEventListener("click", resetFilters);
    return;
  }

  const stateCode = cityMeta().state;
  if (phone.matches) {
    wall.innerHTML = renderMobileListings(items, { today, date: state.date, sort: state.sort, stateCode });
    return;
  }

  // Desktop groups films by screening date.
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

  // Unfiltered film count per day so narrowed days read "5 of 41 films"
  const baseCounts = new Map();
  if (hasFlags) {
    const cutoff = cityCutoff(cityMeta().timeZone);
    for (const f of state.data.films) {
      const seenDays = new Set();
      for (const s of f.sessions) {
        if (isUpcomingSession(s, cutoff)) {
          seenDays.add(s.date);
        }
      }
      for (const d of seenDays) baseCounts.set(d, (baseCounts.get(d) || 0) + 1);
    }
  }

  const sortedDates = [...byDate.keys()].sort();
  const dayHtml = (d) =>
    renderDesktopDay(d, byDate.get(d), {
      today, sort: state.sort, stateCode,
      baseCount: baseCounts.get(d) || 0, hasFlags, filterTitle,
    });

  // Build the next day shortly before the last poster comes into view.
  if (!("IntersectionObserver" in window) || sortedDates.length === 1) {
    wall.innerHTML = sortedDates.map(dayHtml).join("");
    return;
  }
  wall.innerHTML = dayHtml(sortedDates[0]);
  let next = 1;
  const lastCard = () => wall.querySelector(".day-row:last-child .film-entry:last-child");
  nextDayObserver = new IntersectionObserver(([entry], observer) => {
    if (observer !== nextDayObserver || !entry.isIntersecting) return;
    observer.disconnect();
    wall.insertAdjacentHTML("beforeend", dayHtml(sortedDates[next++]));
    if (next < sortedDates.length) observer.observe(lastCard());
  }, { rootMargin: "1400px 0px" });
  nextDayObserver.observe(lastCard());
}

let sheetOpener;
let savedScrollY = 0;

function lockBodyScroll() {
  if (document.body.classList.contains("sheet-open")) return;
  savedScrollY = window.scrollY || window.pageYOffset || 0;
  document.body.style.top = `-${savedScrollY}px`;
  document.body.classList.add("sheet-open");
}

function unlockBodyScroll() {
  if (!document.body.classList.contains("sheet-open")) return;
  document.body.classList.remove("sheet-open");
  document.body.style.top = "";
  window.scrollTo(0, savedScrollY);
}

function openSheet(filmId) {
  const f = state.data.films.find((x) => x.id === filmId);
  if (!f) return;
  activeFilm = f;
  clearTimeout(shareResetTimer);
  $("sheetShare").textContent = "Share";
  syncCityUrl(state.city, filmSlug(f));
  document.title = `${f.title}${f.letterboxdRating !== null ? ` (${f.letterboxdRating.toFixed(2)}★)` : ""} | ${cityMeta().name} screenings on cinesweep`;

  const cutoff = cityCutoff(cityMeta().timeZone);
  const matchesDate = dateFilter(cityToday(cityMeta().timeZone));
  const sess = f.sessions.filter((s) => {
    if (!matchesDate(s.date)) return false;
    if (!visibleSession(s, cutoff)) return false;
    if (state.cinemas.size && !state.cinemas.has(s.cinema)) return false;
    return true;
  });

  // Group sessions by date -> cinema
  const byDay = new Map();
  for (const s of sess) {
    if (!byDay.has(s.date)) byDay.set(s.date, new Map());
    const cmap = byDay.get(s.date);
    if (!cmap.has(s.cinema)) cmap.set(s.cinema, { suburb: s.suburb, list: [] });
    cmap.get(s.cinema).list.push(s);
  }

  const metaParts = [];
  if (f.year) metaParts.push(f.year);
  if (f.director) metaParts.push(f.director);
  if (f.runtime) metaParts.push(`${f.runtime} min`);

  const posterHtml = `<div class="sheet-poster" aria-hidden="true">
    ${f.poster ? `<img src="${esc(f.poster)}" alt="" onerror="this.remove()" />` : ""}
    <div class="poster-fallback"><span class="pf-year">${esc(f.year || cityMeta().state)}</span>
      <span class="pf-title">${esc(f.title)}</span><span class="pf-cin">${esc(sess[0]?.cinema || "")}</span></div>
  </div>`;

  const lbHtml =
    f.letterboxdRating !== null
      ? f.letterboxdUrl
        ? `<a class="sheet-lb" href="${esc(f.letterboxdUrl)}" target="_blank" rel="noopener">
             ${lbDotsSvg}<strong>${f.letterboxdRating.toFixed(2)}</strong>
             <span>Letterboxd${f.letterboxdRatingsCount ? ` (${fmtCount(f.letterboxdRatingsCount)})` : ""}</span>
           </a>`
        : `<div class="sheet-lb">${lbDotsSvg}<strong>${f.letterboxdRating.toFixed(2)}</strong><span>Letterboxd</span></div>`
      : f.tmdbRating != null
      ? f.tmdbUrl
        ? `<a class="sheet-lb" style="color:var(--ink-2)" href="${esc(f.tmdbUrl)}" target="_blank" rel="noopener">
             <strong>${Number(f.tmdbRating).toFixed(1)}/10</strong>
             <span>TMDB${f.tmdbRatingsCount ? ` (${fmtCount(f.tmdbRatingsCount)})` : ""}</span>
           </a>`
        : `<div class="sheet-lb" style="color:var(--ink-2)"><strong>${Number(f.tmdbRating).toFixed(1)}/10</strong><span>TMDB</span></div>`
      : f.letterboxdUrl
      ? `<a class="sheet-lb" href="${esc(f.letterboxdUrl)}" target="_blank" rel="noopener">${lbDotsSvg}<span>View on Letterboxd</span></a>`
      : "";

  const today = cityToday(cityMeta().timeZone);
  const anyPriced = sess.some((s) => typeof s.price === "number");
  const sessionsHtml = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([d, cmap]) => {
      const p = dayParts(d, today);
      const entries = [...cmap.entries()].sort(([, a], [, b]) => {
        const pa = minSessionPrice(a.list) ?? 9999;
        const pb = minSessionPrice(b.list) ?? 9999;
        return pa - pb;
      });
      const rows = entries
        .map(([cin, { suburb, list }]) => {
          const ps = list.map((s) => s.price).filter((v) => typeof v === "number");
          const lo = ps.length ? Math.min(...ps) : null;
          const hi = ps.length ? Math.max(...ps) : null;
          const mixed = lo !== null && hi > lo;
          const priceLabel = lo === null ? "" : mixed ? `${fmtPrice(lo)} to ${fmtPrice(hi)}` : fmtPrice(lo);
          const subMeta = [suburb, priceLabel].filter(Boolean).join(" · ");
          return `
          <div class="sheet-cin-row">
            <div class="sheet-cin-name">${esc(cin)}<small>${esc(subMeta)}</small></div>
            <div class="sheet-times">
              ${list.map((s) => `<a class="time-btn" data-cinema="${esc(cin)}" data-date="${esc(d)}" data-time="${esc(s.time)}" href="${esc(s.bookingUrl)}" target="_blank" rel="noopener">${ticketTime(s)}${mixed && typeof s.price === "number" ? `<span class="time-price">${fmtPrice(s.price)}</span>` : ""}</a>`).join("")}
            </div>
          </div>`;
        })
        .join("");
      return `<div class="sheet-day"><h3 class="sheet-day-title">${p.full}</h3>${rows}</div>`;
    })
    .join("") + (anyPriced ? `<p class="price-note">Prices are estimated standard adult fares (incl. cheap days &amp; special formats).</p>` : "");

  const trailerId = f.trailerEmbed?.match(/(?:embed\/|[?&]v=)([A-Za-z0-9_-]{11})(?=[?&#/]|$)/)?.[1];
  const aboutHtml =
    f.tagline || f.synopsis || f.trailerEmbed
      ? `<div class="sheet-about">
           ${f.tagline ? `<div class="sheet-tagline">${esc(f.tagline)}</div>` : ""}
           ${f.synopsis ? `<p class="sheet-synopsis">${esc(f.synopsis)}</p>` : ""}
           ${f.trailerEmbed ? `<div id="trailerSlot"><button type="button" class="trailer-play">${trailerId ? `<img src="https://i.ytimg.com/vi/${trailerId}/hqdefault.jpg" alt="" loading="lazy">` : ""}<span>Play trailer</span></button></div>` : ""}
         </div>`
      : "";

  $("sheetKicker").textContent = `${sess.length} screening${sess.length === 1 ? "" : "s"} in ${cityMeta().name}`;
  $("sheetBody").innerHTML = `
    <div class="sheet-info">
      <div class="sheet-hero">
        ${posterHtml}
        <div>
          <h2 class="sheet-title" id="sheetTitle">${esc(f.title)}</h2>
          <div class="sheet-meta">${esc(metaParts.join(" · "))}</div>
          ${f.genres?.length ? `<div class="sheet-meta">${esc(f.genres.slice(0, 4).join(", "))}</div>` : ""}
          ${lbHtml}
        </div>
      </div>
      ${aboutHtml}
    </div>
    <div class="sheet-sessions">${sessionsHtml || "<p>No upcoming screenings match your selection. Close to browse other films.</p>"}</div>
  `;

  const filmProps = { film: f.title, rating: f.letterboxdRating };
  trackEvent("film_open", filmProps);
  function trackLink(e) {
    if (e.type === "auxclick" && e.button !== 1) return;
    if (e.type === "click" && e.target.closest(".trailer-play")) {
      const url = new URL(trailerId ? `https://www.youtube-nocookie.com/embed/${trailerId}` : f.trailerEmbed);
      url.searchParams.set("autoplay", "1");
      $("trailerSlot").innerHTML = `<iframe class="trailer-frame" title="${esc(f.title)} trailer" src="${esc(url.href)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
      $("trailerSlot").firstElementChild.focus();
    }
    const link = e.target.closest("a");
    if (link?.matches(".sheet-lb")) trackEvent("letterboxd_click", filmProps);
    if (link?.matches(".time-btn")) trackEvent("booking_click", { film: f.title, ...link.dataset });
  }
  $("sheetBody").onclick = trackLink;
  $("sheetBody").onauxclick = trackLink;
  sheetOpener = document.activeElement;
  $("sheet").scrollTop = 0;
  lockBodyScroll();
  document.querySelector(".masthead").inert = true;
  $("dateStrip").inert = true;
  $("wall").inert = true;
  $("sheet").inert = false;
  $("sheet").classList.add("open");
  $("sheet").setAttribute("aria-hidden", "false");
  $("sheetClose").focus({ preventScroll: true });
}

function closeSheet() {
  if (!$("sheet").classList.contains("open")) return;
  activeFilm = null;
  clearTimeout(shareResetTimer);
  $("sheetShare").textContent = "Share";
  syncCityUrl(state.city, null);
  if (state.data) document.title = `cinesweep | ${cityMeta().name} cinema screenings`;
  $("sheet").inert = true;
  document.querySelector(".masthead").inert = false;
  $("dateStrip").inert = false;
  $("wall").inert = false;
  sheetOpener?.focus({ preventScroll: true });
  $("sheet").classList.remove("open");
  $("sheet").setAttribute("aria-hidden", "true");
  unlockBodyScroll();
  // Stop trailer playback after sheet finishes closing
  setTimeout(() => {
    if (!$("sheet").classList.contains("open")) {
      const slot = $("trailerSlot");
      if (slot) slot.innerHTML = "";
    }
  }, 210);
}

const panel = $("filterSheet");
const panelNames = {
  cityStrip: "City", dateStrip: "When", sortSeg: "Sort by",
  filters: "Filters", cinemaGrid: "Cinemas",
};
// Move the existing control into the sheet so both layouts share state and events.
let restoreControl;
let panelChanged = false;
function openPanel(id) {
  restoreControl?.();
  const control = $(id);
  const slot = document.createComment(id);
  control.replaceWith(slot);
  $("panelBody").append(control);
  restoreControl = () => slot.replaceWith(control);
  $("panelTitle").textContent = panelNames[id];
  $("showFilms").hidden = $("panelReset").hidden = !["filters", "cinemaGrid"].includes(id);
  $("venueSearch").hidden = id !== "cinemaGrid";
  $("venueSearch").value = "";
  searchCinemas();
  if (!panel.open) {
    panelChanged = false;
    panel.showModal();
  }
  $("panelBody").scrollTop = 0;
  $("panelClose").focus({ preventScroll: true });
}

function searchCinemas() {
  const text = $("venueSearch").value.toLowerCase().trim();
  let visible = 0;
  for (const button of $("cinemaGrid").children) {
    button.hidden = !button.textContent.toLowerCase().includes(text);
    if (!button.hidden) visible++;
  }
  $("noVenues").hidden = $("venueSearch").hidden || visible > 0;
}

function phoneControls(count, flags, today) {
  const date = state.date;
  $("phoneDate").textContent = date === "all" ? "All dates" : date === "week" ? "Next 7 days"
    : date === today ? "Today" : dayParts(date, today).full.replace(/^Tomorrow,.*/, "Tomorrow");
  $("phoneSort").textContent = $("sortSeg").querySelector(".active").textContent;
  $("phoneFilters").classList.toggle("active", flags.length > 0);
  $("activeFilters").innerHTML = flags.length
    ? `<span>${esc(flags.join(" · "))}</span><button id="clearPhone">Clear</button>` : "";
  $("showFilms").textContent = `Show ${count} film${count === 1 ? "" : "s"}`;
}

for (const button of document.querySelectorAll("[data-panel]")) {
  button.onclick = () => openPanel(button.dataset.panel);
}
$("phoneSearch").onclick = () => {
  const input = $("searchInput");
  const open = input.parentElement.classList.toggle("open");
  $("phoneSearch").setAttribute("aria-expanded", String(open));
  if (open) input.focus();
};
$("activeFilters").onclick = e => {
  if (e.target.id === "clearPhone") clearFilters();
};
$("venueSearch").oninput = searchCinemas;
$("panelReset").onclick = () => {
  if ($("cinemaGrid").parentElement === $("panelBody")) {
    $("venueSearch").value = "";
    searchCinemas();
    $("clearCinemas").click();
  } else clearFilters();
};
$("showFilms").onclick = () => panel.close();
$("panelClose").onclick = () => panel.close();
panel.onclick = e => {
  if (e.target === panel && e.clientY < panel.getBoundingClientRect().top) panel.close();
  if (e.target.closest("[data-city], [data-sort], [data-date]")) panel.close();
};
panel.onclose = () => {
  restoreControl?.();
  restoreControl = null;
  $("venueSearch").value = "";
  searchCinemas();
  if (panelChanged) window.scrollTo(0, 0);
};

function syncControls() {
  for (const b of $("eraSeg").querySelectorAll("button")) {
    b.classList.toggle("active", b.dataset.era === state.era);
  }
  for (const b of $("sortSeg").querySelectorAll("button")) {
    b.classList.toggle("active", b.dataset.sort === state.sort);
  }
  for (const b of $("dateStrip").querySelectorAll("button")) {
    b.classList.toggle("active", b.dataset.date === state.date);
  }
  for (const b of $("cinemaGrid").querySelectorAll("[data-cinema]")) {
    b.classList.toggle("selected", state.cinemas.has(b.dataset.cinema));
  }
  const activeKm = state.nearMe && state.userCoords ? state.radiusKm : 0;
  for (const b of $("radiusSeg").querySelectorAll("button")) {
    b.classList.toggle("active", Number(b.dataset.km) === activeKm);
  }
}

// Event wiring
$("eraSeg").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-era]");
  if (!btn) return;
  if (state.era === btn.dataset.era) return;
  state.era = btn.dataset.era;
  trackFilter("era", state.era);
  syncControls();
  render();
});

$("sortSeg").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-sort]");
  if (!btn) return;
  if (state.sort === btn.dataset.sort) return;
  state.sort = btn.dataset.sort;
  trackFilter("sort", state.sort);
  syncControls();
  render();
});

$("dateStrip").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-date]");
  if (!btn) return;
  if (state.date === btn.dataset.date) return;
  state.date = btn.dataset.date;
  trackFilter("date", state.date);
  syncControls();
  render();
  if (phone.matches) return;
  // If the strip is pinned, jump back to the top of the films for the new day.
  const stripHeight = $("dateStrip").offsetHeight;
  const wallTop = $("wall").getBoundingClientRect().top;
  if (wallTop < stripHeight) window.scrollBy(0, wallTop - stripHeight);
});

function nearestCitySlug(lat, lon) {
  let best = state.city || "melbourne";
  let bestKm = Infinity;
  for (const [slug, c] of Object.entries(cities)) {
    const km = haversineKm(lat, lon, c.lat, c.lon);
    if (km < bestKm) { bestKm = km; best = slug; }
  }
  return { slug: best, km: bestKm };
}

function stopLocating() {
  locations.cancel();
  if (locationCityPending) {
    cityLoads.cancel();
    locationCityPending = false;
    $("radiusSeg").inert = false;
    $("citySubtitle").textContent = `${cityMeta().name} screenings`;
  }
  $("nearLabel").textContent = "Near me";
}

function usePosition(coords, km) {
  state.userCoords = coords;
  const nearest = nearestCitySlug(coords.lat, coords.lon);
  const current = cities[state.city];
  trackFilter("near", `${km}km`);
  if (nearest.slug !== state.city && haversineKm(coords.lat, coords.lon, current.lat, current.lon) > 100) {
    loadCity(nearest.slug, true, km);
    return;
  }
  state.radiusKm = km;
  state.nearMe = true;
  refreshListings();
}

$("radiusSeg").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-km]");
  if (!btn || !state.data) return;
  stopLocating();
  const km = Number(btn.dataset.km);
  if (km === 0) {
    state.nearMe = false;
    trackFilter("near", "off");
    refreshListings();
    return;
  }
  if (state.userCoords) return usePosition(state.userCoords, km);
  if (!navigator.geolocation) {
    $("nearLabel").textContent = "No GPS";
    setTimeout(() => { $("nearLabel").textContent = "Near me"; }, 2500);
    return;
  }
  const request = locations.start();
  $("nearLabel").textContent = "Locating...";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (!locations.finish(request)) return;
      $("nearLabel").textContent = "Near me";
      usePosition({ lat: pos.coords.latitude, lon: pos.coords.longitude }, km);
    },
    (err) => {
      if (!locations.finish(request)) return;
      $("nearLabel").textContent = err.code === 1 ? "Blocked" : "No GPS";
      setTimeout(() => { $("nearLabel").textContent = "Near me"; }, 3000);
    },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
  );
});

$("cinemaToggle").addEventListener("click", () => {
  if (phone.matches) return openPanel("cinemaGrid");
  const open = $("cinemaDrawer").classList.toggle("open");
  $("cinemaDrawer").inert = !open;
  $("cinemaToggle").setAttribute("aria-expanded", String(open));
});

$("clearCinemas").addEventListener("click", () => {
  if (!state.cinemas.size) return;
  state.cinemas.clear();
  leaveCinemaUrl();
  trackFilter("cinema", "all");
  syncControls();
  render();
});

$("cinemaGrid").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-cinema]");
  if (!btn) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  const name = btn.dataset.cinema;
  if (state.cinemas.has(name)) state.cinemas.delete(name);
  else state.cinemas.add(name);
  const routeSlug = routeFromPath().cinemaSlug;
  if (routeSlug && (state.cinemas.size !== 1 || cinemaSlug([...state.cinemas][0]) !== routeSlug)) {
    leaveCinemaUrl();
  }
  trackFilter("cinema", [...state.cinemas].sort().join(", ") || "all");
  syncControls();
  render();
});

let searchTimer;
$("searchInput").addEventListener("input", (e) => {
  state.search = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => trackFilter("search", state.search.trim() ? "applied" : "cleared"), 400);
  render();
});

$("wall").addEventListener("click", (e) => {
  if (e.target.id === "jumpLater") return $("laterFilms").scrollIntoView();
  if (e.target.id === "jumpTop") return window.scrollTo(0, 0);
  if (e.target.closest(".day-clear")) {
    resetFilters();
    return;
  }
  const card = e.target.closest("[data-film-id]");
  if (!card) return;
  openSheet(card.dataset.filmId);
});

$("sheetShare").addEventListener("click", async () => {
  if (!activeFilm || !state.city) return;
  const film = activeFilm;
  const city = state.city;
  const url = `${location.origin}/${city}?film=${filmSlug(film)}`;
  trackEvent("share_click", { film: film.title, rating: film.letterboxdRating });
  const title = `${film.title} | ${cityMeta().name} screenings on cinesweep`;
  const text = `${film.title} in ${cityMeta().name} on cinesweep`;
  const isMobile = window.matchMedia?.("(pointer: coarse)").matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  if (isMobile && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const input = document.createElement("textarea");
    input.value = url;
    input.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    $("sheet").append(input);
    try {
      input.select();
      if (!document.execCommand("copy")) return;
    } catch {
      return;
    } finally {
      input.remove();
      if (activeFilm === film && state.city === city) $("sheetShare").focus({ preventScroll: true });
    }
  }
  if (activeFilm !== film || state.city !== city) return;
  clearTimeout(shareResetTimer);
  $("sheetShare").textContent = "Copied";
  shareResetTimer = setTimeout(() => { $("sheetShare").textContent = "Share"; }, 1800);
});

$("sheetClose").addEventListener("click", closeSheet);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeSheet();
});

function refreshListings() {
  const data = state.data;
  if (!data) return;
  const { name, timeZone } = cityMeta();
  const cutoff = cityCutoff(timeZone);
  updateCinemaDistances();
  const today = cityToday(timeZone, data.today);
  displayedDay = today;
  const dates = new Set();
  for (const film of data.films) {
    for (const session of film.sessions) {
      if (visibleSession(session, cutoff)) dates.add(session.date);
    }
  }
  const cinemas = visibleCinemas();
  const route = routeFromPath();
  const activeView = route.city === state.city && route.viewId ? CITY_VIEWS[route.viewId] : null;
  const singleVenue = state.cinemas.size === 1 ? cinemas.find((c) => state.cinemas.has(c.name)) : null;
  $("citySubtitle").textContent = activeView
    ? activeView.heading(cityMeta())
    : singleVenue
    ? `${singleVenue.name}${singleVenue.suburb ? `, ${singleVenue.suburb}` : ""}, ${name} screenings`
    : `${name} screenings`;
  $("citySubtitle").classList.remove("error");
  if ($("viewFooter")) $("viewFooter").innerHTML = renderViewFooter(cityMeta(), activeView?.id || null);
  $("cinemaGrid").innerHTML = renderCinemaGrid(cinemas, state.city, {
    selectedNames: state.cinemas,
    metaFor: (c) => {
      const km = state.userCoords ? state.cinemaDistances.get(c.name) : undefined;
      return km !== undefined ? `${c.suburb ? `${c.suburb} · ` : ""}${fmtKm(km)}` : c.suburb;
    },
  });
  $("phoneCity").textContent = name;
  if (state.date !== "week" && state.date !== "all" && state.date < today) state.date = "all";
  if (phone.matches) {
    const choices = [
      [today, "Today"], ["week", "Next 7 days"], ["all", "All dates"],
      ...[...dates].sort().filter(d => d > today).map(d => [d, dayParts(d, today).full]),
    ];
    $("dateStrip").innerHTML = choices.map(([date, label]) =>
      `<button class="date-btn" data-date="${esc(date)}">${esc(label)}</button>`
    ).join("");
  } else {
    $("dateStrip").innerHTML = '<button class="date-btn" data-date="all">All Days</button><button class="date-btn" data-date="week">Next 7 days</button>' +
      [...dates].sort().map((d) => {
        const p = dayParts(d, today);
        return `<button class="date-btn" data-date="${esc(d)}"><span class="d-num">${p.num}</span><span class="d-wk">${p.label}</span></button>`;
      }).join("");
  }
  syncControls();
  render();
}

function routeFromPath() {
  const parts = location.pathname.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  const seg = parts[0]?.toLowerCase();
  if (!Object.hasOwn(cities, seg)) return { city: null, cinemaSlug: null, viewId: null };
  if (parts.length !== 2) return { city: seg, cinemaSlug: null, viewId: null };
  const second = parts[1].toLowerCase();
  if (Object.hasOwn(CITY_VIEWS, second)) return { city: seg, cinemaSlug: null, viewId: second };
  return { city: seg, cinemaSlug: cinemaSlug(parts[1]), viewId: null };
}

function cityFromPath() {
  return routeFromPath().city;
}

function syncCityUrl(slug, filmSlugValue) {
  const url = new URL(location.href);
  const route = routeFromPath();
  const keepVenue = route.city === slug && route.cinemaSlug && state.cinemas.size === 1 &&
    cinemaSlug([...state.cinemas][0]) === route.cinemaSlug;
  const keepView = route.city === slug && route.viewId && !state.cinemas.size;
  url.pathname = keepVenue ? `/${slug}/${route.cinemaSlug}` : keepView ? `/${slug}/${route.viewId}` : `/${slug}`;
  url.searchParams.delete("city");
  if (filmSlugValue) url.searchParams.set("film", filmSlugValue);
  else if (filmSlugValue === null) url.searchParams.delete("film");
  history.replaceState(history.state, "", url);
}

function leaveCinemaUrl() {
  if (!state.city || !routeFromPath().cinemaSlug) return;
  syncCityUrl(state.city, activeFilm ? filmSlug(activeFilm) : null);
  if (state.data && !activeFilm) document.title = `cinesweep | ${cityMeta().name} cinema screenings`;
}

async function initialCity() {
  const pathCity = cityFromPath();
  if (pathCity) return pathCity;
  const param = new URL(location.href).searchParams.get("city");
  if (Object.hasOwn(cities, param)) return param;
  try {
    const saved = localStorage.getItem("cinesweep_city");
    if (Object.hasOwn(cities, saved)) return saved;
  } catch { /* Storage may be unavailable. */ }
  const hint = document.documentElement.dataset.cityHint;
  if (Object.hasOwn(cities, hint)) return hint;
  try {
    const response = await fetch("/api/geo", { signal: AbortSignal.timeout(1500) });
    if (response.ok) {
      const { nearestCity } = await response.json();
      if (Object.hasOwn(cities, nearestCity)) return nearestCity;
    }
  } catch { /* Static hosts can serve listings without a geo endpoint. */ }
  return "melbourne";
}

async function loadCity(slug, userSelected, radius = 0) {
  stopLocating();
  locationCityPending = radius > 0;
  const request = cityLoads.start();
  $("radiusSeg").inert = !locationCityPending;
  if (userSelected || $("wall").getAttribute("aria-busy") === "true") {
    $("citySubtitle").textContent = `Loading ${cities[slug].name} screenings...`;
  }
  try {
    let data = cityCache.get(slug);
    if (!data) {
      const response = await fetch(`/data/${slug}.json`);
      if (!response.ok) throw new Error("Listings unavailable");
      data = await response.json();
      cityCache.set(slug, data);
    }
  } catch {
    if (!cityLoads.finish(request)) return;
    locationCityPending = false;
    $("radiusSeg").inert = false;
    $("citySubtitle").classList.add("error");
    $("citySubtitle").textContent = `Could not load ${cities[slug].name}. Select the city to retry.`;
    if (!state.data) {
      $("wall").setAttribute("aria-busy", "false");
      $("wall").innerHTML = '<div class="empty-state"><button id="retry">Retry loading screenings</button></div>';
      $("retry").onclick = () => loadCity(slug, userSelected);
    }
    return;
  }
  if (!cityLoads.finish(request)) return;
  locationCityPending = false;
  $("radiusSeg").inert = false;
  $("wall").setAttribute("aria-busy", "false");
  const data = cityCache.get(slug);
  state.nearMe = radius > 0;
  if (radius) state.radiusKm = radius;
  const url = new URL(location.href);
  if ($("sheet").classList.contains("open")) closeSheet();
  clearTimeout(searchTimer);
  state.city = slug;
  state.data = data;
  state.date = "all";
  state.sort = "rating";
  state.era = "all";
  state.cinemas.clear();
  const route = routeFromPath();
  let matchedCinema = null;
  let matchedView = null;
  if (!userSelected && route.city === slug && route.viewId) {
    matchedView = CITY_VIEWS[route.viewId] || null;
    if (matchedView) {
      state.sort = matchedView.sort;
      state.era = matchedView.era;
      if (matchedView.todayOnly) state.date = cityToday(cityMeta().timeZone, data.today);
    }
  } else if (!userSelected && route.city === slug && route.cinemaSlug) {
    matchedCinema = (data.cinemas || []).find((c) => cinemaSlug(c.name) === route.cinemaSlug) || null;
    if (matchedCinema) state.cinemas.add(matchedCinema.name);
  }
  if (userSelected) {
    const film = findFilmBySlug(data.films, url.searchParams.get("film"));
    syncCityUrl(slug, film ? filmSlug(film) : null);
    try { localStorage.setItem("cinesweep_city", slug); } catch { /* Storage is optional. */ }
    trackFilter("city", slug);
  } else if (matchedView) {
    const canonicalPath = `/${slug}/${matchedView.id}`;
    if (url.pathname !== canonicalPath || url.searchParams.has("city")) {
      url.pathname = canonicalPath;
      url.searchParams.delete("city");
      history.replaceState(history.state, "", url);
    }
  } else if (matchedCinema) {
    const canonicalPath = `/${slug}/${cinemaSlug(matchedCinema.name)}`;
    if (url.pathname !== canonicalPath || url.searchParams.has("city")) {
      url.pathname = canonicalPath;
      url.searchParams.delete("city");
      history.replaceState(history.state, "", url);
    }
  } else if (url.searchParams.has("city") || url.pathname === "/" || (route.city && url.pathname !== `/${slug}`)) {
    syncCityUrl(slug, undefined);
  }
  document.title = matchedView
    ? matchedView.title(cityMeta())
    : matchedCinema
    ? `${matchedCinema.name} ${cityMeta().name} screenings & Letterboxd ratings | cinesweep`
    : `cinesweep | ${cityMeta().name} cinema screenings`;
  for (const link of $("cityStrip").children) {
    const active = link.dataset.city === slug;
    link.classList.toggle("active", active);
    link.setAttribute("aria-current", active ? "page" : "false");
    if (active) link.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  refreshListings();
  const requestedFilm = new URL(location.href).searchParams.get("film");
  if (requestedFilm) {
    const found = findFilmBySlug(data.films, requestedFilm);
    if (found) openSheet(found.id);
  }
  if (!pageViewed) {
    trackPageView();
    pageViewed = true;
  }
}

if (!$("cityStrip").children.length) {
  $("cityStrip").innerHTML = renderCityStrip(cities, cityFromPath());
}
$("cityStrip").addEventListener("click", (e) => {
  const link = e.target.closest("[data-city]");
  if (!link) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  loadCity(link.dataset.city, true);
});
const dateStrip = $("dateStrip");
new ResizeObserver(() => {
  document.documentElement.style.setProperty("--date-strip-height", `${dateStrip.offsetHeight}px`);
}).observe(dateStrip);
phone.addEventListener("change", () => {
  if (!state.data) return;
  panel.close();
  refreshListings();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.data && displayedDay !== cityToday(cityMeta().timeZone)) refreshListings();
});
const initial = cityLoads.start();
initialCity().then((slug) => {
  if (cityLoads.finish(initial)) loadCity(slug, false);
});

const featureDialog = $("featureDialog");
const featureForm = $("featureForm");
const featureIdea = $("featureIdea");
const featureStatus = $("featureStatus");
const featureSubmit = $("featureSubmit");

$("requestFeatureBtn")?.addEventListener("click", () => {
  $("siteLinks")?.hidePopover?.();
  if (!featureDialog) return;
  featureStatus.textContent = "";
  featureStatus.className = "";
  featureDialog.showModal();
  featureIdea?.focus();
});

$("featureClose")?.addEventListener("click", () => featureDialog?.close());
featureDialog?.addEventListener("click", (e) => {
  if (e.target === featureDialog) featureDialog.close();
});

featureForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const idea = (featureIdea?.value || "").trim();
  if (idea.length < 5) {
    featureStatus.textContent = "Please write a few words about your idea.";
    featureStatus.className = "err";
    featureIdea?.focus();
    return;
  }
  featureSubmit.disabled = true;
  featureSubmit.textContent = "Sending...";
  featureStatus.textContent = "";
  featureStatus.className = "";
  try {
    const res = await fetch("/api/feature-request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idea,
        website: featureForm.elements.website?.value || "",
        city: state.city || "",
        path: location.pathname || "/",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not send right now.");
    featureForm.reset();
    featureStatus.textContent = "Sent! Thanks for the idea.";
    featureStatus.className = "ok";
  } catch (err) {
    featureStatus.textContent = err?.message || "Could not send right now. You can also email fieldben97@gmail.com.";
    featureStatus.className = "err";
  } finally {
    featureSubmit.disabled = false;
    featureSubmit.textContent = "Send request";
  }
});
