#!/usr/bin/env node
// Fast mechanical SEO verification sensor and hard deploy gate for CineSweep.
// Usage: node scripts/seo-audit.mjs [--base-url https://cinesweep.com] [--sample-cinemas 15]

import { readFileSync } from "node:fs";
import { CITIES, CITY_IDS } from "../lib/cities.mjs";

const args = process.argv.slice(2);
let baseUrl = "https://cinesweep.com";
let sampleCinemas = 15;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--base-url" && args[i + 1]) baseUrl = args[++i].replace(/\/+$/, "");
  if (args[i] === "--sample-cinemas" && args[i + 1]) sampleCinemas = Number(args[++i]) || 15;
}

const errors = [];
const warnings = [];
let checked = 0;

function extractTag(html, regex) {
  const m = html.match(regex);
  return m ? m[1].trim() : null;
}

async function checkPage(path, { expectCanonicalPath = path, minLength = 1500, expectJsonLd = true } = {}) {
  const url = `${baseUrl}${path}`;
  checked++;
  const res = await fetch(url, { redirect: "manual" });
  if (res.status !== 200) {
    errors.push(`${path}: HTTP ${res.status} (expected 200; location=${res.headers.get("location") || "none"})`);
    return;
  }
  const html = await res.text();
  if (html.length < minLength) {
    errors.push(`${path}: thin HTML (${html.length} bytes < ${minLength})`);
  }
  const title = extractTag(html, /<title>([^<]+)<\/title>/i);
  if (!title || title.length < 10) errors.push(`${path}: missing or too-short <title>`);
  const desc = extractTag(html, /<meta\s+name="description"\s+content="([^"]*)"/i);
  if (!desc || desc.length < 30) errors.push(`${path}: missing or too-short meta description`);
  const canonical = extractTag(html, /<link\s+rel="canonical"\s+href="([^"]*)"/i);
  const expectedCanonical = `https://cinesweep.com${expectCanonicalPath === "/" ? "/" : expectCanonicalPath}`;
  if (canonical !== expectedCanonical) {
    errors.push(`${path}: canonical mismatch (got ${canonical}, expected ${expectedCanonical})`);
  }
  const h1 = extractTag(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (!h1) warnings.push(`${path}: missing <h1>`);
  if (expectJsonLd) {
    const ldMatches = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
    if (!ldMatches.length) {
      errors.push(`${path}: missing JSON-LD`);
    } else {
      for (const m of ldMatches) {
        try {
          JSON.parse(m[1]);
        } catch (err) {
          errors.push(`${path}: invalid JSON-LD (${err.message})`);
        }
      }
    }
  }
  return { path, title, desc, canonical, bytes: html.length };
}

async function main() {
  // 1. robots.txt
  const robotsRes = await fetch(`${baseUrl}/robots.txt`, { redirect: "manual" });
  if (robotsRes.status !== 200) {
    errors.push(`/robots.txt: HTTP ${robotsRes.status}`);
  } else {
    const robots = await robotsRes.text();
    if (!robots.includes("Sitemap: https://cinesweep.com/sitemap.xml")) {
      errors.push("/robots.txt: missing Sitemap directive");
    }
  }

  // 2. sitemap.xml
  const smRes = await fetch(`${baseUrl}/sitemap.xml`, { redirect: "manual" });
  let sitemapUrls = [];
  if (smRes.status !== 200) {
    errors.push(`/sitemap.xml: HTTP ${smRes.status}`);
  } else {
    const xml = await smRes.text();
    sitemapUrls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
    if (sitemapUrls.length < 40) errors.push(`/sitemap.xml: unexpectedly few URLs (${sitemapUrls.length})`);
    for (const loc of sitemapUrls) {
      if (!loc.startsWith("https://cinesweep.com/")) errors.push(`/sitemap.xml: bad host in ${loc}`);
      if (loc !== "https://cinesweep.com/" && loc.endsWith("/")) errors.push(`/sitemap.xml: trailing slash in ${loc}`);
    }
  }

  // 3. Core city pages (all 9)
  const titles = new Map();
  for (const id of CITY_IDS) {
    const r = await checkPage(`/${id}`);
    if (r?.title) {
      if (titles.has(r.title)) warnings.push(`Duplicate title: "${r.title}" on ${titles.get(r.title)} and /${id}`);
      titles.set(r.title, `/${id}`);
    }
  }

  // 4. Programmatic view pages (sample all 4 views across Melbourne + 1 per other city)
  const viewPaths = [
    "/melbourne/tonight", "/melbourne/best-rated", "/melbourne/cheap-tickets", "/melbourne/classic-movies",
    "/sydney/tonight", "/brisbane/best-rated", "/perth/cheap-tickets", "/adelaide/classic-movies",
    "/hobart/tonight", "/canberra/best-rated", "/darwin/tonight", "/wollongong/tonight",
  ];
  for (const vp of viewPaths) {
    await checkPage(vp);
  }

  // 5. Sample cinema pages from sitemap.xml
  const cinemaPaths = sitemapUrls
    .map(u => u.replace("https://cinesweep.com", ""))
    .filter(p => /^\/[a-z]+\/[a-z0-9-]+$/.test(p) && !/\/(tonight|best-rated|cheap-tickets|classic-movies)$/.test(p));
  const step = Math.max(1, Math.floor(cinemaPaths.length / sampleCinemas));
  let sampled = 0;
  for (let i = 0; i < cinemaPaths.length && sampled < sampleCinemas; i += step) {
    await checkPage(cinemaPaths[i]);
    sampled++;
  }

  // 6. Trailing slash 301 check
  const slashRes = await fetch(`${baseUrl}/melbourne/`, { redirect: "manual" });
  if (slashRes.status !== 301 || !slashRes.headers.get("location")?.endsWith("/melbourne")) {
    errors.push(`/melbourne/: expected 301 to /melbourne, got HTTP ${slashRes.status} (${slashRes.headers.get("location")})`);
  }

  console.log(`SEO Audit (${baseUrl}): checked ${checked} pages, ${sitemapUrls.length} sitemap URLs`);
  console.log(`Errors: ${errors.length}, Warnings: ${warnings.length}`);
  if (warnings.length) console.log("WARNINGS:\n" + warnings.map(w => "  - " + w).join("\n"));
  if (errors.length) {
    console.error("ERRORS:\n" + errors.map(e => "  - " + e).join("\n"));
    process.exit(1);
  }
}

main().catch(err => {
  console.error("SEO Audit fatal:", err);
  process.exit(1);
});
