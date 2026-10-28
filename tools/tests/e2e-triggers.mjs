// e2e-triggers.mjs — เซิร์ฟเวอร์จริงโหมด LIVE กับ Messages API จำลอง: ทริกเกอร์โหมดเฝ้าดู + คำติ → เสนอกฎ (docs/21-triggers.md)
//   โฟลเดอร์: ไฟล์ที่มีก่อนเปิดไม่ยิงย้อน · ไฟล์ใหม่ (นิ่งแล้ว) → โจทย์ watch + ไฟล์แนบ · ชนิดต้องห้าม/โฟลเดอร์ย่อย → ข้าม
//   โหมดเฝ้าดู: เครื่องมือที่มีผลข้างเคียงต้องขออนุญาตแม้กฎเป็น allow · prompt บอกโหมดเฝ้าดู
//   webhook: ไม่เซ็น/เซ็นผิด/id มั่ว 401 · เซ็นถูก 202 · ใช้ซ้ำ 409 · เวลาเก่า 401 · ไม่ใช่ JSON 415 · โควตา 429 · ปิดอยู่ 409 · สร้างรหัสใหม่แล้วรหัสเดิมใช้ไม่ได้
//   ปุ่มทดสอบ · ตรวจค่า (coder/โฟลเดอร์มีพาธ) · โทเคน jobs 403 · คำติ → ผู้สมัครกฎจากเครื่องมือที่ใช้จริง
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { createFakeAnthropic } from "./fake-anthropic.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3921);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-triggers-"));
const INBOX = path.join(TMP, "inbox");
const TOKEN = "bot-token-e2e-triggers-0123456789";
const sign = (secret, ts, raw) => `sha256=${crypto.createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")}`;

const promptText = (body) => { const c = body.messages?.[0]?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b.text || "").join(" ") : ""; };
const fakeApi = await createFakeAnthropic({ script: (body) => {
  if (body.output_config?.format?.schema?.properties?.approved) return { text: JSON.stringify({ approved: true, score: 90, summary: "ผ่าน", feedback: "" }), stopReason: "end_turn" };
  const last = body.messages[body.messages.length - 1];
  const tr = Array.isArray(last.content) ? last.content.find((c) => c.type === "tool_result") : null;
  if (tr) return { text: `สรุปไฟล์แล้ว: ${typeof tr.content === "string" ? tr.content : JSON.stringify(tr.content)}`, stopReason: "end_turn" };
  if (/\[โหมดเฝ้าดู\]/.test(promptText(body)) && /บิลค่าไฟ/.test(JSON.stringify(body.messages)) && (body.tools || []).some((t) => t.name === "remember")) return { toolUses: [{ id: "tu_mem", name: "remember", input: { text: "บิลค่าไฟเดือนนี้ 3,200 บาท" } }], stopReason: "tool_use" };
  return { text: "สรุปสิ่งที่พบจากไฟล์แนบ", stopReason: "end_turn" };
} });

const env = { ...process.env, PORT: String(PORT), MODE: "live", ANTHROPIC_API_KEY: "sk-ant-e2e-fake", ANTHROPIC_BASE_URL: fakeApi.url, LOG_EVENTS: "0", GROCK_DATA_DIR: path.join(TMP, "data"), STATE_DB: "0", IMAGE_PROVIDER: "none", API_TOKENS: `bot:${TOKEN}:jobs`, TRIGGER_POLL_SEC: "2", TRIGGER_INBOX_DIR: INBOX };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "TOOLS_ENABLED", "INTEGRATIONS", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "MAX_USD_PER_JOB", "TRIGGERS", "MEMORY", "LOGIN_MAX_FAILS"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p, body, h) => send("POST", p, body ?? {}, h);
const asBot = { authorization: `Bearer ${TOKEN}` };
const waitFor = async (fn, ms = 20_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(200); } return null; };
const hook = (id, raw, { secret, ts = Math.floor(Date.now() / 1000), sig, ct = "application/json" } = {}) => fetch(`${BASE}/hooks/${id}`, { method: "POST", headers: { "content-type": ct, "x-grock-timestamp": String(ts), "x-grock-signature": sig ?? (secret ? sign(secret, ts, raw) : "") }, body: raw }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const logOf = async (id) => (await json("/api/triggers")).body.log.filter((e) => e.triggerId === id);

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }

  // ---------- ตรวจค่า + สิทธิ์ ----------
  assert.equal((await json("/api/triggers", { headers: asBot })).status, 403);
  assert.equal((await post("/api/triggers", { type: "folder", name: "x", goal: "y", agentId: "dev-1", folder: "a" })).status, 400, "coder ใช้โหมดเฝ้าดูไม่ได้");
  assert.equal((await post("/api/triggers", { type: "folder", name: "x", goal: "y", agentId: "res-1", folder: "../etc" })).status, 400, "โฟลเดอร์ต้องเป็นชื่อเปล่า");
  assert.equal((await post("/api/triggers", { type: "mail", name: "x", goal: "y", agentId: "res-1" })).status, 400);
  console.log("✅ ตรวจค่า: coder/โฟลเดอร์มีพาธ/ชนิดผิด → 400 · โทเคน jobs → 403");

  // ---------- 1) โฟลเดอร์: ไม่ยิงย้อน + ไฟล์ใหม่ → โจทย์ watch ----------
  fs.mkdirSync(path.join(INBOX, "bills"), { recursive: true });
  fs.writeFileSync(path.join(INBOX, "bills", "เก่า.txt"), "ไฟล์ที่มีอยู่ก่อนเปิดทริกเกอร์");
  assert.equal((await send("PUT", "/api/approval-rules", { key: "remember", effect: "allow" })).status, 200); // กฎ allow ก็ยังต้องถามในโหมดเฝ้าดู
  let r = await post("/api/triggers", { type: "folder", name: "บิลเข้า", goal: "อ่านบิลที่เข้ามาแล้วสรุปยอดและวันครบกำหนด", agentId: "res-1", folder: "bills" });
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.secret, null);
  const tf = r.body.trigger;
  assert.equal(tf.seenCount, 1, "จำไฟล์เดิมตอนเปิด");
  await sleep(5000);
  assert.equal((await logOf(tf.id)).length, 0, "ไม่ยิงย้อนไฟล์ที่มีก่อนเปิด");
  fs.writeFileSync(path.join(INBOX, "bills", "บิลค่าไฟ.txt"), "บิลค่าไฟเดือนตุลาคม 3,200 บาท ครบกำหนด 15 พ.ย.");
  fs.writeFileSync(path.join(INBOX, "bills", "virus.exe"), "MZ");
  fs.mkdirSync(path.join(INBOX, "bills", "ย่อย"), { recursive: true });
  fs.writeFileSync(path.join(INBOX, "bills", "ย่อย", "ซ่อน.txt"), "ไม่ควรถูกอ่าน");
  const fired = await waitFor(async () => (await logOf(tf.id)).find((e) => e.status === "submitted"));
  assert.ok(fired, "ไฟล์ใหม่ต้องปลุก agent: " + stderr.slice(-400));
  assert.deepEqual(fired.files, ["บิลค่าไฟ.txt"]); assert.match(fired.detail, /virus\.exe \(ชนิดไม่รองรับ\)/);
  let job = await waitFor(async () => { const x = (await json(`/api/jobs/${fired.jobId}`)).body; return x.tasks?.length ? x : null; });
  assert.deepEqual(job.job.watch, { triggerId: tf.id, name: "บิลเข้า", via: "folder" });
  assert.deepEqual(job.job.attachments.map((a) => a.name), ["บิลค่าไฟ.txt"]);
  assert.equal(job.job.requestedBy, "ทริกเกอร์: บิลเข้า"); assert.equal(job.tasks[0].preferredAgentId, "res-1");
  console.log("✅ โฟลเดอร์: ไฟล์เดิมไม่ยิงย้อน · ไฟล์ใหม่ → โจทย์โหมดเฝ้าดูพร้อมไฟล์แนบ · .exe ข้าม · โฟลเดอร์ย่อยไม่ถูกอ่าน");

  // ---------- 2) โหมดเฝ้าดู: ต้องขออนุญาตแม้กฎ allow ----------
  const reqs = await waitFor(async () => { const x = (await json("/api/inbox")).body.requests || []; return x.length ? x : null; });
  assert.ok(reqs, "ต้องขออนุญาตใช้ remember: " + stderr.slice(-400));
  assert.equal(reqs[0].tool, "remember"); assert.equal(reqs[0].watch, true);
  const watchReq = fakeApi.requests.find((q) => /\[โหมดเฝ้าดู\]/.test(promptText(q.body)));
  assert.ok(watchReq, "prompt บอกโหมดเฝ้าดู");
  await post(`/api/inbox/${reqs[0].id}/answer`, { decision: "deny" });
  job = await waitFor(async () => { const x = (await json(`/api/jobs/${fired.jobId}`)).body; return x.job.status === "done" ? x : null; }, 60_000);
  assert.ok(job); assert.match(job.tasks[0].output, /ไม่อนุญาต/);
  assert.equal((await json("/api/memory")).body.agents.reduce((s, a) => s + a.items.length, 0), 0, "ปฏิเสธแล้วไม่จดจริง");
  assert.ok(job.tasks[0].toolsUsed.includes("remember"), "บันทึกเครื่องมือที่งานใช้");
  console.log("✅ โหมดเฝ้าดู: remember ต้องขออนุญาตแม้กฎ allow (request.watch) · prompt บอกโหมดเฝ้าดู · ปฏิเสธ = ไม่จดจริง");

  // ---------- 3) คำติ → เสนอกฎ ----------
  r = await post("/api/rules/suggest", { text: "ต่อไปให้ถามก่อนจดอะไรลงความจำ" });
  assert.equal(r.body.matched, true); assert.ok(r.body.candidates.some((c) => c.key === "remember" && c.current === "allow"), JSON.stringify(r.body));
  assert.equal((await post("/api/rules/suggest", { text: "สรุปยอดขายเดือนนี้" })).body.matched, false);
  assert.equal((await send("GET", "/api/approval-rules")).body.rules.remember, "allow", "เสนอเท่านั้น ไม่ตั้งกฎเอง");
  assert.equal((await post("/api/rules/suggest", { text: "อย่าส่งเอง" }, asBot)).status, 403);
  console.log("✅ คำติ → เสนอกฎ: พบ remember จากงานที่ใช้จริง · ข้อความทั่วไปไม่เสนอ · ไม่ตั้งกฎเอง");

  // ---------- 4) webhook ----------
  r = await post("/api/triggers", { type: "webhook", name: "ออเดอร์ใหม่", goal: "ตรวจออเดอร์ที่เข้ามาว่าครบไหม", agentId: "mkt-1", maxPerHour: 2 });
  assert.equal(r.status, 201); const tw = r.body.trigger; let secret = r.body.secret;
  assert.ok(secret && secret.length >= 30); assert.equal(tw.secretSet, true); assert.equal(tw.hookPath, `/hooks/${tw.id}`);
  assert.ok(!JSON.stringify((await json("/api/triggers")).body).includes(secret), "รายการไม่ส่งรหัสลับกลับ");
  const raw = JSON.stringify({ order: 1001, items: 3, total: "1,250 บาท" });
  assert.equal((await hook(tw.id, raw, {})).status, 401, "ไม่เซ็น");
  assert.equal((await hook(tw.id, raw, { secret: "ผิด" })).status, 401, "เซ็นผิด");
  assert.equal((await hook("tr-deadbeef", raw, { secret })).status, 401, "id มั่วตอบเหมือนเซ็นผิด");
  assert.equal((await hook(tw.id, raw, { secret, ts: Math.floor(Date.now() / 1000) - 900 })).status, 401, "เวลาเก่าเกิน 5 นาที");
  assert.equal((await hook(tw.id, raw, { secret, ct: "text/plain" })).status, 415);
  const ts = Math.floor(Date.now() / 1000);
  r = await hook(tw.id, raw, { secret, ts });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const wj = (await json(`/api/jobs/${r.body.jobId}`)).body.job;
  assert.equal(wj.watch.via, "webhook"); assert.match(wj.attachments[0].name, /^webhook-.*\.json$/);
  assert.equal((await hook(tw.id, raw, { secret, ts })).status, 409, "ใช้ซ้ำ (replay)");
  assert.equal((await hook(tw.id, JSON.stringify({ order: 1002 }), { secret })).status, 202);
  assert.equal((await hook(tw.id, JSON.stringify({ order: 1003 }), { secret })).status, 429, "เกินโควตา 2 ครั้งต่อชั่วโมง");
  r = await post(`/api/triggers/${tw.id}/test`, {});
  assert.equal(r.status, 202); assert.equal(r.body.entry.via, "test"); assert.equal(r.body.entry.status, "submitted", "ปุ่มทดสอบไม่นับโควตา");
  const old = secret;
  secret = (await post(`/api/triggers/${tw.id}/secret`, {})).body.secret;
  assert.ok(secret && secret !== old);
  await send("PUT", `/api/triggers/${tw.id}`, { maxPerHour: 50 });
  assert.equal((await hook(tw.id, JSON.stringify({ order: 1004 }), { secret: old })).status, 401, "รหัสเดิมใช้ไม่ได้หลังสร้างใหม่");
  assert.equal((await hook(tw.id, JSON.stringify({ order: 1005 }), { secret })).status, 202);
  await send("PUT", `/api/triggers/${tw.id}`, { enabled: false });
  assert.equal((await hook(tw.id, JSON.stringify({ order: 1006 }), { secret })).status, 409, "ปิดอยู่");
  const wlog = await logOf(tw.id);
  assert.ok(wlog.some((e) => e.status === "skipped" && /โควตา/.test(e.error)) && wlog.some((e) => e.status === "skipped" && /ปิดอยู่/.test(e.error)));
  console.log("✅ webhook: ไม่เซ็น/ผิด/id มั่ว/เวลาเก่า 401 · ไม่ใช่ JSON 415 · เซ็นถูก 202 (payload เป็นไฟล์แนบ) · replay 409 · โควตา 429 · ปุ่มทดสอบ · รหัสใหม่ทำให้รหัสเดิมใช้ไม่ได้ · ปิดอยู่ 409");

  // ---------- 5) ลบ → รหัสลับหายจากคลัง ----------
  assert.equal((await send("DELETE", `/api/triggers/${tw.id}`)).status, 200);
  assert.ok(!JSON.parse(fs.readFileSync(path.join(TMP, "data", "secrets.json"), "utf8")).secrets?.[`TRIGGER_${tw.id.slice(3).toUpperCase()}`], "ลบรหัสลับด้วย");
  assert.equal((await hook(tw.id, JSON.stringify({ order: 1 }), { secret })).status, 401);
  console.log("✅ ลบทริกเกอร์: รหัสลับถูกลบจากคลัง webhook ใช้ไม่ได้");
} catch (err) {
  console.error(stderr.slice(-3000));
  throw err;
} finally {
  child.kill();
  await fakeApi.close();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e triggers)");
