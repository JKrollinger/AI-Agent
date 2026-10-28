// search.js — ค้นหาทั้งระบบฝั่งเซิร์ฟเวอร์ (docs/16-data.md §5): โจทย์ + ผลลัพธ์, งานย่อย + ผลงาน, ไฟล์ผลงาน, งานค้าง, งานประจำ
//   ดัชนี SQLite FTS5 tokenizer trigram ในหน่วยความจำ (ภาษาไทยไม่มีช่องว่างระหว่างคำ — trigram ค้นแบบ "มีคำนี้อยู่ตรงไหนก็ได้" ได้ทั้งไทย/อังกฤษ ไม่สนตัวพิมพ์)
//   สร้างจาก state/ไฟล์ตอนเริ่ม แล้วตามทันด้วย event บน bus (job.* / task.* / backlog.updated / routines.updated) — ไม่มีไฟล์ดัชนีให้เสียหรือค้าง
//   คำค้น ≥ 3 ตัวอักษร = MATCH (จัดอันดับ bm25) · 2 ตัวอักษร = instr() (trigram ต้องมีอย่างน้อย 3) · ผลแยกชนิด ชนิดละไม่เกิน perKind
//   สิทธิ์: kinds ที่ผู้เรียกเห็นได้ถูกส่งมาจาก index.js (โทเคน jobs = โจทย์/งาน/ไฟล์เท่านั้น)
import { state } from "./state.js";
import { listItems as backlogItems } from "./backlog.js";
import { listRoutines } from "./routines.js";

export const KINDS = ["job", "task", "file", "backlog", "routine"];
const BODY_MAX = 20_000;
const SNIPPET = 140;
let db = null;
let stmts = null;
const rows = new Map(); // `${kind}:${ref}` → rowid
const meta = new Map(); // rowid → { kind, ref, jobId, status, ts, project, href }

/** เปิดดัชนี (ครั้งเดียว) — node:sqlite ไม่มี/ไม่มี FTS5 → available = false (API ตอบ 503) */
export async function openSearch() {
  if (db) return true;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(":memory:");
    db.exec("CREATE VIRTUAL TABLE docs USING fts5(title, body, tokenize = 'trigram')");
    stmts = {
      ins: db.prepare("INSERT INTO docs (title, body) VALUES (?, ?)"),
      del: db.prepare("DELETE FROM docs WHERE rowid = ?"),
      match: db.prepare("SELECT rowid, title, body FROM docs WHERE docs MATCH ? ORDER BY bm25(docs, 5.0, 1.0) LIMIT ?"),
      like: db.prepare("SELECT rowid, title, body FROM docs WHERE instr(lower(title), ?) > 0 OR instr(lower(body), ?) > 0 LIMIT ?"),
      count: db.prepare("SELECT COUNT(*) AS n FROM docs"),
    };
    return true;
  } catch (err) {
    console.warn(`⚠️ เปิดดัชนีค้นหา (SQLite FTS5) ไม่ได้: ${err.message} — ค้นหาทั้งระบบใช้ไม่ได้`);
    db = null;
    return false;
  }
}
export const searchAvailable = () => Boolean(db);

const clip = (s, n = BODY_MAX) => { const t = String(s ?? ""); return t.length > n ? t.slice(0, n) : t; };
function put(kind, ref, title, body, m = {}) {
  if (!db) return;
  const key = `${kind}:${ref}`;
  const old = rows.get(key);
  if (old !== undefined) { stmts.del.run(old); meta.delete(old); }
  const r = stmts.ins.run(clip(title, 500), clip(body));
  const rowid = Number(r.lastInsertRowid);
  rows.set(key, rowid);
  meta.set(rowid, { kind, ref, ...m });
}
function drop(kind, ref) {
  const key = `${kind}:${ref}`;
  const old = rows.get(key);
  if (old === undefined || !db) return;
  stmts.del.run(old); meta.delete(old); rows.delete(key);
}

// ---------------------------------------------------------------------------
// แปลงข้อมูลแต่ละชนิดเป็นเอกสารในดัชนี
// ---------------------------------------------------------------------------
export function indexJob(job) {
  if (!job?.id) return;
  const href = job.status === "done" ? `/#result=${job.id}` : `/#job=${job.id}`;
  put("job", job.id, job.goal, [job.result, job.error, job.requestedBy, job.routine?.name, job.project, ...(job.attachments || []).map((a) => a.name)].filter(Boolean).join("\n"), { jobId: job.id, status: job.status, ts: job.finishedAt || job.createdAt, project: job.project || null, href });
  for (const f of job.deliverables || []) {
    if (!f?.path) continue;
    put("file", `${job.id}:${f.path}`, String(f.path).split("/").pop(), [f.path, f.prompt, f.kind, job.goal].filter(Boolean).join("\n"), { jobId: job.id, status: f.kind || "file", ts: f.createdAt || job.finishedAt || job.createdAt, href: `/api/jobs/${encodeURIComponent(job.id)}/files/${String(f.path).split("/").map(encodeURIComponent).join("/")}`, path: f.path });
  }
}
export function indexTask(task) {
  if (!task?.id || !task.output && task.status !== "done") return; // งานที่ยังไม่มีผลงาน — ค้นจากชื่อโจทย์แทน
  put("task", task.id, task.title, [task.output, task.description, task.review?.summary, task.review?.feedback].filter(Boolean).join("\n"), { jobId: task.jobId, status: task.status, ts: task.finishedAt || task.createdAt, agentId: task.assignedTo, href: `/#job=${task.jobId}` });
}
export function indexBacklog(it) {
  if (!it?.id) return;
  put("backlog", it.id, String(it.title).replace(/\*\*|`/g, ""), it.detail || "", { status: it.status, ts: it.updatedAt || it.createdAt, project: it.project || null, jobId: it.jobId || null, href: `/backlog#${it.project ? `p:${encodeURIComponent(it.project)}` : "ws"}` });
}
export function indexRoutine(r) {
  if (!r?.id) return;
  put("routine", r.id, r.name, [r.goal, r.scheduleText || r.cron].filter(Boolean).join("\n"), { status: r.enabled ? "enabled" : "disabled", ts: r.updatedAt, href: "/routines" });
}

/** สร้างดัชนีใหม่ทั้งหมดจาก state + ไฟล์ */
export function rebuild() {
  if (!db) return 0;
  db.exec("DELETE FROM docs");
  rows.clear(); meta.clear();
  for (const j of state.jobs.values()) indexJob(j);
  for (const t of state.tasks.values()) indexTask(t);
  try { for (const it of backlogItems()) indexBacklog(it); } catch {}
  try { for (const r of listRoutines()) indexRoutine(r); } catch {}
  return stmts.count.get().n;
}

/** ตามทันด้วย event — คืนฟังก์ชันถอด */
export function attachSearch(bus) {
  const handler = (ev) => {
    if (!db) return;
    const d = ev.data || {};
    try {
      if (ev.type.startsWith("job.") && d.job?.id) indexJob(d.job);
      else if (["task.completed", "task.failed", "task.review", "task.cancelled"].includes(ev.type) && d.task?.id) indexTask(d.task);
      else if (ev.type === "backlog.updated" && d.item?.id) { if (d.action === "deleted") drop("backlog", d.item.id); else indexBacklog(d.item); }
      else if (ev.type === "routines.updated" && d.routine?.id) { if (d.action === "deleted") drop("routine", d.routine.id); else indexRoutine(d.routine); }
    } catch { /* ดัชนีพลาดหนึ่งรายการไม่ควรกระทบระบบ */ }
  };
  bus.on("event", handler);
  return () => bus.off("event", handler);
}

// ---------------------------------------------------------------------------
// ค้นหา
// ---------------------------------------------------------------------------
/** ข้อความรอบตำแหน่งที่พบ (ข้อความล้วน — หน้าเว็บ escape ก่อนไฮไลต์) */
export function snippetOf(text, q, n = SNIPPET) {
  const t = String(text || "").replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "").replace(/\*\*|__|`+|\|/g, " ").replace(/\s+/g, " ").trim(); // ตัดเครื่องหมาย Markdown (หัวข้อ/ตัวหนา/โค้ด/ตาราง) ให้อ่านง่าย
  if (!t) return "";
  const i = t.toLowerCase().indexOf(String(q).toLowerCase());
  if (i < 0) return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  const start = Math.max(0, i - Math.floor((n - q.length) / 3));
  const end = Math.min(t.length, start + n);
  return `${start > 0 ? "…" : ""}${t.slice(start, end)}${end < t.length ? "…" : ""}`;
}

/**
 * ค้นหา → { q, results: [{ kind, id, title, snippet, jobId, status, ts, href, project }], counts, total, took }
 * @param {string} q คำค้น (ตัดช่องว่างหัวท้าย, 2–100 ตัวอักษร)
 * @param {object} [opts] kinds = ชนิดที่ผู้เรียกเห็นได้ · perKind = ผลสูงสุดต่อชนิด
 */
export function search(q, { kinds = KINDS, perKind = 8 } = {}) {
  const t0 = Date.now();
  const query = String(q ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  const allowed = new Set(kinds.filter((k) => KINDS.includes(k)));
  const empty = { q: query, results: [], counts: Object.fromEntries([...allowed].map((k) => [k, 0])), total: 0, took: 0 };
  if (!db || [...query].length < 2 || !allowed.size) return empty;
  const lower = query.toLowerCase();
  const raw = [...query].length >= 3
    ? stmts.match.all(`"${query.replace(/"/g, '""')}"`, 500)
    : stmts.like.all(lower, lower, 500);
  const counts = { ...empty.counts };
  const results = [];
  for (const r of raw) {
    const m = meta.get(Number(r.rowid));
    if (!m || !allowed.has(m.kind)) continue;
    counts[m.kind] += 1;
    if (counts[m.kind] > perKind) continue;
    const inTitle = String(r.title).toLowerCase().includes(lower);
    results.push({ kind: m.kind, id: m.ref, title: r.title, snippet: inTitle ? snippetOf(r.body, query, 120) || "" : snippetOf(r.body, query), jobId: m.jobId || null, status: m.status || null, ts: m.ts || null, project: m.project || null, href: m.href });
  }
  results.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)); // อันดับ bm25 ภายในชนิดคงเดิม (sort เสถียร)
  return { q: query, results, counts, total: Object.values(counts).reduce((s, n) => s + n, 0), took: Date.now() - t0 };
}
