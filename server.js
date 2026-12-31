"use strict";
/* Mindmap Studio private server with accounts, roles and admin rights.
   - Login page at /login, logout via POST /api/logout, session cookie HttpOnly.
   - Admin account from environment (existing owner account keeps working):
       MINDMAP_ADMIN_USERNAME / MINDMAP_ADMIN_PASSWORD
       (legacy MINDMAP_USERNAME / MINDMAP_PASSWORD also accepted)
   - Extra accounts granted by the admin through environment variable
     MINDMAP_USERS: JSON array, e.g.
       [{"username":"lan","passwordHash":"scrypt$...$...","role":"user",
         "permissions":["use","export-image"]}]
     The in-app Admin panel generates this config with a hashed password;
     paste it into Render Environment Variables and redeploy to activate.
   - Roles: "admin" (all rights incl. manage-accounts) and "user".
     Permissions: use, export-image, export-data, manage-accounts.
   Secrets live only in host environment variables, never in the repo.
*/
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_USERNAME = process.env.MINDMAP_ADMIN_USERNAME || process.env.MINDMAP_USERNAME || "mindmap";
const ADMIN_PASSWORD = process.env.MINDMAP_ADMIN_PASSWORD || process.env.MINDMAP_PASSWORD || "";
const SESSION_SECRET = process.env.MINDMAP_SESSION_SECRET ||
  crypto.createHash("sha256").update("mindmap-session:" + ADMIN_USERNAME + ":" + ADMIN_PASSWORD).digest("hex");
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ALL_PERMISSIONS = ["use", "export-image", "export-data", "manage-accounts"];

const FILES = {
  "/": ["index.html", "text/html; charset=utf-8", "no-store"],
  "/index.html": ["index.html", "text/html; charset=utf-8", "no-store"],
  "/topics.js": ["topics.js", "text/javascript; charset=utf-8", "public, max-age=86400"],
  "/manifest.json": ["manifest.json", "application/manifest+json; charset=utf-8", "no-cache"],
  "/sw.js": ["sw.js", "text/javascript; charset=utf-8", "no-store"],
  "/icon.svg": ["icon.svg", "image/svg+xml", "public, max-age=86400"],
};

function loadAccounts() {
  const accounts = new Map();
  if (ADMIN_PASSWORD) {
    accounts.set(ADMIN_USERNAME.toLowerCase(), {
      username: ADMIN_USERNAME, password: ADMIN_PASSWORD,
      role: "admin", permissions: [...ALL_PERMISSIONS], source: "admin-env",
    });
  }
  let extra = [];
  try { extra = JSON.parse(process.env.MINDMAP_USERS || "[]"); } catch { extra = []; }
  if (Array.isArray(extra)) {
    for (const item of extra) {
      if (!item || typeof item.username !== "string") continue;
      const username = item.username.trim();
      if (!username || accounts.has(username.toLowerCase())) continue;
      const role = item.role === "admin" ? "admin" : "user";
      const permissions = role === "admin" ? [...ALL_PERMISSIONS]
        : (Array.isArray(item.permissions)
            ? item.permissions.filter(p => ALL_PERMISSIONS.includes(p) && p !== "manage-accounts")
            : ["use", "export-image"]);
      if (!permissions.includes("use")) permissions.unshift("use");
      accounts.set(username.toLowerCase(), {
        username,
        password: typeof item.password === "string" ? item.password : "",
        passwordHash: typeof item.passwordHash === "string" ? item.passwordHash : "",
        role, permissions, source: "granted-env",
      });
    }
  }
  return accounts;
}
const ACCOUNTS = loadAccounts();
const revokedSessions = new Map(); // jti -> exp
const loginAttempts = new Map();   // ip|username -> {count, resetAt}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function verifyPassword(account, password) {
  if (account.passwordHash && account.passwordHash.startsWith("scrypt$")) {
    const [, saltB64, hashB64] = account.passwordHash.split("$");
    try {
      const expected = Buffer.from(hashB64, "base64");
      const actual = crypto.scryptSync(password, Buffer.from(saltB64, "base64"), expected.length);
      return crypto.timingSafeEqual(actual, expected);
    } catch { return false; }
  }
  return !!account.password && safeEqual(password, account.password);
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}
function sign(payloadB64) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(payloadB64).digest("base64url");
}
function createSession(account) {
  const payload = {
    u: account.username, role: account.role,
    exp: Date.now() + SESSION_TTL_MS, jti: crypto.randomBytes(16).toString("hex"),
  };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}
function readSession(req) {
  const cookie = req.headers.cookie || "";
  const match = cookie.match(/(?:^|;\s*)mm_session=([^;]+)/);
  if (!match) return null;
  const [body, signature] = decodeURIComponent(match[1]).split(".");
  if (!body || !signature || !safeEqual(signature, sign(body))) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); }
  catch { return null; }
  if (!payload.exp || payload.exp < Date.now()) return null;
  if (revokedSessions.has(payload.jti)) return null;
  const account = ACCOUNTS.get(String(payload.u || "").toLowerCase());
  if (!account) return null;
  return { account, payload };
}
function sessionCookie(req, value, maxAgeSeconds) {
  const secure = (req.headers["x-forwarded-proto"] || "").includes("https") ? "; Secure" : "";
  return `mm_session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}
function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(data));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", chunk => { data += chunk; if (data.length > 65536) req.destroy(); });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}
async function readJson(req) {
  try { return JSON.parse(await readBody(req) || "{}"); } catch { return {}; }
}
function publicAccount(account) {
  return { username: account.username, role: account.role,
    permissions: account.permissions, source: account.source };
}
function hasPermission(session, permission) {
  return !!session && session.account.permissions.includes(permission);
}

const LOGIN_PAGE = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Đăng nhập · Mindmap Studio</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;
font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#20233a;
background:radial-gradient(900px 600px at 15% 0%,#e7ddff,transparent),
radial-gradient(800px 600px at 100% 100%,#ffe3ef,transparent),#f5f5fb;padding:20px}
.card{width:min(400px,100%);background:rgba(255,255,255,.92);border:1px solid #e4e4f2;
border-radius:24px;padding:34px 30px;box-shadow:0 24px 60px rgba(60,50,140,.16)}
.logo{width:54px;height:54px;border-radius:16px;display:grid;place-items:center;font-size:27px;
background:linear-gradient(135deg,#7c5cff,#ff6aa9);color:#fff;margin-bottom:16px}
h1{margin:0 0 6px;font-size:24px}p{margin:0 0 22px;color:#6b6f8a;line-height:1.55;font-size:14.5px}
label{display:block;font-size:13px;font-weight:700;margin:14px 0 6px}
input{width:100%;padding:12px 14px;border:1.5px solid #ddddef;border-radius:13px;font-size:15px;outline:none}
input:focus{border-color:#7c5cff;box-shadow:0 0 0 4px rgba(124,92,255,.15)}
button{width:100%;margin-top:22px;padding:13px;border:0;border-radius:13px;cursor:pointer;
background:linear-gradient(135deg,#7c5cff,#ff6aa9);color:#fff;font-size:15.5px;font-weight:800}
button:disabled{opacity:.6;cursor:wait}
.err{display:none;margin-top:14px;background:#fff0f2;color:#c2264a;border-radius:11px;
padding:10px 12px;font-size:13.5px;font-weight:650}
.note{margin-top:18px;font-size:12.5px;color:#8a8ea8;text-align:center}
</style></head><body>
<main class="card">
<div class="logo">🧠</div>
<h1>Mindmap Studio</h1>
<p>Phần mềm riêng tư. Đăng nhập bằng tài khoản được cấp để sử dụng.</p>
<form id="loginForm">
<label for="username">Tên đăng nhập</label>
<input id="username" autocomplete="username" required autofocus>
<label for="password">Mật khẩu</label>
<input id="password" type="password" autocomplete="current-password" required>
<button id="submitBtn" type="submit">Đăng nhập</button>
<div class="err" id="errorBox"></div>
</form>
<div class="note">Chỉ tài khoản do quản trị viên (admin) cấp mới vào được.</div>
</main>
<script>
const form=document.getElementById("loginForm"),err=document.getElementById("errorBox"),
btn=document.getElementById("submitBtn");
form.addEventListener("submit",async e=>{
  e.preventDefault();err.style.display="none";btn.disabled=true;btn.textContent="Đang đăng nhập…";
  try{
    const r=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({username:document.getElementById("username").value.trim(),
        password:document.getElementById("password").value})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(data.error||"Đăng nhập không thành công");
    location.href="/";
  }catch(ex){
    err.textContent=ex.message;err.style.display="block";
    btn.disabled=false;btn.textContent="Đăng nhập";
  }
});
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'");

  let pathname;
  try { pathname = new URL(req.url, "http://localhost").pathname; }
  catch { pathname = "/"; }
  const session = readSession(req);

  if (!ADMIN_PASSWORD) {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Mindmap Studio chưa được cấu hình tài khoản admin.");
  }

  /* ---- login / logout / account API ---- */
  if (pathname === "/login" && req.method === "GET") {
    if (session) { res.writeHead(302, { Location: "/" }); return res.end(); }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(LOGIN_PAGE);
  }
  if (pathname === "/api/login" && req.method === "POST") {
    const { username = "", password = "" } = await readJson(req);
    const key = `${req.socket.remoteAddress || ""}|${String(username).toLowerCase()}`;
    const now = Date.now();
    const attempt = loginAttempts.get(key);
    if (attempt && attempt.resetAt > now && attempt.count >= 10) {
      return sendJson(res, 429, { error: "Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút." });
    }
    const account = ACCOUNTS.get(String(username).trim().toLowerCase());
    if (!account || !verifyPassword(account, String(password))) {
      const next = attempt && attempt.resetAt > now
        ? { count: attempt.count + 1, resetAt: attempt.resetAt }
        : { count: 1, resetAt: now + 15 * 60 * 1000 };
      loginAttempts.set(key, next);
      return sendJson(res, 401, { error: "Tên đăng nhập hoặc mật khẩu không đúng." });
    }
    loginAttempts.delete(key);
    return sendJson(res, 200, { ok: true, account: publicAccount(account) },
      { "Set-Cookie": sessionCookie(req, createSession(account), SESSION_TTL_MS / 1000) });
  }
  if (pathname === "/api/logout" && req.method === "POST") {
    if (session) revokedSessions.set(session.payload.jti, session.payload.exp);
    return sendJson(res, 200, { ok: true },
      { "Set-Cookie": sessionCookie(req, "", 0) });
  }
  if (pathname === "/api/me" && req.method === "GET") {
    if (!session) return sendJson(res, 401, { error: "Chưa đăng nhập" });
    return sendJson(res, 200, { account: publicAccount(session.account) });
  }
  if (pathname === "/api/admin/accounts" && req.method === "GET") {
    if (!hasPermission(session, "manage-accounts")) {
      return sendJson(res, 403, { error: "Chỉ admin mới quản lý được tài khoản." });
    }
    return sendJson(res, 200, { accounts: [...ACCOUNTS.values()].map(publicAccount) });
  }
  if (pathname === "/api/admin/account-config" && req.method === "POST") {
    if (!hasPermission(session, "manage-accounts")) {
      return sendJson(res, 403, { error: "Chỉ admin mới cấp được tài khoản." });
    }
    const body = await readJson(req);
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const role = body.role === "admin" ? "admin" : "user";
    if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
      return sendJson(res, 400, { error: "Tên đăng nhập 3–32 ký tự, chỉ gồm chữ, số, dấu chấm, gạch ngang, gạch dưới." });
    }
    if (ACCOUNTS.has(username.toLowerCase())) {
      return sendJson(res, 409, { error: "Tài khoản này đã tồn tại." });
    }
    if (password.length < 8) {
      return sendJson(res, 400, { error: "Mật khẩu cần ít nhất 8 ký tự." });
    }
    const permissions = role === "admin" ? [...ALL_PERMISSIONS]
      : ["use", "export-image", ...(body.exportData ? ["export-data"] : [])];
    const config = { username, passwordHash: hashPassword(password), role, permissions };
    return sendJson(res, 200, { config,
      instruction: "Thêm cấu hình này vào biến môi trường MINDMAP_USERS trên Render (dạng mảng JSON) rồi triển khai lại để tài khoản có hiệu lực." });
  }
  if (pathname.startsWith("/api/")) {
    return sendJson(res, 404, { error: "Not found" });
  }

  /* ---- app files: login required ---- */
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Method not allowed");
  }
  if (!session) {
    if (pathname === "/" || pathname === "/index.html") {
      res.writeHead(302, { Location: "/login", "Cache-Control": "no-store" });
      return res.end();
    }
    res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    return res.end("Mindmap Studio là phần mềm riêng tư. Vui lòng đăng nhập.");
  }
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
  console.log(`Mindmap Studio private server listening on ${HOST}:${PORT} (${ACCOUNTS.size} account(s))`);
});
