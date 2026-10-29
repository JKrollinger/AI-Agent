// patterns.js — แม่แบบ "รูปแบบงาน" ของธุรกิจ: ส่งออกเฉพาะโครง แล้วนำไปตั้งธุรกิจใหม่โดยข้อมูลไม่ปนกัน (docs/23-businesses.md)
//   มี: หัวข้อความรู้บริษัท (ชื่อ + คำใบ้ ไม่มีเนื้อหา) · งานประจำ · ทริกเกอร์ · กฎขออนุมัติ · งานสั่งบ่อย (interview.js) · การตั้งค่าทีม (ชื่อ หน้าที่ โมเดล ความลึก)
//   ไม่มี: เนื้อหาความรู้ ความจำรายตัว โจทย์/ผลงาน ไฟล์แนบ งานค้าง โปรเจกต์ ระบบภายนอก (MCP) คีย์ลับ
//   นำเข้า = งานประจำและทริกเกอร์ถูกสร้างแบบ "ปิดไว้" ให้ตรวจก่อนเปิด · ทุกรายการผ่านตัวตรวจของโมดูลนั้นตามปกติ (ไฟล์แม่แบบมาจากภายนอกได้)
import * as kb from "./knowledge.js";
import * as routines from "./routines.js";
import * as triggers from "./triggers.js";
import * as approvals from "./approvals.js";
import * as interview from "./interview.js";
import { configureAgent } from "./orchestrator.js";
import { state } from "./state.js";
import { ACTIVE } from "./business.js";

export const PATTERN_KIND = "grock-pattern";
export const PATTERN_VERSION = 1;
export const MAX_PATTERN_BYTES = 512 * 1024;

const stripCtl = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
const cleanLine = (s, max) => stripCtl(s).replace(/\s+/g, " ").trim().slice(0, max);
const cleanText = (s, max) => stripCtl(s).replace(/\r\n?/g, "\n").trim().slice(0, max);
const err = (status, message) => Object.assign(new Error(message), { status });
const list = (x, max) => (Array.isArray(x) ? x.filter((o) => o && typeof o === "object" && !Array.isArray(o)).slice(0, max) : []);

/** แม่แบบของธุรกิจที่เปิดอยู่ (GET /api/businesses/pattern) */
export function exportPattern({ name = "" } = {}) {
  return {
    kind: PATTERN_KIND, version: PATTERN_VERSION,
    name: cleanLine(name, 80) || `รูปแบบงานของ ${ACTIVE.name}`, from: ACTIVE.name, exportedAt: new Date().toISOString(),
    knowledge: kb.knowledgeView().sections.map((s) => ({ title: s.title, hint: s.hint })),
    routines: routines.listRoutines().map((r) => ({ type: r.type, name: r.name, goal: r.goal, schedule: { ...r.schedule }, catchUpMin: r.catchUpMin })),
    triggers: triggers.apiView().triggers.map((t) => ({ type: t.type, name: t.name, agentId: t.agentId, goal: t.goal, folder: t.folder, maxPerHour: t.maxPerHour })),
    approvalRules: approvals.rulesView(),
    quick: interview.quickList().map((q) => ({ name: q.name, goal: q.goal })),
    team: [...state.agents.values()].map((a) => ({ id: a.id, name: a.name, nick: a.nick, model: a.model, effort: a.effort, toolsEnabled: a.toolsEnabled, duties: a.duties })),
  };
}

/** ตรวจรูปร่าง + ตัดความยาว (รายละเอียดเช่นรอบเวลา/ชื่อโฟลเดอร์/โมเดลตรวจอีกชั้นตอนนำเข้า) → แม่แบบที่สะอาด หรือโยน 400 */
export function validatePattern(raw) {
  if (!raw || typeof raw !== "object" || raw.kind !== PATTERN_KIND) throw err(400, `ไม่ใช่ไฟล์แม่แบบของ Grock (kind ต้องเป็น ${PATTERN_KIND})`);
  if (!(Number(raw.version) >= 1)) throw err(400, "แม่แบบไม่มีเลขรุ่น");
  if (Number(raw.version) > PATTERN_VERSION) throw err(400, `แม่แบบรุ่น ${raw.version} ใหม่กว่าที่ระบบนี้รองรับ (${PATTERN_VERSION})`);
  const rules = raw.approvalRules && typeof raw.approvalRules === "object" && !Array.isArray(raw.approvalRules) ? raw.approvalRules : {};
  return {
    kind: PATTERN_KIND, version: PATTERN_VERSION,
    name: cleanLine(raw.name, 80), from: cleanLine(raw.from, 80), exportedAt: cleanLine(raw.exportedAt, 40),
    knowledge: list(raw.knowledge, 40).map((s) => ({ title: cleanLine(s.title, 120), hint: cleanLine(s.hint, 200) })).filter((s) => s.title),
    routines: list(raw.routines, routines.MAX_ROUTINES).map((r) => ({
      type: r.type === "brief" ? "brief" : "job", name: cleanLine(r.name, routines.MAX_NAME), goal: cleanText(r.goal, routines.MAX_GOAL),
      schedule: r.schedule && typeof r.schedule === "object" && !Array.isArray(r.schedule) ? r.schedule : null,
      ...(Number.isFinite(Number(r.catchUpMin)) ? { catchUpMin: Number(r.catchUpMin) } : {}),
    })),
    triggers: list(raw.triggers, 50).map((t) => ({
      type: t.type === "webhook" ? "webhook" : "folder", name: cleanLine(t.name, 80), agentId: cleanLine(t.agentId, 40), goal: cleanText(t.goal, 1500),
      ...(t.type === "webhook" ? {} : { folder: cleanLine(t.folder, 41) }),
      ...(Number.isFinite(Number(t.maxPerHour)) ? { maxPerHour: Number(t.maxPerHour) } : {}),
    })),
    approvalRules: Object.fromEntries(Object.entries(rules).slice(0, 200).filter(([, v]) => v === "ask" || v === "allow").map(([k, v]) => [cleanLine(k, 80), v])),
    quick: list(raw.quick, interview.MAX_QUICK).map((q) => ({ name: cleanLine(q.name, 60), goal: cleanText(q.goal, 2000) })).filter((q) => q.goal),
    team: list(raw.team, 20).map((a) => {
      const o = { id: cleanLine(a.id, 40) };
      for (const k of ["name", "nick", "model", "effort"]) if (typeof a[k] === "string") o[k] = cleanLine(a[k], 120);
      if (typeof a.duties === "string") o.duties = cleanText(a.duties, 4000);
      if (typeof a.toolsEnabled === "boolean") o.toolsEnabled = a.toolsEnabled;
      return o;
    }).filter((a) => a.id),
  };
}

/** สรุปสั้นของแม่แบบ (หน้าเว็บแสดงก่อนสร้างธุรกิจ) */
export const summarize = (p) => ({ name: p.name, from: p.from, exportedAt: p.exportedAt, knowledge: p.knowledge.length, routines: p.routines.length, triggers: p.triggers.length, rules: Object.keys(p.approvalRules).length, quick: p.quick.length, team: p.team.length });

/**
 * ใช้แม่แบบกับธุรกิจที่เปิดอยู่ (index.js เรียกตอนเริ่มเมื่อมี pattern.pending.json) — รายการที่ไม่ผ่านตัวตรวจถูกข้ามและบอกเหตุผล
 * @returns {{ knowledge, routines, triggers, rules, team, errors: string[] }}
 */
export function applyPattern(raw) {
  const p = validatePattern(raw);
  const r = { knowledge: 0, routines: 0, triggers: 0, rules: 0, quick: 0, team: 0, errors: [] };
  const attempt = (what, fn) => { try { fn(); } catch (e) { r.errors.push(`${what}: ${e.message}`); } };
  attempt("ความรู้บริษัท", () => { r.knowledge = kb.applyOutline(p.knowledge); });
  for (const x of p.routines) attempt(`งานประจำ "${x.name || "ไม่มีชื่อ"}"`, () => { routines.createRoutine({ ...x, enabled: false }); r.routines++; });
  for (const x of p.triggers) attempt(`ทริกเกอร์ "${x.name || "ไม่มีชื่อ"}"`, () => { triggers.createTrigger({ ...x, enabled: false }); r.triggers++; });
  for (const [k, v] of Object.entries(p.approvalRules)) attempt(`กฎ ${k}`, () => { approvals.setRule(k, v); r.rules++; });
  const have = new Set(interview.quickList().map((q) => q.goal));
  for (const x of p.quick) attempt(`งานสั่งบ่อย "${x.name || "ไม่มีชื่อ"}"`, () => { if (have.has(x.goal)) return; interview.addQuick(x); have.add(x.goal); r.quick++; });
  for (const { id, ...fields } of p.team) attempt(`ทีม ${id}`, () => { configureAgent(id, fields); r.team++; });
  return r;
}
