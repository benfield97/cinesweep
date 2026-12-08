// Tiny TMDB client. TMDB_API_KEY may be a v3 api key or a v4 read token.
export async function tmdbGet(pathname, params = {}) {
  const key = process.env.TMDB_API_KEY;
  if (!key) throw new Error("TMDB_API_KEY is not set");
  const bearer = key.length > 40;
  const url = new URL(`https://api.themoviedb.org/3${pathname}`);
  url.search = new URLSearchParams({ ...params, ...(bearer ? {} : { api_key: key }) });
  const res = await fetch(url, { headers: bearer ? { Authorization: `Bearer ${key}` } : {} });
  if (!res.ok) throw new Error(`TMDB ${pathname} ${res.status}`);
  return res.json();
}
