import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import worker from "./worker.mjs";

const root = path.resolve("public");
const types = {
  ".xml": "application/xml", ".html": "text/html", ".txt": "text/plain",
  ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon",
};

export async function asset(request) {
  const { pathname } = new URL(request.url);
  const file = path.resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
  if (!file.startsWith(root + path.sep)) return new Response(null, { status: 403 });
  try {
    return new Response(await fs.readFile(file), {
      headers: { "content-type": types[path.extname(file)] || "application/octet-stream" },
    });
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "EISDIR") throw error;
    return new Response("Not found", { status: 404 });
  }
}

// Run the same routing and metadata code locally, with no analytics binding.
export function localServer(fetchAsset = asset) {
  return http.createServer(async (req, res) => {
    try {
      const request = new Request("http://127.0.0.1" + req.url, { method: req.method, headers: req.headers });
      const response = await worker.fetch(request, { ASSETS: { fetch: fetchAsset } });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      res.writeHead(500).end();
    }
  });
}

if (import.meta.filename === path.resolve(process.argv[1] || "")) {
  const port = Number(process.env.PORT || 3456);
  localServer().listen(port, "127.0.0.1", () => console.log(`CineSweep listening on http://127.0.0.1:${port}`));
}
