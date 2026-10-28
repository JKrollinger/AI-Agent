// e2e-uploads.mjs — เซิร์ฟเวอร์จริงโหมด LIVE กับ Messages API จำลอง: ไฟล์แนบตอนสั่งงาน (docs/18-uploads.md)
//   POST /api/uploads (ภาพ + ข้อความที่มีคีย์) → POST /api/jobs { attachments } → คำขอของคนทำงานมี image block + <attachment> ที่ปิดบังคีย์แล้ว
//   กัปตันวางแผนเห็นชื่อไฟล์แนบ · QA ไม่ได้รับไฟล์แนบ · ชิปไฟล์แนบบนโจทย์ · GET /api/uploads/:id/file (ภาพ inline / ข้อความดาวน์โหลด + CSP sandbox)
//   ตรวจค่า (ชนิด/เนื้อไม่ตรง/ id ไม่มี/ > 4 ไฟล์) · โทเคน jobs อัปโหลด + สั่งงานพร้อมไฟล์ได้ แต่เปิดไฟล์ไม่ได้ (403)
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { createFakeAnthropic } from "./fake-anthropic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3909);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-uploads-"));
const TOKEN = "bot-token-e2e-uploads-0123456789";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SECRET = "sk-ant-api03-thisIsAFakeKeyThatMustBeRedacted0123456789";
const b64 = (s) => Buffer.from(s).toString("base64");

const userContent = (body) => { const c = body.messages?.[0]?.content; return Array.isArray(c) ? c : [{ type: "text", text: String(c || "") }]; };
const fakeApi = await createFakeAnthropic({ script: (body) => {
  if (body.output_config?.format?.schema?.properties?.approved) return { text: JSON.stringify({ approved: true, score: 90, summary: "ผ่าน", feedback: "" }), stopReason: "end_turn" };
  if (body.output_config?.format?.schema?.properties?.tasks) return { text: JSON.stringify({ analysis: "แผน", tasks: [{ title: "ดูภาพหน้าร้านและบันทึก แล้วสรุป", description: "ใช้ไฟล์แนบ", role: "researcher", dependsOn: [] }] }), stopReason: "end_turn" };
  return { text: "สรุปจากไฟล์แนบเรียบร้อย", stopReason: "end_turn" };
} });

const env = { ...process.env, PORT: String(PORT), MODE: "live", ANTHROPIC_API_KEY: "sk-ant-e2e-fake", ANTHROPIC_BASE_URL: fakeApi.url, LOG_EVENTS: "0", GROCK_DATA_DIR: path.join(TMP, "data"), STATE_DB: "0", IMAGE_PROVIDER: "none", API_TOKENS: `bot:${TOKEN}:jobs` };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "TOOLS_ENABLED", "INTEGRATIONS", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "MAX_USD_PER_JOB", "UPLOAD_MAX_MB", "JOB_RATE_LIMIT"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const post = (p, body, headers = {}) => json(p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const waitJob = async (id, ms = 90_000) => { const t0 = Date.now(); let d = null; while (Date.now() - t0 < ms) { d = (await json(`/api/jobs/${id}`)).body; if (["done", "failed"].includes(d.job?.status)) return d.job; await sleep(200); } return d?.job; };

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }

  // ---------- 1) อัปโหลด + ตรวจค่า ----------
  let r = await post("/api/uploads", { name: "หน้าร้าน.png", data: PNG });
  assert.equal(r.status, 201); const img = r.body.upload; assert.equal(img.kind, "image");
  r = await post("/api/uploads", { name: "บันทึกการประชุม.md", data: b64(`# ประชุมทีม\nยอดขายตุลาคมโต 12%\nANTHROPIC_API_KEY=${SECRET}\n`) });
  assert.equal(r.status, 201); const note = r.body.upload;
  assert.equal((await post("/api/uploads", { name: "x.exe", data: b64("MZ") })).status, 400);
  assert.equal((await post("/api/uploads", { name: "x.png", data: b64("<svg onload=alert(1)>") })).status, 400);
  assert.equal((await fetch(`${BASE}/api/uploads`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" })).status, 415); // ต้องเป็น JSON (กัน CSRF)
  assert.equal((await post("/api/jobs", { goal: "x", attachments: ["up-" + "a".repeat(32)] })).status, 400);
  const many = [];
  for (let i = 0; i < 5; i++) many.push((await post("/api/uploads", { name: `n${i}.txt`, data: b64(`ไฟล์ ${i}`) })).body.upload.id);
  assert.equal((await post("/api/jobs", { goal: "x", attachments: many })).status, 400);
  console.log("✅ POST /api/uploads: ภาพ/ข้อความ 201 · .exe, HTML ชื่อ .png → 400 · ไม่ใช่ JSON → 415 · id ไม่มี / เกิน 4 ไฟล์ → 400");

  // ---------- 2) สั่งงานพร้อมไฟล์แนบ → โมเดลเห็นไฟล์ ----------
  const from = fakeApi.requests.length;
  r = await post("/api/jobs", { goal: "ดูภาพหน้าร้านกับบันทึกประชุม แล้วสรุปสิ่งที่ควรปรับ", attachments: [img.id, note.id] });
  assert.equal(r.status, 202); assert.deepEqual(r.body.job.attachments.map((a) => a.name), ["หน้าร้าน.png", "บันทึกการประชุม.md"]);
  const job = await waitJob(r.body.job.id);
  assert.equal(job.status, "done");
  const reqs = fakeApi.requests.slice(from).map((q) => q.body);
  const plan = reqs.find((b) => b.output_config?.format?.schema?.properties?.tasks);
  assert.match(JSON.stringify(plan.messages), /ผู้สั่งงานแนบไฟล์ 2 ไฟล์[^"]*หน้าร้าน\.png \(ภาพ\)[^"]*บันทึกการประชุม\.md \(ไฟล์ข้อความ\)/);
  assert.ok(!JSON.stringify(plan.messages).includes(PNG), "กัปตันเห็นแค่ชื่อ ไม่ได้ภาพ");
  const worker = reqs.find((b) => userContent(b).some((c) => c.type === "image"));
  assert.ok(worker, "คนทำงานได้ image block");
  const wc = userContent(worker);
  assert.equal(wc.find((c) => c.type === "image").source.data, PNG);
  const att = wc.find((c) => c.type === "text" && c.text.startsWith("<attachment"));
  assert.match(att.text, /ยอดขายตุลาคมโต 12%/); assert.ok(!att.text.includes(SECRET), "คีย์ในไฟล์แนบถูกปิดบัง");
  assert.ok(wc.at(-1).type === "text" && /งานของคุณ/.test(wc.at(-1).text), "ข้อความคำขออยู่ท้ายสุด (ไฟล์ก่อนข้อความ)");
  const qa = reqs.filter((b) => b.output_config?.format?.schema?.properties?.approved);
  assert.ok(qa.length && qa.every((b) => !userContent(b).some((c) => c.type === "image" || String(c.text || "").startsWith("<attachment"))), "QA ไม่ได้รับไฟล์แนบ");
  const det = (await json(`/api/jobs/${job.id}`)).body;
  assert.ok(det.tasks.some((t) => (t.history || []).some((h) => /อ่านไฟล์แนบ 2 ไฟล์/.test(h.note || ""))), "ประวัติงานบอกว่าอ่านไฟล์แนบ");
  console.log("✅ โจทย์พร้อมไฟล์แนบ: กัปตันเห็นชื่อไฟล์, คนทำงานได้ภาพจริง + ข้อความที่ปิดบังคีย์ (ก่อนคำขอ), QA ไม่ได้ไฟล์แนบ");

  // ---------- 3) เปิดไฟล์ ----------
  let res = await fetch(`${BASE}/api/uploads/${img.id}/file`);
  assert.equal(res.status, 200); assert.equal(res.headers.get("content-type"), "image/png"); assert.match(res.headers.get("content-disposition"), /^inline/); assert.match(res.headers.get("content-security-policy"), /sandbox/);
  assert.equal(Buffer.from(await res.arrayBuffer()).toString("base64"), PNG);
  res = await fetch(`${BASE}/api/uploads/${note.id}/file`);
  assert.match(res.headers.get("content-disposition"), /^attachment; filename\*=UTF-8''/);
  assert.equal((await fetch(`${BASE}/api/uploads/up-${"0".repeat(32)}/file`)).status, 404);
  assert.equal((await fetch(`${BASE}/api/uploads/..%2F..%2Fstate.db/file`)).status, 404);
  console.log("✅ GET /api/uploads/:id/file: ภาพ inline + CSP sandbox, ข้อความ = ดาวน์โหลด, id ไม่มี/พาธ → 404");

  // ---------- 4) โทเคน jobs (บอท Telegram) ----------
  const H = { authorization: `Bearer ${TOKEN}` };
  r = await post("/api/uploads", { name: "telegram-1.jpg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1]).toString("base64") }, H);
  assert.equal(r.status, 201);
  const tj = await post("/api/jobs", { goal: "ดูภาพนี้", attachments: [r.body.upload.id], requestedBy: "telegram:@e2e" }, H);
  assert.equal(tj.status, 202); assert.equal(tj.body.job.attachments[0].name, "telegram-1.jpg");
  assert.equal((await fetch(`${BASE}/api/uploads/${img.id}/file`, { headers: H })).status, 403);
  console.log("✅ โทเคน jobs: อัปโหลด + สั่งงานพร้อมไฟล์ได้ (บอท Telegram), เปิดไฟล์ไม่ได้ (403)");
} catch (err) {
  console.error(stderr.slice(-3000));
  throw err;
} finally {
  child.kill();
  await fakeApi.close();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e uploads)");
