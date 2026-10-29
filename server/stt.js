// stt.js — แปลงเสียงพูดเป็นข้อความ "ในเครื่อง" ผ่าน worker ที่รันค้าง (faster-whisper) — docs/22-voice.md
//   worker = โปรเซสเดียว รับ/ส่ง JSON ทีละบรรทัด: { id, cmd: "warm" } · { id, cmd: "transcribe", path, lang, prompt } → { id, ok, text?, duration?, ms?, model?, device?, error? }
//   ค่าเริ่มต้น: python tools/stt_worker.py (ต้อง pip install faster-whisper) · ตั้ง STT_WORKER เป็นคำสั่งอื่นได้ · STT=0 = ปิด
//   ทีละคลิป (คิว) · อุ่นโมเดลตอนผู้ใช้เริ่มอัด (warm) · ว่างนาน STT_IDLE_MIN นาที = ปิด worker คืนหน่วยความจำ · คลิปค้างเกิน STT_TIMEOUT_SEC = ฆ่า worker
//   คำเฉพาะของธุรกิจ (stt-words.json ในโฟลเดอร์ข้อมูลของธุรกิจที่เปิดอยู่) ส่งไปเป็นคำใบ้ทุกคลิป — ให้สะกดชื่อเฉพาะ/ศัพท์วงการถูก
//   เสียงไม่ออกนอกเครื่อง — ไฟล์ชั่วคราวใน os.tmpdir() ลบทันทีหลังแปลง
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const STT_ENABLED = process.env.STT !== "0";
export const STT_MAX_BYTES = Math.max(1, Number(process.env.UPLOAD_MAX_MB) || 10) * 1024 * 1024;
export const STT_TIMEOUT_MS = Math.max(10, Number(process.env.STT_TIMEOUT_SEC) || 120) * 1000;
export const STT_IDLE_MS = Math.max(1, Number(process.env.STT_IDLE_MIN) || 10) * 60_000;
export const STT_LANG = String(process.env.STT_LANG || "th").slice(0, 8);
const PYTHON = process.env.STT_PYTHON || (process.platform === "win32" ? "python" : "python3");
const err = (status, message) => Object.assign(new Error(message), { status });

/** ชนิดเสียงที่รับ: นามสกุล + ไบต์ต้นไฟล์ (ไม่เชื่อ MIME จาก client) */
export const AUDIO = {
  webm: (b) => b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  ogg: (b) => b.length > 4 && b.toString("latin1", 0, 4) === "OggS",
  wav: (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WAVE",
  mp3: (b) => b.length > 3 && (b.toString("latin1", 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)),
  m4a: (b) => b.length > 12 && b.toString("latin1", 4, 8) === "ftyp",
};
/** ชนิดไฟล์จากไบต์ต้นไฟล์ → "webm" | "ogg" | ... | null */
export const sniffAudio = (buf) => Object.keys(AUDIO).find((k) => AUDIO[k](buf)) || null;

/** คำสั่ง worker → [โปรแกรม, ...อาร์กิวเมนต์] (STT_WORKER แยกด้วยช่องว่าง ใส่ "…" ครอบส่วนที่มีช่องว่างได้) */
export function workerCommand(spec = process.env.STT_WORKER || "") {
  if (!spec.trim()) return [PYTHON, path.join(ROOT, "tools", "stt_worker.py")];
  return [...spec.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
}

// ---------- ตรวจว่ามีตัวแปลงไหม (ครั้งเดียว) ----------
let probe = null; // Promise<{ available, engine, reason }>
export function detect() {
  if (!STT_ENABLED) return Promise.resolve({ available: false, engine: null, reason: "ปิดอยู่ (STT=0)" });
  if (probe) return probe;
  if (process.env.STT_WORKER) return (probe = Promise.resolve({ available: true, engine: "custom", reason: "" }));
  probe = new Promise((resolve) => {
    execFile(PYTHON, ["-c", "import faster_whisper; print(faster_whisper.__version__)"], { timeout: 30_000, windowsHide: true }, (e, out) => {
      if (e) { console.warn(`[stt] ไม่พบ faster-whisper (${PYTHON}): ${String(e.message).split("\n")[0].slice(0, 160)}`); resolve({ available: false, engine: null, reason: "เครื่องนี้ยังไม่มีตัวแปลงเสียงในเครื่อง — ติดตั้งด้วย pip install faster-whisper แล้วรีสตาร์ตเซิร์ฟเวอร์" }); }
      else resolve({ available: true, engine: `faster-whisper ${String(out).trim()}`, reason: "" });
    });
  });
  return probe;
}

// ---------- คำเฉพาะของธุรกิจ → คำใบ้ (initial prompt ของ Whisper) ----------
export const MAX_WORDS = 60;
export const MAX_WORD_LEN = 40;
export const PROMPT_MAX = 220; // Whisper รับคำใบ้ได้ราว 220 โทเคน (เกินแล้วตัดหัวทิ้ง) — ส่งเฉพาะคำแรก ๆ ที่พอดี
let wordsFile = null, words = null;
/** โฟลเดอร์ข้อมูลของธุรกิจที่เปิดอยู่ — index.js ตั้งตอนเริ่ม (โมดูลนี้ไม่ import business.js เพื่อให้เทสต์ import ได้โดยไม่แตะ data/ จริง) */
export function setDataDir(dir) { wordsFile = dir ? path.join(dir, "stt-words.json") : null; words = null; }
/** รายการคำ (array หรือข้อความคั่นด้วย , / ขึ้นบรรทัด) → คำที่สะอาด ไม่ซ้ำ ≤ MAX_WORDS */
export function cleanWords(list) {
  const src = Array.isArray(list) ? list : String(list ?? "").split(/[,\n]+/);
  const out = [], seen = new Set();
  for (const w of src) {
    const s = String(w ?? "").replace(/[\u0000-\u001f\u007f,]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_WORD_LEN);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase()); out.push(s);
    if (out.length >= MAX_WORDS) break;
  }
  return out;
}
export function getWords() {
  if (words) return words;
  try { words = wordsFile ? cleanWords(JSON.parse(fs.readFileSync(wordsFile, "utf8")).words) : []; } catch { words = []; }
  return words;
}
export function setWords(list) {
  if (!wordsFile) throw err(503, "ยังไม่ได้ตั้งโฟลเดอร์ข้อมูลของคำเฉพาะ");
  const next = cleanWords(list);
  fs.mkdirSync(path.dirname(wordsFile), { recursive: true });
  const tmp = `${wordsFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ words: next, savedAt: new Date().toISOString() }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, wordsFile);
  return (words = next);
}
/** คำใบ้ที่ส่งให้ worker: "ก, ข, ค" (worker ส่งเป็น hotwords — ทดสอบแล้วผลไม่มี , หรือช่องว่างแปลก ๆ ตามรายการ) · ไม่มีคำ = "" */
export function promptOf(list = getWords()) {
  let s = "";
  for (const w of list) {
    const next = s ? `${s}, ${w}` : w;
    if (next.length > PROMPT_MAX) break;
    s = next;
  }
  return s;
}

// ---------- worker ----------
let worker = null; // { child, pending: Map(id → { resolve, reject, timer }), warm, startedAt }
let engineInfo = { model: null, device: null }; // จากคำตอบล่าสุดของ worker (tools/stt_worker.py บอกโมเดล + cpu/cuda)
let seq = 0, idleTimer = null, chain = Promise.resolve();
function stopWorker(reason = "") {
  if (!worker) return;
  const w = worker; worker = null;
  for (const p of w.pending.values()) { clearTimeout(p.timer); p.reject(err(503, `ตัวแปลงเสียงหยุด${reason ? `: ${reason}` : ""}`)); }
  w.pending.clear();
  try { w.child.kill(); } catch { /* จบไปแล้ว */ }
}
function ensureWorker() {
  if (worker) return worker;
  const [cmd, ...args] = workerCommand();
  const child = spawn(cmd, args, { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" } });
  const w = { child, pending: new Map(), warm: false, startedAt: Date.now(), stderr: "" };
  worker = w;
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let msg; try { msg = JSON.parse(line); } catch { return; }
    const p = w.pending.get(msg.id);
    if (!p) return;
    w.pending.delete(msg.id); clearTimeout(p.timer);
    if (msg.model || msg.device) engineInfo = { model: String(msg.model || "").slice(0, 80) || null, device: String(msg.device || "").slice(0, 16) || null };
    if (msg.ok) p.resolve(msg); else p.reject(err(422, `แปลงเสียงไม่สำเร็จ: ${String(msg.error || "ไม่ทราบสาเหตุ").slice(0, 200)}`));
  });
  child.stderr.on("data", (c) => { w.stderr = (w.stderr + c).slice(-2000); });
  child.on("error", (e) => { if (worker === w) stopWorker(e.message); });
  child.on("exit", (code) => { if (worker === w) stopWorker(`โปรเซสจบ (code ${code})${w.stderr ? ` — ${w.stderr.trim().split("\n").pop().slice(0, 160)}` : ""}`); });
  return w;
}
function send(cmd, extra = {}, timeoutMs = STT_TIMEOUT_MS) {
  const w = ensureWorker();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { w.pending.delete(id); reject(err(504, `แปลงเสียงเกิน ${Math.round(timeoutMs / 1000)} วินาที`)); stopWorker("หมดเวลา"); }, timeoutMs);
    w.pending.set(id, { resolve, reject, timer });
    w.child.stdin.write(`${JSON.stringify({ id, cmd, ...extra })}\n`);
  });
}
function touch() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => stopWorker("ว่างนาน"), STT_IDLE_MS);
  idleTimer.unref?.();
}
/** ทีละคลิป: ต่อคิวหลังงานก่อนหน้า (สำเร็จหรือล้มก็ไปต่อ) */
const queued = (fn) => { const run = chain.then(fn, fn); chain = run.catch(() => {}); return run; };

/** อุ่นโมเดล (ผู้ใช้กด 🎤) — ไม่รอผลก็ได้ */
export async function warm() {
  const d = await detect();
  if (!d.available) throw err(503, d.reason);
  if (worker?.warm) { touch(); return { ok: true, already: true }; }
  return queued(async () => { const r = await send("warm", {}, Math.max(STT_TIMEOUT_MS, 600_000)); if (worker) worker.warm = true; touch(); return { ok: true, ms: r.ms || 0 }; }); // ครั้งแรกอาจดาวน์โหลดโมเดล
}

/**
 * แปลงคลิปเสียง → { text, durationSec, ms, engine }
 * @param {{ data: string|Buffer }} input  base64 (จาก JSON) หรือ Buffer
 */
export async function transcribe({ data } = {}) {
  const d = await detect();
  if (!d.available) throw err(503, d.reason);
  let buf;
  if (Buffer.isBuffer(data)) buf = data;
  else { const s = String(data ?? ""); if (!/^[A-Za-z0-9+/=\r\n]*$/.test(s)) throw err(400, "data ต้องเป็น base64"); buf = Buffer.from(s, "base64"); }
  if (buf.length < 64) throw err(400, "คลิปเสียงสั้นเกินไป");
  if (buf.length > STT_MAX_BYTES) throw err(413, `คลิปเสียงใหญ่เกิน ${Math.round(STT_MAX_BYTES / 1048576)} MB`);
  const kind = sniffAudio(buf);
  if (!kind) throw err(400, "ไม่ใช่ไฟล์เสียงที่รองรับ (webm ogg wav mp3 m4a)");
  const file = path.join(os.tmpdir(), `grock-stt-${crypto.randomBytes(8).toString("hex")}.${kind}`);
  fs.writeFileSync(file, buf, { mode: 0o600 });
  const t0 = Date.now();
  try {
    const r = await queued(() => send("transcribe", { path: file, lang: STT_LANG, prompt: promptOf() }));
    if (worker) worker.warm = true;
    touch();
    const text = String(r.text || "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 2000);
    return { text, durationSec: Number(r.duration) || null, ms: Date.now() - t0, engine: d.engine };
  } finally {
    try { fs.rmSync(file, { force: true }); } catch { /* ลบไม่ได้ก็ปล่อยให้ระบบล้าง temp เอง */ }
  }
}

export async function status() {
  const d = await detect();
  return { enabled: STT_ENABLED, available: d.available, engine: d.engine, reason: d.reason, running: Boolean(worker), warm: Boolean(worker?.warm), lang: STT_LANG, maxBytes: STT_MAX_BYTES, ...engineInfo, words: getWords().length };
}
export function _resetForTests() { stopWorker("รีเซ็ต"); probe = null; seq = 0; chain = Promise.resolve(); clearTimeout(idleTimer); engineInfo = { model: null, device: null }; }
