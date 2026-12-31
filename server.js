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
/* Optional Supabase Auth integration: Google (Gmail) sign-in, email OTP and
   phone OTP registration/login. Accounts persist in Supabase, so registered
   users survive restarts. Enable by setting on the host:
     SUPABASE_URL, SUPABASE_ANON_KEY
     MINDMAP_ADMIN_EMAIL   (this Gmail gets admin rights)
     MINDMAP_ADMIN_PHONE   (optional, this phone gets admin rights)
   Google provider and phone SMS provider are configured in Supabase. */
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "";
const ADMIN_EMAIL = (process.env.MINDMAP_ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PHONE = (process.env.MINDMAP_ADMIN_PHONE || "").trim();
const SUPABASE_ENABLED = !!(SUPABASE_URL && SUPABASE_ANON_KEY);
/* One-click account granting: admin creates/revokes accounts in the app and
   the server updates MINDMAP_USERS + redeploys via the Render API, so the
   owner never has to paste configs into the Render dashboard manually.
   Enable with RENDER_API_KEY + RENDER_SERVICE_ID host env vars. */
const RENDER_API_KEY = process.env.RENDER_API_KEY || "";
const RENDER_SERVICE_ID = process.env.RENDER_SERVICE_ID || "";
const RENDER_API_BASE = (process.env.RENDER_API_BASE || "https://api.render.com/v1").replace(/\/$/, "");
const RENDER_API_ENABLED = !!(RENDER_API_KEY && RENDER_SERVICE_ID);
/* Gmail-code login sent from the owner's own Gmail via Gmail API.
   One-time admin setup at /auth/gmail-setup stores a refresh token in
   Render env GMAIL_REFRESH_TOKEN; codes are 6 digits, 10-minute expiry. */
const GOOGLE_OAUTH_CLIENT_ID = process.env.GOOGLE_OAUTH_CLIENT_ID || "";
const GOOGLE_OAUTH_CLIENT_SECRET = process.env.GOOGLE_OAUTH_CLIENT_SECRET || "";
const GMAIL_REFRESH_TOKEN = process.env.GMAIL_REFRESH_TOKEN || "";
const GMAIL_CODE_ENABLED = !!(GOOGLE_OAUTH_CLIENT_ID && GOOGLE_OAUTH_CLIENT_SECRET && GMAIL_REFRESH_TOKEN);
const emailCodes = new Map();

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
    u: account.username, role: account.role, permissions: account.permissions,
    auth: account.source || "local",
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
  let account = ACCOUNTS.get(String(payload.u || "").toLowerCase());
  if (!account && payload.auth === "supabase" && payload.u) {
    const role = payload.role === "admin" ? "admin" : "user";
    account = { username: payload.u, role, source: "supabase",
      permissions: role === "admin" ? [...ALL_PERMISSIONS]
        : (Array.isArray(payload.permissions)
            ? payload.permissions.filter(x => ALL_PERMISSIONS.includes(x) && x !== "manage-accounts")
            : ["use", "export-image"]) };
  }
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

async function supabaseFetch(pathname, options = {}) {
  const response = await fetch(SUPABASE_URL + pathname, {
    ...options,
    headers: { "apikey": SUPABASE_ANON_KEY, "Content-Type": "application/json",
      ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}
function accountFromSupabaseUser(user) {
  const email = (user.email || "").toLowerCase();
  const phone = user.phone || "";
  const isAdmin = (!!email && email === ADMIN_EMAIL) || (!!phone && phone === ADMIN_PHONE);
  return {
    username: email || phone || user.id,
    role: isAdmin ? "admin" : "user",
    permissions: isAdmin ? [...ALL_PERMISSIONS] : ["use", "export-image"],
    source: "supabase",
  };
}
async function sessionFromSupabaseToken(accessToken) {
  if (!accessToken) return null;
  const { ok, data } = await supabaseFetch("/auth/v1/user", {
    headers: { "Authorization": `Bearer ${accessToken}` },
  });
  if (!ok || !data.id) return null;
  return accountFromSupabaseUser(data);
}
const otpAttempts = new Map();
function otpRateLimited(key) {
  const now = Date.now();
  const entry = otpAttempts.get(key);
  if (entry && entry.resetAt > now && entry.count >= 5) return true;
  otpAttempts.set(key, entry && entry.resetAt > now
    ? { count: entry.count + 1, resetAt: entry.resetAt }
    : { count: 1, resetAt: now + 15 * 60 * 1000 });
  return false;
}

async function gmailAccessToken() {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: GOOGLE_OAUTH_CLIENT_ID,
      client_secret: GOOGLE_OAUTH_CLIENT_SECRET,
      refresh_token: GMAIL_REFRESH_TOKEN, grant_type: "refresh_token" }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error("Không lấy được quyền gửi Gmail.");
  return d.access_token;
}
async function sendGmailCode(email, code) {
  const token = await gmailAccessToken();
  const subject = `Mã đăng nhập Mindmap Studio: ${code}`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto">
    <h2>Mã đăng nhập Mindmap Studio</h2>
    <p>Nhập mã 6 số này để đăng nhập:</p>
    <p style="font-size:36px;font-weight:bold;letter-spacing:6px">${code}</p>
    <p>Mã hết hạn sau 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.</p></div>`;
  const raw = Buffer.from(
    `From: Mindmap Studio <${ADMIN_EMAIL}>\r\nTo: ${email}\r\n` +
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=\r\n` +
    `MIME-Version: 1.0\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}`
  ).toString("base64url");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
  });
  if (!r.ok) throw new Error("Gmail từ chối gửi mã đăng nhập.");
}
function makeAccountConfig(body) {
  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  const role = body.role === "admin" ? "admin" : "user";
  if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
    return { error: "Tên đăng nhập 3–32 ký tự, chỉ gồm chữ, số, dấu chấm, gạch ngang, gạch dưới.", status: 400 };
  }
  if (password.length < 8) return { error: "Mật khẩu cần ít nhất 8 ký tự.", status: 400 };
  const permissions = role === "admin" ? [...ALL_PERMISSIONS]
    : ["use", "export-image", ...(body.exportData ? ["export-data"] : [])];
  return { config: { username, passwordHash: hashPassword(password), role, permissions } };
}
async function renderApi(pathname, options = {}) {
  const response = await fetch(RENDER_API_BASE + pathname, {
    ...options,
    headers: { "Authorization": `Bearer ${RENDER_API_KEY}`,
      "Content-Type": "application/json", "Accept": "application/json",
      ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}
async function readGrantedUsers() {
  const { ok, data } = await renderApi(
    `/services/${RENDER_SERVICE_ID}/env-vars?limit=100`);
  if (!ok) throw new Error("Không đọc được cấu hình tài khoản trên Render.");
  const list = Array.isArray(data) ? data : [];
  const entry = list.map(item => item.envVar || item)
    .find(item => item && item.key === "MINDMAP_USERS");
  if (!entry || !entry.value) return [];
  try { const parsed = JSON.parse(entry.value); return Array.isArray(parsed) ? parsed : []; }
  catch { return []; }
}
async function writeGrantedUsers(users) {
  const put = await renderApi(
    `/services/${RENDER_SERVICE_ID}/env-vars/MINDMAP_USERS`,
    { method: "PUT", body: JSON.stringify({ value: JSON.stringify(users) }) });
  if (!put.ok) throw new Error("Không lưu được cấu hình tài khoản lên Render.");
  const deploy = await renderApi(`/services/${RENDER_SERVICE_ID}/deploys`,
    { method: "POST", body: JSON.stringify({ clearCache: "do_not_clear" }) });
  if (!deploy.ok) throw new Error("Đã lưu tài khoản nhưng không kích hoạt được triển khai lại.");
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
.card{width:min(430px,100%);background:rgba(255,255,255,.94);border:1px solid #e4e4f2;
border-radius:24px;padding:32px 30px;box-shadow:0 24px 60px rgba(60,50,140,.16)}
.logo{width:54px;height:54px;border-radius:16px;display:grid;place-items:center;font-size:27px;
background:linear-gradient(135deg,#7c5cff,#ff6aa9);color:#fff;margin-bottom:16px}
h1{margin:0 0 6px;font-size:24px}p{margin:0 0 18px;color:#6b6f8a;line-height:1.55;font-size:14.5px}
label{display:block;font-size:13px;font-weight:700;margin:13px 0 6px}
input{width:100%;padding:12px 14px;border:1.5px solid #ddddef;border-radius:13px;font-size:15px;outline:none}
input:focus{border-color:#7c5cff;box-shadow:0 0 0 4px rgba(124,92,255,.15)}
button{width:100%;padding:12.5px;border:0;border-radius:13px;cursor:pointer;font-size:15px;font-weight:800}
button:disabled{opacity:.55;cursor:not-allowed}
.primary{margin-top:18px;background:linear-gradient(135deg,#7c5cff,#ff6aa9);color:#fff}
.google{margin-top:4px;background:#fff;color:#20233a;border:1.5px solid #ddddef;
display:flex;align-items:center;justify-content:center;gap:10px}
.google .g{font-weight:900;font-size:18px;background:linear-gradient(90deg,#4285f4,#ea4335,#fbbc05,#34a853);
-webkit-background-clip:text;background-clip:text;color:transparent}
.divider{display:flex;align-items:center;gap:12px;margin:20px 0 4px;color:#9a9eb8;font-size:12.5px;font-weight:700}
.divider:before,.divider:after{content:"";flex:1;height:1px;background:#e4e4f2}
.tabs{display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;background:#f0f0f8;border-radius:13px;padding:5px;margin-top:8px}
.tabs button{padding:9px 4px;background:transparent;color:#6b6f8a;font-size:13px;border-radius:9px}
.tabs button.on{background:#fff;color:#20233a;box-shadow:0 3px 10px rgba(60,50,140,.12)}
.panel{display:none}.panel.on{display:block}
.msg{display:none;margin-top:14px;border-radius:11px;padding:10px 12px;font-size:13.5px;font-weight:650;line-height:1.5}
.msg.err{background:#fff0f2;color:#c2264a}.msg.ok{background:#e9f9f0;color:#12784a}
.note{margin-top:18px;font-size:12.5px;color:#8a8ea8;text-align:center;line-height:1.6}
.code-row{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:end}
.code-row button{width:auto;padding:12px 16px;background:#20233a;color:#fff}
</style></head><body>
<main class="card">
<div class="logo">🧠</div>
<h1>Mindmap Studio</h1>
<p>Đăng nhập hoặc đăng ký bằng Gmail, mã code gửi về Gmail / số điện thoại, hoặc tài khoản được admin cấp.</p>

<button class="google" id="googleBtn" disabled><span class="g">G</span> Đăng nhập / đăng ký bằng Gmail</button>

<div class="divider">hoặc</div>
<div class="tabs" role="tablist">
<button type="button" class="on" data-tab="password">Tài khoản</button>
<button type="button" data-tab="email">Code Gmail</button>
<button type="button" data-tab="phone">Code điện thoại</button>
</div>

<section class="panel on" id="panel-password">
<form id="loginForm">
<label for="username">Tên đăng nhập</label>
<input id="username" autocomplete="username" required>
<label for="password">Mật khẩu</label>
<input id="password" type="password" autocomplete="current-password" required>
<button class="primary" id="submitBtn" type="submit">Đăng nhập</button>
</form>
</section>

<section class="panel" id="panel-email">
<label for="email">Địa chỉ Gmail</label>
<div class="code-row"><input id="email" type="email" autocomplete="email" placeholder="ban@gmail.com">
<button type="button" id="sendEmailCode" disabled>Gửi code</button></div>
<label for="emailCode">Mã code trong Gmail</label>
<input id="emailCode" inputmode="numeric" autocomplete="one-time-code" placeholder="Nhập mã 6 số">
<button class="primary" type="button" id="verifyEmailCode" disabled>Xác nhận code / Đăng ký</button>
</section>

<section class="panel" id="panel-phone">
<label for="phone">Số điện thoại (kèm mã quốc gia)</label>
<div class="code-row"><input id="phone" type="tel" autocomplete="tel" placeholder="+8490xxxxxxx">
<button type="button" id="sendPhoneCode" disabled>Gửi code</button></div>
<label for="phoneCode">Mã code trong tin nhắn</label>
<input id="phoneCode" inputmode="numeric" autocomplete="one-time-code" placeholder="Nhập mã 6 số">
<button class="primary" type="button" id="verifyPhoneCode" disabled>Xác nhận code / Đăng ký</button>
</section>

<div class="msg" id="msgBox"></div>
<div class="note" id="configNote">Đăng ký lần đầu bằng Gmail hoặc code sẽ tự tạo tài khoản người dùng. Gmail/số điện thoại của admin được cấp toàn quyền.</div>
</main>
<script>
const msg=document.getElementById("msgBox");
function show(text,ok){msg.textContent=text;msg.className="msg "+(ok?"ok":"err");msg.style.display="block"}
function hide(){msg.style.display="none"}
document.querySelectorAll(".tabs button").forEach(btn=>{
  btn.addEventListener("click",()=>{
    document.querySelectorAll(".tabs button").forEach(b=>b.classList.toggle("on",b===btn));
    document.querySelectorAll(".panel").forEach(p=>p.classList.toggle("on",p.id==="panel-"+btn.dataset.tab));
    hide();
  });
});
fetch("/api/auth/config").then(r=>r.json()).then(cfg=>{
  const on=!!cfg.supabase;
  ["googleBtn","sendEmailCode","verifyEmailCode","sendPhoneCode","verifyPhoneCode"]
    .forEach(id=>document.getElementById(id).disabled=!on);
  if(!on)document.getElementById("configNote").textContent=
    "Đăng nhập Gmail / gửi code đang chờ admin kích hoạt khóa dịch vụ. Hiện dùng tài khoản được cấp ở thẻ Tài khoản.";
}).catch(()=>{});
document.getElementById("googleBtn").addEventListener("click",()=>{location.href="/auth/google"});
async function post(url,body){
  const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(data.error||"Có lỗi xảy ra, vui lòng thử lại");
  return data;
}
const loginForm=document.getElementById("loginForm"),submitBtn=document.getElementById("submitBtn");
loginForm.addEventListener("submit",async e=>{
  e.preventDefault();hide();submitBtn.disabled=true;submitBtn.textContent="Đang đăng nhập…";
  try{
    await post("/api/login",{username:document.getElementById("username").value.trim(),
      password:document.getElementById("password").value});
    location.href="/";
  }catch(ex){show(ex.message,false);submitBtn.disabled=false;submitBtn.textContent="Đăng nhập"}
});
async function sendCode(kind){
  hide();
  const input=document.getElementById(kind);
  const value=input.value.trim();
  if(!value){show(kind==="email"?"Vui lòng nhập địa chỉ Gmail":"Vui lòng nhập số điện thoại kèm mã quốc gia, vd +8490xxxxxxx",false);return}
  try{
    await post("/api/auth/send-code",kind==="email"?{email:value}:{phone:value});
    show(kind==="email"?"Đã gửi code về Gmail của bạn. Kiểm tra hộp thư đến và thư rác.":"Đã gửi code về số điện thoại của bạn.",true);
    document.getElementById(kind+"Code").focus();
  }catch(ex){show(ex.message,false)}
}
async function verifyCode(kind){
  hide();
  const value=document.getElementById(kind).value.trim();
  const code=document.getElementById(kind+"Code").value.trim();
  if(!value||!code){show("Vui lòng nhập đầy đủ thông tin và mã code",false);return}
  try{
    await post("/api/auth/verify-code",kind==="email"?{email:value,code:code}:{phone:value,code:code});
    location.href="/";
  }catch(ex){show(ex.message,false)}
}
document.getElementById("sendEmailCode").addEventListener("click",()=>sendCode("email"));
document.getElementById("sendPhoneCode").addEventListener("click",()=>sendCode("phone"));
document.getElementById("verifyEmailCode").addEventListener("click",()=>verifyCode("email"));
document.getElementById("verifyPhoneCode").addEventListener("click",()=>verifyCode("phone"));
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
  if (pathname === "/api/auth/config" && req.method === "GET") {
    return sendJson(res, 200, { supabase: SUPABASE_ENABLED,
      google: SUPABASE_ENABLED, emailCode: SUPABASE_ENABLED, phoneCode: SUPABASE_ENABLED });
  }
  if (pathname === "/auth/google" && req.method === "GET") {
    if (!SUPABASE_ENABLED) {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Đăng nhập Gmail chưa được admin kích hoạt.");
    }
    const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0];
    const redirectTo = `${proto}://${req.headers.host}/auth/callback`;
    const url = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}`;
    res.writeHead(302, { Location: url, "Cache-Control": "no-store" });
    return res.end();
  }
  if (pathname === "/auth/callback" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(`<!doctype html><html lang="vi"><head><meta charset="utf-8">
<title>Đang đăng nhập…</title></head><body style="font-family:system-ui;padding:32px">
<p>Đang hoàn tất đăng nhập bằng Gmail…</p><script>
const params=new URLSearchParams(location.hash.slice(1));
const token=params.get("access_token");
if(!token){document.body.innerHTML="<p>Đăng nhập Gmail không thành công. <a href='/login'>Thử lại</a></p>"}
else{fetch("/api/auth/supabase-session",{method:"POST",headers:{"Content-Type":"application/json"},
body:JSON.stringify({access_token:token})}).then(r=>r.json().then(d=>({r,d})))
.then(({r,d})=>{if(!r.ok)throw new Error(d.error||"Đăng nhập không thành công");location.href="/"})
.catch(e=>{document.body.innerHTML="<p>"+e.message+" <a href='/login'>Thử lại</a></p>"})}
<\/script></body></html>`);
  }
  if (pathname === "/auth/gmail-setup" && req.method === "GET") {
    if (!hasPermission(session, "manage-accounts")) {
      res.writeHead(302, { Location: "/login" }); return res.end();
    }
    if (!GOOGLE_OAUTH_CLIENT_ID) {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Chưa có GOOGLE_OAUTH_CLIENT_ID trên Render.");
    }
    const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0];
    const redirectUri = `${proto}://${req.headers.host}/auth/gmail-callback`;
    const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
      client_id: GOOGLE_OAUTH_CLIENT_ID, redirect_uri: redirectUri,
      response_type: "code", scope: "https://www.googleapis.com/auth/gmail.send",
      access_type: "offline", prompt: "consent", login_hint: ADMIN_EMAIL,
    });
    res.writeHead(302, { Location: url }); return res.end();
  }
  if (pathname === "/auth/gmail-callback" && req.method === "GET") {
    if (!hasPermission(session, "manage-accounts")) {
      res.writeHead(302, { Location: "/login" }); return res.end();
    }
    const code = new URL(req.url, "http://localhost").searchParams.get("code") || "";
    const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0];
    const redirectUri = `${proto}://${req.headers.host}/auth/gmail-callback`;
    try {
      const r = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, client_id: GOOGLE_OAUTH_CLIENT_ID,
          client_secret: GOOGLE_OAUTH_CLIENT_SECRET, redirect_uri: redirectUri,
          grant_type: "authorization_code" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.refresh_token) throw new Error("Google không cấp refresh token.");
      const put = await renderApi(
        `/services/${RENDER_SERVICE_ID}/env-vars/GMAIL_REFRESH_TOKEN`,
        { method: "PUT", body: JSON.stringify({ value: d.refresh_token }) });
      if (!put.ok) throw new Error("Không lưu được khóa gửi Gmail.");
      await renderApi(`/services/${RENDER_SERVICE_ID}/deploys`,
        { method: "POST", body: JSON.stringify({ clearCache: "do_not_clear" }) });
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end("<p>Đã kích hoạt gửi mã 6 số qua Gmail. Hệ thống đang triển khai lại khoảng 1 phút. <a href='/'>Về Mindmap Studio</a></p>");
    } catch (ex) {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Không kích hoạt được gửi Gmail: " + ex.message);
    }
  }
  if (pathname === "/api/auth/supabase-session" && req.method === "POST") {
    if (!SUPABASE_ENABLED) return sendJson(res, 503, { error: "Đăng nhập Gmail chưa được admin kích hoạt." });
    const { access_token = "" } = await readJson(req);
    const account = await sessionFromSupabaseToken(access_token).catch(() => null);
    if (!account) return sendJson(res, 401, { error: "Phiên đăng nhập Gmail không hợp lệ." });
    return sendJson(res, 200, { ok: true, account: publicAccount(account) },
      { "Set-Cookie": sessionCookie(req, createSession(account), SESSION_TTL_MS / 1000) });
  }
  if (pathname === "/api/auth/send-code" && req.method === "POST") {
    if (!SUPABASE_ENABLED && !GMAIL_CODE_ENABLED) return sendJson(res, 503, { error: "Gửi code chưa được admin kích hoạt khóa dịch vụ." });
    const body = await readJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    const phone = String(body.phone || "").trim();
    if (!email && !phone) return sendJson(res, 400, { error: "Vui lòng nhập Gmail hoặc số điện thoại." });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, 400, { error: "Địa chỉ Gmail chưa đúng." });
    }
    if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) {
      return sendJson(res, 400, { error: "Số điện thoại cần kèm mã quốc gia, vd +8490xxxxxxx." });
    }
    const target = email || phone;
    if (otpRateLimited(`${req.socket.remoteAddress || ""}|${target}`)) {
      return sendJson(res, 429, { error: "Gửi code quá nhiều lần. Vui lòng thử lại sau 15 phút." });
    }
    if (email && GMAIL_CODE_ENABLED) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      emailCodes.set(email, { hash: hashPassword(code),
        expiresAt: Date.now() + 10 * 60 * 1000, attempts: 0 });
      try { await sendGmailCode(email, code); }
      catch (ex) { emailCodes.delete(email);
        return sendJson(res, 502, { error: ex.message }); }
      return sendJson(res, 200, { ok: true });
    }
    const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0];
    const emailRedirectTo = `${proto}://${req.headers.host}/auth/callback`;
    const { ok, data } = await supabaseFetch("/auth/v1/otp", {
      method: "POST",
      body: JSON.stringify(email
        ? { email, create_user: true, options: { email_redirect_to: emailRedirectTo } }
        : { phone, create_user: true }),
    }).catch(() => ({ ok: false, data: {} }));
    if (!ok) return sendJson(res, 502, { error: data.msg || data.message ||
      "Không gửi được code. Admin cần kiểm tra cấu hình Gmail/SMS trong Supabase." });
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === "/api/auth/verify-code" && req.method === "POST") {
    if (!SUPABASE_ENABLED && !GMAIL_CODE_ENABLED) return sendJson(res, 503, { error: "Xác nhận code chưa được admin kích hoạt khóa dịch vụ." });
    const body = await readJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    const phone = String(body.phone || "").trim();
    const code = String(body.code || "").trim();
    if ((!email && !phone) || !code) return sendJson(res, 400, { error: "Thiếu thông tin hoặc mã code." });
    if (email && emailCodes.has(email)) {
      const entry = emailCodes.get(email);
      entry.attempts += 1;
      if (entry.expiresAt < Date.now() || entry.attempts > 5) {
        emailCodes.delete(email);
        return sendJson(res, 401, { error: "Mã code đã hết hạn. Vui lòng gửi mã mới." });
      }
      if (!verifyPassword({ passwordHash: entry.hash }, code)) {
        return sendJson(res, 401, { error: "Mã code không đúng." });
      }
      emailCodes.delete(email);
      const isAdmin = email === ADMIN_EMAIL;
      const account = { username: email, role: isAdmin ? "admin" : "user",
        permissions: isAdmin ? [...ALL_PERMISSIONS] : ["use", "export-image"],
        source: "supabase" };
      return sendJson(res, 200, { ok: true, account: publicAccount(account) },
        { "Set-Cookie": sessionCookie(req, createSession(account), SESSION_TTL_MS / 1000) });
    }
    const { ok, data } = await supabaseFetch("/auth/v1/verify", {
      method: "POST",
      body: JSON.stringify(email
        ? { email, token: code, type: "email" }
        : { phone, token: code, type: "sms" }),
    }).catch(() => ({ ok: false, data: {} }));
    if (!ok || !data.access_token) {
      return sendJson(res, 401, { error: "Mã code không đúng hoặc đã hết hạn." });
    }
    const account = data.user ? accountFromSupabaseUser(data.user)
      : await sessionFromSupabaseToken(data.access_token).catch(() => null);
    if (!account) return sendJson(res, 401, { error: "Không xác nhận được tài khoản." });
    return sendJson(res, 200, { ok: true, account: publicAccount(account) },
      { "Set-Cookie": sessionCookie(req, createSession(account), SESSION_TTL_MS / 1000) });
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
  if (pathname === "/api/account/password" && req.method === "POST") {
    if (!session) return sendJson(res, 401, { error: "Bạn chưa đăng nhập." });
    const account = ACCOUNTS.get(session.account.username.toLowerCase());
    if (!account || account.source === "supabase") {
      return sendJson(res, 400, { error: "Tài khoản đăng nhập bằng Gmail/code không có mật khẩu riêng để đổi." });
    }
    if (!RENDER_API_ENABLED) {
      return sendJson(res, 503, { error: "Đổi mật khẩu tự động chưa được kích hoạt khóa Render API." });
    }
    const body = await readJson(req);
    const current = String(body.currentPassword || "");
    const next = String(body.newPassword || "");
    if (!verifyPassword(account, current)) {
      return sendJson(res, 401, { error: "Mật khẩu hiện tại không đúng." });
    }
    if (next.length < 8) return sendJson(res, 400, { error: "Mật khẩu mới cần ít nhất 8 ký tự." });
    if (next === current) return sendJson(res, 400, { error: "Mật khẩu mới trùng mật khẩu hiện tại." });
    try {
      if (account.source === "admin-env") {
        const put = await renderApi(
          `/services/${RENDER_SERVICE_ID}/env-vars/MINDMAP_PASSWORD`,
          { method: "PUT", body: JSON.stringify({ value: next }) });
        if (!put.ok) throw new Error("Không lưu được mật khẩu mới.");
        const deploy = await renderApi(`/services/${RENDER_SERVICE_ID}/deploys`,
          { method: "POST", body: JSON.stringify({ clearCache: "do_not_clear" }) });
        if (!deploy.ok) throw new Error("Đã lưu mật khẩu nhưng không kích hoạt được triển khai lại.");
      } else {
        const users = await readGrantedUsers();
        const target = users.find(u => String(u.username).toLowerCase() === account.username.toLowerCase());
        if (!target) return sendJson(res, 404, { error: "Không tìm thấy tài khoản." });
        target.passwordHash = hashPassword(next);
        await writeGrantedUsers(users);
      }
      return sendJson(res, 200, { ok: true,
        message: "Đã đổi mật khẩu. Hệ thống đang triển khai lại khoảng 1 phút, sau đó hãy đăng nhập bằng mật khẩu mới." });
    } catch (ex) {
      return sendJson(res, 502, { error: ex.message || "Không đổi được mật khẩu." });
    }
  }
  if (pathname === "/api/admin/account-config" && req.method === "POST") {
    if (!hasPermission(session, "manage-accounts")) {
      return sendJson(res, 403, { error: "Chỉ admin mới cấp được tài khoản." });
    }
    const made = makeAccountConfig(await readJson(req));
    if (made.error) return sendJson(res, made.status, { error: made.error });
    if (ACCOUNTS.has(made.config.username.toLowerCase())) {
      return sendJson(res, 409, { error: "Tài khoản này đã tồn tại." });
    }
    return sendJson(res, 200, { config: made.config,
      instruction: "Thêm cấu hình này vào biến môi trường MINDMAP_USERS trên Render (dạng mảng JSON) rồi triển khai lại để tài khoản có hiệu lực." });
  }
  if (pathname === "/api/admin/accounts" && req.method === "POST") {
    if (!hasPermission(session, "manage-accounts")) {
      return sendJson(res, 403, { error: "Chỉ admin mới cấp được tài khoản." });
    }
    if (!RENDER_API_ENABLED) {
      return sendJson(res, 503, { error: "Cấp tài khoản tự động chưa được kích hoạt khóa Render API." });
    }
    const made = makeAccountConfig(await readJson(req));
    if (made.error) return sendJson(res, made.status, { error: made.error });
    try {
      const users = await readGrantedUsers();
      if (ACCOUNTS.has(made.config.username.toLowerCase()) ||
          users.some(u => String(u.username).toLowerCase() === made.config.username.toLowerCase())) {
        return sendJson(res, 409, { error: "Tài khoản này đã tồn tại." });
      }
      users.push(made.config);
      await writeGrantedUsers(users);
      return sendJson(res, 200, { ok: true, username: made.config.username,
        message: "Đã cấp tài khoản. Hệ thống đang triển khai lại, khoảng 1 phút nữa tài khoản đăng nhập được." });
    } catch (ex) {
      return sendJson(res, 502, { error: ex.message || "Không cấp được tài khoản." });
    }
  }
  if (pathname === "/api/admin/accounts" && req.method === "DELETE") {
    if (!hasPermission(session, "manage-accounts")) {
      return sendJson(res, 403, { error: "Chỉ admin mới thu hồi được tài khoản." });
    }
    if (!RENDER_API_ENABLED) {
      return sendJson(res, 503, { error: "Thu hồi tự động chưa được kích hoạt khóa Render API." });
    }
    const username = String(new URL(req.url, "http://localhost").searchParams.get("username") || "");
    const target = ACCOUNTS.get(username.toLowerCase());
    if (!target || target.source !== "granted-env") {
      return sendJson(res, 404, { error: "Không tìm thấy tài khoản được cấp này." });
    }
    try {
      const users = (await readGrantedUsers())
        .filter(u => String(u.username).toLowerCase() !== username.toLowerCase());
      await writeGrantedUsers(users);
      return sendJson(res, 200, { ok: true, username,
        message: "Đã thu hồi tài khoản. Hệ thống đang triển khai lại để khóa quyền truy cập." });
    } catch (ex) {
      return sendJson(res, 502, { error: ex.message || "Không thu hồi được tài khoản." });
    }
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
