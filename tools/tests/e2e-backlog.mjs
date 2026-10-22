// e2e-backlog.mjs — เซิร์ฟเวอร์จริงโหมด sim: งานค้าง (docs/13-backlog.md) เพิ่ม → ส่งให้ทีม AI → โจทย์เสร็จ → รอตรวจ → ติ๊กเสร็จ,
//   from-job จากผลลัพธ์จำลอง (มี "ขั้นตอนถัดไป"), event backlog.updated, หน้า /backlog เสิร์ฟได้, สิทธิ์โทเคน jobs → 403
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3871);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-backlog-"));
const DATA = path.join(TMP, "data");
const TOKEN = "hermes-token-e2e-backlog-0123";
const env = { ...process.env, PORT: String(PORT), MODE: "sim", LOG_EVENTS: "0", GROCK_DATA_DIR: DATA, API_TOKENS: `hermes:${TOKEN}:jobs`, STATE_DB: "0", IMAGE_PROVIDER: "none" };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "ANTHROPIC_API_KEY", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "MAX_USD_PER_JOB"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})), headers: r.headers }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p, body, h) => send("POST", p, body ?? {}, h);
const put = (p, body) => send("PUT", p, body);
const del = (p) => send("DELETE", p);
const events = [];
let es = null;
const waitJob = async (id, ms = 240_000) => { const t0 = Date.now(); let job = null; while (Date.now() - t0 < ms) { job = (await json(`/api/jobs/${id}`)).body.job; if (["done", "failed"].includes(job?.status)) return job; await sleep(300); } return job; };

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  await post("/api/settings", { speed: 6 });
  const ac = new AbortController(); es = ac;
  const res = await fetch(`${BASE}/api/events`, { signal: ac.signal });
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf("\n\n")) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const line = chunk.split("\n").find((l) => l.startsWith("data: ")); if (line) { try { events.push(JSON.parse(line.slice(6))); } catch {} } } } } catch {} })();
  const waitFor = async (pred, ms = 10_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const hit = events.find(pred); if (hit) return hit; await sleep(100); } return null; };

  // ---------- 1) หน้า + รายการว่าง + ตรวจค่า ----------
  const page = await fetch(`${BASE}/backlog`);
  assert.equal(page.status, 200); assert.match(await page.text(), /backlog\.js/);
  let r = await json("/api/backlog");
  assert.equal(r.status, 200); assert.deepEqual(r.body.items, []); assert.deepEqual(r.body.counts, { open: 0, doing: 0, review: 0, done: 0 }); assert.equal(r.body.projects[0].id, ""); assert.equal(r.body.projects[0].name, "ไม่ระบุโปรเจกต์");
  assert.equal((await post("/api/backlog", { title: "" })).status, 400);
  assert.equal((await post("/api/backlog", { title: "x", project: "nope" })).status, 400);
  r = await post("/api/backlog", { title: "วางแผนการตลาดเปิดตัวแอปสั่งอาหาร", detail: "กลุ่มเป้าหมายพนักงานออฟฟิศ", role: "marketer", priority: "high" });
  assert.equal(r.status, 201); const it = r.body.item; assert.equal(it.status, "open"); assert.equal(it.priority, "high"); assert.equal(it.roleLabel, "นักการตลาด"); assert.equal(it.job, null);
  assert.ok(await waitFor((e) => e.type === "backlog.updated" && e.data.action === "created" && e.data.item.id === it.id && e.data.counts.open === 1));
  console.log("✅ หน้า /backlog เสิร์ฟได้, GET ว่าง, POST ตรวจค่า/201 + event created");

  // ---------- 2) ติ๊ก / แก้ ----------
  r = await put(`/api/backlog/${it.id}`, { status: "done" }); assert.equal(r.status, 200); assert.equal(r.body.item.status, "done"); assert.ok(r.body.item.doneAt);
  r = await put(`/api/backlog/${it.id}`, { status: "open", title: "วางแผนการตลาดเปิดตัวแอป (แก้)" }); assert.equal(r.body.item.status, "open"); assert.equal(r.body.item.doneAt, null);
  assert.equal((await put(`/api/backlog/${it.id}`, { status: "review" })).status, 400);
  assert.equal((await put("/api/backlog/nope", { title: "x" })).status, 404);
  console.log("✅ PUT ติ๊ก done/open + แก้ชื่อ, 400/404");

  // ---------- 3) ส่งให้ทีม AI → โจทย์เสร็จ → รอตรวจ → ติ๊กเสร็จ ----------
  r = await post(`/api/backlog/${it.id}/run`);
  assert.equal(r.status, 202, JSON.stringify(r.body)); assert.equal(r.body.item.status, "doing"); assert.equal(r.body.item.jobId, r.body.job.id); assert.match(r.body.job.goal, /วางแผนการตลาดเปิดตัวแอป \(แก้\)/); assert.match(r.body.job.goal, /กลุ่มเป้าหมายพนักงานออฟฟิศ/); assert.match(r.body.job.requestedBy, /^งานค้าง:/);
  const jobId = r.body.job.id;
  assert.equal((await post(`/api/backlog/${it.id}/run`)).status, 409);
  assert.equal((await put(`/api/backlog/${it.id}`, { status: "done" })).status, 409, "ติ๊กระหว่างกำลังทำไม่ได้");
  assert.ok(await waitFor((e) => e.type === "backlog.updated" && e.data.action === "run" && e.data.item.id === it.id));
  r = await json("/api/backlog"); assert.equal(r.body.items[0].job?.id, jobId); assert.ok(r.body.items[0].job.progress >= 0);
  const job = await waitJob(jobId);
  assert.equal(job?.status, "done", `โจทย์ต้องเสร็จ: ${job?.status} ${job?.error || ""}\n${stderr.slice(-600)}`);
  const rev = await waitFor((e) => e.type === "backlog.updated" && e.data.action === "review" && e.data.item.id === it.id, 15_000);
  assert.ok(rev, "ต้องมี event review"); assert.equal(rev.data.item.status, "review"); assert.equal(rev.data.item.job.resultReady, true); assert.equal(rev.data.counts.review, 1);
  assert.ok(await waitFor((e) => e.type === "log" && /งานค้าง .* ทีมทำเสร็จแล้ว/.test(e.data.message), 5000));
  r = await put(`/api/backlog/${it.id}`, { status: "done" }); assert.equal(r.status, 200); assert.equal(r.body.item.status, "done");
  console.log("✅ run → 202 + โจทย์ (goal/requestedBy), 409 ซ้ำ, doing → โจทย์เสร็จ → review (event + log) → ติ๊กเสร็จ");

  // ---------- 4) from-job: ดึง "ขั้นตอนถัดไป" จากผลลัพธ์จำลอง ----------
  r = await post(`/api/backlog/from-job/${jobId}`);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(r.body.found >= 1, "ผลลัพธ์จำลองต้องมีขั้นตอนถัดไป"); assert.equal(r.body.items.length, r.body.found); assert.equal(r.body.skipped, 0);
  assert.ok(r.body.items.every((x) => x.source.type === "job" && x.source.jobId === jobId && x.status === "open"));
  const again = await post(`/api/backlog/from-job/${jobId}`);
  assert.equal(again.body.items.length, 0); assert.equal(again.body.skipped, r.body.found);
  assert.equal((await post("/api/backlog/from-job/nope")).status, 404);
  const counts = (await json("/api/backlog")).body.counts;
  assert.equal(counts.open, r.body.found); assert.equal(counts.done, 1);
  console.log(`✅ from-job: สร้าง ${r.body.items.length} รายการจาก "ขั้นตอนถัดไป", เรียกซ้ำข้ามทั้งหมด, 404`);

  // ---------- 5) สิทธิ์ + ลบ ----------
  assert.equal((await json("/api/backlog", { headers: { authorization: `Bearer ${TOKEN}` } })).status, 403, "โทเคน jobs อ่านงานค้างไม่ได้");
  assert.equal((await post("/api/backlog", { title: "x" }, { authorization: `Bearer ${TOKEN}` })).status, 403);
  r = await del(`/api/backlog/${it.id}`); assert.equal(r.status, 200); assert.equal((await del(`/api/backlog/${it.id}`)).status, 404);
  assert.ok(await waitFor((e) => e.type === "backlog.updated" && e.data.action === "deleted" && e.data.item.id === it.id));
  assert.ok(fs.existsSync(path.join(DATA, "backlog.json")));
  console.log("✅ โทเคน jobs → 403, DELETE + event deleted, ไฟล์ data/backlog.json");
  console.log("BACKLOG E2E ALL PASSED");
} catch (err) {
  console.error("❌", err.message);
  console.error("--- stderr ของเซิร์ฟเวอร์ (ท้าย):\n" + stderr.slice(-1500));
  process.exitCode = 1;
} finally {
  es?.abort();
  child.kill();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
