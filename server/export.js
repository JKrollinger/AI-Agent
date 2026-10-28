// export.js — ส่งออกข้อมูล (docs/16-data.md): JSON ทั้งระบบที่ไม่มีความลับ + audit CSV จาก logs/events.jsonl เปิดใน Excel ได้
//   JSON: โจทย์ + งานย่อย (ตัด preview ของ patch) + งานค้าง + งานประจำ + สรุปตอนเช้า + กฎอนุมัติ + ระบบภายนอก (มุมมองที่ปิดบังคีย์แล้ว)
//         + ทีม + โปรเจกต์ + ยอดใช้ของโทเคน — ไม่มี data/secrets.json, ไม่มีโทเคน/รหัสผ่านจาก .env, webhookUrl ถูกตัด query string
//   CSV: UTF-8 มี BOM + CRLF (Excel ภาษาไทยเปิดได้ตรง ๆ) · ช่องที่ขึ้นต้นด้วย = + - @ ถูกนำหน้าด้วย ' (กันสูตรในสเปรดชีต)
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { DATA_DIR, listProjects } from "./projects.js";
import { EVENTS_FILE } from "./bus.js";
import { state } from "./state.js";
import { listItems as backlogItems } from "./backlog.js";
import { listRoutines, zonedParts } from "./routines.js";
import { BRIEFS_FILE } from "./brief.js";
import { rulesView } from "./approvals.js";
import { listIntegrations, publicView } from "./integrations.js";

export const EXPORT_FORMAT = "grock-export/1";
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const urlNoQuery = (u) => { if (!u) return u; try { const x = new URL(u); return `${x.origin}${x.pathname}`; } catch { return "(ไม่ถูกต้อง)"; } };

/** ข้อมูลทั้งระบบสำหรับดาวน์โหลด (ไม่มีความลับ) */
export function exportJson({ now = Date.now() } = {}) {
  const jobs = [...state.jobs.values()].map(({ plan, ...j }) => ({ ...j, webhookUrl: urlNoQuery(j.webhookUrl), webhook: j.webhook ? { ...j.webhook, url: urlNoQuery(j.webhook.url) } : null }));
  const tasks = [...state.tasks.values()].map((t) => ({ ...t, activeTool: null, patch: t.patch ? { ...t.patch, preview: undefined } : null, patches: (t.patches || []).map((p) => ({ ...p, preview: undefined })) }));
  return {
    format: EXPORT_FORMAT, exportedAt: new Date(now).toISOString(), mode: state.mode,
    counts: { jobs: jobs.length, tasks: tasks.length },
    jobs, tasks,
    agents: [...state.agents.values()].map((a) => ({ id: a.id, name: a.name, nick: a.nick, role: a.role, model: a.model, effort: a.effort, duties: a.duties, toolsEnabled: a.toolsEnabled, metrics: a.metrics })),
    projects: listProjects(),
    backlog: backlogItems(),
    routines: listRoutines(),
    briefs: readJson(BRIEFS_FILE(), { briefs: [] }).briefs || [],
    approvalRules: rulesView(),
    integrations: listIntegrations().map((c) => ({ ...publicView(c), url: c.url ? urlNoQuery(c.url) : c.url })), // env/headers/args ถูกปิดบังโดย publicView · ตัด query ของ URL (บางระบบใส่คีย์ไว้ตรงนั้น)
    tokenUsage: readJson(path.join(DATA_DIR, "token-usage.json"), {}),
    excluded: ["data/secrets.json (คีย์ลับ)", "ค่าใน .env (โทเคน/รหัสผ่าน/คีย์ API)", "query string ของ webhookUrl"],
  };
}

// ---------------------------------------------------------------------------
// audit CSV
// ---------------------------------------------------------------------------
const SKIP = new Set(["task.progress", "metrics.updated", "snapshot", "log.history", "agent.updated", "task.updated", "job.updated", "inbox.updated"]);
const pad2 = (n) => String(n).padStart(2, "0");
const timeText = (ts) => { const p = zonedParts(ts); const s = new Date(ts).getUTCSeconds(); return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.minute)}:${pad2(s)}`; };
/** ค่าในช่อง CSV: ตัดอักขระควบคุม, กันสูตร (= + - @ tab), ใส่เครื่องหมายคำพูดเสมอ */
export function csvCell(v) {
  let s = String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\r?\n/g, " ⏎ ");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export const AUDIT_COLUMNS = ["เวลา", "ประเภท", "ระดับ", "ข้อความ", "โจทย์", "งาน", "พนักงาน", "เครื่องมือ", "ผล"];
/** แถวของ event หนึ่งรายการ หรือ null (ข้าม) */
export function auditRow(ev) {
  if (!ev || typeof ev.type !== "string" || SKIP.has(ev.type)) return null;
  const d = ev.data || {};
  const job = d.job, task = d.task;
  let msg = "", level = d.level || "", tool = "", result = "";
  if (ev.type === "log") msg = d.message;
  else if (ev.type.startsWith("job.")) { msg = `${job?.goal || ""}${job?.error ? ` — ${job.error}` : ""}`; result = job?.status || ""; if (ev.type === "job.failed") level ||= "error"; }
  else if (ev.type.startsWith("task.")) { msg = task?.title || ""; result = task?.status || d.action || ""; if (ev.type === "task.failed") level ||= "error"; }
  else if (ev.type === "integration.call") { msg = `${d.id}: ${d.tool}${d.args ? ` ${d.args}` : ""}${d.error ? ` — ${d.error}` : ""}`; tool = `${d.id}__${d.tool}`; result = d.ok ? `ok ${d.ms ?? ""}ms` : "ผิดพลาด"; if (!d.ok) level ||= "warn"; }
  else if (ev.type === "approvals.rules") msg = `กฎอนุมัติ: ${Object.entries(d.rules || {}).map(([k, v]) => `${k}=${v}`).join(", ") || "(ไม่มี)"}`;
  else if (ev.type === "routines.updated") { msg = `งานประจำ ${d.routine?.name || ""}`; result = d.action || ""; }
  else if (ev.type === "brief.created") { msg = d.brief?.title || "สรุปตอนเช้า"; result = d.action || d.brief?.by || ""; }
  else if (ev.type === "backlog.updated") { msg = d.item?.title || ""; result = d.action || ""; }
  else { msg = JSON.stringify(d).slice(0, 300); }
  return [timeText(ev.ts), ev.type, level, msg, job?.id || d.jobId || task?.jobId || "", task?.id || d.taskId || "", task?.assignedTo || d.agentId || "", tool || d.tool || "", result];
}
/**
 * audit CSV ย้อนหลัง days วัน → { csv, rows, truncated }
 * @param {object} [opts] file (ค่าเริ่มต้น logs/events.jsonl), days, maxRows
 */
export async function auditCsv({ file = EVENTS_FILE, days = 30, now = Date.now(), maxRows = 50_000 } = {}) {
  const since = now - Math.max(1, Math.min(3650, Number(days) || 30)) * 86_400_000;
  const lines = [AUDIT_COLUMNS.map(csvCell).join(",")];
  let rows = 0, truncated = false;
  if (fs.existsSync(file)) {
    const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.trim()) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (!(ev.ts >= since) || ev.ts > now) continue;
      const row = auditRow(ev);
      if (!row) continue;
      if (rows >= maxRows) { truncated = true; break; }
      lines.push(row.map(csvCell).join(","));
      rows += 1;
    }
  }
  return { csv: `﻿${lines.join("\r\n")}\r\n`, rows, truncated };
}
