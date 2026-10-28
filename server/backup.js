// backup.js — สำรอง/กู้คืนข้อมูลของศูนย์ควบคุมในคำสั่งเดียว (docs/16-data.md) — ใช้ได้ทั้งจาก CLI (เซิร์ฟเวอร์ปิดอยู่) และ POST /api/backup
//   สำรอง: state.db ผ่าน SQLite backup API (ได้สำเนาที่สอดคล้องแม้เซิร์ฟเวอร์กำลังเขียน) + data/*.json ทุกไฟล์ ยกเว้น secrets.json (คีย์ลับ — สำรองแยกเอง)
//          --all = รวมโฟลเดอร์ผลงาน data/out และไฟล์แนบ data/uploads · manifest.json มีขนาด + sha256 ทุกไฟล์ + จำนวนโจทย์/งาน
//   ตรวจ: sha256 ตรง + เปิด state.db ในสำเนาได้และนับโจทย์ได้เท่าตอนสำรอง
//   กู้คืน: ตรวจก่อน → สำรองข้อมูลปัจจุบันไว้ก่อน (pre-restore-…) → ลบ state.db-wal/-shm เดิม → คัดลอกกลับ (secrets.json ปัจจุบันไม่ถูกแตะ)
//   โมดูลนี้ไม่ import ส่วนอื่นของเซิร์ฟเวอร์ (นอกจาก DATA_DIR) เพื่อให้ tools/grock.mjs เรียกได้โดยไม่ต้องเปิดเซิร์ฟเวอร์
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR } from "./projects.js";

export const BACKUP_FORMAT = "grock-backup/1";
export const BACKUP_ROOT = () => path.resolve(process.env.BACKUP_DIR || path.join(DATA_DIR, "..", "backups"));
export const EXCLUDED = new Set(["secrets.json"]);
const EXTRA_DIRS = ["out", "uploads"];
const pad2 = (n) => String(n).padStart(2, "0");
const stamp = (t) => { const d = new Date(t); return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`; };
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const err = (status, message) => Object.assign(new Error(message), { status });

/** ไฟล์ข้อมูลที่ต้องสำรองในโฟลเดอร์ data (ชื่อไฟล์ระดับบนสุด) */
export function dataFiles(dataDir = DATA_DIR) {
  let names = [];
  try { names = fs.readdirSync(dataDir); } catch { return []; }
  return names.filter((n) => (n === "state.db" || /\.json$/i.test(n)) && !EXCLUDED.has(n) && fs.statSync(path.join(dataDir, n)).isFile()).sort();
}
function listRecursive(dir, base = dir) {
  const out = [];
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listRecursive(abs, base));
    else if (e.isFile()) out.push(path.relative(base, abs).split(path.sep).join("/"));
  }
  return out;
}
async function countDb(file) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try { return { jobs: db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n, tasks: db.prepare("SELECT COUNT(*) AS n FROM tasks").get().n }; } finally { db.close(); }
}

/**
 * สำรองตอนนี้ → { dir, manifest }
 * @param {object} [opts] dataDir, root (โฟลเดอร์ที่เก็บชุดสำรอง), all (รวม out/uploads), label (คำนำหน้าชื่อโฟลเดอร์)
 */
export async function createBackup({ dataDir = DATA_DIR, root = BACKUP_ROOT(), all = false, label = "grock", now = Date.now() } = {}) {
  const files = dataFiles(dataDir);
  if (!files.length) throw err(404, `ไม่พบข้อมูลให้สำรองใน ${dataDir}`);
  fs.mkdirSync(root, { recursive: true });
  let dir = path.join(root, `${label}-${stamp(now)}`);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(root, `${label}-${stamp(now)}-${i}`);
  const dataOut = path.join(dir, "data");
  fs.mkdirSync(dataOut, { recursive: true });
  const entries = [];
  let counts = null;
  for (const name of files) {
    const src = path.join(dataDir, name);
    const dest = path.join(dataOut, name);
    if (name === "state.db") {
      const { DatabaseSync, backup } = await import("node:sqlite");
      const db = new DatabaseSync(src, { readOnly: true });
      try { await backup(db, dest); } finally { db.close(); }
      counts = await countDb(dest);
    } else fs.copyFileSync(src, dest);
    entries.push({ path: `data/${name}`, bytes: fs.statSync(dest).size, sha256: sha256(dest) });
  }
  if (all) {
    for (const sub of EXTRA_DIRS) {
      const srcDir = path.join(dataDir, sub);
      for (const rel of listRecursive(srcDir)) {
        const dest = path.join(dataOut, sub, ...rel.split("/"));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(path.join(srcDir, ...rel.split("/")), dest);
        entries.push({ path: `data/${sub}/${rel}`, bytes: fs.statSync(dest).size, sha256: sha256(dest) });
      }
    }
  }
  const manifest = {
    format: BACKUP_FORMAT, createdAt: new Date(now).toISOString(), dataDir, all,
    counts, files: entries, bytes: entries.reduce((s, e) => s + e.bytes, 0),
    excluded: ["data/secrets.json — คีย์ลับไม่อยู่ในชุดสำรอง (สำรองแยกและเก็บอย่างปลอดภัยเอง)", ...(all ? [] : ["data/out, data/uploads — ใช้ --all เพื่อรวมผลงาน/ไฟล์แนบ"])],
  };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return { dir, manifest };
}

/** อ่าน manifest + กันพาธหลุดออกนอกโฟลเดอร์ชุดสำรอง */
function readManifest(dir) {
  let m;
  try { m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")); } catch (e) { throw err(400, `อ่าน manifest.json ใน ${dir} ไม่ได้ (${e.code === "ENOENT" ? "ไม่ใช่โฟลเดอร์ชุดสำรอง" : e.message})`); }
  if (m?.format !== BACKUP_FORMAT || !Array.isArray(m.files)) throw err(400, `manifest.json ไม่ใช่รูปแบบ ${BACKUP_FORMAT}`);
  for (const f of m.files) {
    const rel = String(f?.path || "");
    if (!/^data\/[^\0]+$/.test(rel) || rel.split("/").some((p) => p === ".." || p === "") || path.isAbsolute(rel) || rel.endsWith("/secrets.json")) throw err(400, `manifest มีพาธที่ไม่อนุญาต: ${rel}`);
  }
  return m;
}

/** ตรวจชุดสำรอง → { ok, errors, counts, files } (ไม่โยน error เมื่อไฟล์เสีย — คืนรายการปัญหา) */
export async function verifyBackup(dir) {
  const m = readManifest(dir);
  const errors = [];
  for (const f of m.files) {
    const abs = path.join(dir, ...f.path.split("/"));
    if (!fs.existsSync(abs)) { errors.push(`${f.path}: ไม่มีไฟล์`); continue; }
    if (fs.statSync(abs).size !== f.bytes) errors.push(`${f.path}: ขนาดไม่ตรง`);
    else if (sha256(abs) !== f.sha256) errors.push(`${f.path}: sha256 ไม่ตรง (ไฟล์ถูกแก้/เสีย)`);
  }
  let counts = null;
  const db = path.join(dir, "data", "state.db");
  if (m.files.some((f) => f.path === "data/state.db") && !errors.some((e) => e.startsWith("data/state.db"))) {
    try {
      counts = await countDb(db);
      if (m.counts && (counts.jobs !== m.counts.jobs || counts.tasks !== m.counts.tasks)) errors.push(`state.db: จำนวนโจทย์/งาน ${counts.jobs}/${counts.tasks} ไม่ตรงกับตอนสำรอง ${m.counts.jobs}/${m.counts.tasks}`);
    } catch (e) { errors.push(`state.db: เปิดไม่ได้ (${e.message})`); }
  }
  return { ok: !errors.length, errors, counts, files: m.files.length, manifest: m };
}

/**
 * กู้คืนชุดสำรองเข้า dataDir — ตรวจก่อน, สำรองของเดิมไว้ก่อน, ไม่แตะ secrets.json
 * ผู้เรียกต้องแน่ใจว่าเซิร์ฟเวอร์ปิดอยู่ (CLI ตรวจ /api/health ให้) — ไม่งั้นเซิร์ฟเวอร์จะเขียนทับด้วยสถานะในหน่วยความจำ
 * @returns {{ restored: number, safetyDir: string|null, counts }}
 */
export async function restoreBackup(dir, { dataDir = DATA_DIR, root = BACKUP_ROOT(), safety = true } = {}) {
  const v = await verifyBackup(dir);
  if (!v.ok) throw err(400, `ชุดสำรองไม่ผ่านการตรวจ — ไม่กู้คืน:\n  ${v.errors.join("\n  ")}`);
  let safetyDir = null;
  if (safety && dataFiles(dataDir).length) safetyDir = (await createBackup({ dataDir, root, label: "pre-restore", all: v.manifest.all })).dir;
  fs.mkdirSync(dataDir, { recursive: true });
  if (v.manifest.files.some((f) => f.path === "data/state.db")) for (const ext of ["-wal", "-shm"]) fs.rmSync(path.join(dataDir, `state.db${ext}`), { force: true }); // WAL เก่าค้าง = ฐานใหม่เสีย
  let restored = 0;
  for (const f of v.manifest.files) {
    const rel = f.path.slice("data/".length).split("/");
    const dest = path.join(dataDir, ...rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.restore-${process.pid}.tmp`;
    fs.copyFileSync(path.join(dir, ...f.path.split("/")), tmp);
    fs.renameSync(tmp, dest);
    restored += 1;
  }
  return { restored, safetyDir, counts: v.counts };
}

/** รายการชุดสำรองใน root (ใหม่สุดก่อน) */
export function listBackups(root = BACKUP_ROOT(), limit = 20) {
  let names = [];
  try { names = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
  const out = [];
  for (const name of names) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(root, name, "manifest.json"), "utf8"));
      if (m.format === BACKUP_FORMAT) out.push({ name, dir: path.join(root, name), createdAt: m.createdAt, counts: m.counts, files: m.files.length, bytes: m.bytes, all: !!m.all });
    } catch { /* ไม่ใช่ชุดสำรอง */ }
  }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, limit);
}
