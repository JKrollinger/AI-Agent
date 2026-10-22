// backlog.js — งานค้าง (docs/13-backlog.md): รายการสิ่งที่ยังไม่เสร็จต่อโปรเจกต์ ติ๊กได้ และส่งต่อให้ทีม AI ทำ
//   เก็บใน data/backlog.json · ที่มา: manual (ผู้ใช้เพิ่ม), qa (กัปตันรับงานพร้อมหมายเหตุ), job (ดึงจาก "ขั้นตอนถัดไป" ในผลลัพธ์)
//   สถานะ: open → doing (ผูก jobId) → review (โจทย์เสร็จ) → done (ผู้ใช้ติ๊ก) · โจทย์ล้มเหลว → open + lastError
//   ทุกการเปลี่ยนแปลงส่ง event "backlog.updated" { action, item, counts } ให้หน้า /backlog และป้ายตัวเลขบนแดชบอร์ด
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, listProjects } from "./projects.js";
import { bus } from "./bus.js";
import { state, getJob, getTask } from "./state.js";
import { VALID_ROLES } from "./executor.js";

export const BACKLOG_FILE = path.join(DATA_DIR, "backlog.json");
export const STATUSES = ["open", "doing", "review", "done"];
export const PRIORITIES = ["normal", "high"];
export const ROLES = VALID_ROLES.filter((r) => r !== "reviewer");
export const MAX_ITEMS = 2000;
export const MAX_TITLE = 200;
export const MAX_DETAIL = 2000;
const WORKSPACE = { id: "", name: "ไม่ระบุโปรเจกต์" };
const ROLE_TH = { marketer: "นักการตลาด", researcher: "นักวิจัย", finance: "การเงิน/กลยุทธ์", engineer: "วิศวกร AI", coder: "นักพัฒนา" };

const stripCtl = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
const clean = (s, max) => stripCtl(s).replace(/\r\n?/g, "\n").trim().slice(0, max);
const err = (status, message) => Object.assign(new Error(message), { status });
let counter = 0;
const uid = () => `bl-${Date.now().toString(36)}-${(++counter).toString(36)}`;

// ---------------------------------------------------------------------------
// ไฟล์
// ---------------------------------------------------------------------------
let cache = null; // { key, map }
function fileKey() { try { const st = fs.statSync(BACKLOG_FILE); return `${st.mtimeMs}:${st.size}`; } catch { return "none"; } }
function load() {
  const key = fileKey();
  if (cache && cache.key === key) return cache.map;
  const map = new Map();
  if (key !== "none") {
    try {
      const json = JSON.parse(fs.readFileSync(BACKLOG_FILE, "utf8"));
      const src = json && typeof json === "object" && json.items && typeof json.items === "object" ? json.items : {};
      for (const [id, raw] of Object.entries(src)) {
        if (!raw || typeof raw !== "object") continue;
        const title = clean(raw.title, MAX_TITLE);
        if (!title) continue;
        map.set(id, {
          id, project: typeof raw.project === "string" && raw.project ? raw.project : null, title, detail: clean(raw.detail, MAX_DETAIL),
          role: ROLES.includes(raw.role) ? raw.role : "", priority: PRIORITIES.includes(raw.priority) ? raw.priority : "normal",
          status: STATUSES.includes(raw.status) ? raw.status : "open",
          source: raw.source && typeof raw.source === "object" ? { type: ["manual", "qa", "job"].includes(raw.source.type) ? raw.source.type : "manual", ...(raw.source.jobId ? { jobId: String(raw.source.jobId) } : {}), ...(raw.source.taskId ? { taskId: String(raw.source.taskId) } : {}), ...(raw.source.label ? { label: clean(raw.source.label, 120) } : {}) } : { type: "manual" },
          jobId: typeof raw.jobId === "string" && raw.jobId ? raw.jobId : null,
          lastError: clean(raw.lastError, 300),
          createdAt: Number(raw.createdAt) || Date.now(), updatedAt: Number(raw.updatedAt) || Number(raw.createdAt) || Date.now(), doneAt: Number(raw.doneAt) || null,
        });
      }
    } catch (e) {
      console.warn(`⚠️ อ่าน ${BACKLOG_FILE} ไม่ได้ (${e.message}) — ถือว่ายังไม่มีงานค้าง`);
    }
  }
  cache = { key, map };
  return map;
}
function save(map) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const items = {};
  for (const [id, it] of map) items[id] = it;
  const tmp = `${BACKLOG_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), items }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, BACKLOG_FILE);
  cache = { key: fileKey(), map };
}

// ---------------------------------------------------------------------------
// มุมมอง
// ---------------------------------------------------------------------------
const projectNames = () => new Map(listProjects().map((p) => [p.id, p.name || p.id]));
/** ความคืบหน้าของโจทย์จากงานย่อย (0–1) */
function jobProgress(job) {
  if (!job) return 0;
  if (job.status === "done") return 1;
  const tasks = (job.taskIds || []).map((id) => getTask(id)).filter(Boolean);
  if (!tasks.length) return job.status === "planning" ? 0.05 : 0.1;
  const sum = tasks.reduce((s, t) => s + (t.status === "done" ? 1 : t.status === "cancelled" ? 1 : Number(t.progress) || 0), 0);
  return Math.max(0.05, Math.min(0.99, sum / tasks.length));
}
export function viewItem(it, names = projectNames()) {
  const job = it.jobId ? getJob(it.jobId) : null;
  return {
    ...it,
    source: { ...it.source },
    projectName: it.project ? names.get(it.project) || it.project : WORKSPACE.name,
    roleLabel: it.role ? ROLE_TH[it.role] || it.role : "",
    job: job ? { id: job.id, status: job.status, progress: jobProgress(job), goal: job.goal, resultReady: job.status === "done" && Boolean(job.result), costUsd: job.costUsd || 0, error: job.error || null } : null,
  };
}
const sortItems = (a, b) => (a.priority === b.priority ? b.createdAt - a.createdAt : a.priority === "high" ? -1 : 1);
export function counts(items) {
  const c = { open: 0, doing: 0, review: 0, done: 0 };
  for (const it of items) c[it.status] = (c[it.status] || 0) + 1;
  return c;
}
/** รายการ (สำเนา เรียงสำคัญก่อน → ใหม่ก่อน) · project: "*" = ทั้งหมด, "" = workspace, id = โปรเจกต์นั้น */
export function listItems({ project = "*" } = {}) {
  const all = [...load().values()].sort(sortItems);
  return project === "*" ? all : all.filter((it) => (it.project || "") === project);
}
export const getItem = (id) => load().get(String(id || "")) || null;
/** payload ของ GET /api/backlog */
export function apiView() {
  const names = projectNames();
  const all = listItems();
  const items = all.map((it) => viewItem(it, names));
  const projects = [{ ...WORKSPACE, counts: counts(all.filter((it) => !it.project)) }, ...[...names].map(([id, name]) => ({ id, name, counts: counts(all.filter((it) => it.project === id)) }))];
  for (const id of new Set(all.filter((it) => it.project && !names.has(it.project)).map((it) => it.project))) projects.push({ id, name: `${id} (ไม่ได้ลงทะเบียนแล้ว)`, counts: counts(all.filter((it) => it.project === id)) });
  return { items, projects, counts: counts(all) };
}
function emit(action, it, extra = {}) {
  bus.publish("backlog.updated", { action, item: viewItem(it), counts: counts(listItems()), ...extra });
}

// ---------------------------------------------------------------------------
// เพิ่ม / แก้ / ลบ
// ---------------------------------------------------------------------------
function normalizeProject(v, { allowUnknown = false } = {}) {
  if (v === undefined || v === null) return null;
  const id = clean(v, 64);
  if (!id) return null;
  if (!allowUnknown && !projectNames().has(id)) throw err(400, `ไม่พบโปรเจกต์ "${id}" ในทะเบียน`);
  return id;
}
/** เพิ่มรายการ → item (โยน Error .status 400 เมื่อไม่ผ่าน) */
export function addItem(raw = {}, { source = { type: "manual" }, silent = false } = {}) {
  const map = load();
  if (map.size >= MAX_ITEMS) throw err(400, `งานค้างเต็ม (${MAX_ITEMS} รายการ) — ลบที่เสร็จแล้วก่อน`);
  const title = clean(raw.title, MAX_TITLE);
  if (!title) throw err(400, "กรุณาระบุชื่องานค้าง (1–200 ตัวอักษร)");
  const now = Date.now();
  const it = {
    id: uid(), project: normalizeProject(raw.project, { allowUnknown: source.type !== "manual" }), title, detail: clean(raw.detail, MAX_DETAIL),
    role: ROLES.includes(raw.role) ? raw.role : "", priority: raw.priority === "high" ? "high" : "normal", status: "open",
    source: { type: source.type, ...(source.jobId ? { jobId: String(source.jobId) } : {}), ...(source.taskId ? { taskId: String(source.taskId) } : {}), ...(source.label ? { label: clean(source.label, 120) } : {}) },
    jobId: null, lastError: "", createdAt: now, updatedAt: now, doneAt: null,
  };
  map.set(it.id, it);
  save(map);
  if (!silent) emit("created", it);
  return it;
}
/** แก้รายการ (status รับเฉพาะ open/done; ระหว่าง doing แก้ได้เฉพาะ title/detail/priority) */
export function updateItem(id, patch = {}) {
  const map = load();
  const it = map.get(String(id || ""));
  if (!it) throw err(404, "ไม่พบงานค้างรายการนี้");
  const p = patch && typeof patch === "object" ? patch : {};
  if (p.title !== undefined) { const t = clean(p.title, MAX_TITLE); if (!t) throw err(400, "ชื่องานค้างว่างไม่ได้"); it.title = t; }
  if (p.detail !== undefined) it.detail = clean(p.detail, MAX_DETAIL);
  if (p.priority !== undefined) it.priority = p.priority === "high" ? "high" : "normal";
  if (it.status === "doing" && (p.role !== undefined || p.project !== undefined || p.status !== undefined)) throw err(409, "รายการนี้กำลังให้ทีม AI ทำอยู่ — รอให้เสร็จหรือล้มเหลวก่อน (แก้ได้เฉพาะชื่อ/รายละเอียด/ความสำคัญ)");
  if (p.role !== undefined) it.role = ROLES.includes(p.role) ? p.role : "";
  if (p.project !== undefined) it.project = normalizeProject(p.project);
  if (p.status !== undefined) {
    if (p.status === "done") { it.status = "done"; it.doneAt = Date.now(); }
    else if (p.status === "open") { it.status = "open"; it.doneAt = null; it.lastError = ""; }
    else throw err(400, "status ตั้งได้เฉพาะ open (ค้าง) หรือ done (เสร็จ)");
  }
  it.updatedAt = Date.now();
  save(map);
  emit("updated", it);
  return it;
}
export function deleteItem(id) {
  const map = load();
  const it = map.get(String(id || ""));
  if (!it) return false;
  map.delete(it.id);
  save(map);
  emit("deleted", it);
  return true;
}

// ---------------------------------------------------------------------------
// ส่งให้ทีม AI
// ---------------------------------------------------------------------------
/** โจทย์ที่จะส่งให้กัปตันจากรายการ (ไม่เกิน 2000 ตัวอักษรตาม submitJob) */
export function goalFor(it) {
  const parts = [it.title];
  if (it.detail) parts.push(`\nรายละเอียด: ${it.detail}`);
  if (it.role) parts.push(`\n(งานนี้ควรให้${ROLE_TH[it.role] || it.role}เป็นผู้รับผิดชอบหลัก)`);
  const g = parts.join("\n");
  return g.length > 2000 ? g.slice(0, 1997) + "…" : g;
}
/**
 * ส่งรายการให้ทีม AI: submitJob(goal, { projectId, requestedBy }) → ผูก jobId, สถานะ doing
 * @param {(goal:string, opts:object)=>object} submitJob  (จาก orchestrator — index.js ส่ง source/sourceKind ให้)
 */
export function runItem(id, { submitJob, requestedBy = "งานค้าง" } = {}) {
  const map = load();
  const it = map.get(String(id || ""));
  if (!it) throw err(404, "ไม่พบงานค้างรายการนี้");
  if (it.status === "doing") throw err(409, "รายการนี้กำลังให้ทีม AI ทำอยู่แล้ว");
  if (it.project && !projectNames().has(it.project)) throw err(400, `โปรเจกต์ "${it.project}" ไม่ได้ลงทะเบียนแล้ว — แก้รายการให้ชี้โปรเจกต์อื่นก่อน`);
  if (typeof submitJob !== "function") throw err(500, "ไม่มีตัวส่งโจทย์");
  const job = submitJob(goalFor(it), { projectId: it.project, requestedBy: `${requestedBy}: ${it.title.slice(0, 60)}` });
  it.jobId = job.id;
  it.status = "doing";
  it.lastError = "";
  it.doneAt = null;
  it.updatedAt = Date.now();
  save(map);
  emit("run", it);
  bus.log(`📋 ส่งงานค้าง "${it.title}" ให้ทีม AI (โจทย์ ${job.id})`, { jobId: job.id });
  return { item: viewItem(it), job };
}

// ---------------------------------------------------------------------------
// ดึงจากผลลัพธ์ของโจทย์ ("ขั้นตอนถัดไป" ฯลฯ)
// ---------------------------------------------------------------------------
const FOLLOWUP_HEADING_RE = /(ขั้นตอนถัดไป|สิ่งที่ยังค้าง|งานค้าง|งานที่ต้องทำต่อ|ข้อเสนอแนะ|สิ่งที่ควรทำต่อ|next\s*steps?|follow[\s-]?ups?|action\s*items?|to[\s-]?do)/i;
const HEADING_RE = /^\s{0,3}(#{1,6}\s+(.+?)\s*#*\s*|\*\*(.+?)\*\*:?\s*)$/;
const BULLET_RE = /^\s{0,6}(?:[-*•▪]|\d{1,2}[.)])\s+(.+?)\s*$/;
const normTitle = (s) => clean(s, MAX_TITLE).replace(/^\*\*(.+)\*\*$/, "$1").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
/** หัวข้อย่อยใต้หัวข้อ "ขั้นตอนถัดไป/ข้อเสนอแนะ/…" ใน markdown → รายชื่อ (ไม่เกิน 20, ไม่ซ้ำ) */
export function extractFollowUps(markdown, { max = 20 } = {}) {
  const out = [];
  const seen = new Set();
  let inSection = false;
  for (const raw of String(markdown || "").split("\n")) {
    const line = raw.replace(/\r$/, "");
    const h = HEADING_RE.exec(line);
    if (h) { inSection = FOLLOWUP_HEADING_RE.test(h[2] || h[3] || ""); continue; }
    if (!inSection) continue;
    const b = BULLET_RE.exec(line);
    if (!b) { if (line.trim() && !/^\s/.test(line) && out.length && !BULLET_RE.test(line)) { /* ย่อหน้าธรรมดาหลังรายการ = จบส่วน */ inSection = false; } continue; }
    const t = normTitle(b[1]);
    const key = t.toLowerCase();
    if (!t || t.length < 4 || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}
/** สร้างรายการจากผลลัพธ์ของโจทย์ที่เสร็จ (ข้ามชื่อซ้ำที่ยังไม่เสร็จในโปรเจกต์เดียวกัน) → { items, found, skipped } */
export function itemsFromJob(jobId) {
  const job = getJob(String(jobId || ""));
  if (!job) throw err(404, "ไม่พบโจทย์");
  if (job.status !== "done" || !job.result) throw err(409, "โจทย์นี้ยังไม่มีผลลัพธ์ที่เสร็จ");
  const titles = extractFollowUps(job.result);
  const existing = new Set(listItems().filter((it) => (it.project || "") === (job.project || "") && it.status !== "done").map((it) => it.title.toLowerCase()));
  const items = [];
  let skipped = 0;
  for (const t of titles) {
    if (existing.has(t.toLowerCase())) { skipped += 1; continue; }
    existing.add(t.toLowerCase());
    items.push(viewItem(addItem({ title: t, project: job.project }, { source: { type: "job", jobId: job.id, label: job.goal.slice(0, 80) } })));
  }
  if (items.length) bus.log(`📋 เพิ่มงานค้าง ${items.length} รายการจากผลลัพธ์ของ "${job.goal.slice(0, 50)}"`, { jobId: job.id });
  return { items, found: titles.length, skipped };
}

// ---------------------------------------------------------------------------
// ฟัง event ของโจทย์/QA
// ---------------------------------------------------------------------------
let attached = false;
export function attachBacklog(b = bus) {
  if (attached) return;
  attached = true;
  b.on("event", (ev) => {
    try {
      if (ev.type === "job.completed" || ev.type === "job.failed") {
        const job = ev.data?.job;
        if (!job?.id) return;
        const map = load();
        for (const it of map.values()) {
          if (it.jobId !== job.id || it.status !== "doing") continue;
          if (ev.type === "job.completed") { it.status = "review"; it.lastError = ""; }
          else { it.status = "open"; it.lastError = clean(job.error || "โจทย์ล้มเหลว", 300); }
          it.updatedAt = Date.now();
          save(map);
          emit(ev.type === "job.completed" ? "review" : "failed", it);
          b.log(ev.type === "job.completed" ? `📋 งานค้าง "${it.title}" ทีมทำเสร็จแล้ว — รอคุณตรวจที่หน้างานค้าง` : `📋 งานค้าง "${it.title}" กลับมาค้าง: ${it.lastError}`, { jobId: job.id, ...(ev.type === "job.failed" ? { level: "warn" } : {}) });
        }
      } else if (ev.type === "task.review" && ev.data?.accepted === true && ev.data?.approved === false) {
        const task = ev.data.task;
        if (!task?.id) return;
        if (listItems().some((it) => it.source.type === "qa" && it.source.taskId === task.id)) return; // ไม่ซ้ำ
        const job = getJob(task.jobId);
        const fb = clean(task.review?.feedback || task.review?.summary || "", MAX_DETAIL);
        const it = addItem({ title: `แก้ตาม QA: ${task.title}`, detail: fb ? `QA ให้ ${task.review?.score ?? "?"}/100 — สิ่งที่ต้องแก้:\n${fb}` : `QA ให้ ${task.review?.score ?? "?"}/100 แต่กัปตันรับงานพร้อมหมายเหตุ`, project: job?.project || null, role: ROLES.includes(task.role) ? task.role : "" }, { source: { type: "qa", jobId: task.jobId, taskId: task.id, label: task.title.slice(0, 80) } });
        b.log(`📋 เพิ่มงานค้าง "${it.title}" (QA ไม่ผ่านแต่กัปตันรับพร้อมหมายเหตุ)`, { taskId: task.id, jobId: task.jobId });
      }
    } catch (e) {
      console.warn(`⚠️ backlog: ${e.message}`);
    }
  });
}
