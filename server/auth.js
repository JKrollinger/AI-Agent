// auth.js — ล็อกอินสำหรับใช้ออนไลน์
//   AUTH=auto|token|basic|none ใน .env (ค่าเริ่มต้น auto = token ถ้ามี DASHBOARD_PASSWORD หรือ DASHBOARD_TOKEN, basic ถ้ามี AUTH_PASSWORD, ไม่งั้น none)
//   โหมด token: ทุกหน้า/API/SSE ต้องมีคุกกี้ grock_session (ได้จากหน้า /login) หรือหัว Authorization: Bearer <DASHBOARD_TOKEN>
//     หน้า /login รับรหัสผ่าน DASHBOARD_PASSWORD (≥ 8 ตัว ตั้งเองให้จำง่าย เบราว์เซอร์จำให้ได้) และ/หรือโทเคน DASHBOARD_TOKEN (≥ 16 ตัว ใช้กับ CLI/Bearer ด้วย)
//     คุกกี้ = "<หมดอายุ unix ms>.<HMAC-SHA256(secret, หมดอายุ)>" (stateless รีสตาร์ตแล้วยังใช้ได้ เปลี่ยน DASHBOARD_TOKEN = คุกกี้เดิมใช้ไม่ได้ทั้งหมด)
//   การเดาโทเคน/รหัสผ่านถูกจำกัดต่อ IP (LOGIN_MAX_FAILS ครั้งต่อ LOGIN_WINDOW_MIN นาที → 429)
//   HOST ไม่ใช่ loopback หรือมี ALLOWED_HOSTS (เปิดผ่าน tunnel) แต่ไม่มีการล็อกอิน → เซิร์ฟเวอร์ไม่ยอมสตาร์ต (เว้นแต่ตั้ง AUTH=none ชัดเจน)
import crypto from "node:crypto";

export const COOKIE_NAME = "grock_session";
export const MIN_TOKEN_LENGTH = 16;
export const MIN_PASSWORD_LENGTH = 8; // DASHBOARD_PASSWORD สั้นกว่าโทเคนได้ (มี LoginLimiter กันเดา) แต่เมื่อเปิดรับจากภายนอกจะเตือนถ้าสั้นกว่า 12
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "::ffff:127.0.0.1"]);
const safeEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };
export { safeEq };

/**
 * อ่านการตั้งค่าจาก env → { mode: "token"|"basic"|"none", explicit, token, loginPassword, loginSecret, user, password, sessionMs, maxFails, windowMs, warnings[], errors[] }
 * errors ไม่ว่าง = ห้ามสตาร์ต
 */
export function authConfig(env = process.env, { host = env.HOST || "127.0.0.1", allowedHosts = [] } = {}) {
  const warnings = [];
  const errors = [];
  const raw = String(env.AUTH || "auto").trim().toLowerCase();
  const token = String(env.DASHBOARD_TOKEN || "").trim();
  const loginPassword = String(env.DASHBOARD_PASSWORD || "").trim(); // รหัสผ่านหน้า /login (ตั้งเองให้จำง่าย)
  const password = String(env.AUTH_PASSWORD || "");
  const user = env.AUTH_USER || "admin";
  let mode;
  if (raw === "token") mode = "token";
  else if (raw === "basic") mode = "basic";
  else if (raw === "none") mode = "none";
  else if (raw === "auto") mode = token || loginPassword ? "token" : password ? "basic" : "none";
  else { errors.push(`AUTH="${raw}" ไม่รู้จัก (ใช้ auto, token, basic หรือ none)`); mode = "none"; }
  if (mode === "token") {
    if (!token && !loginPassword) errors.push("AUTH=token ต้องตั้ง DASHBOARD_PASSWORD (รหัสผ่านเข้าแดชบอร์ด ≥ 8 ตัวอักษร ตั้งเองให้จำง่าย) หรือ DASHBOARD_TOKEN ใน .env (สร้างโทเคนด้วย node -e \"console.log(require('crypto').randomBytes(24).toString('base64url'))\")");
    if (token && (token.length < MIN_TOKEN_LENGTH || /\s/.test(token))) errors.push(`DASHBOARD_TOKEN ต้องยาวอย่างน้อย ${MIN_TOKEN_LENGTH} ตัวอักษรและไม่มีช่องว่าง`);
    if (loginPassword && loginPassword.length < MIN_PASSWORD_LENGTH) errors.push(`DASHBOARD_PASSWORD ต้องยาวอย่างน้อย ${MIN_PASSWORD_LENGTH} ตัวอักษร`);
    if (password) warnings.push(`ตั้งทั้ง ${token ? "DASHBOARD_TOKEN" : "DASHBOARD_PASSWORD"} และ AUTH_PASSWORD — โหมด token ยังรับ Basic Auth ด้วย (ใช้ได้ทั้งสองทาง)`);
  }
  if (mode === "basic" && !password) errors.push("AUTH=basic ต้องตั้ง AUTH_PASSWORD ใน .env");
  const exposed = !LOOPBACK.has(String(host).toLowerCase()) || allowedHosts.length > 0;
  if (mode === "token" && loginPassword && exposed && loginPassword.length < 12) warnings.push(`DASHBOARD_PASSWORD สั้น (${loginPassword.length} ตัว) ทั้งที่เปิดรับจากภายนอก — แนะนำยาว ≥ 12 ตัวอักษร เช่น ประโยคสั้น ๆ หลายคำ (มีการจำกัดเดาผิดต่อ IP อยู่แล้ว แต่รหัสสั้นยังเสี่ยง)`);
  if (mode === "none" && exposed) {
    if (raw === "none") warnings.push(`⚠️ AUTH=none ทั้งที่เปิดรับจากภายนอก (HOST=${host}${allowedHosts.length ? `, ALLOWED_HOSTS=${allowedHosts.join(",")}` : ""}) — ทุกคนที่เข้าถึงพอร์ตนี้สั่งงานได้`);
    else errors.push(`เปิดรับจากภายนอก (HOST=${host}${allowedHosts.length ? `, ALLOWED_HOSTS=${allowedHosts.join(",")}` : ""}) แต่ยังไม่มีการล็อกอิน — ตั้ง DASHBOARD_TOKEN (AUTH=token) หรือ AUTH_PASSWORD ใน .env ก่อน (ดู docs/10-online.md) หรือตั้ง AUTH=none ถ้าตั้งใจเปิดโดยไม่ล็อกอินจริง ๆ`);
  }
  return {
    mode, explicit: raw !== "auto", token, loginPassword, loginSecret: [token, loginPassword].filter(Boolean).join("\n"), user, password,
    sessionMs: Math.max(1, Math.min(365, Number(env.SESSION_DAYS) || 7)) * 86_400_000,
    maxFails: Math.max(1, Math.min(100, Number(env.LOGIN_MAX_FAILS) || 5)),
    windowMs: Math.max(1, Math.min(1440, Number(env.LOGIN_WINDOW_MIN) || 15)) * 60_000,
    exposed, warnings, errors,
  };
}

/** คีย์ลับสำหรับเซ็นคุกกี้: ได้จาก loginSecret (DASHBOARD_TOKEN และ/หรือ DASHBOARD_PASSWORD) — เปลี่ยนค่าใดค่าหนึ่ง = คุกกี้เดิมใช้ไม่ได้ทั้งหมด ไม่เก็บโทเคน/รหัสในคุกกี้ตรง ๆ */
export const cookieSecret = (token) => crypto.createHash("sha256").update(`grock-session:${token}`).digest();
export function makeCookieValue(secret, { now = Date.now(), ttlMs }) {
  const exp = String(now + ttlMs);
  return `${exp}.${crypto.createHmac("sha256", secret).update(exp).digest("base64url")}`;
}
/** ตรวจคุกกี้ → { ok, exp } */
export function verifyCookieValue(secret, value, { now = Date.now() } = {}) {
  const m = /^(\d{1,16})\.([A-Za-z0-9_-]{40,50})$/.exec(String(value || ""));
  if (!m) return { ok: false };
  const exp = Number(m[1]);
  if (!(exp > now)) return { ok: false, expired: true };
  const want = crypto.createHmac("sha256", secret).update(m[1]).digest("base64url");
  return { ok: safeEq(want, m[2]), exp };
}
export function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
/** คำขอมาทาง https ไหม (ตรง หรือผ่าน Cloudflare/proxy) → ใช้ตัดสินแฟล็ก Secure ของคุกกี้ */
export function isHttps(req) {
  if (req.socket?.encrypted) return true;
  const xf = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  if (xf === "https") return true;
  try { if (req.headers["cf-visitor"] && JSON.parse(req.headers["cf-visitor"]).scheme === "https") return true; } catch {}
  return false;
}
export const setCookieHeader = (value, { maxAgeSec, secure }) => `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}; Max-Age=${maxAgeSec}`;
export const clearCookieHeader = ({ secure }) => `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}; Max-Age=0`;

/** peer ที่อยู่ในเครื่อง/เครือข่ายภายใน (loopback, 10/8, 172.16/12, 192.168/16, link-local, IPv6 ULA) — proxy ที่เชื่อหัว forwarded ได้ */
export function isPrivatePeer(addr) {
  const a = String(addr || "").toLowerCase().replace(/^::ffff:(?=\d+\.)/, "");
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(a);
  if (v4) { const [x, y] = [Number(v4[1]), Number(v4[2])]; return x === 127 || x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254); }
  return a === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(a) || /^fe[89ab][0-9a-f]?:/.test(a);
}

/**
 * IP ของผู้เรียก: เชื่อหัว CF-Connecting-IP / X-Forwarded-For เฉพาะเมื่อ socket มาจาก proxy ในเครื่อง/เครือข่ายภายใน
 *   (cloudflared ที่ 127.0.0.1, proxy ใน Docker/LAN) — คนที่ต่อตรงจากอินเทอร์เน็ตปลอมหัวเพื่อหนีตัวจำกัดการเดาไม่ได้
 *   TRUST_PROXY=always (เชื่อเสมอ) | never (ใช้ IP ของ socket เสมอ) | auto (ค่าเริ่มต้น)
 */
export function clientIp(req, { trust = process.env.TRUST_PROXY || "auto" } = {}) {
  const peer = String(req.socket?.remoteAddress || "unknown");
  const mode = String(trust).toLowerCase();
  if (mode === "always" || (mode !== "never" && isPrivatePeer(peer))) {
    const cf = String(req.headers["cf-connecting-ip"] || "").trim().slice(0, 64);
    if (cf) return cf;
    const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim().slice(0, 64);
    if (xff) return xff;
  }
  return peer;
}

/** คำขอจากเบราว์เซอร์มาจากหน้าเว็บของเราเอง: ไม่มีหัว Origin (curl/สคริปต์) หรือ Origin ตรงกับ Host — กันเว็บอื่นยิง /login ให้ IP เราถูกพัก */
export function originMatchesHost(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host.toLowerCase() === String(req.headers.host || "").toLowerCase(); } catch { return false; } // "null" (หน้า sandbox/file:) ก็ไม่ผ่าน
}

/**
 * จำกัดการเดาโทเคน/รหัสผ่านต่อ IP: หลังล้มเหลวครบ max ครั้งใน window → บล็อกจนกว่า window จะหมด
 *   เก็บได้สูงสุด maxKeys IP (เกิน → ทิ้ง IP ที่ล้มเหลวล่าสุดเก่าที่สุดทีละตัว O(1)) และไม่เกิน max เวลาต่อ IP — หน่วยความจำ/CPU ก่อนล็อกอินมีเพดาน
 */
export class LoginLimiter {
  constructor({ max = 5, windowMs = 15 * 60_000, now = Date.now, maxKeys = 10_000 } = {}) { this.max = max; this.windowMs = windowMs; this.now = now; this.maxKeys = maxKeys; this.fails = new Map(); }
  _prune(ip) {
    const t = this.now();
    const list = (this.fails.get(ip) || []).filter((x) => t - x < this.windowMs);
    if (list.length) this.fails.set(ip, list); else this.fails.delete(ip);
    return list;
  }
  /** → { ok, remaining, retryAfterSec } */
  check(ip) {
    const list = this._prune(ip);
    if (list.length < this.max) return { ok: true, remaining: this.max - list.length, retryAfterSec: 0 };
    return { ok: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((this.windowMs - (this.now() - list[0])) / 1000)) };
  }
  fail(ip) {
    const list = this._prune(ip);
    list.push(this.now());
    if (list.length > this.max) list.splice(0, list.length - this.max);
    this.fails.delete(ip); this.fails.set(ip, list); // ย้ายไปท้าย = ล้มเหลวล่าสุด
    while (this.fails.size > this.maxKeys) this.fails.delete(this.fails.keys().next().value);
    return this.check(ip);
  }
  reset(ip) { this.fails.delete(ip); }
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** พาธปลายทางหลังล็อกอิน: รับเฉพาะพาธภายใน (ขึ้นต้นด้วย / เดียว) */
export const safeNext = (v) => { const s = String(v || ""); return /^\/(?![\/\\])[^\s]*$/.test(s) && s.length <= 500 ? s : "/"; };

/**
 * หน้า login แบบง่าย (โทนสว่างเดียวกับแดชบอร์ด) — password = ตั้ง DASHBOARD_PASSWORD ไว้ไหม (ป้าย, ชื่อช่อง, ความยาวขั้นต่ำตามนั้น)
 *   หน้านี้เป็นหน้าเดียวที่คนนอกเห็นได้ถ้าไม่มี Cloudflare Access บังหน้า จึงถามแค่อย่างเดียว ไม่เอ่ยชื่อไฟล์/ตัวแปรลับ และไม่ขอให้ "วางโทเคน"
 *   (หน้าใส่รหัสเปล่า ๆ + คำว่าโทเคน/.env บนโดเมนใหม่ = หน้าตาแบบเว็บหลอกเอารหัส → Chrome เคยขึ้น "Dangerous site" — docs/10-deploy-tunnel.md §4)
 *   ตั้งทั้ง DASHBOARD_PASSWORD และ DASHBOARD_TOKEN → ป้ายบอกแค่ "รหัสผ่าน" แต่ช่องเดียวกันยังรับโทเคนได้ (handleLogin ตรวจทั้งคู่) · token ไม่มีผลกับหน้าตาแล้ว รับไว้ให้ผู้เรียกเดิม
 */
export function loginPageHtml({ error = "", next = "/", title = "AI Workforce Control Center", password = false } = {}) {
  const what = password ? "รหัสผ่าน" : "โทเคน";
  const field = password ? "password" : "token";
  const min = password ? MIN_PASSWORD_LENGTH : MIN_TOKEN_LENGTH;
  return `<!doctype html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>เข้าสู่ระบบ — ${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@400;600;700&display=swap" rel="stylesheet">
<style>
:root{--bg:#f6f8fb;--card:#fff;--line:#e6e7e9;--text:#182433;--muted:#5f6b7a;--accent:#0054a6;--accent-hover:#00428a;--bad:#d63939;--ring:rgba(0,84,166,.25)}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--text);font-family:"Noto Sans Thai",system-ui,sans-serif}
.card{width:min(100%,400px);background:var(--card);border:1px solid var(--line);border-radius:8px;padding:24px;box-shadow:0 1px 3px rgba(24,36,51,.06)}
h1{margin:0 0 4px;font-size:18px;font-weight:600}p{margin:0 0 16px;color:var(--muted);font-size:14px}
label{display:block;font-size:12px;font-weight:600;color:var(--muted);margin-bottom:6px}
input{width:100%;min-height:44px;padding:10px 12px;border-radius:6px;border:1px solid var(--line);background:#fff;color:var(--text);font-size:14px;font-family:inherit}
input::placeholder{color:#8b97ad}input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--ring)}
button{margin-top:14px;width:100%;min-height:44px;padding:10px;border:0;border-radius:6px;background:var(--accent);color:#fff;font-weight:600;font-size:14px;font-family:inherit;cursor:pointer}
button:hover{background:var(--accent-hover)}button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.err{color:var(--bad);font-size:12px;margin:10px 0 0;min-height:1em}.hint{margin-top:14px;font-size:12px;color:var(--muted);line-height:1.5}
</style></head><body>
<form class="card" method="post" action="/login">
  <h1>${esc(title)}</h1>
  <p>แดชบอร์ดส่วนตัวของเจ้าของระบบ ใส่${what}เพื่อเข้าใช้งาน</p>
  <label for="secret">${what}</label>
  <input id="secret" name="${field}" type="password" autofocus required minlength="${min}" autocomplete="current-password" placeholder="ใส่${what}">
  <input type="hidden" name="next" value="${esc(next)}">
  <div class="err" role="alert">${esc(error)}</div>
  <button type="submit">เข้าสู่ระบบ</button>
  <div class="hint">ใช้งานเฉพาะเจ้าของระบบ ไม่ใช่บริการสาธารณะ · ใส่ผิดหลายครั้งจะถูกพักชั่วคราว</div>
</form></body></html>`;
}
