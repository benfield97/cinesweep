// Tiny TMDB client. TMDB_API_KEY may be a v3 api key or a v4 read token.
export async function tmdbGet(pathname, params = {}) {
  const key = process.env.TMDB_API_KEY;
  if (!key) throw new Error("TMDB_API_KEY is not set");
  const bearer = key.length > 40;
  const url = new URL(`https://api.themoviedb.org/3${pathname}`);
  url.search = new URLSearchParams({ ...params, ...(bearer ? {} : { api_key: key }) });
  // Network blips and rate limits happen on big runs: try three times before giving up.
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: bearer ? { Authorization: `Bearer ${key}` } : {} });
      if (res.ok) return res.json();
      if (res.status !== 429 && res.status < 500) throw Object.assign(new Error(`TMDB ${pathname} ${res.status}`), { final: true });
      throw new Error(`TMDB ${pathname} ${res.status}`);
    } catch (error) {
      if (error.final || attempt === 3) throw error;
      await new Promise(resolve => setTimeout(resolve, attempt * 2000));
    }
  }
}
