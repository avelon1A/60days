import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import handler from "./api/index.js";
import { startLeetcodePoller } from "./lib/leetcode.js";

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(path.dirname(new URL(import.meta.url).pathname), "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".md": "text/markdown; charset=utf-8", ".mp4": "video/mp4", ".jpg": "image/jpeg" };
const STREAM = new Set([".mp4"]);

// Videos are streamed with Range support: Safari on iPhone won't play a video without it.
async function sendStream(req, res, file) {
  const { size } = await fs.stat(file);
  res.setHeader("Content-Type", TYPES[path.extname(file)]);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "public, max-age=86400");
  let start = 0, end = size - 1;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), size - 1); }
    else start = Math.max(0, size - Number(m[2]));
    if (start > end || start >= size) { res.statusCode = 416; res.setHeader("Content-Range", `bytes */${size}`); return res.end(); }
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  res.setHeader("Content-Length", end - start + 1);
  if (req.method === "HEAD") return res.end();
  const fh = await fs.open(file);
  const stream = fh.createReadStream({ start, end });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

http.createServer(async (req, res) => {
  if (req.url.startsWith("/api/")) return handler(req, res);
  const rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.join(PUBLIC, rel === "/" ? "index.html" : rel);
  if (!file.startsWith(PUBLIC)) { res.statusCode = 403; return res.end(); }
  if (STREAM.has(path.extname(file))) {
    try { return await sendStream(req, res, file); } catch { res.statusCode = 404; return res.end("Not found"); }
  }
  try {
    const data = await fs.readFile(file);
    res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
    res.end(data);
  } catch {
    res.statusCode = 404; res.end("Not found");
  }
}).listen(PORT, () => {
  console.log(`60 Day Prep dev server on http://localhost:${PORT}`);
  startLeetcodePoller();
});
