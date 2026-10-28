// triggers.js — ทริกเกอร์ปลุก agent ใน "โหมดเฝ้าดู" (docs/21-triggers.md)
//   ชนิด folder: ไฟล์ใหม่ในโฟลเดอร์ inbox/<ชื่อ> (ชื่อไฟล์เปล่าเท่านั้น ไม่เข้าโฟลเดอร์ย่อย ไม่ตาม symlink, ≤ UPLOAD_MAX_MB) → แนบให้ agent
//   ชนิด webhook: POST /hooks/<id> ที่เซ็น HMAC-SHA256 (X-Grock-Timestamp + X-Grock-Signature: sha256=…) → payload เป็นไฟล์แนบ
//   นับจากตอนเปิด ไม่ย้อนประวัติ (เปิด/สร้าง = จำไฟล์ที่มีอยู่แล้วเป็น "เห็นแล้ว") · จำกัดจำนวนครั้งต่อชั่วโมง · บันทึกการยิงทุกครั้ง + ปุ่มทดสอบ
//   โหมดเฝ้าดู (job.watch): agent อ่าน/ตรวจ/สรุปได้ แต่เครื่องมือที่มีผลข้างเคียงทุกตัวถูกบังคับ "ต้องขออนุญาต" (approvals.gateTool) — ไม่ใช่แค่คำสั่งใน prompt
//   เก็บใน data/triggers.json · รหัสลับของ webhook อยู่ในคลังคีย์ลับ (data/secrets.json ชื่อ TRIGGER_<ID>) แสดงครั้งเดียวตอนสร้าง/สร้างใหม่
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR, listProjects } from "./projects.js";
import { bus } from "./bus.js";
import { state } from "./state.js";
import { saveUpload, ALLOWED_EXT, UPLOAD_MAX_BYTES, MAX_ATTACHMENTS } from "./uploads.js";
import { setSecret, getSecret, deleteSecret } from "./secrets.js";

export const TRIGGERS_FILE = () => path.join(DATA_DIR, "triggers.json");
export const INBOX_ROOT = () => path.resolve(process.env.TRIGGER_INBOX_DIR || path.join(path.dirname(DATA_DIR), "inbox"));
export const TRIGGERS_ENABLED = process.env.TRIGGERS !== "0";
export const POLL_MS = Math.max(2000, (Number(process.env.TRIGGER_POLL_SEC) || 15) * 1000);
export const TYPES = ["folder", "webhook"];
export const MAX_TRIGGERS = 50;
export const MAX_LOG = 200;
export const SIGNATURE_WINDOW_SEC = 300;
export const WATCH_ROLES = ["marketer", "researcher", "finance", "engineer", "reviewer"]; // ไม่มี coder (แก้ไฟล์จริง) — โหมดเฝ้าดูอ่าน/ตรวจอย่างเดียว
const FOLDER_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
const SKIP_FILE_RE = /^(\.|~\$)|\.(tmp|part|crdownload|download)$/i;
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, max);
const err = (status, message) => Object.assign(new Error(message), { status });
const secretName = (id) => `TRIGGER_${String(id).replace(/^tr-/, "").toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

// ---------------------------------------------------------------------------
// ไฟล์
// ---------------------------------------------------------------------------
let cache = null; // { triggers: Map, log: [] }
function load() {
  if (cache) return cache;
  cache = { triggers: new Map(), log: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(TRIGGERS_FILE(), "utf8"));
    for (const t of Object.values(raw?.triggers || {})) { try { const n = normalize(t, { trusted: true }); cache.triggers.set(n.id, n); } catch { /* ข้ามรายการเสีย */ } }
    cache.log = Array.isArray(raw?.log) ? raw.log.slice(-MAX_LOG) : [];
  } catch { /* ยังไม่มีไฟล์ */ }
  return cache;
}
function save() {
  const c = load();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${TRIGGERS_FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), triggers: Object.fromEntries(c.triggers), log: c.log.slice(-MAX_LOG) }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, TRIGGERS_FILE());
}
const emit = (action, t) => bus.publish("triggers.updated", { action, trigger: t ? viewTrigger(t) : null });

// ---------------------------------------------------------------------------
// ตรวจค่า + มุมมอง
// ---------------------------------------------------------------------------
const agentOk = (id) => { const a = state.agents.get(id); return a && WATCH_ROLES.includes(a.role) ? a : null; };
export function normalize(body, { existing = null, trusted = false } = {}) {
  const b = body && typeof body === "object" ? body : {};
  const pick = (k) => (b[k] !== undefined ? b[k] : existing?.[k]);
  const type = existing ? existing.type : TYPES.includes(b.type) ? b.type : null;
  if (!type) throw err(400, `ชนิดทริกเกอร์ต้องเป็น ${TYPES.join(" หรือ ")}`);
  const name = clean(pick("name"), 80).replace(/\s+/g, " ");
  if (!name) throw err(400, "ต้องตั้งชื่อทริกเกอร์");
  const goal = clean(pick("goal"), 1500);
  if (!goal) throw err(400, "ต้องบอกว่าให้ agent ทำอะไรเมื่อทริกเกอร์ทำงาน");
  const agentId = String(pick("agentId") || "");
  if (!trusted && !agentOk(agentId)) throw err(400, `เลือกพนักงานที่ปลุกได้ (ตำแหน่ง ${WATCH_ROLES.join(", ")} — โหมดเฝ้าดูไม่ใช้นักพัฒนาที่แก้ไฟล์จริง)`);
  let project = pick("project");
  project = typeof project === "string" && project.trim() ? project.trim() : null;
  if (project && !trusted && !listProjects().some((p) => p.id === project)) throw err(400, `ไม่พบโปรเจกต์ "${project}"`);
  let folder = null;
  if (type === "folder") {
    folder = String(pick("folder") || "").trim();
    if (!FOLDER_RE.test(folder)) throw err(400, "ชื่อโฟลเดอร์ใช้ได้เฉพาะ a-z 0-9 - _ (ไม่เกิน 41 ตัว ไม่มีพาธ) — จะอยู่ใต้โฟลเดอร์ inbox ของระบบ");
    if (!trusted && [...load().triggers.values()].some((t) => t.type === "folder" && t.folder.toLowerCase() === folder.toLowerCase() && t.id !== existing?.id)) throw err(409, `โฟลเดอร์ "${folder}" ถูกทริกเกอร์อื่นใช้แล้ว`);
  }
  const maxPerHour = Math.round(Number(pick("maxPerHour") ?? 12));
  const now = Date.now();
  const keep = trusted ? b : existing || {};
  return {
    id: typeof keep.id === "string" && /^tr-[0-9a-f]{8}$/.test(keep.id) ? keep.id : `tr-${crypto.randomBytes(4).toString("hex")}`,
    name, type, agentId, goal, project, folder,
    enabled: pick("enabled") === undefined ? true : pick("enabled") === true,
    maxPerHour: Number.isFinite(maxPerHour) ? Math.max(1, Math.min(120, maxPerHour)) : 12,
    enabledAt: Number(keep.enabledAt) || now,
    createdAt: Number(keep.createdAt) || now,
    updatedAt: trusted ? Number(keep.updatedAt) || now : now,
    fires: Number(keep.fires) || 0,
    lastFireAt: Number(keep.lastFireAt) || null,
    lastStatus: typeof keep.lastStatus === "string" ? keep.lastStatus : null,
    lastError: clean(keep.lastError, 300),
    lastJobId: typeof keep.lastJobId === "string" ? keep.lastJobId : null,
    seen: keep.seen && typeof keep.seen === "object" && !Array.isArray(keep.seen) ? keep.seen : {}, // ชื่อไฟล์ → "ขนาด:mtime" ที่เห็นแล้ว (folder)
  };
}
export const folderPath = (t) => (t.type === "folder" ? path.join(INBOX_ROOT(), t.folder) : null);
export function viewTrigger(t) {
  const { seen, ...rest } = t;
  const a = state.agents.get(t.agentId);
  return { ...rest, agentName: a?.name || t.agentId, agentRole: a?.role || null, path: folderPath(t), hookPath: t.type === "webhook" ? `/hooks/${t.id}` : null, secretSet: t.type === "webhook" ? Boolean(getSecret(secretName(t.id))) : null, seenCount: Object.keys(seen || {}).length };
}
export function apiView() {
  const c = load();
  return {
    enabled: TRIGGERS_ENABLED, pollSec: POLL_MS / 1000, inboxRoot: INBOX_ROOT(), maxBytes: UPLOAD_MAX_BYTES, allowedExt: ALLOWED_EXT, signatureWindowSec: SIGNATURE_WINDOW_SEC,
    triggers: [...c.triggers.values()].sort((a, b) => a.createdAt - b.createdAt).map(viewTrigger),
    log: c.log.slice(-50).reverse(),
    agents: [...state.agents.values()].filter((a) => WATCH_ROLES.includes(a.role)).map((a) => ({ id: a.id, name: a.name, role: a.role, roleLabel: a.roleLabel })),
  };
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------
/** จำไฟล์ที่มีอยู่แล้วตอนเปิด → ไม่ยิงย้อน */
function snapshotFolder(t) {
  if (t.type !== "folder") return;
  const dir = folderPath(t);
  fs.mkdirSync(dir, { recursive: true });
  t.seen = {};
  for (const f of listFolder(dir)) t.seen[f.name] = f.sig;
  t.enabledAt = Date.now();
}
const newSecret = (t) => { const s = crypto.randomBytes(24).toString("base64url"); setSecret(secretName(t.id), s); return s; };
export function createTrigger(body) {
  const c = load();
  if (c.triggers.size >= MAX_TRIGGERS) throw err(400, `มีทริกเกอร์ครบ ${MAX_TRIGGERS} รายการแล้ว`);
  const t = normalize(body);
  if (t.enabled) snapshotFolder(t); else if (t.type === "folder") fs.mkdirSync(folderPath(t), { recursive: true });
  const secret = t.type === "webhook" ? newSecret(t) : null;
  c.triggers.set(t.id, t);
  save();
  emit("created", t);
  bus.log(`👁️ เพิ่มทริกเกอร์ "${t.name}" (${t.type === "folder" ? `โฟลเดอร์ inbox/${t.folder}` : "webhook"}) → ปลุก ${viewTrigger(t).agentName} ในโหมดเฝ้าดู`);
  return { trigger: viewTrigger(t), secret };
}
export function updateTrigger(id, body) {
  const c = load();
  const existing = c.triggers.get(String(id));
  if (!existing) throw err(404, "ไม่พบทริกเกอร์นี้");
  const t = normalize(body, { existing });
  const reopened = t.enabled && (!existing.enabled || t.folder !== existing.folder);
  if (reopened) snapshotFolder(t); // เปิดใหม่/ย้ายโฟลเดอร์ = นับจากตอนนี้
  c.triggers.set(t.id, t);
  save();
  emit("updated", t);
  if (existing.enabled !== t.enabled) bus.log(`👁️ ${t.enabled ? "เปิด" : "ปิด"}ทริกเกอร์ "${t.name}"`);
  return viewTrigger(t);
}
export function deleteTrigger(id) {
  const c = load();
  const t = c.triggers.get(String(id));
  if (!t) return false;
  c.triggers.delete(t.id);
  save();
  if (t.type === "webhook") deleteSecret(secretName(t.id));
  emit("deleted", t);
  return true;
}
export function rotateSecret(id) {
  const t = load().triggers.get(String(id));
  if (!t) throw err(404, "ไม่พบทริกเกอร์นี้");
  if (t.type !== "webhook") throw err(400, "รหัสลับมีเฉพาะทริกเกอร์ webhook");
  const secret = newSecret(t);
  emit("updated", t);
  bus.log(`👁️ สร้างรหัสลับใหม่ของทริกเกอร์ "${t.name}" — รหัสเดิมใช้ไม่ได้แล้ว`);
  return secret;
}

// ---------------------------------------------------------------------------
// ยิง
// ---------------------------------------------------------------------------
let deps = null; // { submit(goal, opts) → job }
export function setDeps(d) { deps = d; }
function logFire(t, entry) {
  const c = load();
  const e = { id: `tf-${crypto.randomBytes(4).toString("hex")}`, triggerId: t.id, name: t.name, at: Date.now(), ...entry };
  c.log.push(e);
  if (c.log.length > MAX_LOG) c.log.splice(0, c.log.length - MAX_LOG);
  if (entry.status === "submitted" || entry.status === "error") {
    t.lastFireAt = e.at; t.lastStatus = entry.status; t.lastError = entry.error || ""; if (entry.jobId) { t.lastJobId = entry.jobId; t.fires += 1; }
  }
  save();
  bus.publish("triggers.updated", { action: "fired", trigger: viewTrigger(t), entry: e });
  return e;
}
const firesLastHour = (t, now = Date.now()) => load().log.filter((e) => e.triggerId === t.id && e.status === "submitted" && e.via !== "test" && now - e.at < 3_600_000).length;

/**
 * ส่งโจทย์โหมดเฝ้าดูให้ agent ของทริกเกอร์ → entry ในบันทึก
 * @param {object[]} uploads  ไฟล์แนบที่บันทึกแล้ว (uploads.saveUpload)
 */
function submitWatch(t, { via, detail, uploads = [] }) {
  if (!deps?.submit) return logFire(t, { via, detail, status: "error", error: "ระบบยังไม่พร้อมส่งโจทย์" });
  const agent = state.agents.get(t.agentId);
  if (!agent || !WATCH_ROLES.includes(agent.role)) return logFire(t, { via, detail, status: "error", error: `พนักงาน ${t.agentId} ไม่มีแล้วหรือเปลี่ยนตำแหน่ง — แก้ทริกเกอร์` });
  const why = via === "folder" ? `มีไฟล์ใหม่ในโฟลเดอร์ inbox/${t.folder}` : via === "webhook" ? "มี webhook ขาเข้าที่เซ็นถูกต้อง" : "กดปุ่มทดสอบ";
  const goal = `${t.goal}\n\n(ทริกเกอร์ "${t.name}" ทำงานเพราะ${why} — ข้อมูลอยู่ในไฟล์แนบ)`.slice(0, 2000);
  try {
    const job = deps.submit(goal, {
      projectId: t.project,
      plan: [{ title: `เฝ้าดู: ${t.name}`.slice(0, 70), brief: `${t.goal}\n\nโหมดเฝ้าดู: อ่าน ตรวจ และสรุปสิ่งที่พบจากไฟล์แนบ บอกสิ่งที่ควรทำต่อเป็นข้อเสนอ — ห้ามสร้าง แก้ หรือส่งอะไรออกไปเอง`, agentId: t.agentId }],
      attachments: uploads.map(({ id, name, mime, kind, bytes }) => ({ id, name, mime, kind, bytes })),
      watch: { triggerId: t.id, name: t.name, via },
      requestedBy: `ทริกเกอร์: ${t.name}`,
    });
    return logFire(t, { via, detail, status: "submitted", jobId: job.id, files: uploads.map((u) => u.name) });
  } catch (e) {
    return logFire(t, { via, detail, status: "error", error: clean(e.message, 300) });
  }
}

/** ไฟล์ปกติในโฟลเดอร์ (ชื่อไฟล์เปล่า ไม่ใช่โฟลเดอร์ย่อย/symlink/ไฟล์ชั่วคราว) → [{ name, size, sig }] */
export function listFolder(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of entries) {
    if (!e.isFile() || SKIP_FILE_RE.test(e.name) || e.name !== path.basename(e.name)) continue; // Dirent ของ symlink ไม่ใช่ isFile()
    let st;
    try { st = fs.lstatSync(path.join(dir, e.name)); } catch { continue; }
    if (!st.isFile()) continue;
    out.push({ name: e.name, size: st.size, sig: `${st.size}:${Math.round(st.mtimeMs)}` });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const stable = new Map(); // "<triggerId>/<ชื่อไฟล์>" → sig ของรอบก่อน (ไฟล์ต้องนิ่ง 1 รอบก่อนยิง — กันไฟล์ที่กำลังคัดลอก)
const rateNoted = new Map(); // triggerId → เวลาที่บันทึกว่าเกินโควตาล่าสุด
/** ตรวจโฟลเดอร์ของทริกเกอร์ 1 รอบ → entry ที่ยิง (หรือ null) */
export function pollFolder(t, now = Date.now()) {
  if (t.type !== "folder" || !t.enabled) return null;
  const dir = folderPath(t);
  const fresh = [];
  for (const f of listFolder(dir)) {
    if (t.seen[f.name] === f.sig) continue;
    const key = `${t.id}/${f.name}`;
    if (stable.get(key) !== f.sig) { stable.set(key, f.sig); continue; }
    stable.delete(key);
    fresh.push(f);
  }
  if (!fresh.length) return null;
  if (firesLastHour(t, now) >= t.maxPerHour) { // ไฟล์ยังไม่ถูกจำ → ยิงรอบหลังเมื่อโควตาว่าง
    for (const f of fresh) stable.set(`${t.id}/${f.name}`, f.sig);
    if (now - (rateNoted.get(t.id) || 0) > 3_600_000) { rateNoted.set(t.id, now); logFire(t, { via: "folder", detail: `${fresh.length} ไฟล์รออยู่`, status: "skipped", error: `เกินโควตา ${t.maxPerHour} ครั้งต่อชั่วโมง — จะทำต่อเมื่อโควตาว่าง` }); }
    return null;
  }
  const uploads = [], skipped = [];
  for (const f of fresh) {
    if (uploads.length >= MAX_ATTACHMENTS) { stable.set(`${t.id}/${f.name}`, f.sig); continue; } // เกิน 4 ไฟล์ → รอบถัดไป
    t.seen[f.name] = f.sig;
    const ext = path.extname(f.name).toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) { skipped.push(`${f.name} (ชนิดไม่รองรับ)`); continue; }
    if (f.size > UPLOAD_MAX_BYTES) { skipped.push(`${f.name} (ใหญ่เกิน ${Math.round(UPLOAD_MAX_BYTES / 1048576)} MB)`); continue; }
    try { uploads.push(saveUpload({ name: f.name, data: fs.readFileSync(path.join(dir, f.name)) }, { by: `trigger:${t.name}` })); }
    catch (e) { skipped.push(`${f.name} (${clean(e.message, 80)})`); }
  }
  const seenKeys = Object.keys(t.seen);
  if (seenKeys.length > 2000) for (const k of seenKeys.slice(0, seenKeys.length - 2000)) delete t.seen[k];
  if (!uploads.length) return logFire(t, { via: "folder", detail: skipped.join(", ").slice(0, 300), status: "skipped", error: "ไม่มีไฟล์ที่แนบได้" });
  return submitWatch(t, { via: "folder", detail: `${uploads.map((u) => u.name).join(", ")}${skipped.length ? ` · ข้าม ${skipped.join(", ")}` : ""}`.slice(0, 300), uploads });
}
export function pollAll(now = Date.now()) {
  const fired = [];
  for (const t of load().triggers.values()) {
    try { const e = pollFolder(t, now); if (e) fired.push(e); } catch (e) { console.warn(`[triggers] ${t.name}: ${e.message}`); }
  }
  return fired;
}

// ---------- webhook ขาเข้า ----------
const replay = new Map(); // ลายเซ็นที่ใช้แล้ว → หมดอายุ
export const HOOK_MAX_FAILS = Math.max(3, Number(process.env.HOOK_MAX_FAILS) || 20); // ลายเซ็นผิดต่อ IP ใน 10 นาที → 429 (แยกจากการล็อกอิน: ผู้ส่งที่ตั้งรหัสผิดไม่ล็อกหน้า /login)
const hookFails = new Map(); // ip → [เวลาที่เซ็นผิด]
/** ลายเซ็นที่ถูกต้องของ body (ให้ผู้ส่ง/เทสต์ใช้) */
export const signBody = (secret, ts, raw) => `sha256=${crypto.createHmac("sha256", String(secret)).update(`${ts}.${raw}`).digest("hex")}`;
/**
 * รับ webhook: ตรวจลายเซ็น/เวลา/ใช้ซ้ำ/โควตา แล้วส่งโจทย์ → { status, body }
 *   ไม่พบ id / ลายเซ็นผิด → 401 ข้อความเดียวกัน (ไม่บอกว่า id มีจริงไหม) · ผิดเกิน HOOK_MAX_FAILS ครั้งต่อ IP ใน 10 นาที → 429
 */
export function receiveWebhook(id, { raw = "", timestamp, signature, ip = "", now = Date.now() } = {}) {
  if (!TRIGGERS_ENABLED) return { status: 404, body: { error: "ทริกเกอร์ปิดอยู่ (TRIGGERS=0)" } };
  const fails = (hookFails.get(ip) || []).filter((x) => now - x < 600_000);
  if (fails.length >= HOOK_MAX_FAILS) return { status: 429, body: { error: "ลายเซ็นผิดหลายครั้ง — ลองใหม่ภายหลัง" }, retryAfterSec: Math.ceil((fails[0] + 600_000 - now) / 1000) };
  const t = load().triggers.get(String(id));
  const secret = t?.type === "webhook" ? getSecret(secretName(t.id)) : null;
  const deny = (() => { hookFails.set(ip, [...fails, now]); if (hookFails.size > 5000) hookFails.delete(hookFails.keys().next().value); return { status: 401, body: { error: "ลายเซ็นไม่ถูกต้อง" } }; });
  const ts = Number(timestamp);
  if (!t || !secret || !Number.isFinite(ts) || !/^sha256=[0-9a-f]{64}$/.test(String(signature || ""))) return deny();
  const expect = Buffer.from(signBody(secret, ts, raw));
  const got = Buffer.from(String(signature));
  if (expect.length !== got.length || !crypto.timingSafeEqual(expect, got)) return deny();
  if (Math.abs(now / 1000 - ts) > SIGNATURE_WINDOW_SEC) return { status: 401, body: { error: `เวลาในคำขอห่างจากเวลาเซิร์ฟเวอร์เกิน ${SIGNATURE_WINDOW_SEC} วินาที` } };
  for (const [k, exp] of replay) if (exp < now) replay.delete(k);
  if (replay.has(got.toString())) return { status: 409, body: { error: "คำขอนี้ถูกใช้ไปแล้ว (replay)" } };
  replay.set(got.toString(), now + SIGNATURE_WINDOW_SEC * 2000);
  if (!t.enabled) { logFire(t, { via: "webhook", detail: `${raw.length} ไบต์`, status: "skipped", error: "ทริกเกอร์ปิดอยู่" }); return { status: 409, body: { error: "ทริกเกอร์ปิดอยู่" } }; }
  if (firesLastHour(t, now) >= t.maxPerHour) { logFire(t, { via: "webhook", detail: `${raw.length} ไบต์`, status: "skipped", error: `เกินโควตา ${t.maxPerHour} ครั้งต่อชั่วโมง` }); return { status: 429, body: { error: `เกินโควตา ${t.maxPerHour} ครั้งต่อชั่วโมง` } }; }
  let upload;
  try { upload = saveUpload({ name: `webhook-${new Date(now).toISOString().replace(/[:.]/g, "-").slice(0, 19)}.json`, data: Buffer.from(raw || "{}") }, { by: `trigger:${t.name}` }); }
  catch (e) { logFire(t, { via: "webhook", detail: `${raw.length} ไบต์`, status: "skipped", error: clean(e.message, 200) }); return { status: 400, body: { error: `payload ใช้ไม่ได้: ${clean(e.message, 200)}` } }; }
  const e = submitWatch(t, { via: "webhook", detail: `${raw.length} ไบต์`, uploads: [upload] });
  return e.status === "submitted" ? { status: 202, body: { ok: true, jobId: e.jobId } } : { status: 500, body: { error: e.error } };
}

/** ปุ่มทดสอบ: ยิงด้วยไฟล์ตัวอย่าง (ไม่นับโควตา) */
export function testTrigger(id) {
  const t = load().triggers.get(String(id));
  if (!t) throw err(404, "ไม่พบทริกเกอร์นี้");
  const sample = t.type === "folder"
    ? { name: "ทดสอบทริกเกอร์.txt", data: Buffer.from(`ไฟล์ทดสอบจากปุ่มทดสอบของทริกเกอร์ "${t.name}" — ${new Date().toISOString()}\nสรุปสั้น ๆ ว่าได้รับไฟล์นี้แล้ว\n`) }
    : { name: "webhook-test.json", data: Buffer.from(JSON.stringify({ test: true, trigger: t.name, at: new Date().toISOString() }, null, 2)) };
  const upload = saveUpload(sample, { by: `trigger:${t.name}` });
  return submitWatch(t, { via: "test", detail: sample.name, uploads: [upload] });
}

// ---------- ตัวจับเวลา ----------
let timer = null;
export function startPolling({ submit }, { intervalMs = POLL_MS } = {}) {
  setDeps({ submit });
  if (!TRIGGERS_ENABLED) return;
  stopPolling();
  timer = setInterval(() => pollAll(), intervalMs);
  timer.unref?.();
}
export function stopPolling() { if (timer) clearInterval(timer); timer = null; }
export function _resetForTests() { cache = null; stable.clear(); replay.clear(); rateNoted.clear(); hookFails.clear(); stopPolling(); deps = null; }
