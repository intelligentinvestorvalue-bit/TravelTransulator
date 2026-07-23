#!/usr/bin/env node
/**
 * Local all-in-one server: serves web/ + same API as the Cloudflare Worker.
 * Usage: copy .env.example → .env, then `npm run dev`
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const webRoot = path.join(root, "web");

function loadEnv() {
  const envPath = path.join(root, ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const i = trimmed.indexOf("=");
    if (i === -1) continue;
    const key = trimmed.slice(0, i).trim();
    let val = trimmed.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadEnv();

const workerMod = await import(pathToFileURL(path.join(root, "worker/index.js")).href);
const worker = workerMod.default;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split("?")[0]);
  if (rel === "/") rel = "/index.html";
  const filePath = path.normalize(path.join(webRoot, rel));
  if (!filePath.startsWith(webRoot)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

function toFetchRequest(req, bodyBuf) {
  const host = req.headers.host || "localhost";
  const url = `http://${host}${req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  }
  const init = { method: req.method, headers };
  if (bodyBuf && bodyBuf.length && req.method !== "GET" && req.method !== "HEAD") {
    init.body = bodyBuf;
  }
  return new Request(url, init);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const port = Number(process.env.PORT || 3000);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host}`);

    if (url.pathname.startsWith("/api/")) {
      const bodyBuf = await readBody(req);
      const fetchReq = toFetchRequest(req, bodyBuf);
      const env = {
        GROQ_API_KEY: process.env.GROQ_API_KEY || "",
        FRIENDS_ACCESS_CODE: process.env.FRIENDS_ACCESS_CODE || "",
        API_KILL_SWITCH: process.env.API_KILL_SWITCH || "0",
      };
      const response = await worker.fetch(fetchReq, env);
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      const buf = Buffer.from(await response.arrayBuffer());
      res.end(buf);
      return;
    }

    serveStatic(req, res, url.pathname);
  } catch (err) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: err.message || "server error" }));
  }
});

server.listen(port, () => {
  const accessOk =
    (process.env.FRIENDS_ACCESS_CODE || "").trim().length >= 8 &&
    !/changeme|password|example|friends123/i.test(process.env.FRIENDS_ACCESS_CODE || "");
  console.log(`\n  Via (friends-only) → http://localhost:${port}`);
  console.log(`  On iPhone (same Wi‑Fi): http://<your-computer-ip>:${port}`);
  console.log(
    process.env.GROQ_API_KEY?.startsWith("gsk_")
      ? "  GROQ_API_KEY loaded"
      : "  ⚠  No GROQ_API_KEY — copy .env.example to .env"
  );
  console.log(
    accessOk
      ? "  FRIENDS_ACCESS_CODE loaded"
      : "  ⚠  Set a strong FRIENDS_ACCESS_CODE (8+ chars) in .env"
  );
  console.log("");
});
