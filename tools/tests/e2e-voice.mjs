// e2e-voice.mjs — เซิร์ฟเวอร์จริงโหมด sim กับ worker แปลงเสียงจำลอง: พูดสั่งงาน (docs/22-voice.md)
//   GET /api/stt สถานะ · POST /api/stt/warm อุ่นโมเดล · POST /api/stt { data } → ข้อความ (ตรวจชนิดจากไบต์ต้นไฟล์, สั้น/ไม่ใช่เสียง → 400)
//   worker ตอบผิดพลาด → 422 · ทีละคลิป (ยิงพร้อมกันได้ผลครบทุกคลิป) · คำเฉพาะ (/api/stt/words) ส่งเป็นคำใบ้ · โจทย์ voice: true มีป้าย
//   โทเคน jobs แปลงเสียงได้ (บอท Telegram) แต่ดูสถานะ/อุ่น/แก้คำเฉพาะไม่ได้
//   ไม่มีตัวแปลง (STT=0) → 503 พร้อมเหตุผล
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-voice-"));
const TOKEN = "bot-token-e2e-voice-0123456789";
// คลิป webm/ogg ปลอม (ไบต์ต้นไฟล์ถูกต้อง เนื้อเป็นศูนย์)
const webm = (n = 4000, mark = "") => { const b = Buffer.alloc(n); b.set([0x1a, 0x45, 0xdf, 0xa3]); if (mark) b.write(mark, 40, "latin1"); return b.toString("base64"); };
const ogg = (n = 3000) => { const b = Buffer.alloc(n); b.write("OggS", 0, "latin1"); return b.toString("base64"); };

async function startServer(port, extra = {}) {
  const env = { ...process.env, PORT: String(port), MODE: "sim", LOG_EVENTS: "0", GROCK_DATA_DIR: path.join(TMP, `data-${port}`), STATE_DB: "0", IMAGE_PROVIDER: "none", API_TOKENS: `bot:${TOKEN}:jobs`, STT_WORKER: "node tools/tests/fake-stt-worker.mjs", FAKE_STT_DELAY_MS: "120", ...extra };
  for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "ANTHROPIC_API_KEY", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "STT", "STT_LANG"]) if (!(k in extra)) delete env[k];
  const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (c) => (stderr += c));
  child.stdout.on("data", () => {});
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {} await sleep(250); }
  const json = (p, init = {}) => fetch(`${base}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const post = (p, body, h = {}) => json(p, { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body ?? {}) });
  return { child, json, post, stderr: () => stderr };
}

const P1 = await freePort(3931);
const s = await startServer(P1);
const P2 = await freePort(P1 + 1);
let off = null;
try {
  // ---------- สถานะ + อุ่น ----------
  let r = await s.json("/api/stt");
  assert.equal(r.status, 200); assert.equal(r.body.available, true); assert.equal(r.body.engine, "custom"); assert.equal(r.body.running, false);
  r = await s.post("/api/stt/warm", {});
  assert.equal(r.status, 202); assert.equal(r.body.ok, true);
  r = await s.json("/api/stt");
  assert.equal(r.body.running, true); assert.equal(r.body.warm, true);
  console.log("✅ สถานะตัวแปลง + อุ่นโมเดล (worker รันค้าง)");

  // ---------- แปลงเสียง ----------
  r = await s.post("/api/stt", { data: webm() });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.match(r.body.text, /^สรุปยอดขายเมื่อวาน ให้ทีมการตลาดดู \(4000 ไบต์, อุ่นแล้ว\)$/, "ตัดช่องว่างหัวท้าย");
  assert.equal(r.body.durationSec, 2.5);
  assert.equal((await s.post("/api/stt", { data: Buffer.from("<html>not audio</html>".repeat(10)).toString("base64") })).status, 400, "ไม่ใช่เสียง");
  assert.equal((await s.post("/api/stt", { data: webm(20) })).status, 400, "สั้นเกินไป");
  assert.equal((await s.post("/api/stt", { data: "!!!ไม่ใช่ base64" })).status, 400);
  r = await s.post("/api/stt", { data: webm(4000, "FAIL") });
  assert.equal(r.status, 422); assert.match(r.body.error, /เสียงเสีย/);
  const many = await Promise.all([webm(5000), ogg(6000), webm(7000)].map((d) => s.post("/api/stt", { data: d })));
  assert.deepEqual(many.map((x) => x.status), [200, 200, 200], "ยิงพร้อมกันได้ผลครบ (ทีละคลิป)");
  assert.deepEqual(many.map((x) => /\((\d+) ไบต์/.exec(x.body.text)[1]), ["5000", "6000", "7000"], "ผลตรงคลิป");
  const tmpLeft = fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("grock-stt-"));
  assert.equal(tmpLeft.length, 0, "ไฟล์เสียงชั่วคราวถูกลบ");
  console.log("✅ แปลงเสียง: webm/ogg → ข้อความ · ไม่ใช่เสียง/สั้น/ไม่ใช่ base64 400 · worker ผิดพลาด 422 · พร้อมกัน 3 คลิปผลถูกคลิป · ลบไฟล์ชั่วคราว");

  // ---------- คำเฉพาะของธุรกิจ → คำใบ้ ----------
  const put = (p, body, h = {}) => s.json(p, { method: "PUT", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body ?? {}) });
  r = await s.json("/api/stt/words");
  assert.equal(r.status, 200); assert.deepEqual(r.body.words, []); assert.equal(r.body.prompt, "");
  r = await put("/api/stt/words", { words: "อสังหาริมทรัพย์, ขายฝาก\nจำนอง, ขายฝาก" });
  assert.equal(r.status, 200); assert.deepEqual(r.body.words, ["อสังหาริมทรัพย์", "ขายฝาก", "จำนอง"]);
  assert.equal(r.body.prompt, "อสังหาริมทรัพย์, ขายฝาก, จำนอง");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(TMP, `data-${P1}`, "stt-words.json"), "utf8")).words, r.body.words, "เก็บในโฟลเดอร์ข้อมูลของธุรกิจ");
  r = await s.post("/api/stt", { data: webm(4100) });
  assert.match(r.body.text, /\(4100 ไบต์, อุ่นแล้ว\) \[คำใบ้: อสังหาริมทรัพย์, ขายฝาก, จำนอง\]$/, "ส่งคำใบ้ไปกับทุกคลิป");
  r = await s.json("/api/stt");
  assert.equal(r.body.words, 3); assert.equal(r.body.model, "fake-model"); assert.equal(r.body.device, "cpu");
  console.log("✅ คำเฉพาะ: GET/PUT /api/stt/words (ตัดซ้ำ) · เก็บในโฟลเดอร์ธุรกิจ · ส่งเป็นคำใบ้ · สถานะบอกจำนวนคำ/โมเดล/อุปกรณ์");

  // ---------- โจทย์ที่สั่งด้วยเสียง ----------
  r = await s.post("/api/jobs", { goal: "สรุปยอดขายเมื่อวาน", voice: true });
  assert.equal(r.status, 202); assert.equal(r.body.job.voice, true);
  assert.equal((await s.post("/api/jobs", { goal: "งานปกติ" })).body.job.voice, false);
  console.log("✅ โจทย์ voice: true ติดป้ายสั่งด้วยเสียง");

  // ---------- โทเคน jobs (บอท Telegram) ----------
  const H = { authorization: `Bearer ${TOKEN}` };
  assert.equal((await s.post("/api/stt", { data: ogg(3000) }, H)).status, 200, "บอทแปลง voice note ได้");
  assert.equal((await s.json("/api/stt", { headers: H })).status, 403);
  assert.equal((await s.post("/api/stt/warm", {}, H)).status, 403);
  assert.equal((await s.json("/api/stt/words", { headers: H })).status, 403);
  assert.equal((await put("/api/stt/words", { words: "แก้จากบอท" }, H)).status, 403);
  assert.equal((await s.post("/api/jobs", { goal: "จากเสียง", voice: true, requestedBy: "telegram:@e2e" }, H)).body.job.voice, true);
  r = await put("/api/stt/words", { words: [] });
  assert.deepEqual(r.body.words, []); assert.equal(r.body.prompt, "");
  console.log("✅ โทเคน jobs: แปลงเสียงและสั่งโจทย์ voice ได้ · ดูสถานะ/อุ่น/แก้คำเฉพาะไม่ได้ (403) · ล้างคำเฉพาะได้");

  // ---------- ปิดตัวแปลง ----------
  off = await startServer(P2, { STT: "0" });
  r = await off.json("/api/stt");
  assert.equal(r.body.available, false); assert.match(r.body.reason, /STT=0/);
  r = await off.post("/api/stt", { data: webm() });
  assert.equal(r.status, 503); assert.match(r.body.error, /STT=0/);
  console.log("✅ STT=0: สถานะบอกเหตุผล · แปลงเสียง 503");
} catch (err) {
  console.error(s.stderr().slice(-3000));
  throw err;
} finally {
  s.child.kill(); off?.child.kill();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e voice)");
