// plan-review.js — การ์ดแผนให้แก้ก่อนเริ่มงาน (docs/19-plan-review.md)
//   โจทย์ที่สั่งพร้อม reviewPlan: กัปตันวางแผนแล้วหยุดที่สถานะ plan_review → ผู้ใช้แก้งาน/ผู้รับผิดชอบ/ลำดับ/กำหนดส่ง/ทำซ้ำ → อนุมัติ
//   ตรวจทุกช่องที่มาจากหน้าเว็บอีกครั้งฝั่งเซิร์ฟเวอร์ (รายชื่อ agent และตำแหน่งที่โปรเจกต์อนุญาตจริง) — ไม่เชื่อค่าจาก client
//   งานที่ติ๊ก "ทำซ้ำ" ไม่เข้าโจทย์นี้ แต่กลายเป็นงานประจำ (routines.js) · งานที่เหลือเข้าโจทย์ตามลำดับที่แก้
import { validateExternalPlan, rosterFor, VALID_ROLES, MAX_EXTERNAL_PLAN_TASKS } from "./executor.js";
import { normalizeSchedule, describeSchedule } from "./routines.js";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** ร่างแผนสำหรับการ์ด (จากผลของ planJob/normalizePlan) → [{ title, description, role, assignee, dependsOn, due, repeat }] */
export function draftView(planTasks = []) {
  return planTasks.map((t) => ({
    title: String(t.title || ""),
    description: String(t.description || ""),
    role: t.role,
    assignee: t.assignee || "",
    dependsOn: [...(t.dependsOn || [])],
    due: "",
    repeat: null,
  }));
}

/** กำหนดส่ง "YYYY-MM-DD" ที่เป็นวันจริง → สตริงเดิม · ว่าง → "" · ผิด → โยน Error */
export function normalizeDue(v, at = "due") {
  const s = String(v ?? "").trim();
  if (!s) return "";
  const m = DATE_RE.exec(s);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!d || d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) throw new Error(`${at} ต้องเป็นวันที่รูปแบบ YYYY-MM-DD`);
  return s;
}

/**
 * ตรวจแผนที่ผู้ใช้แก้ในการ์ด → { oneTime, recurring }
 *   oneTime   = งานดิบตามลำดับใหม่ (รูปที่ normalizePlan รับ: title, description, role, assignee, depends_on) + due
 *   recurring = งานที่ติ๊กทำซ้ำ [{ title, description, role, assignee, schedule, cron, scheduleText }] → สร้างเป็นงานประจำ
 * @param {object[]} tasks  [{ title, description, role?, assignee?, dependsOn?, due?, repeat? }]
 * @param {{ roster?: object[], allowedRoles?: string[]|null }} [opts]
 */
export function validateReviewedPlan(tasks, { roster = rosterFor(), allowedRoles = null } = {}) {
  if (!Array.isArray(tasks) || !tasks.length) throw new Error("แผนต้องมีอย่างน้อย 1 งาน");
  if (tasks.length > MAX_EXTERNAL_PLAN_TASKS) throw new Error(`แผนมีได้ไม่เกิน ${MAX_EXTERNAL_PLAN_TASKS} งาน`);
  const base = validateExternalPlan(tasks.map((t, i) => {
    if (!t || typeof t !== "object" || Array.isArray(t)) throw new Error(`งานที่ ${i + 1} ไม่ถูกต้อง`);
    const assignee = String(t.assignee ?? t.agentId ?? "").trim();
    return { title: t.title, brief: t.description ?? t.brief, ...(assignee ? { agentId: assignee } : { role: t.role }), dependsOn: t.dependsOn ?? [] };
  }), roster);
  const rows = base.map((b, i) => {
    const t = tasks[i];
    if (b.assignee && roster.find((r) => r.id === b.assignee)?.role === "captain") throw new Error(`งานที่ ${i + 1}: มอบให้กัปตันไม่ได้ (กัปตันวางแผนและรวบรวมผลเท่านั้น)`);
    if (allowedRoles?.length && b.role !== "reviewer" && !allowedRoles.includes(b.role)) throw new Error(`งานที่ ${i + 1}: โปรเจกต์นี้อนุญาตเฉพาะตำแหน่ง ${allowedRoles.join(", ")}`);
    const due = normalizeDue(t.due, `งานที่ ${i + 1} กำหนดส่ง`);
    let repeat = null;
    if (t.repeat && typeof t.repeat === "object") {
      if (b.role === "reviewer") throw new Error(`งานที่ ${i + 1}: งานตรวจคุณภาพตั้งทำซ้ำไม่ได้ (QA ถูกเติมให้งานประจำทุกรอบอยู่แล้ว)`);
      try { repeat = normalizeSchedule(t.repeat); } catch (err) { throw new Error(`งานที่ ${i + 1} ทำซ้ำ: ${err.message}`); }
    }
    return { ...b, due, repeat };
  });
  // งานทำซ้ำออกจากโจทย์นี้ → เลื่อนดัชนี depends_on ของงานที่เหลือ (ตัดการพึ่งพางานทำซ้ำทิ้ง)
  const newIndex = new Map();
  rows.forEach((r, i) => { if (!r.repeat) newIndex.set(i, newIndex.size); });
  const oneTime = rows.filter((r) => !r.repeat).map(({ repeat, ...r }) => ({ ...r, depends_on: r.depends_on.filter((d) => newIndex.has(d)).map((d) => newIndex.get(d)) }));
  if (oneTime.length && oneTime.every((r) => r.role === "reviewer")) throw new Error("เหลือแต่งานตรวจคุณภาพ — ต้องมีงานที่ผลิตผลงานอย่างน้อย 1 งาน (หรือตั้งทุกงานเป็นงานทำซ้ำ)");
  const recurring = rows.filter((r) => r.repeat).map((r) => ({ title: r.title, description: r.description, role: r.role, assignee: r.assignee, schedule: r.repeat.schedule, cron: r.repeat.cron, scheduleText: describeSchedule(r.repeat.schedule) }));
  return { oneTime, recurring };
}

/** โจทย์ของงานประจำที่เกิดจากงานทำซ้ำในแผน (กัปตันวางแผนใหม่ทุกรอบ ≤ 2000 ตัวอักษร) */
export function routineGoalOf(r, roleTh = {}) {
  const who = r.role && VALID_ROLES.includes(r.role) ? `\n(งานนี้ควรให้${roleTh[r.role] || r.role}เป็นผู้รับผิดชอบหลัก)` : "";
  const g = `${r.title}${r.description && r.description !== r.title ? `\n\nรายละเอียด: ${r.description}` : ""}${who}`;
  return g.length > 2000 ? g.slice(0, 1997) + "…" : g;
}
