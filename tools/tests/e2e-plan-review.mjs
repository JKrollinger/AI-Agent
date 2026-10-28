// e2e-plan-review.mjs — เซิร์ฟเวอร์จริงโหมด sim: การ์ดแผนให้แก้ก่อนเริ่มงาน (docs/19-plan-review.md)
//   reviewPlan → plan_review (ไม่มีงานย่อย) + แจ้ง "เรื่องรอคุณ" ทาง webhook · ตรวจแผนที่แก้ฝั่งเซิร์ฟเวอร์ (กัปตัน/คนที่ไม่มี/พึ่งพาข้างหน้า/วันที่/QA ทำซ้ำ → 400)
//   อนุมัติแผนที่แก้: ลำดับ + กำหนดส่ง + งานทำซ้ำกลายเป็นงานประจำ + เติม QA · อนุมัติซ้ำ → 409 · ยกเลิก · ทุกงานทำซ้ำ → โจทย์จบ · อนุมัติตามร่าง
//   โทเคน jobs สั่ง reviewPlan ได้แต่อนุมัติไม่ได้ (403)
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
const PORT = await freePort(3912);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-plan-"));
const TOKEN = "hermes-token-e2e-plan-review-0123";

const hooks = [];
const hookServer = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { hooks.push(JSON.parse(b)); } catch {} res.writeHead(200); res.end("ok"); }); });
const HOOK_PORT = await freePort(PORT + 1);
await new Promise((r) => hookServer.listen(HOOK_PORT, "127.0.0.1", r));

const env = { ...process.env, PORT: String(PORT), MODE: "sim", LOG_EVENTS: "0", GROCK_DATA_DIR: path.join(TMP, "data"), STATE_DB: "0", IMAGE_PROVIDER: "none", API_TOKENS: `hermes:${TOKEN}:jobs`, JOB_WEBHOOK_URL: `http://127.0.0.1:${HOOK_PORT}/hook`, INBOX_NOTIFY_DELAY_MS: "1000", DASHBOARD_URL: "https://ai.example.com" };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "ANTHROPIC_API_KEY", "STORAGE_PROVIDER", "MAX_USD_PER_JOB", "ROUTINES", "WEBHOOK_SECRET", "INBOX_NOTIFY"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const post = (p, body, headers = {}) => json(p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const jobOf = async (id) => (await json(`/api/jobs/${id}`)).body;
const waitStatus = async (id, statuses, ms = 30_000) => { const t0 = Date.now(); let d; while (Date.now() - t0 < ms) { d = await jobOf(id); if (statuses.includes(d.job?.status)) return d; await sleep(150); } return d; };
const waitFor = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(100); } return null; };

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  await post("/api/settings", { speed: 6 });

  // ---------- 1) reviewPlan → หยุดที่ plan_review ----------
  let r = await post("/api/jobs", { goal: "เปิดตัวเมนูใหม่ของร้านกาแฟย่านสีลม พร้อมแผนการตลาดและต้นทุน", reviewPlan: true });
  assert.equal(r.status, 202); assert.equal(r.body.job.reviewPlan, true);
  const j1 = r.body.job.id;
  let d = await waitStatus(j1, ["plan_review", "running", "failed"]);
  assert.equal(d.job.status, "plan_review", "โจทย์หยุดรอตรวจแผน");
  assert.equal(d.job.taskIds.length, 0, "ยังไม่มีงานย่อยเริ่ม");
  assert.ok(d.job.draftPlan.tasks.length >= 2, "มีร่างแผน");
  assert.ok(d.job.draftPlan.tasks.every((t) => t.title && t.role && Array.isArray(t.dependsOn) && t.repeat === null && t.due === ""));
  const hook = await waitFor(() => hooks.find((h) => h.event === "inbox.waiting" && (h.plans || []).some((p) => p.jobId === j1)));
  assert.ok(hook, "แจ้งเรื่องรอคุณ (การ์ดแผน) ทาง webhook");
  assert.equal(hook.resultPath, `https://ai.example.com/#plan-${j1}`);
  console.log(`✅ reviewPlan → plan_review: ร่าง ${d.job.draftPlan.tasks.length} งาน ยังไม่มีงานเริ่ม · webhook "เรื่องรอคุณ" ลิงก์ #plan-<id>`);

  // ---------- 2) ตรวจแผนที่แก้ฝั่งเซิร์ฟเวอร์ ----------
  const ok = (over = {}) => ({ title: "หาข้อมูลคู่แข่ง", description: "สำรวจร้านกาแฟแถวสีลม 5 ร้าน", assignee: "res-1", dependsOn: [], ...over });
  for (const [bad, why] of [
    [[ok({ title: "" })], "ชื่อว่าง"],
    [[ok({ assignee: "captain" })], "มอบให้กัปตัน"],
    [[ok({ assignee: "ghost-9" })], "คนที่ไม่มี"],
    [[ok(), ok({ dependsOn: [1] })], "พึ่งพางานข้างหน้า"],
    [[ok({ due: "2026-02-30" })], "วันที่ไม่มีจริง"],
    [[ok(), ok({ assignee: "qa-1", repeat: { kind: "daily", time: "08:00" } })], "QA ทำซ้ำ"],
    [[ok({ repeat: { kind: "daily", time: "25:00" } })], "เวลาผิด"],
    [[], "แผนว่าง"],
  ]) {
    const x = await post(`/api/jobs/${j1}/plan`, { tasks: bad });
    assert.equal(x.status, 400, `${why} → 400 (${x.body.error})`);
  }
  assert.equal((await jobOf(j1)).job.status, "plan_review", "ค่าผิดไม่ทำให้โจทย์เริ่ม");
  console.log("✅ ตรวจแผนที่แก้ฝั่งเซิร์ฟเวอร์: ชื่อว่าง/กัปตัน/คนที่ไม่มี/พึ่งพาข้างหน้า/วันที่/QA ทำซ้ำ/เวลาผิด/แผนว่าง → 400");

  // ---------- 3) โทเคน jobs อนุมัติไม่ได้ ----------
  const H = { authorization: `Bearer ${TOKEN}` };
  assert.equal((await post(`/api/jobs/${j1}/plan`, {}, H)).status, 403);
  assert.equal((await post(`/api/jobs/${j1}/plan/cancel`, {}, H)).status, 403);
  console.log("✅ โทเคน jobs อนุมัติ/ยกเลิกแผนไม่ได้ (403)");

  // ---------- 4) อนุมัติแผนที่แก้ ----------
  r = await post(`/api/jobs/${j1}/plan`, { tasks: [
    ok(),
    { title: "เขียนโพสต์เปิดตัว 3 แบบ", description: "โพสต์ Facebook/IG สำหรับเมนูใหม่", role: "marketer", dependsOn: [0], due: "2026-11-05" },
    { title: "สรุปยอดขายทุกวันจันทร์", description: "สรุปยอดขายสัปดาห์ก่อนพร้อมข้อสังเกต", role: "finance", repeat: { kind: "weekly", time: "09:00", days: [1] } },
    { title: "คำนวณต้นทุนต่อแก้ว", description: "ต้นทุนวัตถุดิบและราคาขายที่แนะนำ", assignee: "fin-1", dependsOn: [0, 2] },
  ] });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(r.body.routines.length, 1); assert.equal(r.body.routines[0].name, "สรุปยอดขายทุกวันจันทร์"); assert.match(r.body.routines[0].schedule, /จ.*09:00/);
  d = await jobOf(j1);
  assert.equal(d.job.status, "running"); assert.equal(d.job.draftPlan, null); assert.equal(d.job.planReview.edited, true);
  const tasks = d.tasks.sort((a, b) => a.seq - b.seq);
  assert.deepEqual(tasks.slice(0, 3).map((t) => t.title), ["หาข้อมูลคู่แข่ง", "เขียนโพสต์เปิดตัว 3 แบบ", "คำนวณต้นทุนต่อแก้ว"], "ลำดับตามที่แก้ ไม่มีงานทำซ้ำ");
  assert.ok(tasks.length >= 4 && tasks.some((t) => t.role === "reviewer"), "เติม QA ให้");
  assert.equal(tasks[1].due, "2026-11-05"); assert.equal(tasks[0].due, null);
  assert.ok(tasks[1].dependsOn.includes(tasks[0].id));
  assert.equal(tasks[0].preferredAgentId, "res-1"); assert.equal(tasks[2].preferredAgentId, "fin-1");
  assert.ok(tasks[0].history.some((h) => /แผนที่ผู้ใช้แก้/.test(h.note || "")));
  const rts = (await json("/api/routines")).body.routines;
  const rt = rts.find((x) => x.name === "สรุปยอดขายทุกวันจันทร์");
  assert.ok(rt && rt.type === "job" && rt.schedule.kind === "weekly" && rt.enabled, "งานทำซ้ำกลายเป็นงานประจำ");
  assert.match(rt.goal, /รายละเอียด: สรุปยอดขายสัปดาห์ก่อน/);
  assert.equal((await post(`/api/jobs/${j1}/plan`, {})).status, 409, "อนุมัติซ้ำ → 409");
  console.log(`✅ อนุมัติแผนที่แก้: ${tasks.length} งานย่อยตามลำดับใหม่ (+QA) · กำหนดส่ง · ผู้รับผิดชอบที่เลือก · งานทำซ้ำ → งานประจำ "${rt.name}" · อนุมัติซ้ำ 409`);

  // ---------- 5) ยกเลิก ----------
  const j2 = (await post("/api/jobs", { goal: "ทำแผนลดต้นทุนพลังงาน", reviewPlan: true }, H)).body.job.id; // โทเคน jobs สั่ง reviewPlan ได้
  await waitStatus(j2, ["plan_review"]);
  r = await post(`/api/jobs/${j2}/plan/cancel`, { reason: "ยังไม่พร้อม" });
  assert.equal(r.status, 200); assert.equal(r.body.job.status, "failed"); assert.match(r.body.job.error, /ยกเลิกก่อนเริ่มงาน.*ยังไม่พร้อม/);
  assert.equal((await jobOf(j2)).tasks.length, 0);
  assert.equal((await post(`/api/jobs/${j2}/plan`, {})).status, 409);
  console.log("✅ ยกเลิกโจทย์ก่อนเริ่ม: failed พร้อมเหตุผล ไม่มีงานย่อย · อนุมัติหลังยกเลิก 409");

  // ---------- 6) ทุกงานเป็นงานทำซ้ำ → โจทย์จบที่การตั้งงานประจำ ----------
  const j3 = (await post("/api/jobs", { goal: "สรุปข่าวคู่แข่งทุกเช้า", reviewPlan: true })).body.job.id;
  await waitStatus(j3, ["plan_review"]);
  r = await post(`/api/jobs/${j3}/plan`, { tasks: [{ title: "สรุปข่าวคู่แข่ง", description: "ข่าวและโปรโมชันของคู่แข่งเมื่อวาน", role: "marketer", repeat: { kind: "weekdays", time: "07:30" } }] });
  assert.equal(r.status, 202); assert.equal(r.body.job.status, "done"); assert.match(r.body.job.result, /งานประจำ/);
  assert.ok((await json("/api/routines")).body.routines.some((x) => x.name === "สรุปข่าวคู่แข่ง" && x.schedule.kind === "weekdays"));
  console.log("✅ ทุกงานเป็นงานทำซ้ำ: โจทย์จบ (done) พร้อมรายการงานประจำที่สร้าง");

  // ---------- 7) อนุมัติตามร่าง ----------
  const j4 = (await post("/api/jobs", { goal: "วางแผนอบรม AI ให้พนักงานขาย", reviewPlan: true })).body.job.id;
  d = await waitStatus(j4, ["plan_review"]);
  const draftN = d.job.draftPlan.tasks.length;
  r = await post(`/api/jobs/${j4}/plan`, {});
  assert.equal(r.status, 202); assert.equal(r.body.routines.length, 0);
  d = await jobOf(j4);
  assert.equal(d.job.planReview.edited, false); assert.equal(d.tasks.length, draftN, "ตามร่างเดิม (QA อยู่ในร่างแล้ว)");
  console.log(`✅ อนุมัติตามร่าง: ${draftN} งานตามที่กัปตันร่าง (edited=false)`);

  // ---------- 8) โจทย์ปกติไม่หยุด ----------
  const j5 = (await post("/api/jobs", { goal: "สรุปเทรนด์ร้านกาแฟปีนี้" })).body.job.id;
  d = await waitStatus(j5, ["running", "plan_review", "done"]);
  assert.equal(d.job.status === "plan_review", false, "ไม่ติ๊กตรวจแผน = เริ่มทันทีเหมือนเดิม");
  console.log("✅ โจทย์ที่ไม่ได้ติ๊กตรวจแผนเริ่มทันทีเหมือนเดิม");
} catch (err) {
  console.error(stderr.slice(-3000));
  throw err;
} finally {
  child.kill();
  hookServer.close();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e plan review)");
