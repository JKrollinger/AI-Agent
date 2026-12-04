// index.js — HTTP server: หน้าเว็บ dashboard + REST API + SSE (เหตุการณ์เรียลไทม์)
// ไม่ใช้ framework ภายนอก (Node >= 22) เพื่อให้อ่าน/ดัดแปลงง่าย
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { bus } from "./bus.js";
import { state, snapshot, agentView } from "./state.js";
import * as orch from "./orchestrator.js";
import { liveAvailable, apiAvailable, countTokens, resetClient } from "./llm.js";
import * as brain from "./brain.js"; // สมองของโหมด LIVE: api | claude-cli | codex-cli + สลับเมื่อโควตาหมด — docs/25-brain.md
import { applySecretsToEnv, setSecret, deleteSecret, PROVIDER_ENV_KEYS } from "./secrets.js";
import * as integ from "./integrations.js"; // ระบบภายนอกผ่าน MCP + หน้า /settings (docs/12-integrations.md)
import * as backlog from "./backlog.js"; // งานค้าง + หน้า /backlog (docs/13-backlog.md)
import * as approvals from "./approvals.js"; // ขออนุญาตก่อนใช้เครื่องมือ + AI ถามคนกลางงาน + กล่อง "รอคุณ" (docs/14-approvals.md)
import * as routines from "./routines.js"; // งานประจำตามเวลา + หน้า /routines (docs/15-routines.md)
import * as brief from "./brief.js"; // สรุปตอนเช้าสำหรับผู้บริหาร (docs/15-routines.md §4)
import { createBackup, listBackups, BACKUP_ROOT } from "./backup.js"; // สำรอง/กู้คืน (docs/16-data.md) — กู้คืนผ่าน CLI เท่านั้น
import { exportJson, auditCsv } from "./export.js"; // ส่งออก JSON ไม่มีความลับ + audit CSV
import * as finder from "./search.js"; // ค้นหาทั้งระบบ (SQLite FTS5 trigram ในหน่วยความจำ — docs/16-data.md §5)
import * as kb from "./knowledge.js"; // ความรู้บริษัท + ความจำรายตัว + หน้า /knowledge (docs/17-knowledge.md)
import * as uploads from "./uploads.js"; // ไฟล์แนบตอนสั่งงาน (docs/18-uploads.md)
import * as decisions from "./decisions.js"; // การ์ดตัดสินใจรวม (AI แนะนำ คนยืนยัน) — docs/20-decisions.md
import { startFactCheck } from "./factcheck.js"; // ปุ่ม 🔎 ตรวจข้อเท็จจริงใต้ผลงาน — docs/20-decisions.md §3
import * as stt from "./stt.js"; // พูดสั่งงาน: แปลงเสียงเป็นข้อความในเครื่อง (faster-whisper worker) — docs/22-voice.md
import * as triggers from "./triggers.js"; // ทริกเกอร์ปลุก agent โหมดเฝ้าดู (โฟลเดอร์ inbox + webhook ที่เซ็นแล้ว) — docs/21-triggers.md
import * as biz from "./business.js"; // ชุดธุรกิจ: ข้อมูลแยกโฟลเดอร์ต่อธุรกิจ เปิดทีละชุด + หน้า /businesses (docs/23-businesses.md)
import * as patterns from "./patterns.js";
import * as interview from "./interview.js"; // ซักประวัติ: กัปตันสัมภาษณ์เจ้าของ → รูปแบบการทำงาน + หน้า /interview (docs/24-interview.md) // แม่แบบรูปแบบงาน: ส่งออก/นำเข้าโครงโดยไม่พาข้อมูลธุรกิจไปด้วย
import { suggestRules } from "./rule-suggest.js"; // คำติ → เสนอกฎ "ต้องขออนุญาต" — docs/21-triggers.md §5
import { listProjects, registerProject, loadPack, buildProjectContext, reloadPacks, attachWriter, displayNameFor, getJobContext } from "./projects.js";
import { WORKER_MODEL } from "./agents.js";
import { codeMode, codeLive, validateExternalPlan } from "./executor.js";
import { parseTokens, lookupToken, scopeAllows, dailyBudget, attachTokenMeter, TOKEN_DAILY_USD } from "./tokens.js";
import { attachWebhook, attachInboxNotify, checkWebhookUrl, JOB_WEBHOOK_URL, WEBHOOK_SECRET, WEBHOOK_ALLOWED_HOSTS } from "./webhook.js";
import { authConfig, cookieSecret, makeCookieValue, verifyCookieValue, parseCookies, isHttps, setCookieHeader, clearCookieHeader, clientIp, originMatchesHost, LoginLimiter, loginPageHtml, safeNext, COOKIE_NAME } from "./auth.js";
import { openStateDb, restoreState, attachStateDb, STATE_DB_FILE } from "./state-db.js";
import { storageConfig, createStorage, attachStorage, putWithRetry, workspaceFiles, listFilesRecursive } from "./storage.js";
import { attachGitGate, prepareBranch, pushBranch, gitSettingsOf, branchUrl, gitInfo } from "./gitpush.js";
import { jobOutDir, resolveJobFile, jobFileHeaders } from "./deliverables.js";
import { imageConfig, IMAGE_TOOL_NAME as IMAGE_TOOL_DEF_NAME } from "./adapters/image.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, "..", "public");
const PORT = Number(process.env.PORT || 3789);
const HOST = process.env.HOST || "127.0.0.1";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
// ---------- เปิดใช้งานจากอินเทอร์เน็ต (ผ่าน Cloudflare Tunnel / VPS / Docker) — ดู docs/10-online.md และ docs/10-deploy-tunnel.md ----------
// ALLOWED_HOSTS = โดเมนที่ยอมให้เรียกเข้ามา (คั่นด้วย ,) ขึ้นต้นด้วย . = ทุกโดเมนย่อย เช่น ".trycloudflare.com,ai.example.com"
// AUTH=token + DASHBOARD_PASSWORD (รหัสผ่านหน้า /login ตั้งเองให้จำง่าย) และ/หรือ DASHBOARD_TOKEN (หน้า /login หรือ Authorization: Bearer) → คุกกี้ · AUTH_PASSWORD (+ AUTH_USER) = HTTP Basic Auth แบบเดิม
// HOST ไม่ใช่ loopback หรือมี ALLOWED_HOSTS แต่ไม่มีการล็อกอิน → ไม่ยอมสตาร์ต (server/auth.js)
const ALLOWED_HOSTS = String(process.env.ALLOWED_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
const AUTH = authConfig(process.env, { host: HOST, allowedHosts: ALLOWED_HOSTS });
if (AUTH.errors.length) {
  for (const e of AUTH.errors) console.error(`✖ ${e}`);
  console.error("   เซิร์ฟเวอร์ไม่เริ่มทำงาน — แก้ .env แล้วรันใหม่ (ดู docs/10-online.md §4)");
  process.exit(1);
}
const AUTH_USER = AUTH.user;
const AUTH_PASSWORD = AUTH.password;
const SESSION_SECRET = AUTH.mode === "token" ? cookieSecret(AUTH.loginSecret) : null; // เปลี่ยนรหัสผ่าน/โทเคน = คุกกี้เดิมหลุดทั้งหมด
const loginLimiter = new LoginLimiter({ max: AUTH.maxFails, windowMs: AUTH.windowMs }); // จำกัดการเดาโทเคน/รหัสผ่านต่อ IP
const JOB_RATE_LIMIT = Math.max(1, Number(process.env.JOB_RATE_LIMIT || 20)); // โจทย์ใหม่สูงสุดต่อ 10 นาที จากภายนอก
const hostOf = (req) => String(req.headers.host || "").replace(/:\d+$/, "").toLowerCase();
/** คำขอมาจากภายนอกเครื่อง (ผ่าน tunnel/proxy จะมีหัว cf-connecting-ip / x-forwarded-for หรือ Host ไม่ใช่ localhost) */
const isRemote = (req) => !!(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"]) || !LOOPBACK.has(hostOf(req));
const safeEq = (a, b) => { const A = Buffer.from(String(a)), B = Buffer.from(String(b)); return A.length === B.length && crypto.timingSafeEqual(A, B); };
// โทเคนสิทธิ์จำกัดสำหรับระบบภายนอก (Hermes Agent ฯลฯ): API_TOKENS=ชื่อ:โทเคน:สิทธิ์ ส่งเป็น Authorization: Bearer — ดู server/tokens.js, docs/11-hermes.md
const { tokens: API_TOKENS, warnings: TOKEN_WARNINGS } = parseTokens();
function basicOk(h) {
  if (!AUTH_PASSWORD || !h.startsWith("Basic ")) return false;
  let dec = "";
  try { dec = Buffer.from(h.slice(6).trim(), "base64").toString("utf8"); } catch { return false; }
  const i = dec.indexOf(":");
  return i > 0 && safeEq(dec.slice(0, i), AUTH_USER) && safeEq(dec.slice(i + 1), AUTH_PASSWORD);
}
/** คุกกี้เซสชันของโหมด token ถูกต้องและยังไม่หมดอายุ */
const sessionOk = (req) => Boolean(SESSION_SECRET) && verifyCookieValue(SESSION_SECRET, parseCookies(req.headers.cookie)[COOKIE_NAME]).ok;
/**
 * ตัวตนของผู้เรียก: { kind: "token"|"dashboard"|"session"|"basic"|"local", name, scope } หรือ { status: 401|429, error, bearer }
 *   Bearer <โทเคน> → ต้องอยู่ใน API_TOKENS (ตรวจทุกครั้ง แม้มาจาก localhost) และถูกจำกัดสิทธิ์ตาม scope — หรือเท่ากับ DASHBOARD_TOKEN (สิทธิ์ admin)
 *   คุกกี้ grock_session (โหมด token หลังล็อกอินที่ /login) → admin
 *   HTTP Basic Auth เมื่อตั้ง AUTH_PASSWORD (ใช้กับทุก path: หน้าเว็บ, API, SSE, ไฟล์ 3 มิติ)
 *   ไม่ตั้งอะไรเลย (AUTH=none) = เปิดใช้ในเครื่อง
 *   เดาผิด (Bearer/Basic/ล็อกอิน) ถูกนับต่อ IP → ครบ LOGIN_MAX_FAILS ใน LOGIN_WINDOW_MIN นาที ตอบ 429
 *   IP ที่ถูกพัก: โทเคนใน API_TOKENS และคุกกี้เซสชัน (สุ่มยาว/เซ็นแล้ว เดาไม่ได้) ยังใช้ได้ — ไม่งั้นเว็บอื่นที่ยิงรหัสผิดจะล็อก Hermes/CLI ที่ใช้ IP เดียวกัน
 *   ส่วนรหัสผ่าน (Basic/ล็อกอิน) และ DASHBOARD_TOKEN ถูกพักทั้งหมดแม้ถูกต้อง (กันเดาแบบขนาน)
 */
function authenticate(req) {
  const h = String(req.headers.authorization || "");
  const ip = clientIp(req);
  const limited = loginLimiter.check(ip);
  const blocked = limited.ok ? null : { status: 429, bearer: true, error: `เดาโทเคน/รหัสผ่านผิดหลายครั้ง — ลองใหม่ใน ${limited.retryAfterSec} วินาที`, retryAfterSec: limited.retryAfterSec };
  const fail = (res) => { loginLimiter.fail(ip); return res; };
  if (/^Bearer\s/i.test(h)) {
    const presented = h.slice(7).trim();
    const info = lookupToken(API_TOKENS, presented);
    if (info) return { kind: "token", name: info.name, scope: info.scope };
    if (blocked) return blocked;
    if (AUTH.mode === "token" && AUTH.token && safeEq(presented, AUTH.token)) return { kind: "dashboard", name: "dashboard", scope: "admin" };
    return fail({ status: 401, bearer: true, error: API_TOKENS.size || AUTH.mode === "token" ? "โทเคนไม่ถูกต้อง" : "เซิร์ฟเวอร์ยังไม่ได้ตั้ง API_TOKENS ใน .env (รูปแบบ ชื่อ:โทเคน:สิทธิ์)" });
  }
  if (AUTH.mode === "none") return { kind: "local", name: "local", scope: "admin" };
  if (sessionOk(req)) return { kind: "session", name: "dashboard", scope: "admin" };
  if (blocked) return blocked;
  if (h.startsWith("Basic ")) { if (basicOk(h)) return { kind: "basic", name: AUTH_USER, scope: "admin" }; return fail({ status: 401, bearer: AUTH.mode === "token", error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }); }
  // ข้อความนี้คนนอก/บอตเห็นได้ (ทุกพาธที่ไม่ใช่หน้าเว็บ) → ไม่เอ่ยชื่อตัวแปรลับหรือ .env วิธีตั้งค่าอยู่ใน docs/10-online.md §4
  if (AUTH.mode === "token") return { status: 401, bearer: true, login: true, error: "ต้องล็อกอินก่อน — เปิดหน้า /login หรือส่งหัว Authorization: Bearer" };
  return { status: 401, bearer: false, error: "ต้องใส่ชื่อผู้ใช้และรหัสผ่าน (ตั้งใน .env: AUTH_USER / AUTH_PASSWORD) หรือส่ง Authorization: Bearer <โทเคนใน API_TOKENS>" };
}
/** ชื่อแหล่งที่สั่งงานสำหรับบันทึกใน job.source */
const sourceOf = (auth) => (auth.kind === "token" ? auth.name : auth.kind === "basic" ? `web:${auth.name}` : auth.kind === "session" || auth.kind === "dashboard" ? "web:dashboard" : "local");

// ---------- หน้า login (โหมด token) ----------
function readRawBody(req, max = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > max) { reject(new orch.HttpError(413, "body ใหญ่เกินไป")); req.destroy(); } });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}
async function handleLogin(req, res, url) {
  const secure = isHttps(req);
  if (AUTH.mode !== "token") {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", ...SEC_HEADERS });
    return res.end("หน้า login ใช้เมื่อตั้ง DASHBOARD_PASSWORD หรือ DASHBOARD_TOKEN (AUTH=token) เท่านั้น");
  }
  const html = (status, opts) => { res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...SEC_HEADERS }); res.end(loginPageHtml({ password: !!AUTH.loginPassword, ...opts })); };
  if (req.method === "GET") {
    if (sessionOk(req)) { res.writeHead(302, { Location: safeNext(url.searchParams.get("next")), ...SEC_HEADERS }); return res.end(); }
    return html(200, { next: safeNext(url.searchParams.get("next")) });
  }
  if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" });
  const ct = String(req.headers["content-type"] || "").toLowerCase();
  if (!originMatchesHost(req)) { // ฟอร์มจากเว็บอื่น (login CSRF) — ไม่นับเป็นการเดาผิด จึงทำให้ IP เราถูกพักไม่ได้
    return ct.startsWith("application/json") ? sendJson(res, 403, { error: "ล็อกอินได้จากหน้าเว็บนี้เท่านั้น" }) : html(403, { error: "ล็อกอินได้จากหน้าเว็บนี้เท่านั้น", next: "/" });
  }
  const ip = clientIp(req);
  const what = AUTH.loginPassword ? "รหัสผ่าน" : "โทเคน"; // คำที่ใช้ในข้อความ
  const raw = await readRawBody(req);
  let token = "", next = "/", wantsJson = ct.startsWith("application/json");
  if (wantsJson) { try { const b = JSON.parse(raw || "{}"); token = String(b.password ?? b.token ?? ""); next = safeNext(b.next); } catch { return sendJson(res, 400, { error: "JSON ไม่ถูกต้อง" }); } }
  else { const p = new URLSearchParams(raw); token = String(p.get("password") ?? p.get("token") ?? ""); next = safeNext(p.get("next")); }
  const limited = loginLimiter.check(ip);
  if (!limited.ok) {
    const msg = `เดา${what}ผิดหลายครั้ง — ลองใหม่ใน ${limited.retryAfterSec} วินาที`;
    res.setHeader("Retry-After", String(limited.retryAfterSec));
    return wantsJson ? sendJson(res, 429, { error: msg }) : html(429, { error: msg, next });
  }
  const secretOk = (v) => Boolean((AUTH.token && safeEq(v, AUTH.token)) || (AUTH.loginPassword && safeEq(v, AUTH.loginPassword)));
  if (!token.trim() || !secretOk(token.trim())) {
    const after = loginLimiter.fail(ip);
    bus.log(`🔒 ล็อกอินไม่สำเร็จจาก ${ip}${after.ok ? ` (เหลืออีก ${after.remaining} ครั้ง)` : " — ถูกพักชั่วคราว"}`, { level: "warn" });
    const msg = after.ok ? `${what}ไม่ถูกต้อง (ลองได้อีก ${after.remaining} ครั้ง)` : `${what}ไม่ถูกต้อง — ถูกพักชั่วคราว ${after.retryAfterSec} วินาที`;
    return wantsJson ? sendJson(res, 401, { error: msg }) : html(401, { error: msg, next });
  }
  loginLimiter.reset(ip);
  const cookie = setCookieHeader(makeCookieValue(SESSION_SECRET, { ttlMs: AUTH.sessionMs }), { maxAgeSec: Math.floor(AUTH.sessionMs / 1000), secure });
  bus.log(`🔓 ล็อกอินสำเร็จจาก ${ip}`);
  if (wantsJson) { res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": cookie, "Cache-Control": "no-store", ...SEC_HEADERS }); return res.end(JSON.stringify({ ok: true, next })); }
  res.writeHead(303, { Location: next, "Set-Cookie": cookie, "Cache-Control": "no-store", ...SEC_HEADERS });
  return res.end();
}
function handleLogout(req, res) {
  const cookie = clearCookieHeader({ secure: isHttps(req) });
  const wantsJson = String(req.headers.accept || "").includes("application/json") || String(req.headers["content-type"] || "").startsWith("application/json");
  if (wantsJson) { res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": cookie, "Cache-Control": "no-store", ...SEC_HEADERS }); return res.end(JSON.stringify({ ok: true })); }
  res.writeHead(303, { Location: AUTH.mode === "token" ? "/login" : "/", "Set-Cookie": cookie, "Cache-Control": "no-store", ...SEC_HEADERS });
  return res.end();
}
const cleanText = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
// X-Robots-Tag: แดชบอร์ดส่วนตัว ไม่ให้เครื่องมือค้นหาเก็บหน้าใด ๆ (รวมหน้า /login) เข้าดัชนี
const SEC_HEADERS = { "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN", "Referrer-Policy": "same-origin", "X-Robots-Tag": "noindex, nofollow" };
const jobHits = []; // timestamps ของการส่งโจทย์จากภายนอก (rate limit แบบง่าย)
function jobRateOk() { const now = Date.now(); while (jobHits.length && now - jobHits[0] > 600_000) jobHits.shift(); if (jobHits.length >= JOB_RATE_LIMIT) return false; jobHits.push(now); return true; }
// กัน DNS-rebinding/CSRF: รับเฉพาะ Host ที่เป็น localhost หรืออยู่ใน ALLOWED_HOSTS และ POST ต้องเป็น JSON
//   HOST เป็น loopback → ตรวจเสมอ · HOST อื่น (0.0.0.0 ใน Docker/VPS) → ตรวจเมื่อตั้ง ALLOWED_HOSTS (ไม่ตั้ง = รับทุก Host เพราะผู้ใช้ตั้งใจเปิด interface นั้นและมีการล็อกอินแล้ว)
/** Host ของคำขอไม่อยู่ในรายการที่ยอมรับ → { status: 403, error } — ตรวจทุก path ตั้งแต่ต้น handleRequest (รวม /login และการพาไปหน้า login)
 *   ไม่งั้นโดเมนแปลกที่ชี้มาพอร์ตนี้ (quick tunnel ที่เผลอเปิด, ชื่อโฮสต์ใหม่ใน tunnel) จะแสดงหน้าใส่รหัสโดยไม่ผ่าน Cloudflare Access */
function hostDenied(req) {
  if (!(LOOPBACK.has(HOST) || ALLOWED_HOSTS.length)) return null; // ทุก method (GET ก็อ่านไฟล์โปรเจกต์ได้ จึงต้องกัน DNS rebinding ด้วย)
  const host = hostOf(req);
  const ok = LOOPBACK.has(host) || host === String(HOST).toLowerCase() || ALLOWED_HOSTS.some((h) => (h.startsWith(".") ? host.endsWith(h) || host === h.slice(1) : host === h));
  return ok ? null : { status: 403, error: `Host "${host}" ไม่ได้รับอนุญาต — เพิ่มใน ALLOWED_HOSTS ใน .env แล้วรีสตาร์ต` };
}
function requestAllowed(req) {
  const denied = hostDenied(req);
  if (denied) return denied;
  if (req.method !== "POST") return null;
  const ct = String(req.headers["content-type"] || "").toLowerCase();
  if (!ct.startsWith("application/json")) return { status: 415, error: "ต้องส่ง Content-Type: application/json" };
  return null;
}

// คีย์ของผู้ให้บริการในตัวที่ตั้งจากหน้า /settings (data/secrets.json) → process.env เฉพาะที่ .env ไม่ได้ตั้ง — ต้องก่อนเลือกโหมดและก่อน imageConfig()/storageConfig()
const SECRETS_APPLIED = applySecretsToEnv();
integ.refreshAgentTools([...state.agents.values()]); // ต่อท้าย mcp:<id> ในรายชื่อเครื่องมือของพนักงาน (แสดงบน dashboard)
// สมอง (BRAIN): ตรวจ CLI/การล็อกอินก่อนเลือกโหมด แล้วตรวจซ้ำทุก 5 นาที · โควตาหมด/ล็อกอินหลุด/กลับมาใช้ได้ → แจ้งหน้าเว็บ + บันทึกกิจกรรม
await brain.refresh();
brain.startAutoRefresh();
state.online.brain = brain.view();
brain.onChange((ev) => {
  state.online.brain = brain.view();
  bus.publish("brain.updated", { brain: state.online.brain });
  const label = brain.LABELS[ev.id] || ev.id;
  if (ev.type === "cooling") bus.log(`🧠 ${label} โควตาหมด — พักถึง ${new Date(ev.until).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })} แล้วใช้สมองตัวถัดไป${state.online.brain.active ? ` (${brain.LABELS[state.online.brain.active]})` : " — ไม่มีตัวถัดไป"}`, { level: "warn" });
  else if (ev.type === "unavailable") bus.log(`🧠 ${label} ใช้ไม่ได้: ${ev.reason}`, { level: "warn" });
  else if (ev.type === "recovered") bus.log(`🧠 ${label} กลับมาใช้ได้แล้ว`);
});
// เลือกโหมดเริ่มต้น: MODE=live|sim|auto (auto = live ถ้ามีสมองที่ใช้ได้, ไม่งั้น sim)
const MODE = (process.env.MODE || "auto").toLowerCase();
state.mode = MODE === "live" ? "live" : MODE === "sim" ? "sim" : liveAvailable() ? "live" : "sim";

const DEMO_GOALS = [
  "วางแผนนำ AI มาใช้ในฝ่ายบริการลูกค้าขององค์กรภายใน 90 วัน พร้อมตัวชี้วัดความสำเร็จ",
  "ออกแบบระบบ dashboard ติดตามยอดขายรายวันสำหรับร้านค้าออนไลน์ พร้อมต้นแบบโค้ด",
  "จัดทำข้อเสนอโครงการลดต้นทุนพลังงานในโรงงานขนาดกลาง",
  "สร้างแผนการตลาดเปิดตัวแอปสั่งอาหารสำหรับพนักงานออฟฟิศในกรุงเทพฯ",
  "เขียนสคริปต์อัตโนมัติสรุปอีเมลลูกค้าประจำวันและจัดลำดับความเร่งด่วน",
];
let demoIndex = 0;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg", // office3d character textures
  ".jpeg": "image/jpeg",
  ".webp": "image/webp", // office3d/portraits/ ที่ผู้ใช้วางเอง
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

// ภาพใบหน้าพนักงานที่ผู้ใช้วางเอง: public/office3d/portraits/<jobId|agentId>.png|webp|jpg (docs/09-office3d.md §8)
// แดชบอร์ดถาม GET /api/portraits ครั้งเดียวตอนเปิดหน้า แทนการลองโหลดทีละคน (ไม่มีไฟล์ = 404 เจ็ดครั้งใน console ทุกครั้งที่เปิด)
// ?v=<mtime> ทำให้เปลี่ยนไฟล์แล้วรีเฟรชหน้าก็เห็นภาพใหม่ทันที ไม่ต้องรีสตาร์ตเซิร์ฟเวอร์
const PORTRAIT_DIR = path.join(PUBLIC_DIR, "office3d", "portraits");
const PORTRAIT_EXT = [".png", ".webp", ".jpg", ".jpeg"]; // ลำดับ = ลำดับที่เลือกเมื่อมีหลายไฟล์ชื่อเดียวกัน
function listPortraits() {
  let names;
  try { names = fs.readdirSync(PORTRAIT_DIR); } catch { return {}; }
  const out = {};
  for (const ext of PORTRAIT_EXT) {
    for (const f of names) {
      if (path.extname(f).toLowerCase() !== ext) continue;
      const key = path.basename(f, path.extname(f)).toLowerCase();
      if (!/^[a-z0-9_-]{1,64}$/.test(key) || out[key]) continue;
      try {
        const st = fs.statSync(path.join(PORTRAIT_DIR, f));
        if (st.isFile() && st.size > 0) out[key] = `/office3d/portraits/${encodeURIComponent(f)}?v=${Math.round(st.mtimeMs)}`;
      } catch { /* ไฟล์หายระหว่างอ่าน */ }
    }
  }
  return out;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SEC_HEADERS });
  res.end(body);
}

function readBody(req, max = 1_000_000) { // max = ความยาว body สูงสุด (ไฟล์แนบ base64 ใช้ค่าที่ใหญ่กว่า)
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > max) {
        reject(new orch.HttpError(413, "body ใหญ่เกินไป"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new orch.HttpError(400, "JSON ไม่ถูกต้อง"));
      }
    });
    req.on("error", reject);
  });
}

const PAGES = { "/": "/index.html", "/settings": "/settings.html", "/backlog": "/backlog.html", "/routines": "/routines.html", "/knowledge": "/knowledge.html", "/businesses": "/businesses.html", "/interview": "/interview.html" }; // /settings = หน้าเชื่อมต่อ API/MCP · /backlog = งานค้าง · /routines = งานประจำ · /knowledge = ความรู้บริษัท + ความจำ
/**
 * พาธนี้เป็น "หน้าเว็บ" ของแดชบอร์ดไหม (PAGES หรือไฟล์ .html ที่มีจริงใน public/ เช่น /office3d/index.html)
 *   ยังไม่ล็อกอิน: เฉพาะหน้าเว็บถูกพาไป /login — พาธอื่น (/app.js, /wp-admin/…, /.env ที่บอตชอบลอง) ได้ 401 เฉย ๆ
 *   ไม่ให้ทุก URL ไหลไปหน้าใส่รหัส ซึ่งเป็นหน้าตาแบบชุดเว็บหลอกเอารหัส (docs/10-deploy-tunnel.md §4)
 */
function isPagePath(pathname) {
  if (Object.hasOwn(PAGES, pathname)) return true;
  if (path.extname(pathname).toLowerCase() !== ".html") return false;
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  return file.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(file);
}
function serveStatic(req, res, pathname) {
  const rel = PAGES[pathname] || pathname;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: "forbidden" });
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: "ไม่พบไฟล์" });
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache", ...SEC_HEADERS });
    res.end(data);
  });
}

// ---------- SSE ----------
const sseClients = new Set();
function handleSse(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (event) => res.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
  // ส่ง snapshot ทั้งระบบก่อน แล้วตามด้วย log ย้อนหลัง
  send({ id: 0, ts: Date.now(), type: "snapshot", data: { ...snapshot(), requests: approvals.listRequests() } }); // SSE = ผู้ดูแลเท่านั้น (โทเคน jobs ไม่ได้รับ /api/events) จึงใส่เรื่องที่รอคนได้
  send({ id: 0, ts: Date.now(), type: "log.history", data: { events: bus.recent(400).filter((e) => e.type === "log") } });
  const listener = (event) => send(event);
  bus.on("event", listener);
  sseClients.add(res);
  const heartbeat = setInterval(() => res.write(`: ping ${Date.now()}\n\n`), 15000);
  req.on("close", () => {
    clearInterval(heartbeat);
    bus.off("event", listener);
    sseClients.delete(res);
  });
}

// ---------- Router ----------
async function handleApi(req, res, url, auth) {
  const { pathname } = url;
  const m = req.method;
  const seg = pathname.split("/").filter(Boolean); // ["api", ...]

  if (m === "GET" && pathname === "/api/state") return sendJson(res, 200, snapshot());
  if (m === "GET" && pathname === "/api/events") return handleSse(req, res);
  if (m === "GET" && pathname === "/api/logs") {
    const limit = Number(url.searchParams.get("limit") || 200);
    return sendJson(res, 200, { events: bus.recent(limit).filter((e) => e.type === "log") });
  }
  if (m === "GET" && pathname === "/api/health") {
    return sendJson(res, 200, { ok: true, business: state.online.business, mode: state.mode, liveAvailable: liveAvailable(), brain: brain.view(), codeMode: codeMode(), codeLive: codeLive(), image: { provider: IMAGE.provider, live: IMAGE.live, enabled: IMAGE.enabled, roles: IMAGE.roles, maxPerTask: IMAGE.maxPerTask }, integrations: { enabled: integ.INTEGRATIONS_ENABLED, servers: integ.listIntegrations().length, connected: integ.poolSize() }, clients: sseClients.size, uptimeMs: Date.now() - state.startedAt });
  }

  const remote = isRemote(req);
  if (remote && (m === "POST") && (pathname === "/api/projects" || pathname === "/api/projects/reload")) {
    throw new orch.HttpError(403, "การลงทะเบียน/โหลดโปรเจกต์ใหม่ทำได้เฉพาะจากเครื่องที่รันเซิร์ฟเวอร์ (localhost) เท่านั้น");
  }
  const external = remote || auth.kind === "token"; // โทเคนจากระบบภายนอกนับเป็นภายนอกเสมอ แม้เรียกจาก localhost
  if (external && m === "POST" && (pathname === "/api/jobs" || pathname === "/api/demo") && !jobRateOk()) {
    throw new orch.HttpError(429, `ส่งโจทย์จากภายนอกได้ไม่เกิน ${JOB_RATE_LIMIT} โจทย์ต่อ 10 นาที (ปรับที่ JOB_RATE_LIMIT ใน .env)`);
  }
  if (m === "POST" && pathname === "/api/jobs") {
    const body = await readBody(req);
    const files = Array.isArray(body.files) ? body.files.filter((f) => typeof f === "string" && f.trim() && f.length <= 260).slice(0, 10) : [];
    const projectId = typeof body.project === "string" && body.project.trim() ? body.project.trim() : null;
    const requestedBy = cleanText(body.requestedBy, 120);
    let plan = null;
    if (body.plan !== undefined && body.plan !== null) { // แผนจากผู้จัดการใหญ่ภายนอก (เช่น Hermes) — ตรวจก่อนรับ
      try { plan = validateExternalPlan(body.plan); } catch (err) { throw new orch.HttpError(400, err.message); }
    }
    let webhookUrl = null;
    if (body.webhookUrl !== undefined && body.webhookUrl !== null && body.webhookUrl !== "") {
      const v = checkWebhookUrl(body.webhookUrl);
      if (v.error) throw new orch.HttpError(400, v.error);
      webhookUrl = v.url;
    }
    const attachments = rethrowStatus(() => uploads.resolveAttachments(body.attachments)); // id จาก POST /api/uploads (ตรวจว่ามีจริง ≤ 4 ไฟล์)
    if (auth.kind === "token") { // งบรายวันต่อโทเคน (TOKEN_DAILY_USD) — ยอดที่บันทึกแล้ววันนี้ + โจทย์ที่กำลังวิ่งของโทเคนนี้
      const b = dailyBudget(auth.name);
      if (!b.ok) throw new orch.HttpError(429, `โทเคน "${auth.name}" ใช้งบรายวันครบแล้ว (ใช้ไป $${b.used.toFixed(4)} จากงบ $${b.limit.toFixed(2)} ต่อวัน) — รอวันถัดไป หรือเพิ่ม TOKEN_DAILY_USD ใน .env แล้วรีสตาร์ต`);
    }
    // ไม่ได้เลือกโปรเจกต์ = กัปตันคัดแยกเอง (docs/26-routing.md) · autoRoute: false = งานทั่วไปแน่นอน
    const job = orch.submitJob(body.goal, { projectId, files, plan, requestedBy, webhookUrl, attachments, reviewPlan: body.reviewPlan === true, voice: body.voice === true, autoRoute: body.autoRoute !== false, source: sourceOf(auth), sourceKind: auth.kind });
    return sendJson(res, 202, { job }); // 202 = รับแล้ว กัปตันกำลังวางแผน (ติดตามทาง SSE หรือ GET /api/jobs/:id) · reviewPlan = หยุดที่การ์ดแผนก่อนเริ่ม
  }
  if (m === "POST" && seg[1] === "jobs" && seg[2] && seg[3] === "factcheck" && !seg[4]) { // 🔎 ตรวจข้อเท็จจริงของผลงาน (เบื้องหลัง → job.updated) — ผู้ดูแลเท่านั้น
    await readBody(req);
    return sendJson(res, 202, { job: rethrowStatus(() => startFactCheck(decodeURIComponent(seg[2]), { live: state.mode === "live", by: sourceOf(auth) })) });
  }
  if (m === "POST" && seg[1] === "jobs" && seg[2] && seg[3] === "plan") { // การ์ดแผน (docs/19-plan-review.md): /plan = อนุมัติ (+ แผนที่แก้) · /plan/cancel = ยกเลิกโจทย์ก่อนเริ่ม — ผู้ดูแลเท่านั้น
    const body = await readBody(req);
    const id = decodeURIComponent(seg[2]);
    if (seg[4] === "cancel" && !seg[5]) return sendJson(res, 200, { job: orch.cancelPlan(id, { reason: cleanText(body.reason, 300), by: sourceOf(auth) }) });
    if (!seg[4]) return sendJson(res, 202, orch.approvePlan(id, { tasks: Array.isArray(body.tasks) ? body.tasks : undefined, by: sourceOf(auth) }));
  }
  if (pathname === "/api/stt" || pathname === "/api/stt/warm" || pathname === "/api/stt/words") { // พูดสั่งงาน (docs/22-voice.md): GET สถานะ · POST /warm อุ่นโมเดล · POST { data: base64 } → { text } · GET/PUT /words คำเฉพาะ — เสียงไม่ออกนอกเครื่อง
    if (m === "GET" && pathname === "/api/stt") return sendJson(res, 200, await stt.status());
    if (m === "POST" && pathname === "/api/stt/warm") { await readBody(req); return sendJson(res, 202, await rethrowStatusAsync(() => stt.warm())); }
    if (pathname === "/api/stt/words") { // ผู้ดูแลเท่านั้น (โทเคน jobs ถูกกันโดย scopeAllows)
      if (m === "GET") return sendJson(res, 200, { words: stt.getWords(), prompt: stt.promptOf(), max: stt.MAX_WORDS });
      if (m === "PUT") {
        const body = await readBody(req, 32 * 1024);
        const list = rethrowStatus(() => stt.setWords(body.words));
        bus.log(`🎤 คำเฉพาะสำหรับแปลงเสียง: ${list.length} คำ (โดย ${sourceOf(auth)})`);
        return sendJson(res, 200, { words: list, prompt: stt.promptOf(), max: stt.MAX_WORDS });
      }
    }
    if (m === "POST" && pathname === "/api/stt") {
      if (external && !jobRateOk()) throw new orch.HttpError(429, `แปลงเสียงจากภายนอกได้ไม่เกิน ${JOB_RATE_LIMIT} ครั้งต่อ 10 นาที`);
      const body = await readBody(req, Math.ceil(stt.STT_MAX_BYTES * 1.37) + 8192);
      return sendJson(res, 200, await rethrowStatusAsync(() => stt.transcribe(body)));
    }
  }
  if (m === "POST" && pathname === "/api/uploads") { // ไฟล์แนบ: JSON { name, data: base64 } (คง Content-Type JSON ไว้กัน CSRF) → { upload: { id, name, mime, kind, bytes } }
    if (external && !jobRateOk()) throw new orch.HttpError(429, `อัปโหลดจากภายนอกได้ไม่เกิน ${JOB_RATE_LIMIT} ครั้งต่อ 10 นาที`);
    const body = await readBody(req, Math.ceil(uploads.UPLOAD_MAX_BYTES * 1.37) + 8192);
    const upload = rethrowStatus(() => uploads.saveUpload(body, { by: sourceOf(auth) }));
    bus.log(`📎 รับไฟล์แนบ ${upload.name} (${(upload.bytes / 1024).toFixed(0)} KB) จาก ${sourceOf(auth)}`);
    return sendJson(res, 201, { upload });
  }
  if (m === "GET" && seg[1] === "uploads" && seg[2] && seg[3] === "file" && !seg[4]) { // ดูไฟล์แนบ: ภาพเปิดในแท็บ · PDF/ข้อความ = ดาวน์โหลด (ไม่ให้เบราว์เซอร์ตีความบน origin นี้)
    const meta = uploads.getUpload(decodeURIComponent(seg[2]));
    if (!meta) throw new orch.HttpError(404, "ไม่พบไฟล์แนบ (หมดอายุแล้ว?)");
    const inline = meta.kind === "image";
    res.writeHead(200, { "Content-Type": meta.mime, "Content-Length": String(meta.bytes), "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(meta.name)}`, "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", "Cache-Control": "private, max-age=3600", ...SEC_HEADERS });
    return res.end(uploads.readUpload(meta));
  }
  if (m === "POST" && pathname === "/api/demo") {
    const body = await readBody(req);
    const goal = DEMO_GOALS[demoIndex++ % DEMO_GOALS.length];
    const projectId = typeof body.project === "string" && body.project.trim() ? body.project.trim() : null;
    const job = orch.submitJob(goal, { projectId, source: sourceOf(auth), sourceKind: auth.kind });
    return sendJson(res, 202, { job });
  }
  if (m === "GET" && pathname === "/api/jobs") { // รายการโจทย์ (ล่าสุดก่อน) สำหรับระบบภายนอก — ไม่รวมผลลัพธ์เต็ม (ดู GET /api/jobs/:id)
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit")) || 50));
    const status = url.searchParams.get("status");
    const jobs = [...state.jobs.values()].filter((j) => !status || j.status === status).sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
      .map(({ result, plan, ...j }) => ({ ...j, taskCount: j.taskIds.length, resultChars: (result || "").length }));
    return sendJson(res, 200, { jobs });
  }
  if (m === "GET" && seg[1] === "jobs" && seg[2] && !seg[3]) {
    return sendJson(res, 200, orch.getJobDetail(decodeURIComponent(seg[2])));
  }
  if (m === "GET" && seg[1] === "jobs" && seg[2] && seg[3] === "files") {
    // ไฟล์ผลงานของโจทย์ (ภาพจาก generate_image, result.md, tasks/*.md …): เสิร์ฟเฉพาะไฟล์ใต้โฟลเดอร์ผลงานของโจทย์นั้น (deliverables.js → resolveInRoot)
    // ผ่านการล็อกอิน/สิทธิ์โทเคนเหมือน API อื่น (ตรวจก่อนถึงตรงนี้) · ?download=1 = บังคับดาวน์โหลด
    const job = state.jobs.get(decodeURIComponent(seg[2]));
    if (!job) throw new orch.HttpError(404, "ไม่พบโจทย์");
    let rel;
    try { rel = seg.slice(4).map(decodeURIComponent).join("/"); } catch { throw new orch.HttpError(400, "พาธไฟล์ไม่ถูกต้อง"); }
    let f;
    try { f = resolveJobFile(job, rel); } catch (err) { throw new orch.HttpError(err.status || 400, err.message); }
    // HTML/SVG/XML ได้ CSP sandbox: ไฟล์ที่ใครก็เขียนลงโฟลเดอร์งานได้ (MCP, coder) จะไม่ได้รันสคริปต์บน origin ของแดชบอร์ด
    res.writeHead(200, jobFileHeaders(f, { download: url.searchParams.get("download") === "1", extra: SEC_HEADERS }));
    const stream = fs.createReadStream(f.abs);
    stream.on("error", () => { try { res.destroy(); } catch {} });
    stream.pipe(res);
    return;
  }
  if (m === "POST" && seg[1] === "jobs" && seg[2] && seg[3] === "push") {
    // ด่านอนุมัติ push ผลงานขึ้น remote เป็น branch grock/<jobId> (gitpush.js): /push = อนุมัติ, /push/reject = ไม่ push
    const body = await readBody(req);
    const id = decodeURIComponent(seg[2]);
    if (seg[4] === "reject") return sendJson(res, 200, { job: rejectPush(id, { reason: cleanText(body.reason, 300), by: sourceOf(auth) }) });
    if (!seg[4]) return sendJson(res, 202, { job: approvePush(id, { note: cleanText(body.note, 300), by: sourceOf(auth) }) });
  }
  if (m === "GET" && pathname === "/api/agents") { // รายชื่อทีม + ตำแหน่ง + หน้าที่ (ให้ผู้จัดการใหญ่ภายนอกเลือก agentId/role ตอนวางแผน)
    const agents = [...state.agents.values()].map((a) => ({ id: a.id, name: a.name, nick: a.nick, role: a.role, roleLabel: a.roleLabel, emoji: a.emoji, duties: a.duties, model: a.model, tools: a.tools, status: a.status, canAssign: a.role !== "captain" }));
    return sendJson(res, 200, { agents, roles: [...new Set(agents.filter((a) => a.canAssign).map((a) => a.role))] });
  }
  if (m === "GET" && pathname === "/api/portraits") return sendJson(res, 200, { portraits: listPortraits() }); // { <jobId|agentId>: URL } ของไฟล์ใน office3d/portraits/
  if (m === "GET" && pathname === "/api/projects") return sendJson(res, 200, { projects: listProjects() });
  if (m === "POST" && pathname === "/api/projects") {
    const body = await readBody(req);
    let entry;
    try {
      entry = registerProject(body.id, body.path, { name: body.name });
    } catch (err) {
      throw new orch.HttpError(400, err.message);
    }
    bus.publish("projects.updated", { projects: listProjects() });
    bus.log(`📁 ลงทะเบียนโปรเจกต์ "${entry.name || entry.id}" (${entry.path})`);
    return sendJson(res, 201, { project: entry, projects: listProjects() });
  }
  if (m === "POST" && pathname === "/api/projects/reload") {
    reloadPacks();
    bus.publish("projects.updated", { projects: listProjects() });
    return sendJson(res, 200, { ok: true, projects: listProjects() });
  }
  if (m === "GET" && seg[1] === "projects" && seg[2] && seg[3] === "context") {
    const id = decodeURIComponent(seg[2]);
    const role = url.searchParams.get("role") || "captain";
    let pack;
    try {
      pack = loadPack(id, { force: url.searchParams.get("fresh") === "1" });
    } catch (err) {
      throw new orch.HttpError(err.status || 400, err.message);
    }
    const ctx = buildProjectContext(pack, { role });
    const out = {
      id: pack.id, name: pack.name, root: pack.rootPosix, role,
      systemChars: ctx.systemChars, dataChars: ctx.dataChars, chars: ctx.chars, estTokens: Math.ceil(ctx.chars / 3),
      files: ctx.files, docsIndex: pack.docsIndex.length, tree: pack.tree.length, warnings: pack.warnings, config: pack.config,
      system: ctx.system, data: ctx.data, inputTokens: null,
    };
    if (url.searchParams.get("tokens") === "1" && apiAvailable()) {
      try {
        out.inputTokens = await countTokens({ model: WORKER_MODEL, system: [{ type: "text", text: ctx.system }], messages: [{ role: "user", content: ctx.data }] });
      } catch (err) {
        out.tokensError = err.message;
      }
    }
    return sendJson(res, 200, out);
  }
  if (m === "GET" && seg[1] === "tasks" && seg[2] && seg[3] === "patch") {
    // เนื้อหา patch ฉบับเต็มของงานแก้ไฟล์จริง (อ่านจาก .grock/out ของโปรเจกต์ — localhost เท่านั้นเหมือน API อื่น)
    return sendJson(res, 200, orch.getTaskPatch(decodeURIComponent(seg[2])));
  }
  if (m === "POST" && seg[1] === "tasks" && seg[2] && seg[3]) {
    const body = await readBody(req);
    const id = decodeURIComponent(seg[2]);
    if (seg[3] === "handoff") return sendJson(res, 200, { task: orch.handoff(id, body.agentId, body.reason) });
    if (seg[3] === "retry") return sendJson(res, 200, { task: orch.retryTask(id) });
    if (seg[3] === "cancel") return sendJson(res, 200, { task: orch.cancelTask(id) });
    // ด่านอนุมัติ patch (Developer แก้ไฟล์จริง): apply = git apply --check → git apply ในโปรเจกต์, reject = ไม่แตะไฟล์
    if (seg[3] === "apply") return sendJson(res, 200, { task: orch.applyPatch(id, { note: body.note }) });
    if (seg[3] === "reject") return sendJson(res, 200, { task: orch.rejectPatch(id, { reason: body.reason }) });
  }
  if (m === "POST" && seg[1] === "agents" && seg[2] && seg[3]) {
    const id = decodeURIComponent(seg[2]);
    if (seg[3] === "pause") return sendJson(res, 200, { agent: orch.pauseAgent(id) });
    if (seg[3] === "resume") return sendJson(res, 200, { agent: orch.resumeAgent(id) });
    if (seg[3] === "config") {
      const body = await readBody(req);
      return sendJson(res, 200, { agent: orch.configureAgent(id, body) });
    }
  }
  if (m === "POST" && pathname === "/api/settings") {
    const body = await readBody(req);
    return sendJson(res, 200, { settings: orch.updateSettings(body) });
  }
  if (m === "POST" && pathname === "/api/mode") {
    const body = await readBody(req);
    return sendJson(res, 200, { mode: orch.setMode(body.mode) });
  }
  // ระบบภายนอก (MCP) + คลังคีย์ลับ — docs/12-integrations.md §6 (ผู้ดูแลเท่านั้น: โทเคนสิทธิ์ jobs ถูกกันโดย scopeAllows แล้ว)
  if (seg[1] === "integrations" || seg[1] === "secrets") return await handleIntegrations(req, res, url, auth, seg, remote);
  if (seg[1] === "backlog") return await handleBacklog(req, res, auth, seg); // งานค้าง — docs/13-backlog.md §3 (ผู้ดูแลเท่านั้น)
  if (seg[1] === "inbox" || seg[1] === "approval-rules") return await handleInbox(req, res, auth, seg); // เรื่องที่รอคน + กฎอนุมัติ — docs/14-approvals.md (ผู้ดูแลเท่านั้น)
  if (seg[1] === "routines" || seg[1] === "brief") return await handleRoutines(req, res, seg); // งานประจำ + สรุปตอนเช้า — docs/15-routines.md (ผู้ดูแลเท่านั้น)
  if (seg[1] === "interview") return await handleInterview(req, res, auth, seg); // ซักประวัติ — docs/24-interview.md (ผู้ดูแลเท่านั้น)
  if (seg[1] === "businesses") return await handleBusinesses(req, res, url, seg); // ชุดธุรกิจ + แม่แบบรูปแบบงาน — docs/23-businesses.md (ผู้ดูแลเท่านั้น)
  if (seg[1] === "triggers") return await handleTriggers(req, res, seg); // ทริกเกอร์โหมดเฝ้าดู — docs/21-triggers.md (ผู้ดูแลเท่านั้น)
  if (m === "POST" && pathname === "/api/rules/suggest") { // คำติ → เสนอกฎ "ต้องขออนุญาต" (เสนอเท่านั้น ไม่ตั้งเอง)
    const body = await readBody(req);
    return sendJson(res, 200, suggestRules({ text: cleanText(body.text, 2000), jobId: typeof body.jobId === "string" ? body.jobId : null }));
  }
  if (["export", "audit.csv", "backup", "backups"].includes(seg[1]) && !seg[2]) return await handleData(req, res, url); // สำรอง/ส่งออก — docs/16-data.md (ผู้ดูแลเท่านั้น)
  if (seg[1] === "knowledge" || seg[1] === "memory") return await handleKnowledge(req, res, url, auth, seg); // ความรู้บริษัท + ความจำรายตัว — docs/17-knowledge.md (ผู้ดูแลเท่านั้น)
  if (m === "GET" && pathname === "/api/search") { // ค้นหาทั้งระบบ — โทเคน jobs เห็นเฉพาะโจทย์/งาน/ไฟล์ผลงาน (ที่ GET /api/jobs* อ่านได้อยู่แล้ว)
    if (!finder.searchAvailable()) throw new orch.HttpError(503, "ดัชนีค้นหาใช้ไม่ได้ (node:sqlite ไม่มี FTS5) — ดู log ตอนเริ่มเซิร์ฟเวอร์");
    const visible = auth.kind === "token" && auth.scope !== "admin" ? ["job", "task", "file"] : finder.KINDS;
    const want = String(url.searchParams.get("kinds") || "").split(",").map((s) => s.trim()).filter(Boolean);
    return sendJson(res, 200, finder.search(url.searchParams.get("q"), { kinds: want.length ? visible.filter((k) => want.includes(k)) : visible, perKind: Math.max(1, Math.min(50, Number(url.searchParams.get("limit")) || 8)) }));
  }
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

// ---------- ความรู้บริษัท + ความจำรายตัว (server/knowledge.js) ----------
async function handleKnowledge(req, res, url, auth, seg) {
  const m = req.method;
  const by = auth.kind === "basic" ? `web:${auth.name}` : auth.kind === "local" ? "local" : "dashboard";
  if (seg[1] === "knowledge") {
    if (m === "GET" && !seg[2]) return sendJson(res, 200, kb.knowledgeView());
    if (m === "PUT" && !seg[2]) { const body = await readBody(req); return sendJson(res, 200, rethrowStatus(() => kb.saveKnowledge(body, { by }))); }
    if (m === "POST" && seg[2] === "import" && !seg[3]) { const body = await readBody(req); return sendJson(res, 201, rethrowStatus(() => kb.importKnowledge(body, { by }))); }
    return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  }
  const agentId = seg[2] ? decodeURIComponent(seg[2]) : "";
  if (m === "GET" && !agentId) {
    const mem = kb.allMemory();
    const agents = [...state.agents.values()].map((a) => ({ id: a.id, name: a.name, nick: a.nick, emoji: a.emoji, role: a.role, roleLabel: a.roleLabel, ...(mem[a.id] || { rev: 0, items: [] }) }));
    return sendJson(res, 200, { agents, enabled: kb.MEMORY_ENABLED, maxItems: kb.MEMORY_MAX_ITEMS, itemMax: kb.MEMORY_ITEM_MAX, projects: listProjects().map((p) => ({ id: p.id, name: p.name })) });
  }
  if (!state.agents.has(agentId)) throw new orch.HttpError(404, `ไม่พบพนักงาน "${agentId}"`);
  const itemId = seg[3] ? decodeURIComponent(seg[3]) : "";
  // projectId = ความจำใช้เฉพาะงานของโปรเจกต์นั้น (ต้องเป็นโปรเจกต์ที่ลงทะเบียนไว้) · ว่าง = ทุกงาน
  const scopeOk = (pid) => { if (pid && !listProjects().some((p) => p.id === pid)) throw new orch.HttpError(400, `ไม่พบโปรเจกต์ "${String(pid).slice(0, 40)}"`); };
  if (m === "POST" && !itemId) { const body = await readBody(req); scopeOk(body.projectId); return sendJson(res, 201, rethrowStatus(() => kb.addMemory(agentId, body.text, { source: { by: "user" }, rev: body.rev, projectId: body.projectId }))); }
  if (m === "PUT" && itemId) { const body = await readBody(req); scopeOk(body.projectId); return sendJson(res, 200, rethrowStatus(() => kb.updateMemory(agentId, itemId, body))); }
  if (m === "DELETE" && itemId) return sendJson(res, 200, rethrowStatus(() => kb.forgetMemory(agentId, itemId, { rev: url.searchParams.get("rev") ?? undefined })));
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

// ---------- สำรอง/ส่งออก (server/backup.js, server/export.js) ----------
const fileStamp = () => { const d = new Date(); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
async function handleData(req, res, url) {
  const m = req.method;
  const seg = url.pathname.split("/")[2];
  if (m === "GET" && seg === "export") { // ดาวน์โหลด JSON ทั้งระบบ (ไม่มีคีย์ลับ)
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="grock-export-${fileStamp()}.json"`, "Cache-Control": "no-store", ...SEC_HEADERS });
    return res.end(JSON.stringify(exportJson(), null, 2));
  }
  if (m === "GET" && seg === "audit.csv") { // audit ย้อนหลัง ?days=30 (UTF-8 BOM + CRLF เปิดใน Excel ได้)
    const days = Math.max(1, Math.min(3650, Number(url.searchParams.get("days")) || 30));
    const out = await auditCsv({ days });
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="grock-audit-${days}d-${fileStamp()}.csv"`, "Cache-Control": "no-store", "X-Audit-Rows": String(out.rows), ...(out.truncated ? { "X-Audit-Truncated": "1" } : {}), ...SEC_HEADERS });
    return res.end(out.csv);
  }
  if (m === "GET" && seg === "backups") return sendJson(res, 200, { root: BACKUP_ROOT(), backups: listBackups(), stateDb: Boolean(stateDb) });
  if (m === "POST" && seg === "backup") { // สำรองลงดิสก์ของเครื่องที่รันเซิร์ฟเวอร์ — กู้คืนทำผ่าน CLI ตอนเซิร์ฟเวอร์ปิด (node tools/grock.mjs restore <โฟลเดอร์>)
    const body = await readBody(req);
    let r;
    try { r = await createBackup({ all: body.all === true }); } catch (err) { throw new orch.HttpError(err.status || 500, `สำรองไม่สำเร็จ: ${err.message}`); }
    bus.log(`💾 สำรองข้อมูลแล้ว → ${r.dir} (${r.manifest.files.length} ไฟล์${r.manifest.counts ? `, ${r.manifest.counts.jobs} โจทย์` : ""})`);
    return sendJson(res, 201, { dir: r.dir, name: path.basename(r.dir), createdAt: r.manifest.createdAt, counts: r.manifest.counts, files: r.manifest.files.length, bytes: r.manifest.bytes, excluded: r.manifest.excluded });
  }
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

// ---------- งานประจำ (server/routines.js) + สรุปตอนเช้า (server/brief.js) ----------
async function handleRoutines(req, res, seg) {
  const m = req.method;
  if (seg[1] === "brief") {
    if (m === "GET" && !seg[2]) return sendJson(res, 200, { latest: brief.latestBrief(), history: brief.briefHistory() });
    if (m === "POST" && !seg[2]) { // "สรุปตอนนี้" — แสดงบนแดชบอร์ด (notify: true = ส่ง Telegram ด้วย)
      const body = await readBody(req);
      return sendJson(res, 201, { brief: brief.createBrief({ by: "manual", notify: body.notify === true }) });
    }
    return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  }
  const id = seg[2] ? decodeURIComponent(seg[2]) : "";
  if (m === "GET" && !id) return sendJson(res, 200, routines.apiView());
  if (m === "POST" && !id) {
    const body = await readBody(req);
    return sendJson(res, 201, { routine: routines.viewRoutine(rethrowStatus(() => routines.createRoutine(body))) });
  }
  if (!id) return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  if (m === "PUT" && !seg[3]) {
    const body = await readBody(req);
    return sendJson(res, 200, { routine: routines.viewRoutine(rethrowStatus(() => routines.updateRoutine(id, body))) });
  }
  if (m === "DELETE" && !seg[3]) {
    if (!routines.deleteRoutine(id)) throw new orch.HttpError(404, "ไม่พบงานประจำนี้");
    return sendJson(res, 200, { ok: true });
  }
  if (m === "POST" && seg[3] === "run") { // รันเลย (nonce กันกดซ้ำ) — งานประจำแบบโจทย์ = สั่งโจทย์ปกติ (LIVE มีค่าใช้จ่าย)
    const body = await readBody(req);
    return sendJson(res, 202, rethrowStatus(() => routines.runNow(id, { nonce: body.nonce })));
  }
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

// ---------- เรื่องที่รอคน + กฎอนุมัติ (server/approvals.js) ----------
/** เครื่องมือที่ตั้งกฎได้: เครื่องมือของเรา + ทั้งระบบภายนอก (mcp:<id>) + เครื่องมือรายตัวที่เคยเห็นในงาน */
function approvalToolCatalog() {
  const out = [{ key: IMAGE_TOOL_DEF_NAME, label: "สร้างภาพ (generate_image)", group: "เครื่องมือของระบบ" }, { key: "remember", label: "จดความจำข้ามงาน (remember)", group: "เครื่องมือของระบบ" }];
  for (const c of integ.listIntegrations()) out.push({ key: `mcp:${c.id}`, label: `${c.name} — ทุกเครื่องมือ`, group: c.name, risky: approvals.RISKY_INTEGRATIONS.has(c.id) });
  for (const t of integ.knownToolNames()) out.push({ key: t.name, label: `${t.integrationName}: ${t.tool}`, group: t.integrationName });
  return out;
}
async function handleInbox(req, res, auth, seg) {
  const m = req.method;
  const by = auth.kind === "token" ? `token:${auth.name}` : auth.kind === "basic" ? `web:${auth.name}` : auth.kind === "local" ? "local" : "dashboard";
  if (seg[1] === "inbox") {
    if (m === "GET" && !seg[2]) return sendJson(res, 200, { requests: approvals.listRequests(), rules: approvals.rulesView() });
    if (m === "POST" && seg[2] === "digest" && !seg[3]) { // AI สรุปทุกเรื่องที่รอพร้อมคำแนะนำ (≥ 2 เรื่อง) — โมเดลไม่ว่าง 503
      const digest = await rethrowStatusAsync(() => decisions.createDigest({ live: state.mode === "live", by }));
      return sendJson(res, 200, { digest });
    }
    if (m === "POST" && seg[2] === "digest" && seg[3] === "apply" && !seg[4]) { // ทำตามการตัดสินใจที่ผู้ใช้ยืนยันแล้ว (ตรวจซ้ำทุกเรื่อง)
      const body = await readBody(req);
      return sendJson(res, 200, { results: rethrowStatus(() => decisions.applyDecisions(body.items, { handlers: decisionHandlers(auth, by) })) });
    }
    if (m === "POST" && seg[2] && seg[3] === "answer") {
      const body = await readBody(req);
      return sendJson(res, 200, { request: rethrowStatus(() => approvals.answer(decodeURIComponent(seg[2]), body, { by })) });
    }
    return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  }
  if (m === "GET" && !seg[2]) return sendJson(res, 200, { rules: approvals.rulesView(), tools: approvalToolCatalog() });
  if (m === "PUT" && !seg[2]) {
    const body = await readBody(req);
    return sendJson(res, 200, { rules: rethrowStatus(() => approvals.setRule(body.key, body.effect)) });
  }
  if (m === "POST" && seg[2] === "recommended") { // ชุดแนะนำ: ขออนุญาตก่อนเครื่องมือที่เปิดเว็บ/เขียนไฟล์/ส่งข้อความ/แก้ข้อมูลภายนอก
    const keys = integ.listIntegrations().filter((c) => approvals.RISKY_INTEGRATIONS.has(c.id)).map((c) => `mcp:${c.id}`);
    for (const k of keys) approvals.setRule(k, "ask");
    return sendJson(res, 200, { rules: approvals.rulesView(), applied: keys });
  }
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

// ---------- งานค้าง (server/backlog.js) ----------
async function handleBacklog(req, res, auth, seg) {
  const m = req.method;
  const id = seg[2] ? decodeURIComponent(seg[2]) : "";
  if (m === "GET" && !id) return sendJson(res, 200, backlog.apiView());
  if (m === "POST" && !id) {
    const body = await readBody(req);
    const item = rethrowStatus(() => backlog.addItem(body, { source: { type: "manual" } }));
    return sendJson(res, 201, { item: backlog.viewItem(item) });
  }
  if (m === "POST" && id === "from-job" && seg[3]) return sendJson(res, 200, rethrowStatus(() => backlog.itemsFromJob(decodeURIComponent(seg[3]))));
  if (!id) return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  if (m === "PUT" && !seg[3]) {
    const body = await readBody(req);
    const item = rethrowStatus(() => backlog.updateItem(id, body));
    return sendJson(res, 200, { item: backlog.viewItem(item) });
  }
  if (m === "DELETE" && !seg[3]) {
    if (!backlog.deleteItem(id)) throw new orch.HttpError(404, "ไม่พบงานค้างรายการนี้");
    return sendJson(res, 200, { ok: true });
  }
  if (m === "POST" && seg[3] === "run") { // ส่งให้ทีม AI = สั่งโจทย์ปกติ (โหมด LIVE มีค่าใช้จ่าย)
    const r = rethrowStatus(() => backlog.runItem(id, { submitJob: (goal, opts) => orch.submitJob(goal, { ...opts, source: sourceOf(auth), sourceKind: auth.kind }) }));
    return sendJson(res, 202, r);
  }
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

// ---------- ทริกเกอร์โหมดเฝ้าดู (server/triggers.js) ----------
// ---------- ซักประวัติ (server/interview.js) ----------
async function handleInterview(req, res, auth, seg) {
  const m = req.method;
  const live = state.mode === "live";
  const by = auth.kind === "token" ? `token:${auth.name}` : auth.kind === "basic" ? `web:${auth.name}` : "dashboard";
  const ruleKeys = () => approvalToolCatalog().map((t) => t.key);
  if (m === "GET" && !seg[2]) return sendJson(res, 200, interview.view({ live }));
  if (m === "GET" && seg[2] === "quick" && !seg[3]) return sendJson(res, 200, { quick: interview.quickList() });
  if (m === "POST" && seg[2] === "start") { const body = await readBody(req); interview.start({ restart: body.restart === true }); return sendJson(res, 200, interview.view({ live })); }
  if (m === "POST" && seg[2] === "answer") {
    const body = await readBody(req, 64 * 1024);
    const r = await rethrowStatusAsync(() => interview.answer({ qid: String(body.qid || ""), text: body.text, skip: body.skip === true }, { live }));
    return sendJson(res, 200, { ...interview.view({ live }), costUsd: r.costUsd });
  }
  if (m === "POST" && seg[2] === "summarize") {
    const r = await rethrowStatusAsync(() => interview.summarize({ live, ruleKeys: ruleKeys() }));
    return sendJson(res, 200, { ...interview.view({ live }), costUsd: r.costUsd });
  }
  if (m === "POST" && seg[2] === "apply") { const body = await readBody(req); const result = rethrowStatus(() => interview.apply(body, { by, ruleKeys: ruleKeys() })); return sendJson(res, 200, { ...interview.view({ live }), result }); }
  if (m === "POST" && seg[2] === "quick" && !seg[3]) { const body = await readBody(req); return sendJson(res, 201, { quick: rethrowStatus(() => interview.addQuick(body)) }); }
  if (m === "DELETE" && seg[2] === "quick" && seg[3]) { rethrowStatus(() => interview.removeQuick(decodeURIComponent(seg[3]))); return sendJson(res, 200, { ok: true }); }
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

// ---------- ชุดธุรกิจ (server/business.js) + แม่แบบรูปแบบงาน (server/patterns.js) ----------
const BUSY_JOB = new Set(["planning", "plan_review", "running", "synthesizing"]);
const RESTART_MODE = process.env.BUSINESS_RESTART === "0" ? "manual" : "auto"; // auto = สลับแล้วเปิดตัวเองใหม่ · 0 = ผู้ดูแลรีสตาร์ตเอง
async function handleBusinesses(req, res, url, seg) {
  const m = req.method;
  const id = seg[2] ? decodeURIComponent(seg[2]) : "";
  if (m === "GET" && !id) return sendJson(res, 200, { ...biz.listBusinesses(), restart: RESTART_MODE, pid: process.pid });
  if (m === "GET" && id === "pattern" && !seg[3]) return sendJson(res, 200, patterns.exportPattern({ name: url.searchParams.get("name") || "" }));
  if (m === "POST" && id === "pattern" && seg[3] === "check") { // ตรวจไฟล์แม่แบบก่อนสร้างธุรกิจ → สรุปจำนวนแต่ละส่วน
    const body = await readBody(req, patterns.MAX_PATTERN_BYTES + 4096);
    return sendJson(res, 200, { summary: patterns.summarize(rethrowStatus(() => patterns.validatePattern(body.pattern))) });
  }
  if (m === "POST" && !id) { // { name, note, from: empty | current | file, pattern? }
    const body = await readBody(req, patterns.MAX_PATTERN_BYTES + 4096);
    const from = ["current", "file"].includes(body.from) ? body.from : "empty";
    const pattern = from === "current" ? patterns.validatePattern(patterns.exportPattern()) : from === "file" ? rethrowStatus(() => patterns.validatePattern(body.pattern)) : null;
    const business = rethrowStatus(() => biz.createBusiness({ name: body.name, note: body.note, pattern }));
    bus.log(`🏢 สร้างธุรกิจ "${business.name}" (${business.id}) ${pattern ? `จากแม่แบบ${from === "current" ? `ของ ${biz.ACTIVE.name}` : ` “${pattern.name || "จากไฟล์"}”`}` : "แบบว่าง"} — ยังไม่เปิดจนกว่าจะสลับไป`);
    return sendJson(res, 201, { business, pattern: pattern ? patterns.summarize(pattern) : null });
  }
  if (!id) return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  if (m === "PUT" && !seg[3]) {
    const body = await readBody(req);
    const business = rethrowStatus(() => biz.updateBusiness(id, { name: body.name, note: body.note }));
    if (business.active) { state.online.business = { id: business.id, name: business.name }; bus.publish("business.updated", { business: state.online.business }); }
    return sendJson(res, 200, { business });
  }
  if (m === "POST" && seg[3] === "activate" && !seg[4]) {
    if (id === biz.ACTIVE.id) throw new orch.HttpError(400, "ธุรกิจนี้เปิดอยู่แล้ว");
    const busy = [...state.jobs.values()].filter((j) => BUSY_JOB.has(j.status));
    if (busy.length) throw new orch.HttpError(409, `ยังมีโจทย์ทำงานอยู่ ${busy.length} รายการ (${busy.slice(0, 3).map((j) => `“${cleanText(j.goal, 40)}”`).join(", ")}) — รอให้เสร็จหรือยกเลิกก่อนสลับธุรกิจ`);
    const business = rethrowStatus(() => biz.selectBusiness(id));
    bus.log(`🏢 สลับไปธุรกิจ "${business.name}" — ${RESTART_MODE === "auto" ? "เซิร์ฟเวอร์กำลังเปิดตัวเองใหม่" : "รีสตาร์ตเซิร์ฟเวอร์เพื่อเปิดธุรกิจนี้"}`);
    sendJson(res, 202, { business, restart: RESTART_MODE });
    if (RESTART_MODE === "auto") setTimeout(() => void restartSelf(`เปิดธุรกิจ "${business.name}"`), 300);
    return;
  }
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}
/**
 * สลับธุรกิจ = เปิดโปรเซสใหม่ด้วยคำสั่งเดิม (อ่านทะเบียนธุรกิจใหม่ตอนเริ่ม) แล้วปิดตัวเอง
 * stdout/stderr ของโปรเซสใหม่ต่อที่เดิม (logs/server.log ของ autostart) · PID ใหม่ลง logs/server.pid ผ่าน --import pidfile.mjs เดิม
 * → tools/autostart/restart-task.ps1 ยังหาโปรเซสเจอและเปิด task ใหม่ได้ตามปกติ
 */
let restarting = false;
async function restartSelf(reason) {
  if (restarting) return;
  restarting = true;
  console.log(`🔄 รีสตาร์ต: ${reason}`);
  routines.stopScheduler();
  triggers.stopPolling();
  await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); setTimeout(resolve, 2000).unref(); }); // SSE ของแดชบอร์ดหลุดแล้วต่อใหม่เอง
  await Promise.race([integ.closeAll(), new Promise((r) => setTimeout(r, 1500))]);
  stateDb?.close();
  const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { cwd: process.cwd(), env: process.env, detached: true, stdio: "inherit", windowsHide: true });
  child.unref();
  process.exit(0);
}

async function handleTriggers(req, res, seg) {
  const m = req.method;
  const id = seg[2] ? decodeURIComponent(seg[2]) : "";
  if (m === "GET" && !id) return sendJson(res, 200, triggers.apiView());
  if (m === "POST" && !id) { const body = await readBody(req); return sendJson(res, 201, rethrowStatus(() => triggers.createTrigger(body))); } // { trigger, secret } — รหัสลับ webhook แสดงครั้งเดียว
  if (!id) return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  if (m === "PUT" && !seg[3]) { const body = await readBody(req); return sendJson(res, 200, { trigger: rethrowStatus(() => triggers.updateTrigger(id, body)) }); }
  if (m === "DELETE" && !seg[3]) { if (!triggers.deleteTrigger(id)) throw new orch.HttpError(404, "ไม่พบทริกเกอร์นี้"); return sendJson(res, 200, { ok: true }); }
  if (m === "POST" && seg[3] === "test" && !seg[4]) { await readBody(req); return sendJson(res, 202, { entry: rethrowStatus(() => triggers.testTrigger(id)) }); }
  if (m === "POST" && seg[3] === "secret" && !seg[4]) { await readBody(req); return sendJson(res, 200, { secret: rethrowStatus(() => triggers.rotateSecret(id)) }); }
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

/** การกระทำของแต่ละชนิดเรื่องในการ์ดตัดสินใจรวม → ฟังก์ชันเดิมที่ปุ่มบนการ์ดเดี่ยวเรียก (decisions.applyDecisions) */
function decisionHandlers(auth, by) {
  const src = sourceOf(auth), note = "จากการ์ดตัดสินใจรวม";
  return {
    approval: (id, rec) => approvals.answer(id, { decision: rec.action }, { by }),
    question: (id, rec) => approvals.answer(id, Number.isInteger(rec.choice) ? { choice: rec.choice } : { answer: rec.answer }, { by }),
    plan: (id, rec) => (rec.action === "approve" ? orch.approvePlan(id, { by: src }) : orch.cancelPlan(id, { reason: note, by: src })),
    patch: (id, rec) => (rec.action === "apply" ? orch.applyPatch(id, { note }) : orch.rejectPatch(id, { reason: note })),
    push: (id, rec) => (rec.action === "push" ? approvePush(id, { note, by: src }) : rejectPush(id, { reason: note, by: src })),
  };
}

// ---------- ระบบภายนอก (MCP) + คลังคีย์ลับ ----------
const rethrowStatus = (fn) => { try { return fn(); } catch (err) { if (err?.status) throw new orch.HttpError(err.status, err.message); throw err; } };
const rethrowStatusAsync = async (fn) => { try { return await fn(); } catch (err) { if (err?.status) throw new orch.HttpError(err.status, err.message); throw err; } };
/** รายชื่อเครื่องมือของพนักงานเปลี่ยน (mcp:<id>) → แจ้งหน้าเว็บ */
function afterIntegrationChange() {
  integ.refreshAgentTools([...state.agents.values()], (a) => bus.publish("agent.updated", { agent: agentView(a) }));
}
function afterSecretChange(name, action) {
  if (name.startsWith("ANTHROPIC_")) resetClient(); // client ใหม่อ่านคีย์ปัจจุบัน
  if (PROVIDER_ENV_KEYS.includes(name)) bus.log(`🔑 ${action === "delete" ? "ลบ" : "ตั้ง"}คีย์ ${name} จากหน้า /settings${name === "ANTHROPIC_API_KEY" && action !== "delete" && state.mode !== "live" ? " — เปิดโหมด LIVE ได้ที่ปุ่ม “ตั้งค่า AI”" : ""}`);
}
async function handleIntegrations(req, res, url, auth, seg, remote) {
  const m = req.method;
  const local = !remote;
  // stdio = รันคำสั่งบนเครื่องที่รันเซิร์ฟเวอร์ → ตั้ง/เรียกเองได้เฉพาะจาก localhost (เว้นแต่ INTEGRATIONS_REMOTE_STDIO=1)
  const needLocalStdio = (cfg) => { if (cfg.transport !== "http" && !integ.stdioAllowed({ local })) throw new orch.HttpError(403, "ระบบแบบ stdio (รันคำสั่งบนเครื่อง) เพิ่ม/แก้/ทดสอบก่อนบันทึกได้เฉพาะจากเครื่องที่รันเซิร์ฟเวอร์ (localhost) — หรือตั้ง INTEGRATIONS_REMOTE_STDIO=1 ใน .env"); };
  if (seg[1] === "secrets") {
    const name = seg[2] ? decodeURIComponent(seg[2]) : "";
    if (m === "GET" && !name) return sendJson(res, 200, { secrets: integ.secretsView() });
    if (m === "PUT" && name) {
      const body = await readBody(req);
      let secret;
      try { secret = setSecret(name, body.value); } catch (err) { throw new orch.HttpError(400, err.message); }
      afterSecretChange(name, "set");
      return sendJson(res, 200, { secret });
    }
    if (m === "DELETE" && name) {
      const usedBy = integ.secretsView().find((s) => s.name === name)?.usedBy || [];
      if (usedBy.length && url.searchParams.get("force") !== "1") return sendJson(res, 409, { error: `คีย์ ${name} ยังถูกอ้างถึงโดย ${usedBy.join(", ")} — แก้ระบบนั้นก่อน หรือยืนยันลบทั้งที่ยังถูกอ้างถึง`, usedBy });
      if (!deleteSecret(name)) throw new orch.HttpError(404, `ไม่พบคีย์ ${name}`);
      afterSecretChange(name, "delete");
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  }
  const id = seg[2] ? decodeURIComponent(seg[2]) : "";
  if (m === "GET" && !id) return sendJson(res, 200, integ.apiView({ local }));
  if (m === "POST" && id === "test" && !seg[3]) { // ทดสอบจากค่าในฟอร์ม (ไม่บันทึก)
    const body = await readBody(req);
    const r = integ.normalizeIntegration(body, { existing: typeof body.id === "string" ? integ.getIntegration(body.id) : null });
    if (r.errors.length) throw new orch.HttpError(400, r.errors.join(" · "));
    needLocalStdio(r.config);
    return sendJson(res, 200, { ...(await integ.testIntegration(r.config, { save: false })), warnings: r.warnings });
  }
  if (m === "POST" && !id) {
    const body = await readBody(req);
    needLocalStdio(integ.normalizeIntegration(body).config);
    const r = rethrowStatus(() => integ.saveIntegration(body));
    afterIntegrationChange();
    bus.log(`🔌 เพิ่มระบบภายนอก "${r.config.name}" (${r.config.transport}) ให้ตำแหน่ง ${r.config.roles.join(", ") || "—"}`);
    return sendJson(res, 201, { server: integ.publicView(r.config), warnings: r.warnings });
  }
  if (!id) return sendJson(res, 404, { error: "ไม่พบ endpoint" });
  const existing = integ.getIntegration(id);
  if (!existing) throw new orch.HttpError(404, `ไม่พบระบบ "${id}"`);
  if (m === "PUT" && !seg[3]) {
    const body = await readBody(req);
    needLocalStdio(integ.normalizeIntegration(body, { existing }).config);
    const r = rethrowStatus(() => integ.saveIntegration(body, { replaceId: id }));
    afterIntegrationChange();
    if (existing.enabled !== r.config.enabled) bus.log(`🔌 ${r.config.enabled ? "เปิดใช้" : "ปิด"}ระบบภายนอก "${r.config.name}"`);
    return sendJson(res, 200, { server: integ.publicView(r.config), warnings: r.warnings });
  }
  if (m === "DELETE" && !seg[3]) {
    integ.deleteIntegration(id);
    afterIntegrationChange();
    bus.log(`🔌 ลบระบบภายนอก "${existing.name}"`);
    return sendJson(res, 200, { ok: true });
  }
  if (m === "POST" && seg[3] === "test") return sendJson(res, 200, await integ.testIntegration(id)); // ค่าที่บันทึกแล้ว (ผู้ดูแลในเครื่องเป็นคนตั้ง) ทดสอบจากที่ไหนก็ได้
  if (m === "POST" && seg[3] === "call") { // เรียกเครื่องมือเองเพื่อทดสอบ — มีผลข้างเคียงจริง จึงจำกัดเหมือน stdio
    if (!integ.stdioAllowed({ local })) throw new orch.HttpError(403, "การเรียกเครื่องมือเองทำได้เฉพาะจากเครื่องที่รันเซิร์ฟเวอร์ (localhost) — หรือตั้ง INTEGRATIONS_REMOTE_STDIO=1");
    const body = await readBody(req);
    const tool = typeof body.tool === "string" ? body.tool.trim().slice(0, 128) : "";
    if (!tool) throw new orch.HttpError(400, "ต้องระบุชื่อเครื่องมือ (tool)");
    const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args : {};
    const r = await integ.callIntegration(id, tool, args, { by: sourceOf(auth) });
    return sendJson(res, 200, { ok: r.ok, content: r.text, isError: r.isError, ms: r.ms, error: r.error, files: r.files || [] });
  }
  if (m === "GET" && seg[3] === "calls") return sendJson(res, 200, { calls: integ.callsOf(id) });
  return sendJson(res, 404, { error: "ไม่พบ endpoint" });
}

// ---------- สถานะถาวร (SQLite data/state.db — server/state-db.js) ----------
// เปิดก่อนรับคำขอ: โหลดโจทย์ที่จบแล้ว + งานย่อย + ตัวชี้วัดกลับมา, โจทย์ที่ค้างตอนรีสตาร์ต → failed; จากนั้นทุก event ถูกเขียนลงฐานทันที
let stateDb = null;
let restored = null;
if (process.env.STATE_DB !== "0") {
  try {
    stateDb = await openStateDb();
    stateDb.prune();
    restored = restoreState(stateDb, state);
    attachStateDb(bus, stateDb, state);
    state.online.stateDb = true;
  } catch (err) {
    console.warn(`⚠️ เปิดฐานข้อมูลสถานะ ${STATE_DB_FILE()} ไม่ได้ (${err.message}) — ทำงานในหน่วยความจำอย่างเดียว (รีสตาร์ตแล้วผลงานหาย)`);
    stateDb = null;
  }
}
state.online.auth = AUTH.mode;
state.online.business = { id: biz.ACTIVE.id, name: biz.ACTIVE.name }; // แดชบอร์ดแสดงชื่อธุรกิจที่เปิดอยู่

// เขียนผลงานกลับเข้าโปรเจกต์ (เมื่อโจทย์ผูกกับ Project Pack) — ทำงานทั้งโหมด sim และ live
attachWriter(bus, { agentNameOf: (id, pack) => displayNameFor(state.agents.get(id), pack) || "" }); // ไฟล์ใน .grock/out ใช้ชื่อเฉพาะโปรเจกต์ (project.json roles/agents .name)
attachTokenMeter(bus); // ต้นทุนของโจทย์ที่สั่งผ่านโทเคน → งบรายวัน (data/token-usage.json)
attachWebhook(bus); // โจทย์เสร็จ/ล้มเหลว → POST สรุปไปยัง JOB_WEBHOOK_URL หรือ webhookUrl ของโจทย์ (หลัง attachWriter เพื่อให้ result.md ถูกเขียนก่อน)
attachInboxNotify(bus, { listRequests: approvals.listRequests, listPlans: () => [...state.jobs.values()].filter((j) => j.status === "plan_review") }); // คำขออนุญาต/คำถาม/การ์ดแผนใหม่ → "N เรื่องรอคุณ" ไปที่ JOB_WEBHOOK_URL (Telegram ผ่าน Hermes)
backlog.attachBacklog(bus); // งานค้างที่ส่งให้ทีม: โจทย์เสร็จ → รอตรวจ, ล้มเหลว → กลับมาค้าง; QA รับพร้อมหมายเหตุ → รายการใหม่
stt.setDataDir(biz.DATA_DIR); // คำเฉพาะของธุรกิจที่เปิดอยู่ → คำใบ้ของตัวแปลงเสียง (docs/22-voice.md §1)
// ธุรกิจที่เพิ่งสร้างจากแม่แบบ: ใช้แม่แบบครั้งเดียวตอนเปิดครั้งแรก (งานประจำ/ทริกเกอร์สร้างแบบปิดไว้) — docs/23-businesses.md
{
  const pending = biz.takePendingPattern();
  if (pending) {
    let r;
    try { r = patterns.applyPattern(pending); } catch (err) { r = { knowledge: 0, routines: 0, triggers: 0, rules: 0, quick: 0, team: 0, errors: [err.message] }; }
    biz.markPatternApplied(r);
    bus.log(`🏢 ใช้แม่แบบ "${String(pending.name || "ไม่มีชื่อ").slice(0, 80)}" กับธุรกิจนี้: หัวข้อความรู้ ${r.knowledge} · งานประจำ ${r.routines} · ทริกเกอร์ ${r.triggers} · กฎขออนุมัติ ${r.rules} · งานสั่งบ่อย ${r.quick} · ทีม ${r.team} คน (งานประจำและทริกเกอร์ปิดไว้ — ตรวจแล้วเปิดที่ /routines)${r.errors.length ? ` · ข้าม ${r.errors.length} รายการ: ${r.errors.slice(0, 3).join("; ")}` : ""}`, { level: r.errors.length ? "warn" : "info" });
  }
}
// งานประจำ: ตรวจทุก 20 วินาที (โซนเวลา ROUTINES_TZ) + รันย้อนรอบที่พลาดตอนเครื่องปิด — ROUTINES=0 ปิด
const ROUTINES_START = routines.startScheduler({
  submitJob: (goal, opts) => orch.submitJob(goal, opts),
  runBrief: ({ routine }) => brief.createBrief({ by: `routine:${routine.id}`, notify: true }),
});
// ทริกเกอร์โหมดเฝ้าดู: ตรวจโฟลเดอร์ inbox ทุก TRIGGER_POLL_SEC (15) วินาที — TRIGGERS=0 ปิด (webhook /hooks/<id> ก็ไม่รับ)
triggers.startPolling({ submit: (goal, opts) => orch.submitJob(goal, { ...opts, plan: validateExternalPlan(opts.plan), source: "trigger", sourceKind: "trigger" }) });
// ไฟล์แนบเก่ากว่า UPLOAD_KEEP_DAYS ถูกลบตอนเริ่มและทุก 6 ชั่วโมง (เว้นไฟล์ของโจทย์ที่ยังวิ่งอยู่)
const pruneUploads = () => { try { const keep = new Set([...state.jobs.values()].filter((j) => ["planning", "plan_review", "running", "synthesizing"].includes(j.status)).flatMap((j) => (j.attachments || []).map((a) => a.id))); const n = uploads.pruneUploads({ keep }); if (n) bus.log(`🧹 ลบไฟล์แนบที่เก่ากว่า ${uploads.KEEP_DAYS} วัน ${n} ไฟล์`); } catch (err) { console.warn(`[uploads] ${err.message}`); } };
pruneUploads();
setInterval(pruneUploads, 6 * 3600_000).unref();
// ดัชนีค้นหา: สร้างจากโจทย์ที่โหลดจาก state.db + งานค้าง + งานประจำ แล้วตามทันด้วย event
if (await finder.openSearch()) { finder.rebuild(); finder.attachSearch(bus); }

// ---------- เครื่องมือสร้างภาพ (server/adapters/image.js) — คีย์อยู่ใน .env เท่านั้น ----------
const IMAGE = imageConfig();

// ---------- เก็บผลงานขึ้นคลาวด์ (S3-compatible: R2 ฯลฯ — server/storage.js) ----------
const STORAGE = storageConfig();
const storage = createStorage(STORAGE);
if (storage) {
  state.online.storage = STORAGE.bucket;
  attachStorage(bus, { // หลัง attachWriter: result.md/job.json ถูกเขียนลงดิสก์ก่อนแล้วค่อยอัปโหลดทั้งโฟลเดอร์
    client: storage, cfg: STORAGE, business: biz.ACTIVE.id === biz.MAIN_ID ? null : biz.ACTIVE.id, // ธุรกิจอื่นอยู่ใต้ <prefix>/<ธุรกิจ>/ บนคลาวด์
    outDirOf: (job) => getJobContext(job.id)?.outDir || null,
    tasksOf: (job) => job.taskIds.map((id) => state.tasks.get(id)).filter(Boolean),
    agentNameOf: (id) => state.agents.get(id)?.name || "",
    extraFilesOf: (job) => { const d = jobOutDir(job); return d?.kind === "workspace" ? listFilesRecursive(d.abs) : []; }, // ภาพ/manifest ของโจทย์ workspace อยู่ที่ data/out/<jobId>/
    onUploaded: async (job, { client, keyPrefix, dir }) => { // job.json ถูกสร้างใหม่พร้อม storage แล้ว → ส่งขึ้นอีกครั้งให้ตรงกัน (โปรเจกต์: อ่านจากดิสก์ที่ writer เขียนใหม่ · workspace: สร้างจากหน่วยความจำ)
      if (!job.storage?.uploaded) return;
      const body = dir
        ? await fs.promises.readFile(path.join(dir, "job.json"))
        : workspaceFiles(job, job.taskIds.map((id) => state.tasks.get(id)).filter(Boolean), { agentNameOf: (id) => state.agents.get(id)?.name || "" }).find((f) => f.rel === "job.json")?.body;
      if (!body) return;
      await putWithRetry(client, `${keyPrefix}/job.json`, body, { contentType: "application/json; charset=utf-8", attempts: STORAGE.attempts, retryMs: STORAGE.retryMs });
    },
  });
}

// ---------- push ผลงานเป็น branch grock/<jobId> (server/gitpush.js) — ต้องอนุมัติบนแดชบอร์ดก่อน ----------
attachGitGate(bus, { contextOf: (job) => { const jc = getJobContext(job.id); return jc ? { pack: jc.pack, outDirRel: jc.outDirRel } : null; } });
const pushing = new Set();
function approvePush(jobId, { note = "", by = "dashboard" } = {}) {
  const job = state.jobs.get(jobId);
  if (!job) throw new orch.HttpError(404, "ไม่พบโจทย์");
  if (!job.git) throw new orch.HttpError(409, "โจทย์นี้ไม่ได้ตั้ง git.pushBranch ในโปรเจกต์ (ไม่มีอะไรให้ push)");
  if (!["pending", "failed"].includes(job.git.status)) throw new orch.HttpError(409, `สถานะ push ตอนนี้คือ ${job.git.status} — อนุมัติได้เฉพาะเมื่อรออนุมัติหรือล้มเหลว`);
  if (pushing.has(job.id)) throw new orch.HttpError(409, "กำลัง push โจทย์นี้อยู่");
  const jc = getJobContext(job.id);
  if (!jc) throw new orch.HttpError(409, "บริบทโปรเจกต์ของโจทย์นี้ถูกเก็บกวาดไปแล้ว (โจทย์เก่า/รีสตาร์ต) — push ด้วย git เองจากโฟลเดอร์โปรเจกต์");
  const { remote } = gitSettingsOf(jc.pack);
  const info = gitInfo(jc.pack.root, remote);
  if (!info.isRepo || !info.remoteUrl) throw new orch.HttpError(409, info.isRepo ? `ไม่มี remote "${remote}" ในโปรเจกต์` : "โปรเจกต์ไม่ใช่ git repository");
  const patchPaths = job.taskIds.map((id) => state.tasks.get(id)).filter((t) => t?.patch?.status === "applied").flatMap((t) => (t.patch.files || []).map((f) => f.path));
  pushing.add(job.id);
  job.git = { ...job.git, status: "pushing", remote, remoteHost: job.git.remoteHost, url: branchUrl(info.remoteUrl, job.git.branch), error: "", note, decidedBy: by, at: Date.now() };
  bus.publish("job.git", { job, action: "pushing" });
  bus.log(`📤 กำลังสร้าง branch ${job.git.branch} และ push ไป ${remote}…`, { jobId: job.id });
  const prep = prepareBranch({ root: jc.pack.root, jobId: job.id, outRel: jc.outDirRel, patchPaths, message: `grock: ${String(job.goal).slice(0, 72)}\n\nโจทย์ ${job.id} · โปรเจกต์ ${jc.pack.id}${patchPaths.length ? `\nรวม patch ที่อนุมัติแล้ว ${patchPaths.length} ไฟล์` : ""}` });
  const finish = (ok, extra) => {
    job.git = { ...job.git, status: ok ? "pushed" : "failed", at: Date.now(), ...extra };
    bus.publish("job.git", { job, action: job.git.status });
    bus.log(ok ? `✅ push ${job.git.branch} ไป ${remote} แล้ว (${job.git.mode === "patch" ? "HEAD + patch + ผลงาน" : "เฉพาะผลงาน"}, ${job.git.commit.slice(0, 7)})${job.git.url ? ` → ${job.git.url}` : ""}` : `❌ push ${job.git.branch} ไม่สำเร็จ: ${job.git.error}`, { jobId: job.id, level: ok ? undefined : "error" });
  };
  if (!prep.ok) { pushing.delete(job.id); finish(false, { error: prep.error }); return job; }
  job.git = { ...job.git, commit: prep.commit, mode: prep.mode, files: prep.files };
  void pushBranch({ root: jc.pack.root, branch: prep.branch, remote }).then((r) => finish(r.ok, r.ok ? {} : { error: r.error })).catch((err) => finish(false, { error: String(err.message || err) })).finally(() => pushing.delete(job.id));
  return job;
}
function rejectPush(jobId, { reason = "", by = "dashboard" } = {}) {
  const job = state.jobs.get(jobId);
  if (!job) throw new orch.HttpError(404, "ไม่พบโจทย์");
  if (!job.git || !["pending", "failed"].includes(job.git.status)) throw new orch.HttpError(409, "โจทย์นี้ไม่มี push ที่รออนุมัติ");
  job.git = { ...job.git, status: "rejected", note: reason, decidedBy: by, at: Date.now() };
  bus.publish("job.git", { job, action: "rejected" });
  bus.log(`🚫 ไม่ push ${job.git.branch}${reason ? ` — ${reason}` : ""}`, { jobId: job.id });
  return job;
}

/**
 * POST /hooks/<triggerId> — webhook ขาเข้าที่เซ็นแล้ว (triggers.receiveWebhook): Host/JSON ตาม requestAllowed, body ≤ 64 KB,
 * ลายเซ็นผิดหลายครั้งต่อ IP = 429 (ตัวนับแยกจากการล็อกอิน — triggers.HOOK_MAX_FAILS) · ไม่บอกว่า id มีจริงไหม
 */
async function handleHook(req, res, url) {
  const seg = url.pathname.split("/").filter(Boolean);
  if (req.method !== "POST" || seg.length !== 2) return sendJson(res, 405, { error: "ใช้ POST /hooks/<id>" });
  const denied = requestAllowed(req);
  if (denied) return sendJson(res, denied.status, { error: denied.error });
  const raw = await readRawBody(req, 64 * 1024);
  const r = triggers.receiveWebhook(decodeURIComponent(seg[1]), { raw, timestamp: req.headers["x-grock-timestamp"], signature: req.headers["x-grock-signature"], ip: clientIp(req) });
  if (r.retryAfterSec) res.setHeader("Retry-After", String(r.retryAfterSec));
  return sendJson(res, r.status, r.body);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => { // ด่านสุดท้าย: ข้อผิดพลาดที่หลุด try ต้องไม่กลายเป็น unhandled rejection ที่ปิดทั้งโปรเซส
    console.error(err);
    try { if (res.headersSent) res.destroy(); else sendJson(res, 500, { error: "เกิดข้อผิดพลาด" }); } catch {}
  });
});
async function handleRequest(req, res) {
  let url;
  try { url = new URL(req.url, "http://localhost"); } // ฐานคงที่ (ไม่ใช้หัว Host): Host หรือ request-target ผิดรูป เช่น //[x ต้องได้ 400 ไม่ใช่โปรเซสล่ม
  catch { return sendJson(res, 400, { error: "URL ของคำขอไม่ถูกต้อง" }); }
  try {
    const badHost = hostDenied(req); // ก่อนทุกอย่าง รวมหน้า login: โดเมนที่ไม่ได้ตั้งไว้ไม่ได้เห็นแม้แต่หน้าใส่รหัส
    if (badHost) return sendJson(res, badHost.status, { error: badHost.error });
    if (url.pathname === "/login") return await handleLogin(req, res, url); // หน้า login เปิดได้โดยไม่ต้องล็อกอิน (โหมด token)
    if (url.pathname === "/logout" && req.method === "POST") return handleLogout(req, res);
    if (url.pathname.startsWith("/hooks/")) return await handleHook(req, res, url); // webhook ขาเข้าของทริกเกอร์: ไม่ใช้ล็อกอิน แต่ต้องเซ็น HMAC (docs/21-triggers.md)
    const auth = authenticate(req); // ตัวตนก่อนทุกอย่าง (รวมไฟล์หน้าเว็บ): Bearer token ตาม API_TOKENS/DASHBOARD_TOKEN, คุกกี้เซสชัน หรือ Basic Auth
    if (auth.status) {
      if (auth.status === 429) { res.setHeader("Retry-After", String(auth.retryAfterSec || 60)); return sendJson(res, 429, { error: auth.error }); }
      // โหมด token: เบราว์เซอร์ขอหน้าเว็บของแดชบอร์ด (isPagePath) → พาไปหน้า login; API และพาธอื่น → 401 JSON พร้อมบอกทาง
      if (auth.login && req.method === "GET" && isPagePath(url.pathname) && String(req.headers.accept || "").includes("text/html")) {
        res.writeHead(302, { Location: `/login?next=${encodeURIComponent(url.pathname + url.search)}`, "Cache-Control": "no-store", ...SEC_HEADERS });
        return res.end();
      }
      if (auth.bearer) return sendJson(res, 401, { error: auth.error, ...(auth.login ? { login: "/login" } : {}) });
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="AI Workforce Control Center", charset="UTF-8"', "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...SEC_HEADERS });
      return res.end(auth.error);
    }
    if (auth.kind === "token" && !scopeAllows(auth.scope, req.method, url.pathname)) { // สิทธิ์ของโทเคนบังคับทุกคำขอ ไม่ว่ามาจากที่ใด
      return sendJson(res, 403, { error: `โทเคน "${auth.name}" (สิทธิ์ ${auth.scope}) ไม่มีสิทธิ์เรียก ${req.method} ${url.pathname}` });
    }
    if (url.pathname.startsWith("/api/")) {
      const denied = requestAllowed(req);
      if (denied) return sendJson(res, denied.status, { error: denied.error });
      return await handleApi(req, res, url, auth);
    }
    if (req.method !== "GET") return sendJson(res, 405, { error: "method not allowed" });
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    const status = err instanceof orch.HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    return sendJson(res, status, { error: err.message || "เกิดข้อผิดพลาด" });
  }
}

// ตัวจัดคิวเดินทุก 500ms กันกรณีมีงานค้าง + ส่งตัวชี้วัดสดทุก 2 วินาที
setInterval(() => orch.tick(), 500);
setInterval(() => {
  if (!sseClients.size) return;
  const snap = snapshot();
  bus.publish("metrics.updated", {
    totals: snap.totals,
    agents: snap.agents.map((a) => ({ id: a.id, status: a.status, metrics: a.metrics, computed: a.computed })),
  });
}, 2000);

server.listen(PORT, HOST, () => {
  const bv = brain.view();
  const modeLabel = state.mode === "live" ? `LIVE (สมอง: ${bv.active ? brain.LABELS[bv.active] : "ยังไม่มีตัวที่ใช้ได้"})` : "SIM (จำลอง — ใส่ ANTHROPIC_API_KEY หรือตั้ง BRAIN=claude-cli,codex-cli ใน .env เพื่อใช้โมเดลจริง)";
  console.log(`\n🧭 AI Workforce Control Center`);
  console.log(`   เปิดหน้าควบคุม: http://${HOST}:${PORT}`);
  console.log(`   โหมด: ${modeLabel}`);
  console.log(`   🧠 สมอง (BRAIN=${bv.order.join(",")}): ${bv.providers.map((p) => `${p.label} ${p.available ? `✓${p.detail ? ` (${p.detail})` : ""}` : `✗ ${p.reason}`}`).join(" · ")} — docs/25-brain.md`);
  console.log(`   🏢 ธุรกิจ: ${biz.ACTIVE.name} (${biz.ACTIVE.id}${biz.ACTIVE.forced ? " — กำหนดด้วย BUSINESS" : ""}) · ข้อมูล ${biz.DATA_DIR} · สลับ/สร้างใหม่ที่ http://${HOST}:${PORT}/businesses`);
  if (codeMode() === "live" && state.mode !== "live") console.log(`   🧑‍💻 CODE_MODE=live: Developer ที่มีสิทธิ์แก้ไฟล์จะเรียก Claude Code จริง (บัญชีที่ล็อกอินไว้ใน claude) แม้ระบบอยู่โหมด SIM`);
  else if (codeMode() === "sim" && state.mode === "live") console.log(`   🧑‍💻 CODE_MODE=sim: Developer ไม่เรียก Claude Code (ได้ patch จำลอง) แม้ระบบอยู่โหมด LIVE`);
  if (AUTH.mode === "token") console.log(`   🔒 ${AUTH.loginPassword ? "ล็อกอินด้วยรหัสผ่าน (DASHBOARD_PASSWORD)" : "ล็อกอินด้วยโทเคน (AUTH=token)"}: หน้า /login${AUTH.token ? " หรือ Authorization: Bearer <DASHBOARD_TOKEN>" : ""} · เซสชัน ${Math.round(AUTH.sessionMs / 86_400_000)} วัน · เดาผิดเกิน ${AUTH.maxFails} ครั้ง/${Math.round(AUTH.windowMs / 60_000)} นาที → 429${AUTH_PASSWORD ? ` · Basic Auth (ผู้ใช้ "${AUTH_USER}") ยังใช้ได้` : ""}${ALLOWED_HOSTS.length ? ` · เปิดรับโดเมน: ${ALLOWED_HOSTS.join(", ")}` : ""}`);
  else if (AUTH.mode === "basic") console.log(`   🔒 ต้องใส่รหัสผ่าน (ผู้ใช้ "${AUTH_USER}")${ALLOWED_HOSTS.length ? ` · เปิดรับโดเมน: ${ALLOWED_HOSTS.join(", ")}` : ""}`);
  for (const w of AUTH.warnings) console.log(`   ⚠️ ${w}`);
  if (stateDb) console.log(`   💾 สถานะถาวร: ${stateDb.file} — โหลดโจทย์เก่า ${restored.jobs} รายการ (${restored.tasks} งาน)${restored.recovered.length ? ` · โจทย์ที่ค้างตอนรีสตาร์ต ${restored.recovered.length} รายการถูกทำเครื่องหมายล้มเหลว` : ""}`);
  else console.log(`   💾 ไม่ใช้ฐานข้อมูลสถานะ (STATE_DB=0 หรือเปิดไม่ได้) — รีสตาร์ตแล้วผลงาน/ตัวชี้วัดหาย`);
  if (storage) console.log(`   ☁️ เก็บผลงานขึ้นคลาวด์: ${STORAGE.endpoint} bucket ${STORAGE.bucket} ใต้ ${STORAGE.prefix || "(ราก)"}/<projectId>/<jobId>/${STORAGE.publicUrl ? ` · ลิงก์สาธารณะ ${STORAGE.publicUrl}` : ""}`);
  else if (STORAGE.provider === "s3") console.log(`   ⚠️ STORAGE_PROVIDER=s3 แต่ตั้งค่าไม่ครบ — ไม่อัปโหลด: ${STORAGE.errors.join("; ")}`);
  for (const w of STORAGE.warnings) console.log(`   ⚠️ ${w}`);
  if (!IMAGE.enabled) console.log("   🎨 เครื่องมือสร้างภาพ: ปิด (TOOLS_ENABLED=0 หรือ IMAGE_TOOL=0)");
  else if (IMAGE.live) console.log(`   🎨 เครื่องมือสร้างภาพ: ${IMAGE.provider} / ${IMAGE.model} (ตำแหน่ง ${IMAGE.roles.join(", ")} · สูงสุด ${IMAGE.maxPerTask} ภาพต่องาน)${state.mode !== "live" ? " — โหมด SIM ยังใช้ placeholder จนกว่าจะเปิด LIVE" : ""}`);
  else console.log(`   🎨 เครื่องมือสร้างภาพ: placeholder (IMAGE_PROVIDER=${IMAGE.provider}${IMAGE.errors.length ? " — " + IMAGE.errors.join("; ") : ""}) · ตำแหน่ง ${IMAGE.roles.join(", ")} · ภาพจริงเมื่อตั้ง IMAGE_PROVIDER + คีย์ใน .env และเปิด LIVE`);
  for (const w of IMAGE.warnings) console.log(`   ⚠️ ${w}`);
  {
    const servers = integ.listIntegrations();
    console.log(`   🔌 ระบบภายนอก (MCP): ${servers.length ? `${servers.length} ระบบ (เปิดใช้ ${servers.filter((s) => s.enabled).length}: ${servers.filter((s) => s.enabled).map((s) => s.id).join(", ") || "—"})` : "ยังไม่มี"}${integ.INTEGRATIONS_ENABLED ? "" : " — INTEGRATIONS=0 ทีมไม่ได้รับเครื่องมือภายนอก"} · ตั้งค่าที่ http://${HOST}:${PORT}/settings`);
    if (SECRETS_APPLIED.applied.length) console.log(`   🔑 ใช้คีย์จากคลัง (data/secrets.json): ${SECRETS_APPLIED.applied.join(", ")} (.env ไม่ได้ตั้ง)`);
  }
  {
    const list = routines.listRoutines();
    console.log(`   🔁 งานประจำ: ${routines.ROUTINES_ENABLED ? `${list.length} รายการ (เปิด ${list.filter((r) => r.enabled).length}) · โซนเวลา ${routines.ROUTINES_TZ}${ROUTINES_START.catchUp ? ` · รันย้อนรอบที่พลาด ${ROUTINES_START.catchUp} รายการ` : ""}` : "ปิด (ROUTINES=0)"} · ตั้งค่าที่ http://${HOST}:${PORT}/routines`);
  }
  if (API_TOKENS.size) console.log(`   🎫 โทเคน API: ${[...API_TOKENS.values()].map((t) => `${t.name} (${t.scope})`).join(", ")} · งบรายวัน ${TOKEN_DAILY_USD > 0 ? `$${TOKEN_DAILY_USD}` : "ไม่จำกัด"} ต่อโทเคน`);
  for (const w of TOKEN_WARNINGS) console.log(`   ⚠️ ${w}`);
  if (JOB_WEBHOOK_URL || WEBHOOK_ALLOWED_HOSTS.length) console.log(`   📡 webhook แจ้งผล: ${JOB_WEBHOOK_URL || "(เฉพาะ webhookUrl ที่ส่งมากับโจทย์)"}${WEBHOOK_ALLOWED_HOSTS.length ? ` · host ที่รับได้: ${WEBHOOK_ALLOWED_HOSTS.join(", ")}` : ""}${WEBHOOK_SECRET ? " · มีลายเซ็น" : " · ⚠️ ไม่มี WEBHOOK_SECRET (ส่งโดยไม่มีลายเซ็น)"}`);
  console.log("");
  bus.log(`🚀 ระบบเริ่มทำงานในโหมด ${state.mode.toUpperCase()}`);
  for (const w of TOKEN_WARNINGS) bus.log(`⚠️ ${w}`, { level: "warn" });
  for (const w of AUTH.warnings) bus.log(`⚠️ ${w}`, { level: "warn" });
  if (restored?.jobs) bus.log(`💾 โหลดโจทย์เก่า ${restored.jobs} รายการจาก ${path.basename(stateDb.file)} กลับมาแล้ว${restored.recovered.length ? ` · ${restored.recovered.length} โจทย์ที่ค้างตอนรีสตาร์ตถูกทำเครื่องหมายล้มเหลว` : ""}`);
  for (const r of restored?.recovered || []) bus.log(`⚠️ โจทย์ "${String(r.goal).slice(0, 50)}" ค้างอยู่ตอนรีสตาร์ต (สถานะเดิม: ${r.from}) → ล้มเหลว — ส่งโจทย์ใหม่ถ้าต้องการ`, { jobId: r.id, level: "warn" });
  if (STORAGE.provider === "s3" && !storage) bus.log(`⚠️ ตั้งค่าคลาวด์ไม่ครบ ไม่อัปโหลดผลงาน: ${STORAGE.errors.join("; ")}`, { level: "warn" });
  for (const e of IMAGE.errors) bus.log(`⚠️ เครื่องมือสร้างภาพ: ${e}`, { level: "warn" });
  if (IMAGE.enabled && IMAGE.live && state.mode === "live") bus.log(`🎨 เครื่องมือสร้างภาพพร้อมใช้: ${IMAGE.provider} / ${IMAGE.model} (ตำแหน่ง ${IMAGE.roles.join(", ")} สูงสุด ${IMAGE.maxPerTask} ภาพต่องาน)`);
  if (codeMode() === "live" && state.mode !== "live") bus.log("🧑‍💻 CODE_MODE=live — งานแก้ไฟล์ของ Developer เรียก Claude Code จริง (กัปตัน/QA ยังจำลอง) ต้นทุนที่ CLI รายงานนับเข้าโจทย์", { level: "warn" });
  else if (codeMode() === "sim" && state.mode === "live") bus.log("🧑‍💻 CODE_MODE=sim — Developer ไม่เรียก Claude Code (patch จำลอง)", { level: "warn" });
});

// ปิดการเชื่อมต่อ MCP (โปรเซสลูกของระบบภายนอก) ก่อนออก — ไม่งั้น npx/node ลูกค้างบน Windows
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.once(sig, () => {
    setTimeout(() => process.exit(0), 1500).unref();
    void integ.closeAll().finally(() => process.exit(0));
  });
}
