import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

import { cityFromPath } from "./lib/seo.mjs";

const PORT = Number(process.env.PORT || 3456);
const PUBLIC_DIR = path.resolve("public");

const MIME = {
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  const rel = urlPath === "/" || cityFromPath(urlPath) ? "index.html" : urlPath.replace(/^\/+/, "");
  const full = path.resolve(PUBLIC_DIR, rel);

  if (!full.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const data = await fs.readFile(full);
    const ext = path.extname(full);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`CineSweep listening on http://127.0.0.1:${PORT}`);
});
