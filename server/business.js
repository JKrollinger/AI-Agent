// business.js — ชุดธุรกิจ: แต่ละธุรกิจมีโฟลเดอร์ข้อมูลของตัวเอง เปิดได้ทีละชุด สลับ = รีสตาร์ตเซิร์ฟเวอร์ (docs/23-businesses.md)
//   ธุรกิจหลัก "main" = โฟลเดอร์ data เดิม (GROCK_DATA_DIR หรือ <ราก>/data) · ธุรกิจอื่น = <BUSINESS_DIR>/<id>/data (+ inbox/ backups/ logs/ ข้าง ๆ)
//   ทะเบียน <BUSINESS_DIR>/registry.json { active, mainName, list: [{ id, name, note, createdAt, lastUsedAt }] } อยู่นอกโฟลเดอร์ข้อมูลของทุกธุรกิจ
//   ใช้ร่วมทุกธุรกิจ: .env (คีย์ รหัสผ่าน โทเคน API คลาวด์) · คลังคีย์ secrets.json ของธุรกิจหลัก · logs/server.log
//   เลือกธุรกิจตอนเริ่มโปรเซส (ค่าคงที่ตลอดอายุโปรเซส): BUSINESS=<id> ใน env ชนะทะเบียน · ทะเบียนชี้ธุรกิจที่ไม่มีแล้ว = กลับไปธุรกิจหลัก
//   โมดูลนี้ไม่ import ส่วนอื่นของเซิร์ฟเวอร์ (projects.js, bus.js, team-store.js, secrets.js ใช้ค่าจากที่นี่)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BASE_DATA_DIR = process.env.GROCK_DATA_DIR ? path.resolve(process.env.GROCK_DATA_DIR) : path.join(ROOT, "data");
export const BUSINESS_ROOT = path.resolve(process.env.BUSINESS_DIR || path.join(path.dirname(BASE_DATA_DIR), "businesses"));
export const REGISTRY_FILE = path.join(BUSINESS_ROOT, "registry.json");
export const MAIN_ID = "main";
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const RESERVED = new Set([MAIN_ID, "pattern"]); // "pattern" ชนเส้นทาง /api/businesses/pattern
export const MAX_BUSINESSES = 50;
export const MAX_NAME = 60;
export const MAX_NOTE = 200;
export const PENDING_PATTERN = "pattern.pending.json"; // แม่แบบที่รอใช้ตอนเปิดธุรกิจครั้งแรก (server/patterns.js)
export const APPLIED_PATTERN = "pattern.applied.json";
const DEFAULT_MAIN_NAME = "ธุรกิจหลัก";

const stripCtl = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
const cleanLine = (s, max) => stripCtl(s).replace(/\s+/g, " ").trim().slice(0, max);
const err = (status, message) => Object.assign(new Error(message), { status });

/** โฟลเดอร์ข้อมูลของธุรกิจ (main = โฟลเดอร์ data เดิม) */
export const dataDirOf = (id) => (id === MAIN_ID ? BASE_DATA_DIR : path.join(BUSINESS_ROOT, id, "data"));

function readRegistry() {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(REGISTRY_FILE, "utf8")); } catch { raw = null; }
  const seen = new Set();
  const list = (Array.isArray(raw?.list) ? raw.list : []).filter((b) => b && ID_RE.test(String(b.id)) && !RESERVED.has(b.id) && !seen.has(b.id) && seen.add(b.id)).slice(0, MAX_BUSINESSES).map((b) => ({
    id: b.id, name: cleanLine(b.name, MAX_NAME) || b.id, note: cleanLine(b.note, MAX_NOTE),
    createdAt: Number(b.createdAt) || null, lastUsedAt: Number(b.lastUsedAt) || null,
  }));
  const active = typeof raw?.active === "string" && (raw.active === MAIN_ID || list.some((b) => b.id === raw.active)) ? raw.active : MAIN_ID;
  return { active, mainName: cleanLine(raw?.mainName, MAX_NAME) || DEFAULT_MAIN_NAME, mainNote: cleanLine(raw?.mainNote, MAX_NOTE), mainLastUsedAt: Number(raw?.mainLastUsedAt) || null, list };
}
function writeRegistry(reg) {
  fs.mkdirSync(BUSINESS_ROOT, { recursive: true });
  const tmp = `${REGISTRY_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...reg, updatedAt: new Date().toISOString() }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, REGISTRY_FILE);
}
const nameOf = (reg, id) => (id === MAIN_ID ? reg.mainName : reg.list.find((b) => b.id === id)?.name || id);

function resolveActive() {
  const reg = readRegistry();
  const forced = cleanLine(process.env.BUSINESS, 40);
  let id = forced || reg.active;
  if (id !== MAIN_ID && !reg.list.some((b) => b.id === id)) {
    console.warn(`⚠️ ไม่พบธุรกิจ "${id}" ในทะเบียน ${REGISTRY_FILE} — เปิดธุรกิจหลักแทน`);
    id = MAIN_ID;
  }
  return { id, name: nameOf(reg, id), dataDir: dataDirOf(id), forced: Boolean(forced) };
}
/** ธุรกิจที่โปรเซสนี้เปิดอยู่ { id, name, dataDir, forced } — คงที่จนรีสตาร์ต */
export const ACTIVE = resolveActive();
export const DATA_DIR = ACTIVE.dataDir;
/** โฟลเดอร์ events.jsonl: ธุรกิจหลักใช้ logs/ ของศูนย์ควบคุม · ธุรกิจอื่นใช้ logs/ ข้างโฟลเดอร์ข้อมูลของตัวเอง */
export const EVENTS_LOG_DIR = ACTIVE.id === MAIN_ID ? path.join(ROOT, "logs") : path.join(path.dirname(DATA_DIR), "logs");

// ---------------------------------------------------------------------------
// ทะเบียน (หน้า /businesses)
// ---------------------------------------------------------------------------
const view = (reg, b) => ({
  ...b, active: b.id === ACTIVE.id, selected: b.id === reg.active, dataDir: dataDirOf(b.id),
  pendingPattern: fs.existsSync(path.join(dataDirOf(b.id), PENDING_PATTERN)),
});
/** payload ของ GET /api/businesses */
export function listBusinesses() {
  const reg = readRegistry();
  const main = { id: MAIN_ID, name: reg.mainName, note: reg.mainNote, createdAt: null, lastUsedAt: reg.mainLastUsedAt, main: true };
  return {
    active: { id: ACTIVE.id, name: nameOf(reg, ACTIVE.id), forced: ACTIVE.forced }, selected: reg.active,
    businesses: [main, ...reg.list].map((b) => view(reg, b)), root: BUSINESS_ROOT, max: MAX_BUSINESSES,
  };
}
export const getBusiness = (id) => listBusinesses().businesses.find((b) => b.id === id) || null;

/** id จากชื่อ: ตัวอักษรอังกฤษ/ตัวเลข → slug · ภาษาไทยล้วน → b-xxxxxx */
export function idFromName(name, taken = new Set()) {
  const slug = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  const base = ID_RE.test(slug) && !RESERVED.has(slug) ? slug : `b-${crypto.randomBytes(3).toString("hex")}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/**
 * สร้างธุรกิจใหม่ (โฟลเดอร์ข้อมูลว่าง) — pattern = แม่แบบที่ตรวจแล้ว (patterns.js) เก็บรอใช้ตอนเปิดธุรกิจนี้ครั้งแรก
 * @returns ธุรกิจที่สร้าง (view)
 */
export function createBusiness({ name, note = "", pattern = null } = {}) {
  const reg = readRegistry();
  const n = cleanLine(name, MAX_NAME);
  if (!n) throw err(400, "ตั้งชื่อธุรกิจก่อน");
  if (reg.list.length >= MAX_BUSINESSES) throw err(400, `มีธุรกิจครบ ${MAX_BUSINESSES} ชุดแล้ว`);
  if (n === reg.mainName || reg.list.some((b) => b.name === n)) throw err(409, `มีธุรกิจชื่อ "${n}" แล้ว`);
  const id = idFromName(n, new Set([...RESERVED, ...reg.list.map((b) => b.id)]));
  const dir = dataDirOf(id);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw err(409, `โฟลเดอร์ ${dir} มีข้อมูลอยู่แล้ว — ย้ายออกก่อนหรือใช้ชื่ออื่น`);
  fs.mkdirSync(dir, { recursive: true });
  if (pattern) fs.writeFileSync(path.join(dir, PENDING_PATTERN), JSON.stringify(pattern, null, 2) + "\n", "utf8");
  const b = { id, name: n, note: cleanLine(note, MAX_NOTE), createdAt: Date.now(), lastUsedAt: null };
  reg.list.push(b);
  writeRegistry(reg);
  return view(reg, b);
}

/** แก้ชื่อ/บันทึก (รวมธุรกิจหลัก) */
export function updateBusiness(id, { name, note } = {}) {
  const reg = readRegistry();
  const b = id === MAIN_ID ? null : reg.list.find((x) => x.id === id);
  if (id !== MAIN_ID && !b) throw err(404, "ไม่พบธุรกิจนี้");
  if (name !== undefined) {
    const n = cleanLine(name, MAX_NAME);
    if (!n) throw err(400, "ชื่อธุรกิจว่างไม่ได้");
    if ((id !== MAIN_ID && n === reg.mainName) || reg.list.some((x) => x.id !== id && x.name === n)) throw err(409, `มีธุรกิจชื่อ "${n}" แล้ว`);
    if (b) b.name = n; else reg.mainName = n;
  }
  if (note !== undefined) { const t = cleanLine(note, MAX_NOTE); if (b) b.note = t; else reg.mainNote = t; }
  writeRegistry(reg);
  return getBusiness(id);
}

/** ตั้งธุรกิจที่จะเปิดตอนเริ่มโปรเซสครั้งถัดไป (ยังไม่สลับจนกว่าจะรีสตาร์ต) */
export function selectBusiness(id) {
  const reg = readRegistry();
  if (id !== MAIN_ID && !reg.list.some((b) => b.id === id)) throw err(404, "ไม่พบธุรกิจนี้");
  reg.active = id;
  const now = Date.now();
  if (id === MAIN_ID) reg.mainLastUsedAt = now; else reg.list.find((b) => b.id === id).lastUsedAt = now;
  writeRegistry(reg);
  return getBusiness(id);
}

/** แม่แบบที่รอใช้ในธุรกิจที่เปิดอยู่ (ไม่มี = null) */
export function takePendingPattern() {
  const file = path.join(DATA_DIR, PENDING_PATTERN);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { console.warn(`⚠️ อ่าน ${file} ไม่ได้ (${e.message})`); return null; }
}
/** ใช้แม่แบบแล้ว → เปลี่ยนชื่อไฟล์เป็น pattern.applied.json พร้อมผล (ไม่ใช้ซ้ำตอนรีสตาร์ตครั้งถัดไป) */
export function markPatternApplied(result) {
  const from = path.join(DATA_DIR, PENDING_PATTERN);
  try {
    const p = JSON.parse(fs.readFileSync(from, "utf8"));
    fs.writeFileSync(path.join(DATA_DIR, APPLIED_PATTERN), JSON.stringify({ appliedAt: new Date().toISOString(), result, pattern: p }, null, 2) + "\n", "utf8");
  } catch { /* อ่านไม่ได้ก็ลบทิ้ง ไม่ให้ค้างวนใช้ซ้ำ */ }
  fs.rmSync(from, { force: true });
}
