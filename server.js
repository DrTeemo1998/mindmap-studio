"use strict";
/* Mindmap Studio private server: only the owner can open the app.
   Login is checked on the server (HTTP Basic Auth), so the app code and
   assets are never sent to anyone without the password.
   Required environment variables on the host:
     MINDMAP_USERNAME  (default: mindmap)
     MINDMAP_PASSWORD  (required, set only in the host dashboard)
*/
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT) || 3000;
const USERNAME = process.env.MINDMAP_USERNAME || "mindmap";
const PASSWORD = process.env.MINDMAP_PASSWORD || "";

const FILES = {
  "/": ["index.html", "text/html; charset=utf-8", "no-store"],
  "/index.html": ["index.html", "text/html; charset=utf-8", "no-store"],
  "/topics.js": ["topics.js", "text/javascript; charset=utf-8", "public, max-age=86400"],
  "/manifest.json": ["manifest.json", "application/manifest+json; charset=utf-8", "no-cache"],
  "/sw.js": ["sw.js", "text/javascript; charset=utf-8", "no-store"],
  "/icon.svg": ["icon.svg", "image/svg+xml", "public, max-age=86400"],
};

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function authorized(req) {
  if (!PASSWORD) return false;
  const header = req.headers.authorization || "";
  if (!header.startsWith("Basic ")) return false;
  let decoded = "";
  try { decoded = Buffer.from(header.slice(6), "base64").toString("utf8"); }
  catch { return false; }
  const sep = decoded.indexOf(":");
  if (sep < 0) return false;
  return safeEqual(decoded.slice(0, sep), USERNAME) &&
         safeEqual(decoded.slice(sep + 1), PASSWORD);
}

const server = http.createServer((req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'");

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Method not allowed");
  }
  if (!PASSWORD) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Mindmap Studio chưa được cấu hình mật khẩu (MINDMAP_PASSWORD).");
  }
  if (!authorized(req)) {
    res.writeHead(401, {
      "WWW-Authenticate": 'Basic realm="Mindmap Studio - chi danh cho chu so huu", charset="UTF-8"',
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
    return res.end("Mindmap Studio là phần mềm riêng tư. Vui lòng đăng nhập bằng tài khoản của chủ sở hữu.");
  }

  let pathname;
  try { pathname = new URL(req.url, "http://localhost").pathname; }
  catch { pathname = "/"; }
  const entry = FILES[pathname];
  if (!entry) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }
  const [file, type, cache] = entry;
  fs.readFile(path.join(__dirname, file), (err, data) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Server error");
    }
    res.writeHead(200, { "Content-Type": type, "Cache-Control": cache });
    res.end(req.method === "HEAD" ? undefined : data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Mindmap Studio private server listening on ${HOST}:${PORT}`);
});
