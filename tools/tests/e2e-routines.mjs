// e2e-routines.mjs — เซิร์ฟเวอร์จริงโหมด sim: งานประจำ + สรุปตอนเช้า (docs/15-routines.md)
//   รันย้อนรอบที่พลาดตอนเซิร์ฟเวอร์ปิด (routines.json ที่เตรียมไว้) → โจทย์มีป้าย routine, หน้า /routines เสิร์ฟได้,
//   CRUD + ตรวจค่า, รันเลยด้วย nonce เดิมได้โจทย์เดิม, ปิดแล้วไม่มีรอบถัดไป, สรุปตอนนี้, งานประจำแบบสรุป → webhook brief.daily,
//   โทเคน jobs → 403, event routines.updated / brief.created
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3895);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-routines-"));
const DATA = path.join(TMP, "data");
const TOKEN = "hermes-token-e2e-routines-0123";

// webhook ปลายทาง (แทน Hermes)
const hooks = [];
const hookServer = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { hooks.push(JSON.parse(b)); } catch {} res.writeHead(200); res.end("ok"); }); });
const HOOK_PORT = await freePort(PORT + 1);
await new Promise((r) => hookServer.listen(HOOK_PORT, "127.0.0.1", r));

// งานประจำที่ "ควรรัน" เมื่อ 10 นาทีก่อน (เวลาไทย) แต่เซิร์ฟเวอร์ปิดอยู่ → เริ่มแล้วต้องรันย้อน
const bkk = new Date(Date.now() - 10 * 60_000 + 7 * 3600_000);
const hhmm = `${String(bkk.getUTCHours()).padStart(2, "0")}:${String(bkk.getUTCMinutes()).padStart(2, "0")}`;
const old = Date.now() - 3 * 86_400_000;
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, "routines.json"), JSON.stringify({ routines: [{ id: "rt-missed", name: "รอบที่พลาด", type: "job", goal: "สรุปข่าวคู่แข่งเมื่อวาน", schedule: { kind: "daily", time: hhmm }, enabled: true, catchUpMin: 60, createdAt: old, updatedAt: old, lastSlot: old, runs: 0 }] }));

const env = { ...process.env, PORT: String(PORT), MODE: "sim", LOG_EVENTS: "0", GROCK_DATA_DIR: DATA, API_TOKENS: `hermes:${TOKEN}:jobs`, STATE_DB: "0", IMAGE_PROVIDER: "none", ROUTINES_TZ: "Asia/Bangkok", JOB_WEBHOOK_URL: `http://127.0.0.1:${HOOK_PORT}/hook`, DASHBOARD_URL: "https://ai.example.com" };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "ANTHROPIC_API_KEY", "STORAGE_PROVIDER", "MAX_USD_PER_JOB", "ROUTINES", "BRIEF_NOTIFY", "WEBHOOK_SECRET"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "", stdout = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", (c) => (stdout += c));
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p, body, h) => send("POST", p, body ?? {}, h);
const put = (p, body) => send("PUT", p, body);
const events = [];
let es = null;

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  const ac = new AbortController(); es = ac;
  const res = await fetch(`${BASE}/api/events`, { signal: ac.signal });
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf("\n\n")) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const line = chunk.split("\n").find((l) => l.startsWith("data: ")); if (line) { try { events.push(JSON.parse(line.slice(6))); } catch {} } } } } catch {} })();
  const waitFor = async (pred, ms = 10_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const hit = events.find(pred); if (hit) return hit; await sleep(100); } return null; };

  // ---------- 1) รันย้อนตอนเริ่ม ----------
  let r = await json("/api/routines");
  assert.equal(r.status, 200); assert.equal(r.body.tz, "Asia/Bangkok"); assert.ok(r.body.templates.some((t) => t.type === "brief"));
  const missed = r.body.routines.find((x) => x.id === "rt-missed");
  assert.equal(missed.lastStatus, "submitted"); assert.equal(missed.runs, 1); assert.ok(missed.lastJobId); assert.ok(missed.nextRunAt > Date.now());
  const mj = (await json(`/api/jobs/${missed.lastJobId}`)).body.job;
  assert.deepEqual(mj.routine, { id: "rt-missed", name: "รอบที่พลาด" }); assert.equal(mj.source, "routine"); assert.equal(mj.goal, "สรุปข่าวคู่แข่งเมื่อวาน");
  assert.match(stdout, /งานประจำ: 1 รายการ .*รันย้อนรอบที่พลาด 1 รายการ/);
  console.log(`✅ เริ่มเซิร์ฟเวอร์: รอบ ${hhmm} ที่พลาดถูกรันย้อน → โจทย์มีป้ายงานประจำ`);

  // ---------- 2) หน้า + CRUD ----------
  const page = await fetch(`${BASE}/routines`);
  assert.equal(page.status, 200); assert.match(await page.text(), /routines\.js/);
  assert.equal((await post("/api/routines", { goal: "", schedule: { kind: "daily", time: "08:00" } })).status, 400);
  assert.equal((await post("/api/routines", { goal: "x", schedule: { kind: "cron", expr: "* * * * *" } })).status, 400);
  assert.equal((await post("/api/routines", { goal: "x", project: "nope", schedule: { kind: "daily", time: "08:00" } })).status, 400);
  r = await post("/api/routines", { name: "เทรนด์ประจำสัปดาห์", goal: "สรุปเทรนด์อุตสาหกรรมประจำสัปดาห์", schedule: { kind: "weekly", time: "09:00", days: [1] } });
  assert.equal(r.status, 201); const wk = r.body.routine;
  assert.equal(wk.scheduleText, "ทุก จ 09:00"); assert.ok(wk.nextRunAt > Date.now()); assert.equal(new Date(wk.nextRunAt + 7 * 3600_000).getUTCDay(), 1);
  assert.ok(await waitFor((e) => e.type === "routines.updated" && e.data.action === "created" && e.data.routine.id === wk.id));
  console.log("✅ หน้า /routines เสิร์ฟได้, POST ตรวจค่า (ว่าง/ถี่เกิน/โปรเจกต์ไม่มี → 400), 201 + รอบถัดไปวันจันทร์ 09:00 + event");

  // ---------- 3) รันเลย + nonce ----------
  r = await post(`/api/routines/${wk.id}/run`, { nonce: "e2e-nonce-0001" });
  assert.equal(r.status, 202); const j1 = r.body.job; assert.ok(j1.id); assert.equal(j1.routine.name, "เทรนด์ประจำสัปดาห์");
  r = await post(`/api/routines/${wk.id}/run`, { nonce: "e2e-nonce-0001" });
  assert.equal(r.body.duplicate, true); assert.equal(r.body.job.id, j1.id);
  assert.equal((await json("/api/jobs?limit=50")).body.jobs.filter((j) => j.routine?.id === wk.id).length, 1);
  assert.equal((await post("/api/routines/nope/run", {})).status, 404);
  console.log("✅ รันเลย: ได้โจทย์ที่มีป้ายงานประจำ, nonce เดิม = โจทย์เดิม (ไม่สร้างซ้ำ)");

  // ---------- 4) ปิด / แก้ / ลบ ----------
  r = await put(`/api/routines/${wk.id}`, { enabled: false });
  assert.equal(r.status, 200); assert.equal(r.body.routine.enabled, false); assert.equal(r.body.routine.nextRunAt, null); assert.equal(r.body.routine.goal, wk.goal);
  r = await put(`/api/routines/${wk.id}`, { schedule: { kind: "hourly", minute: 30 }, enabled: true });
  assert.equal(r.body.routine.scheduleText, "ทุกชั่วโมง นาทีที่ 30"); assert.equal(new Date(r.body.routine.nextRunAt).getUTCMinutes(), 30);
  assert.equal((await send("DELETE", `/api/routines/${wk.id}`)).status, 200);
  assert.equal((await send("DELETE", `/api/routines/${wk.id}`)).status, 404);
  console.log("✅ PUT ปิด (ไม่มีรอบถัดไป) / เปลี่ยนเป็นรายชั่วโมง, DELETE 200/404");

  // ---------- 5) สรุปตอนเช้า ----------
  r = await post("/api/brief", {});
  assert.equal(r.status, 201); assert.match(r.body.brief.title, /^☀️ สรุปเช้าวัน/); assert.ok(r.body.brief.lines.length >= 4 && r.body.brief.lines.length <= 12);
  assert.ok(r.body.brief.lines.some((l) => /โหมดจำลอง/.test(l))); assert.equal(r.body.brief.notified, null);
  assert.equal((await json("/api/brief")).body.latest.id, r.body.brief.id);
  r = await post("/api/routines", { type: "brief", schedule: { kind: "weekdays", time: "07:30" } });
  assert.equal(r.status, 201); assert.equal(r.body.routine.name, "สรุปตอนเช้า");
  r = await post(`/api/routines/${r.body.routine.id}/run`, { nonce: "e2e-nonce-brief" });
  assert.equal(r.status, 202); assert.ok(r.body.brief);
  for (let i = 0; i < 40 && !hooks.some((h) => h.event === "brief.daily"); i++) await sleep(100);
  const hb = hooks.find((h) => h.event === "brief.daily");
  assert.ok(hb, "webhook brief.daily"); assert.equal(hb.goal, r.body.brief.title); assert.equal(hb.resultPath, "https://ai.example.com/routines#brief"); assert.match(hb.summary, /^เมื่อวาน:/);
  assert.ok(await waitFor((e) => e.type === "brief.created" && e.data.action === "notified" && e.data.brief.notified?.status === "sent"));
  console.log("✅ สรุปตอนนี้ (ไม่ส่ง Telegram), งานประจำแบบสรุป → webhook brief.daily + สถานะส่งแล้ว");

  // ---------- 6) สิทธิ์โทเคน jobs ----------
  const H = { authorization: `Bearer ${TOKEN}` };
  assert.equal((await json("/api/routines", { headers: H })).status, 403);
  assert.equal((await post("/api/brief", {}, H)).status, 403);
  assert.equal((await post("/api/routines/rt-missed/run", {}, H)).status, 403);
  console.log("✅ โทเคน jobs (Hermes) เรียก /api/routines และ /api/brief ไม่ได้ (403)");
} catch (err) {
  console.error(stderr.slice(-3000));
  throw err;
} finally {
  es?.abort();
  child.kill();
  hookServer.close();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e routines)");
