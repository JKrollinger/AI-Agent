// e2e-backup.mjs — เซิร์ฟเวอร์จริงโหมด sim + state.db: สำรอง/ส่งออก (docs/16-data.md)
//   โจทย์จำลองเสร็จ → GET /api/export (ดาวน์โหลด, ไม่มีค่าคีย์ลับ) → GET /api/audit.csv (BOM, มีโจทย์) → POST /api/backup (state.db มีโจทย์)
//   → GET /api/backups · การ์ดข้อมูลในหน้า /settings · โทเคน jobs → 403 ทุก endpoint
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3901);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-backup-"));
const DATA = path.join(TMP, "data");
const TOKEN = "hermes-token-e2e-backup-01234";
const SECRET = "sk-e2e-secret-value-should-not-leak-9876";
const env = { ...process.env, PORT: String(PORT), MODE: "sim", LOG_EVENTS: "1", GROCK_LOG_DIR: path.join(TMP, "logs"), GROCK_DATA_DIR: DATA, BACKUP_DIR: path.join(TMP, "backups"), API_TOKENS: `hermes:${TOKEN}:jobs`, IMAGE_PROVIDER: "none" };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "ANTHROPIC_API_KEY", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "MAX_USD_PER_JOB", "STATE_DB"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  await send("POST", "/api/settings", { speed: 6 });
  assert.equal((await send("PUT", "/api/secrets/BRAVE_API_KEY", { value: SECRET })).status, 200);
  const { body: { job } } = await send("POST", "/api/jobs", { goal: "สรุปยอดขายเดือนตุลาคมสำหรับทดสอบสำรองข้อมูล" });
  let j = null;
  for (let i = 0; i < 600; i++) { j = (await json(`/api/jobs/${job.id}`)).body.job; if (["done", "failed"].includes(j?.status)) break; await sleep(300); }
  assert.equal(j.status, "done");

  // ---------- ส่งออก JSON ----------
  let res = await fetch(`${BASE}/api/export`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /^attachment; filename="grock-export-\d{8}-\d{4}\.json"$/);
  const text = await res.text();
  assert.ok(!text.includes(SECRET), "export ต้องไม่มีค่าคีย์ลับ");
  const ex = JSON.parse(text);
  assert.equal(ex.format, "grock-export/1"); assert.ok(ex.jobs.some((x) => x.id === job.id)); assert.ok(ex.tasks.length >= 2); assert.ok(Array.isArray(ex.routines) && Array.isArray(ex.backlog));
  console.log(`✅ GET /api/export: ดาวน์โหลด JSON ${ex.counts.jobs} โจทย์ / ${ex.counts.tasks} งาน · ไม่มีค่าคีย์ลับ`);

  // ---------- audit CSV ----------
  res = await fetch(`${BASE}/api/audit.csv?days=7`);
  assert.equal(res.status, 200); assert.match(res.headers.get("content-type"), /^text\/csv; charset=utf-8/);
  const csv = await res.text();
  assert.ok(csv.startsWith("﻿") || csv.startsWith('"เวลา"'), "BOM"); // fetch ตัด BOM ตอน decode ได้
  assert.match(csv, /"job\.completed"/); assert.match(csv, /สรุปยอดขายเดือนตุลาคมสำหรับทดสอบสำรองข้อมูล/);
  assert.ok(Number(res.headers.get("x-audit-rows")) > 3);
  console.log(`✅ GET /api/audit.csv: ${res.headers.get("x-audit-rows")} แถว มี job.completed ของโจทย์นี้`);

  // ---------- สำรอง ----------
  let r = await send("POST", "/api/backup", {});
  assert.equal(r.status, 201); assert.ok(r.body.counts.jobs >= 1); assert.match(r.body.name, /^grock-\d{8}-\d{6}$/);
  assert.ok(fs.existsSync(path.join(r.body.dir, "data", "state.db"))); assert.ok(!fs.existsSync(path.join(r.body.dir, "data", "secrets.json")));
  assert.ok(!fs.readFileSync(path.join(r.body.dir, "manifest.json"), "utf8").includes(SECRET));
  r = await json("/api/backups");
  assert.equal(r.body.backups.length, 1); assert.equal(r.body.stateDb, true);
  const page = await (await fetch(`${BASE}/settings`)).text();
  assert.match(page, /id="data"/); assert.match(page, /\/api\/audit\.csv/);
  console.log("✅ POST /api/backup: state.db มีโจทย์, ไม่มี secrets.json · GET /api/backups · การ์ดข้อมูลในหน้า /settings");

  // ---------- ค้นหาทั้งระบบ (docs/16 §5) ----------
  await send("POST", "/api/backlog", { title: "ทำรายงานยอดขายเดือนตุลาคมให้ฝ่ายบัญชี" });
  r = await json(`/api/search?q=${encodeURIComponent("ยอดขายเดือนตุลาคม")}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.results.find((x) => x.kind === "job")?.id, job.id); assert.equal(r.body.results.find((x) => x.kind === "job").href, `/#result=${job.id}`);
  assert.ok(r.body.results.some((x) => x.kind === "backlog")); assert.ok(r.body.counts.task >= 0);
  assert.equal((await json("/api/search?q=%E0%B8%A2")).body.results.length, 0); // 1 ตัวอักษร
  const H = { authorization: `Bearer ${TOKEN}` };
  r = await json(`/api/search?q=${encodeURIComponent("ยอดขายเดือนตุลาคม")}`, { headers: H });
  assert.equal(r.status, 200); assert.ok(r.body.results.some((x) => x.kind === "job"));
  assert.ok(r.body.results.every((x) => ["job", "task", "file"].includes(x.kind)), "โทเคน jobs ไม่เห็นงานค้าง/งานประจำ");
  assert.equal(r.body.counts.backlog, undefined);
  console.log("✅ GET /api/search: เจอโจทย์ (ลิงก์ผลงาน) + งานค้าง · โทเคน jobs เห็นเฉพาะโจทย์/งาน/ไฟล์");

  // ---------- สิทธิ์ ----------
  assert.equal((await fetch(`${BASE}/api/export`, { headers: H })).status, 403);
  assert.equal((await fetch(`${BASE}/api/audit.csv`, { headers: H })).status, 403);
  assert.equal((await send("POST", "/api/backup", {}, H)).status, 403);
  assert.equal((await fetch(`${BASE}/api/backups`, { headers: H })).status, 403);
  console.log("✅ โทเคน jobs: export / audit.csv / backup / backups → 403");
} catch (err) {
  console.error(stderr.slice(-3000));
  throw err;
} finally {
  child.kill();
  await sleep(400);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e backup)");
