// routines.js — งานประจำ (docs/15-routines.md): สั่งงานซ้ำตามเวลาในตัว Grock (แทน Hermes /cron) โซนเวลา ROUTINES_TZ ค่าเริ่มต้น Asia/Bangkok
//   data/routines.json · ตาราง 5 แบบ: daily (ทุกวัน HH:MM) · weekdays (จ–ศ) · weekly (วันที่เลือก) · hourly (ทุกชั่วโมงที่นาที :MM) · cron (5 ช่อง)
//   ทุกแบบถูกแปลงเป็น cron 5 ช่องแล้วเทียบด้วยตัวเดียวกัน · ตัวจับเวลาตรวจทุก 20 วินาที → นาทีที่ตรงตาราง → ยิง 1 ครั้ง (lastSlot กันซ้ำในนาทีเดียว แม้รีสตาร์ต)
//   ชนิด: job = ส่งโจทย์ผ่าน submitJob (งบต่อโจทย์/คิวเดิม) · brief = สรุปตอนเช้า (server/brief.js — ตัวเลขจากระบบ ไม่เรียกโมเดล)
//   รอบที่พลาดตอนเครื่องปิด: รอบล่าสุดที่ควรรันอยู่ภายใน catchUpMin นาที และหลังรอบที่รันไปแล้ว → รันย้อน 1 ครั้งตอนเริ่ม
//   โจทย์รอบก่อนของงานประจำเดียวกันยังไม่เสร็จ → ข้ามรอบนี้ (กันโจทย์ทับซ้อนเมื่อตั้งถี่)
//   "รันเลย" ส่ง nonce มาด้วย — ส่งซ้ำด้วย nonce เดิมภายใน 10 นาที ได้ผลเดิม ไม่สร้างโจทย์ใหม่ (กดซ้ำ/เน็ตส่งซ้ำ)
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, listProjects } from "./projects.js";
import { bus } from "./bus.js";
import { getJob } from "./state.js";

export const ROUTINES_FILE = () => path.join(DATA_DIR, "routines.json");
export const ROUTINES_ENABLED = process.env.ROUTINES !== "0";
export const KINDS = ["daily", "weekdays", "weekly", "hourly", "cron"];
export const TYPES = ["job", "brief"];
export const MAX_ROUTINES = 100;
export const MAX_NAME = 80;
export const MAX_GOAL = 2000;
const NONCE_TTL_MS = 10 * 60_000;
const ACTIVE_JOB = new Set(["planning", "plan_review", "running", "synthesizing"]);
export const DOW_TH = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

/** โซนเวลาที่ใช้ (ตรวจว่า Intl รู้จัก ไม่งั้นใช้ Asia/Bangkok) */
export const ROUTINES_TZ = (() => {
  const tz = String(process.env.ROUTINES_TZ || "Asia/Bangkok").trim();
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch { console.warn(`⚠️ ROUTINES_TZ "${tz}" ไม่ถูกต้อง — ใช้ Asia/Bangkok`); return "Asia/Bangkok"; }
})();

const stripCtl = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
const clean = (s, max) => stripCtl(s).replace(/\r\n?/g, "\n").trim().slice(0, max);
const err = (status, message) => Object.assign(new Error(message), { status });
let counter = 0;
const uid = () => `rt-${Date.now().toString(36)}-${(++counter).toString(36)}`;
const pad2 = (n) => String(n).padStart(2, "0");

// ---------------------------------------------------------------------------
// เวลาในโซน + cron 5 ช่อง (นาที ชั่วโมง วันที่ เดือน วันในสัปดาห์ 0–7 · 0/7 = อาทิตย์)
// ---------------------------------------------------------------------------
const fmtCache = new Map();
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** เวลาตามนาฬิกาของโซน: { year, month, day, hour, minute, dow } */
export function zonedParts(ts, tz = ROUTINES_TZ) {
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" }); fmtCache.set(tz, f); }
  const p = {};
  for (const x of f.formatToParts(new Date(ts))) p[x.type] = x.value;
  return { year: Number(p.year), month: Number(p.month), day: Number(p.day), hour: Number(p.hour) % 24, minute: Number(p.minute), dow: WD[p.weekday] ?? 0 };
}
/** เวลาเริ่มวัน (00:00 ตามโซน) ของวันที่มี ts — คิดจาก offset ณ ts (โซนที่ไม่มี DST เช่นไทย ถูกต้องเสมอ) */
export function startOfZonedDay(ts, tz = ROUTINES_TZ) {
  const p = zonedParts(ts, tz);
  const minute = Math.floor(ts / 60_000) * 60_000;
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - minute;
  return Date.UTC(p.year, p.month - 1, p.day) - offset;
}

const FIELD_RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
const FIELD_TH = ["นาที", "ชั่วโมง", "วันที่", "เดือน", "วันในสัปดาห์"];
/** แปลง cron 5 ช่อง → { sets: Set[5], domAny, dowAny } หรือโยน error ภาษาไทย */
export function parseCron(expr) {
  const fields = String(expr || "").trim().split(/\s+/);
  if (fields.length !== 5) throw err(400, "cron ต้องมี 5 ช่อง: นาที ชั่วโมง วันที่ เดือน วันในสัปดาห์ (เช่น 0 8 * * 1-5)");
  const sets = fields.map((f, i) => {
    const [lo, hi] = FIELD_RANGES[i];
    const out = new Set();
    for (const part of f.split(",")) {
      const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
      if (!m) throw err(400, `cron ช่อง${FIELD_TH[i]} "${f}" อ่านไม่ได้`);
      const step = m[4] ? Number(m[4]) : 1;
      let a = m[1] === "*" ? lo : Number(m[2]);
      let b = m[1] === "*" ? hi : m[3] !== undefined ? Number(m[3]) : m[4] ? hi : a;
      if (!(step >= 1) || a < lo || b > hi || a > b) throw err(400, `cron ช่อง${FIELD_TH[i]} "${f}" อยู่นอกช่วง ${lo}–${hi}`);
      for (let v = a; v <= b; v += step) out.add(i === 4 && v === 7 ? 0 : v);
    }
    return out;
  });
  return { sets, domAny: fields[2] === "*", dowAny: fields[4] === "*" };
}
/** นาทีนี้ (ตามโซน) ตรงตาราง cron ไหม — วันที่กับวันในสัปดาห์: ถ้าจำกัดทั้งคู่ ตรงอย่างใดอย่างหนึ่งก็พอ (แบบ cron มาตรฐาน) */
export function cronMatches(cron, p) {
  const [mi, h, dom, mon, dow] = cron.sets;
  if (!mi.has(p.minute) || !h.has(p.hour) || !mon.has(p.month)) return false;
  if (cron.domAny && cron.dowAny) return true;
  if (cron.domAny) return dow.has(p.dow);
  if (cron.dowAny) return dom.has(p.day);
  return dom.has(p.day) || dow.has(p.dow);
}
/** รอบถัดไปหลัง from (ไม่รวม from) ภายใน 366 วัน หรือ null — ข้ามทีละวัน/ชั่วโมงเมื่อไม่ตรง จึงเร็วแม้ตารางห่าง */
export function nextRun(cron, from = Date.now(), tz = ROUTINES_TZ) {
  let t = Math.floor(from / 60_000) * 60_000 + 60_000;
  const end = from + 366 * 86_400_000;
  while (t <= end) {
    const p = zonedParts(t, tz);
    const dayOk = cron.sets[3].has(p.month) && (cron.domAny && cron.dowAny ? true : cron.domAny ? cron.sets[4].has(p.dow) : cron.dowAny ? cron.sets[2].has(p.day) : cron.sets[2].has(p.day) || cron.sets[4].has(p.dow));
    if (!dayOk) { t += (1440 - p.hour * 60 - p.minute) * 60_000; continue; }
    if (!cron.sets[1].has(p.hour)) { t += (60 - p.minute) * 60_000; continue; }
    if (cron.sets[0].has(p.minute)) return t;
    t += 60_000;
  }
  return null;
}
/** รอบล่าสุดที่ ≤ now ภายใน windowMin นาทีย้อนหลัง หรือ null */
export function prevRun(cron, now = Date.now(), windowMin = 120, tz = ROUTINES_TZ) {
  let t = Math.floor(now / 60_000) * 60_000;
  for (let i = 0; i <= windowMin; i++, t -= 60_000) if (cronMatches(cron, zonedParts(t, tz))) return t;
  return null;
}

// ---------------------------------------------------------------------------
// ตาราง (แบบที่หน้าเว็บตั้ง) ↔ cron
// ---------------------------------------------------------------------------
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
/** ตรวจ + ทำให้เป็นรูปมาตรฐาน → { schedule, cron: "m h dom mon dow" } หรือโยน error */
export function normalizeSchedule(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const kind = KINDS.includes(s.kind) ? s.kind : null;
  if (!kind) throw err(400, `รูปแบบเวลาต้องเป็น ${KINDS.join(" / ")}`);
  const time = () => { const m = TIME_RE.exec(String(s.time ?? "").trim()); if (!m) throw err(400, "เวลาต้องเป็น HH:MM เช่น 08:00"); return { h: Number(m[1]), m: Number(m[2]), text: `${pad2(m[1])}:${m[2]}` }; };
  if (kind === "daily" || kind === "weekdays") { const t = time(); return { schedule: { kind, time: t.text }, cron: `${t.m} ${t.h} * * ${kind === "weekdays" ? "1-5" : "*"}` }; }
  if (kind === "weekly") {
    const t = time();
    const days = [...new Set((Array.isArray(s.days) ? s.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    if (!days.length) throw err(400, "เลือกวันในสัปดาห์อย่างน้อย 1 วัน");
    return { schedule: { kind, time: t.text, days }, cron: `${t.m} ${t.h} * * ${days.join(",")}` };
  }
  if (kind === "hourly") {
    const minute = Number(s.minute ?? 0);
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) throw err(400, "นาทีต้องเป็น 0–59");
    return { schedule: { kind, minute }, cron: `${minute} * * * *` };
  }
  const expr = String(s.expr ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  const c = parseCron(expr);
  if (c.sets[0].size > 12) throw err(400, "ถี่เกินไป — งานประจำรันได้ไม่บ่อยกว่าทุก 5 นาที");
  return { schedule: { kind, expr }, cron: expr };
}
/** ข้อความภาษาไทยของตาราง เช่น "ทุกวัน 08:00", "วันธรรมดา (จ–ศ) 07:30" */
export function describeSchedule(s) {
  if (!s) return "";
  if (s.kind === "daily") return `ทุกวัน ${s.time}`;
  if (s.kind === "weekdays") return `วันธรรมดา (จ–ศ) ${s.time}`;
  if (s.kind === "weekly") return `ทุก ${s.days.map((d) => DOW_TH[d]).join(", ")} ${s.time}`;
  if (s.kind === "hourly") return `ทุกชั่วโมง นาทีที่ ${pad2(s.minute)}`;
  const monthly = /^(\d{1,2}) (\d{1,2}) (\d{1,2}) \* \*$/.exec(s.expr || ""); // รายเดือนจากการซักประวัติ (docs/24) เช่น "0 9 1 * *"
  if (monthly) return `ทุกวันที่ ${Number(monthly[3])} ของเดือน ${pad2(monthly[2])}:${pad2(monthly[1])}`;
  return `cron ${s.expr}`;
}

// ---------------------------------------------------------------------------
// แม่แบบเริ่มต้นตามตำแหน่ง (หน้า /routines กดใช้แล้วแก้ต่อได้)
// ---------------------------------------------------------------------------
export const TEMPLATES = [
  { id: "brief", type: "brief", name: "สรุปตอนเช้าสำหรับผู้บริหาร", goal: "", schedule: { kind: "weekdays", time: "07:30" }, role: "captain", note: "ตัวเลขจากระบบจริง (ต้นทุน งานเสร็จ/ล้ม เรื่องรอคุณ งานค้าง) ไม่เรียกโมเดล ส่งแดชบอร์ด + Telegram" },
  { id: "competitor-news", type: "job", name: "สรุปความเคลื่อนไหวคู่แข่ง", goal: "สรุปข่าวและความเคลื่อนไหวของคู่แข่งในอุตสาหกรรมของเราเมื่อวาน (โปรโมชัน สินค้าใหม่ ราคา) พร้อมสิ่งที่เราควรตอบสนองวันนี้ ไม่เกิน 1 หน้า", schedule: { kind: "daily", time: "08:00" }, role: "marketer" },
  { id: "weekly-trends", type: "job", name: "เทรนด์ประจำสัปดาห์", goal: "สรุปเทรนด์ งานวิจัย และข่าวสำคัญในอุตสาหกรรมของเราประจำสัปดาห์ พร้อมแหล่งอ้างอิง และข้อเสนอว่าเราควรทดลองอะไร", schedule: { kind: "weekly", time: "09:00", days: [1] }, role: "researcher" },
  { id: "weekly-finance", type: "job", name: "สรุปตัวเลขประจำสัปดาห์", goal: "สรุปต้นทุนและตัวเลขสำคัญของสัปดาห์นี้ เทียบสัปดาห์ก่อน พร้อมข้อสังเกตและสิ่งที่ควรระวังสัปดาห์หน้า", schedule: { kind: "weekly", time: "16:00", days: [5] }, role: "finance" },
  { id: "content-plan", type: "job", name: "แผนคอนเทนต์รายสัปดาห์", goal: "วางแผนคอนเทนต์โซเชียล 5 โพสต์สำหรับสัปดาห์นี้ (หัวข้อ แคปชัน ช่องทาง เวลาโพสต์) ให้ตรงน้ำเสียงแบรนด์", schedule: { kind: "weekly", time: "08:30", days: [1] }, role: "marketer" },
];

// ---------------------------------------------------------------------------
// ไฟล์ data/routines.json
// ---------------------------------------------------------------------------
let cache = null; // Map(id → routine)
function load() {
  if (cache) return cache;
  const map = new Map();
  try {
    const json = JSON.parse(fs.readFileSync(ROUTINES_FILE(), "utf8"));
    for (const raw of Array.isArray(json?.routines) ? json.routines : []) {
      try {
        const r = normalizeRoutine(raw, { existing: raw, trusted: true });
        map.set(r.id, r);
      } catch (e) { console.warn(`⚠️ งานประจำ "${raw?.name || raw?.id}" ใน routines.json ใช้ไม่ได้ (${e.message}) — ข้าม`); }
    }
  } catch (e) {
    if (e.code !== "ENOENT") console.warn(`⚠️ อ่าน ${ROUTINES_FILE()} ไม่ได้ (${e.message}) — ถือว่ายังไม่มีงานประจำ`);
  }
  cache = map;
  return map;
}
function save() {
  const file = ROUTINES_FILE();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), tz: ROUTINES_TZ, routines: [...load().values()] }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}
/** ล้างแคช (เทสต์) */
export function _resetForTests() { cache = null; nonces.clear(); stopScheduler(); deps = null; }

/**
 * ตรวจ/เติมค่า งานประจำ 1 รายการ
 * @param {object} body ค่าจากผู้ใช้ (บางส่วนได้เมื่อแก้)
 * @param {object} [opts] existing = ค่าเดิม (แก้ไข) · trusted = โหลดจากไฟล์ (คงสถานะการรัน)
 */
export function normalizeRoutine(body, { existing = null, trusted = false } = {}) {
  const b = body && typeof body === "object" ? body : {};
  const pick = (k) => (b[k] !== undefined ? b[k] : existing?.[k]);
  const type = TYPES.includes(pick("type")) ? pick("type") : "job";
  const goal = type === "job" ? clean(pick("goal"), MAX_GOAL) : "";
  if (type === "job" && !goal) throw err(400, "ต้องระบุโจทย์ที่จะให้ทีมทำ");
  const name = clean(pick("name"), MAX_NAME).replace(/\n/g, " ") || (type === "brief" ? "สรุปตอนเช้า" : goal.replace(/\s+/g, " ").slice(0, 40));
  let project = pick("project");
  project = typeof project === "string" && project.trim() ? project.trim() : null;
  if (project && !trusted && !listProjects().some((p) => p.id === project)) throw err(400, `ไม่พบโปรเจกต์ "${project}" (ลงทะเบียนก่อน)`);
  const { schedule, cron } = normalizeSchedule(pick("schedule"));
  const catchUp = Number(pick("catchUpMin") ?? 120);
  const now = Date.now();
  const keep = trusted ? b : existing || {};
  return {
    id: typeof keep.id === "string" && /^[\w-]{1,64}$/.test(keep.id) ? keep.id : uid(),
    name, type, goal, project, schedule, cron,
    enabled: pick("enabled") === undefined ? true : pick("enabled") === true,
    catchUpMin: Number.isFinite(catchUp) ? Math.max(0, Math.min(1440, Math.round(catchUp))) : 120,
    createdAt: Number(keep.createdAt) || now,
    updatedAt: trusted ? Number(keep.updatedAt) || now : now,
    lastSlot: Number(keep.lastSlot) || 0, // นาทีของรอบตามตารางล่าสุดที่ยิงแล้ว (กันซ้ำ)
    lastRunAt: Number(keep.lastRunAt) || null,
    lastJobId: typeof keep.lastJobId === "string" ? keep.lastJobId : null,
    lastStatus: typeof keep.lastStatus === "string" ? keep.lastStatus : null, // submitted | brief | skipped | error
    lastError: clean(keep.lastError, 300),
    runs: Number(keep.runs) || 0,
  };
}

// ---------------------------------------------------------------------------
// มุมมอง + CRUD
// ---------------------------------------------------------------------------
export function viewRoutine(r, now = Date.now()) {
  const job = r.lastJobId ? getJob(r.lastJobId) : null;
  let next = null;
  if (r.enabled) { try { next = nextRun(parseCron(r.cron), now); } catch { next = null; } }
  const proj = r.project ? listProjects().find((p) => p.id === r.project) : null;
  return {
    ...r, schedule: { ...r.schedule }, scheduleText: describeSchedule(r.schedule), nextRunAt: next,
    projectName: r.project ? proj?.name || `${r.project} (ไม่ได้ลงทะเบียนแล้ว)` : "",
    lastJob: job ? { id: job.id, status: job.status, costUsd: job.costUsd || 0, error: job.error || null } : null,
  };
}
export function listRoutines() {
  return [...load().values()].sort((a, b) => a.createdAt - b.createdAt);
}
export const getRoutine = (id) => load().get(String(id || "")) || null;
/** payload ของ GET /api/routines */
export function apiView() {
  const now = Date.now();
  return { routines: listRoutines().map((r) => viewRoutine(r, now)), templates: TEMPLATES, tz: ROUTINES_TZ, enabled: ROUTINES_ENABLED, now };
}
function emit(action, r) { bus.publish("routines.updated", { action, routine: r ? viewRoutine(r) : null }); }

export function createRoutine(body) {
  const map = load();
  if (map.size >= MAX_ROUTINES) throw err(400, `มีงานประจำครบ ${MAX_ROUTINES} รายการแล้ว — ลบรายการที่ไม่ใช้ก่อน`);
  const r = normalizeRoutine(body);
  // เริ่มนับจากตอนสร้าง: นาทีปัจจุบันไม่ยิงย้อน (ไม่งั้นสร้างตอน 08:00:30 ด้วยเวลา 08:00 จะรันทันที)
  r.lastSlot = Math.floor(Date.now() / 60_000) * 60_000;
  map.set(r.id, r);
  save();
  emit("created", r);
  bus.log(`🔁 เพิ่มงานประจำ "${r.name}" (${describeSchedule(r.schedule)}${r.enabled ? "" : " · ปิดอยู่"})`);
  return r;
}
export function updateRoutine(id, body) {
  const map = load();
  const existing = map.get(String(id));
  if (!existing) throw err(404, "ไม่พบงานประจำนี้");
  const r = normalizeRoutine(body, { existing });
  if (r.cron !== existing.cron || (r.enabled && !existing.enabled)) r.lastSlot = Math.max(r.lastSlot, Math.floor(Date.now() / 60_000) * 60_000); // เปลี่ยนเวลา/เปิดใหม่ = ไม่รันย้อนรอบที่ผ่านมาแล้ว
  map.set(r.id, r);
  save();
  emit("updated", r);
  if (existing.enabled !== r.enabled) bus.log(`🔁 ${r.enabled ? "เปิด" : "ปิด"}งานประจำ "${r.name}"`);
  return r;
}
export function deleteRoutine(id) {
  const map = load();
  const r = map.get(String(id));
  if (!r) return false;
  map.delete(r.id);
  save();
  emit("deleted", r);
  bus.log(`🔁 ลบงานประจำ "${r.name}"`);
  return true;
}

// ---------------------------------------------------------------------------
// การรัน + ตัวจับเวลา
// ---------------------------------------------------------------------------
let deps = null; // { submitJob(goal, opts), runBrief({ routine, reason }) }
let timer = null;
const nonces = new Map(); // nonce → { at, result }

/**
 * รันงานประจำ 1 ครั้ง → { routine, job?, brief?, skipped? }
 * @param {string} reason schedule | catchup | manual
 */
function fire(r, { reason, slot = null } = {}) {
  if (!deps) throw err(503, "ตัวจับเวลางานประจำยังไม่เริ่ม");
  const t = Date.now();
  if (slot) r.lastSlot = slot;
  r.lastRunAt = t;
  const why = reason === "catchup" ? " (รันย้อนรอบที่พลาดตอนเครื่องปิด)" : reason === "manual" ? " (สั่งรันเอง)" : "";
  const out = { routine: r };
  try {
    if (r.type === "brief") {
      out.brief = deps.runBrief({ routine: r, reason });
      r.lastStatus = "brief"; r.lastError = ""; r.runs += 1;
    } else {
      const prev = r.lastJobId ? getJob(r.lastJobId) : null;
      if (reason !== "manual" && prev && ACTIVE_JOB.has(prev.status)) {
        r.lastStatus = "skipped"; r.lastError = "รอบก่อนยังไม่เสร็จ — ข้ามรอบนี้";
        out.skipped = true;
        bus.log(`⏭️ งานประจำ "${r.name}" ข้ามรอบนี้: โจทย์รอบก่อนยังไม่เสร็จ`, { jobId: prev.id, level: "warn" });
      } else {
        const job = deps.submitJob(r.goal, { projectId: r.project, requestedBy: `งานประจำ: ${r.name}`, source: "routine", sourceKind: "routine", routine: { id: r.id, name: r.name } });
        r.lastJobId = job.id; r.lastStatus = "submitted"; r.lastError = ""; r.runs += 1;
        out.job = job;
        bus.log(`🔁 งานประจำ "${r.name}" ส่งโจทย์ให้ทีมแล้ว${why}`, { jobId: job.id });
      }
    }
  } catch (e) {
    r.lastStatus = "error"; r.lastError = clean(e.message, 300);
    out.error = r.lastError;
    bus.log(`❌ งานประจำ "${r.name}" รันไม่สำเร็จ${why}: ${r.lastError}`, { level: "error" });
  }
  try { save(); } catch (e) { console.warn(`[routines] บันทึกไม่สำเร็จ: ${e.message}`); }
  emit("ran", r);
  return out;
}

/** "รันเลย" จากหน้าเว็บ — nonce เดิมภายใน 10 นาที = ผลเดิม */
export function runNow(id, { nonce = "" } = {}) {
  const r = getRoutine(id);
  if (!r) throw err(404, "ไม่พบงานประจำนี้");
  const key = typeof nonce === "string" && /^[\w-]{8,64}$/.test(nonce) ? `${r.id}:${nonce}` : "";
  const t = Date.now();
  for (const [k, v] of nonces) if (t - v.at > NONCE_TTL_MS) nonces.delete(k);
  if (key && nonces.has(key)) return { ...nonces.get(key).result, duplicate: true };
  const res = fire(r, { reason: "manual" });
  if (res.error) throw err(400, res.error);
  const result = { routine: viewRoutine(r), job: res.job || null, brief: res.brief || null };
  if (key) nonces.set(key, { at: t, result });
  return result;
}

/** ตรวจทุกงานประจำที่เปิดอยู่ ณ เวลา t (เรียกจากตัวจับเวลา และจากเทสต์) — คืนจำนวนที่ยิง */
export function tickRoutines(t = Date.now()) {
  const slot = Math.floor(t / 60_000) * 60_000;
  const p = zonedParts(slot);
  let fired = 0;
  for (const r of load().values()) {
    if (!r.enabled || r.lastSlot >= slot) continue;
    let cron;
    try { cron = parseCron(r.cron); } catch { continue; }
    if (!cronMatches(cron, p)) continue;
    fire(r, { reason: "schedule", slot });
    fired += 1;
  }
  return fired;
}
/** ตอนเริ่ม: รอบที่ควรรันแต่พลาด (เครื่องปิด) ภายใน catchUpMin นาที → รันย้อน 1 ครั้งต่องานประจำ */
export function catchUp(t = Date.now()) {
  const slotNow = Math.floor(t / 60_000) * 60_000;
  let fired = 0;
  for (const r of load().values()) {
    if (!r.enabled || !r.catchUpMin) continue;
    let cron;
    try { cron = parseCron(r.cron); } catch { continue; }
    const prev = prevRun(cron, slotNow - 60_000, r.catchUpMin - 1);
    if (!prev || prev <= r.lastSlot || prev < r.createdAt) continue;
    fire(r, { reason: "catchup", slot: prev });
    fired += 1;
  }
  return fired;
}
/**
 * เริ่มตัวจับเวลา (index.js เรียกครั้งเดียว) — รันย้อนรอบที่พลาด แล้วตรวจทุก intervalMs
 * @param {object} d { submitJob, runBrief }
 */
export function startScheduler(d, { intervalMs = 20_000, now = Date.now } = {}) {
  deps = d;
  if (!ROUTINES_ENABLED) return { catchUp: 0, started: false };
  stopScheduler();
  const n = catchUp(now());
  timer = setInterval(() => { try { tickRoutines(now()); } catch (e) { console.warn(`[routines] ${e.message}`); } }, intervalMs);
  timer.unref?.();
  return { catchUp: n, started: true };
}
export function stopScheduler() { if (timer) clearInterval(timer); timer = null; }
/** ใช้ในเทสต์: ตั้ง deps โดยไม่เริ่มตัวจับเวลา */
export function setDeps(d) { deps = d; }
