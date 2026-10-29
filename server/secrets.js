// secrets.js — คลังคีย์ลับของศูนย์ควบคุม (data/secrets.json) สำหรับหน้า /settings และ integration แบบ MCP
//   - ค่าไม่ถูกส่งกลับหน้าเว็บ/ลง log (API เห็นแค่ชื่อ + คำใบ้ 4 ตัวท้าย)
//   - อ้างถึงจาก env/headers/args ของ integration ด้วย ${secret:NAME} (คลังนี้) หรือ ${env:NAME} (process.env ของเซิร์ฟเวอร์)
//   - คีย์ของผู้ให้บริการในตัว (PROVIDER_ENV_KEYS) ที่ตั้งจากหน้าเว็บจะถูกใส่เข้า process.env เฉพาะเมื่อ .env ไม่ได้ตั้งไว้ (.env มาก่อนเสมอ)
//   ดู docs/12-integrations.md §3.2
import fs from "node:fs";
import path from "node:path";
import { BASE_DATA_DIR } from "./business.js"; // คลังคีย์เดียวใช้ร่วมทุกธุรกิจ (คีย์เป็นของเจ้าของระบบ ไม่ใช่ข้อมูลธุรกิจ) — docs/23-businesses.md

export const SECRETS_FILE = path.join(BASE_DATA_DIR, "secrets.json");
export const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
export const MAX_SECRET_LENGTH = 4000;
export const MASK = "••••••"; // ค่าที่ API ส่งกลับแทนคีย์จริง และที่หน้าเว็บส่งกลับมาเมื่อต้องการคงค่าเดิม
export const REF_RE = /\$\{(secret|env):([A-Za-z_][A-Za-z0-9_]{0,63})\}/g;

/** คีย์ของผู้ให้บริการในตัวที่ยอมให้ตั้งจากหน้า /settings (ใส่เข้า process.env เมื่อ .env ไม่ได้ตั้ง) — ชื่ออื่นในคลังไม่ถูกใส่เข้า env */
export const PROVIDER_ENV_KEYS = [
  "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_API_KEY", "GOOGLE_API_KEY", "STABILITY_API_KEY",
  "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY",
  "WEBHOOK_SECRET", "TELEGRAM_BOT_TOKEN",
];

/** ตัดอักขระควบคุม (กัน log/terminal injection) */
export const stripCtl = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");

/** คำใบ้ของค่า: •••• + 4 ตัวท้ายเมื่อยาวพอ (ไม่เผยค่าสั้น ๆ) */
export function hintOf(value) {
  const v = String(value || "");
  return v.length >= 12 ? `••••${v.slice(-4)}` : "••••";
}

let cache = null; // { key: "<mtime>:<size>", map: Map<name, { value, updatedAt }> }
function fileKey() {
  try { const st = fs.statSync(SECRETS_FILE); return `${st.mtimeMs}:${st.size}`; } catch { return "none"; }
}
function load() {
  const key = fileKey();
  if (cache && cache.key === key) return cache.map;
  const map = new Map();
  if (key !== "none") {
    try {
      const json = JSON.parse(fs.readFileSync(SECRETS_FILE, "utf8"));
      const src = json && typeof json === "object" && json.secrets && typeof json.secrets === "object" ? json.secrets : {};
      for (const [name, v] of Object.entries(src)) {
        const value = typeof v === "string" ? v : typeof v?.value === "string" ? v.value : null;
        if (!SECRET_NAME_RE.test(name) || value === null) continue;
        map.set(name, { value, updatedAt: Number(v?.updatedAt) || 0 });
      }
    } catch (err) {
      console.warn(`⚠️ อ่าน ${SECRETS_FILE} ไม่ได้ (${err.message}) — ถือว่าคลังคีย์ว่าง`);
    }
  }
  cache = { key, map };
  return map;
}
function save(map) {
  fs.mkdirSync(BASE_DATA_DIR, { recursive: true });
  const secrets = {};
  for (const [name, v] of map) secrets[name] = { value: v.value, updatedAt: v.updatedAt };
  const tmp = `${SECRETS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), secrets }, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, SECRETS_FILE);
  try { fs.chmodSync(SECRETS_FILE, 0o600); } catch { /* Windows */ }
  cache = { key: fileKey(), map };
}

/** รายชื่อคีย์ (ไม่มีค่า) เรียงตามชื่อ */
export function listSecrets() {
  return [...load()].map(([name, v]) => ({ name, hint: hintOf(v.value), updatedAt: v.updatedAt, length: v.value.length })).sort((a, b) => a.name.localeCompare(b.name));
}
export const hasSecret = (name) => load().has(String(name));
/** ค่าจริง (ใช้ตอนต่อ MCP server เท่านั้น) — ไม่มี = null */
export const getSecret = (name) => load().get(String(name))?.value ?? null;

/** ตรวจชื่อ/ค่า → ข้อความผิดพลาดภาษาไทย หรือ null */
export function validateSecret(name, value) {
  if (!SECRET_NAME_RE.test(String(name || ""))) return "ชื่อคีย์ต้องเป็นตัวพิมพ์ใหญ่ A-Z ตัวเลข และ _ ขึ้นต้นด้วยตัวอักษร ยาว 2–64 ตัว (เช่น GITHUB_TOKEN)";
  if (typeof value !== "string") return "ค่าต้องเป็นข้อความ";
  const v = value.trim();
  if (!v) return "ค่าว่างไม่ได้";
  if (v.length > MAX_SECRET_LENGTH) return `ค่ายาวเกิน ${MAX_SECRET_LENGTH} ตัวอักษร`;
  if (/[\u0000-\u001f\u007f]/.test(v)) return "ค่ามีอักขระควบคุม/ขึ้นบรรทัดใหม่ — วางให้เป็นบรรทัดเดียว";
  return null;
}

const listeners = new Set();
/** รับแจ้งเมื่อคีย์เปลี่ยน: fn({ name, action: "set"|"delete", env: boolean }) — env = ค่าถูกใส่/ลบจาก process.env ด้วย */
export const onSecretsChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = (ev) => { for (const fn of listeners) { try { fn(ev); } catch { /* ไม่ให้ listener ล้มการบันทึก */ } } };

/** ตั้ง/เปลี่ยนคีย์ → { name, hint, updatedAt } (โยน Error เมื่อค่าไม่ผ่าน) */
export function setSecret(name, value) {
  const err = validateSecret(name, value);
  if (err) throw new Error(err);
  const map = load();
  const v = String(value).trim();
  const entry = { value: v, updatedAt: Date.now() };
  map.set(name, entry);
  save(map);
  const env = applyOne(name, v);
  notify({ name, action: "set", env });
  return { name, hint: hintOf(v), updatedAt: entry.updatedAt };
}

/** ลบคีย์ → true ถ้ามีอยู่ */
export function deleteSecret(name) {
  const map = load();
  if (!map.has(name)) return false;
  map.delete(name);
  save(map);
  let env = false;
  if (envOrigin.get(name) === "store") { delete process.env[name]; envOrigin.delete(name); env = true; }
  notify({ name, action: "delete", env });
  return true;
}

// ---------- ผู้ให้บริการในตัว: คลัง → process.env (เฉพาะชื่อใน PROVIDER_ENV_KEYS และเฉพาะเมื่อ .env ไม่ได้ตั้ง) ----------
const envOrigin = new Map(); // name → "env" (มาจาก .env/สภาพแวดล้อม) | "store" (ใส่จากคลัง)
let applied = false;
function applyOne(name, value) {
  if (!PROVIDER_ENV_KEYS.includes(name)) return false;
  if (envOrigin.get(name) === "env" || (process.env[name] && envOrigin.get(name) !== "store")) { envOrigin.set(name, "env"); return false; }
  process.env[name] = value;
  envOrigin.set(name, "store");
  return true;
}
/** เรียกครั้งเดียวตอนสตาร์ต (ก่อนเลือกโหมด sim/live) → { applied: [ชื่อ], fromEnv: [ชื่อ] } */
export function applySecretsToEnv() {
  const out = { applied: [], fromEnv: [] };
  for (const name of PROVIDER_ENV_KEYS) if (process.env[name] && envOrigin.get(name) !== "store") { envOrigin.set(name, "env"); out.fromEnv.push(name); }
  for (const [name, v] of load()) if (applyOne(name, v.value)) out.applied.push(name);
  applied = true;
  return out;
}
/** ที่มาของค่าที่ระบบใช้อยู่: "env" (.env) | "store" (คลัง) | null (ไม่มี) — สำหรับหน้า /settings */
export function envSourceOf(name) {
  if (envOrigin.get(name) === "store") return "store";
  if (process.env[name]) return "env";
  return null;
}
export const secretsApplied = () => applied;

/** หา ${secret:X} / ${env:X} ในข้อความ → [{ kind, name }] (ไม่ซ้ำ) */
export function findRefs(text) {
  const out = [];
  const seen = new Set();
  for (const m of String(text ?? "").matchAll(REF_RE)) {
    const key = `${m[1]}:${m[2]}`;
    if (!seen.has(key)) { seen.add(key); out.push({ kind: m[1], name: m[2] }); }
  }
  return out;
}
/** ชื่อคีย์ในคลังที่ object (env/headers/args) อ้างถึง */
export function secretRefsIn(obj) {
  const names = new Set();
  const walk = (v) => {
    if (typeof v === "string") { for (const r of findRefs(v)) if (r.kind === "secret") names.add(r.name); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(obj);
  return [...names];
}
/**
 * แทนค่าการอ้างอิงในข้อความ → ค่าจริง (ใช้ตอนต่อ MCP server เท่านั้น)
 * @throws Error เมื่อไม่พบคีย์ (บอกชื่อ ไม่บอกค่า)
 */
export function resolveRefs(text) {
  return String(text ?? "").replace(REF_RE, (_, kind, name) => {
    if (kind === "secret") {
      const v = getSecret(name);
      if (v === null) throw new Error(`ไม่พบคีย์ "${name}" ในคลังคีย์ลับ — เพิ่มที่หน้า /settings ก่อน`);
      return v;
    }
    const v = process.env[name];
    if (v === undefined || v === "") throw new Error(`ไม่พบตัวแปร ${name} ใน .env ของเซิร์ฟเวอร์`);
    return v;
  });
}
export const hasRef = (text) => { REF_RE.lastIndex = 0; return REF_RE.test(String(text ?? "")); };
