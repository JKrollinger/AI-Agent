// brief.js — สรุปตอนเช้าสำหรับผู้บริหาร (docs/15-routines.md §4): ตัวเลขจากระบบจริงล้วน — ไม่เรียกโมเดล ไม่มีอะไรให้โมเดลเดา
//   ไม่เกิน 12 บรรทัด: เมื่อวาน (โจทย์เสร็จ/ล้ม + ต้นทุน) · เรื่องที่รอคุณ (ขออนุญาต/คำถาม/patch/push/งานค้างรอตรวจ) · ทีมตอนนี้
//   · งานค้าง (+ รายการสำคัญ) · งานประจำวันนี้ · โจทย์ที่ล้ม · สิ่งที่แนะนำ (กฎตายตัวจากตัวเลขข้างบน)
//   เก็บ 30 ฉบับล่าสุดใน data/briefs.json · event brief.created → แดชบอร์ด · notify = ส่งไป JOB_WEBHOOK_URL (Telegram ผ่าน Hermes)
//   payload "brief.daily" ใช้ช่อง goal/summary/resultPath แบบเดียวกับ job.completed จึงแสดงด้วย route grock เดิมของ Hermes ได้
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./projects.js";
import { bus } from "./bus.js";
import { state } from "./state.js";
import { listRequests } from "./approvals.js";
import { listItems as backlogItems } from "./backlog.js";
import { listRoutines, parseCron, nextRun, startOfZonedDay, zonedParts, ROUTINES_TZ } from "./routines.js";
import { deliver, JOB_WEBHOOK_URL, WEBHOOK_SECRET } from "./webhook.js";

export const BRIEFS_FILE = () => path.join(DATA_DIR, "briefs.json");
export const MAX_LINES = 12;
const KEEP = 30;
const DAY_MS = 86_400_000;
const WEEKDAY_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const MONTH_TH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const shorten = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const usd = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const hhmm = (ts) => { const p = zonedParts(ts); return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`; };
const ACTIVE_JOB = new Set(["planning", "plan_review", "running", "synthesizing"]);

/**
 * ตัวเลขทั้งหมดของสรุป (แยกจากการจัดข้อความ เพื่อเทสต์/ใช้ซ้ำ)
 * @param {number} now เวลาอ้างอิง — "เมื่อวาน" = 00:00–24:00 ของวันก่อนหน้าตามโซน ROUTINES_TZ
 */
export function collectBriefData(now = Date.now()) {
  const today = startOfZonedDay(now);
  const yStart = today - DAY_MS;
  const jobs = [...state.jobs.values()];
  const yJobs = jobs.filter((j) => j.finishedAt && j.finishedAt >= yStart && j.finishedAt < today);
  const done = yJobs.filter((j) => j.status === "done");
  const failed = yJobs.filter((j) => j.status === "failed");
  const tasks = [...state.tasks.values()];
  const reqs = listRequests();
  const items = backlogItems();
  const workers = [...state.agents.values()].filter((a) => a.role !== "captain");
  const nextToday = [];
  for (const r of listRoutines()) {
    if (!r.enabled) continue;
    let t = null;
    try { t = nextRun(parseCron(r.cron), now); } catch { t = null; }
    if (t && t < today + DAY_MS) nextToday.push({ name: r.name, at: t });
  }
  nextToday.sort((a, b) => a.at - b.at);
  return {
    day: { today, yesterday: yStart },
    yesterday: { done: done.length, failed: failed.length, costUsd: yJobs.reduce((s, j) => s + (Number(j.costUsd) || 0), 0), failedJobs: failed.slice(-2).map((j) => ({ id: j.id, goal: j.goal, error: j.error || "" })) },
    waiting: {
      approvals: reqs.filter((r) => r.kind === "approval").length,
      questions: reqs.filter((r) => r.kind === "question").length,
      patches: tasks.filter((t) => t.patch?.status === "pending").length,
      pushes: jobs.filter((j) => j.git?.status === "pending").length,
      reviews: items.filter((it) => it.status === "review").length,
      plans: jobs.filter((j) => j.status === "plan_review").length, // การ์ดแผนที่รอตรวจ (plan-review.js)
    },
    team: { busy: workers.filter((a) => a.status === "working").length, total: workers.length, queued: tasks.filter((t) => t.status === "queued" || t.status === "assigned").length, activeJobs: jobs.filter((j) => ACTIVE_JOB.has(j.status)).length },
    backlog: { open: items.filter((it) => it.status === "open").length, high: items.filter((it) => it.status === "open" && it.priority === "high").map((it) => ({ id: it.id, title: it.title })), doing: items.filter((it) => it.status === "doing").length },
    routines: { today: nextToday },
    mode: state.mode,
  };
}

/** จัดข้อความ ≤ MAX_LINES บรรทัด (หัวเรื่องแยกต่างหาก) */
export function formatBrief(d, now = Date.now()) {
  const p = zonedParts(now);
  const title = `☀️ สรุปเช้าวัน${WEEKDAY_TH[p.dow]} ${p.day} ${MONTH_TH[p.month - 1]}`;
  const w = d.waiting;
  const waitingTotal = w.approvals + w.questions + w.patches + w.pushes + w.reviews + (w.plans || 0);
  const lines = [];
  lines.push(`เมื่อวาน: โจทย์เสร็จ ${d.yesterday.done} · ล้ม ${d.yesterday.failed} · ใช้ไป ${usd(d.yesterday.costUsd)}`);
  if (waitingTotal) {
    const parts = [[w.approvals, "ขออนุญาต"], [w.questions, "คำถาม"], [w.plans || 0, "แผนรอตรวจ"], [w.patches, "patch"], [w.pushes, "push"], [w.reviews, "งานค้างรอตรวจ"]].filter(([n]) => n).map(([n, l]) => `${l} ${n}`);
    lines.push(`รอคุณตัดสินใจ ${waitingTotal} เรื่อง: ${parts.join(" · ")}`);
  } else lines.push("รอคุณตัดสินใจ: ไม่มี ✅");
  lines.push(`ทีมตอนนี้: ทำงาน ${d.team.busy}/${d.team.total} คน · คิว ${d.team.queued} งาน · โจทย์กำลังทำ ${d.team.activeJobs}`);
  lines.push(`งานค้าง: ค้าง ${d.backlog.open}${d.backlog.high.length ? ` (สำคัญ ${d.backlog.high.length})` : ""} · กำลังทำ ${d.backlog.doing}`);
  for (const it of d.backlog.high.slice(0, 2)) lines.push(`• สำคัญ: ${shorten(it.title.replace(/\*\*|`/g, ""), 70)}`);
  if (d.routines.today.length) lines.push(`งานประจำวันนี้ ${d.routines.today.length} รายการ · ถัดไป ${hhmm(d.routines.today[0].at)} ${shorten(d.routines.today[0].name, 40)}`);
  for (const j of d.yesterday.failedJobs) lines.push(`❌ ${shorten(j.goal, 50)}${j.error ? ` — ${shorten(j.error, 60)}` : ""}`);
  const recs = [];
  if (waitingTotal) recs.push("👉 ตอบเรื่องที่รอคุณก่อน (แดชบอร์ด → รอคุณ)");
  if (d.yesterday.failed) recs.push("👉 ดูสาเหตุโจทย์ที่ล้ม แล้วสั่งใหม่หรือปรับงบ");
  if (d.backlog.high.length) recs.push(`👉 ส่งงานค้างสำคัญ “${shorten(d.backlog.high[0].title.replace(/\*\*|`/g, ""), 40)}” ให้ทีม`);
  if (d.mode !== "live") recs.push("ℹ️ ระบบอยู่โหมดจำลอง (SIM) — งานยังไม่เรียกโมเดลจริง");
  if (!recs.length) recs.push("👉 ไม่มีเรื่องเร่งด่วน — สั่งโจทย์ใหม่หรือหยิบงานค้างให้ทีมได้เลย");
  const kept = recs.slice(0, 3);
  while (lines.length + kept.length > MAX_LINES && lines.length > 4) lines.pop(); // ล้นเมื่อไร ตัดรายละเอียดท้าย (โจทย์ที่ล้ม/งานประจำ/รายการสำคัญ) ก่อนคำแนะนำ — 4 บรรทัดตัวเลขหลักอยู่เสมอ
  return { title, lines: [...lines, ...kept].slice(0, MAX_LINES) };
}

// ---------------------------------------------------------------------------
// เก็บประวัติ data/briefs.json
// ---------------------------------------------------------------------------
function loadAll() {
  try { const j = JSON.parse(fs.readFileSync(BRIEFS_FILE(), "utf8")); return Array.isArray(j?.briefs) ? j.briefs : []; } catch { return []; }
}
function saveAll(list) {
  const file = BRIEFS_FILE();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ briefs: list.slice(-KEEP) }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}
export const latestBrief = () => loadAll().at(-1) || null;
export const briefHistory = (n = 10) => loadAll().slice(-n).reverse().map(({ id, at, title, by }) => ({ id, at, title, by }));

let counter = 0;
/**
 * สร้างสรุป → บันทึก + event brief.created (+ ส่ง webhook เมื่อ notify)
 * @param {object} [opts] by = ใครสั่ง (routine:<id> | manual) · notify = ส่ง JOB_WEBHOOK_URL ด้วยไหม
 */
export function createBrief({ by = "manual", notify = false, now = Date.now(), url = JOB_WEBHOOK_URL, secret = WEBHOOK_SECRET, dashboardUrl = String(process.env.DASHBOARD_URL || "").replace(/\/+$/, ""), deliverImpl = deliver } = {}) {
  const data = collectBriefData(now);
  const { title, lines } = formatBrief(data, now);
  const brief = { id: `brief-${now.toString(36)}-${(++counter).toString(36)}`, at: now, tz: ROUTINES_TZ, title, lines, by, data: { yesterday: { ...data.yesterday, failedJobs: data.yesterday.failedJobs.map((j) => j.id) }, waiting: data.waiting, team: data.team, backlog: { open: data.backlog.open, high: data.backlog.high.length, doing: data.backlog.doing }, routinesToday: data.routines.today.length }, notified: null };
  const sendIt = notify && url && process.env.BRIEF_NOTIFY !== "0";
  if (sendIt) brief.notified = { status: "sending", at: now };
  const list = loadAll();
  list.push(brief);
  try { saveAll(list); } catch (e) { console.warn(`[brief] บันทึกไม่สำเร็จ: ${e.message}`); }
  bus.publish("brief.created", { brief });
  bus.log(`☀️ สรุปตอนเช้าพร้อมแล้ว (${by === "manual" ? "สั่งเอง" : "งานประจำ"})${sendIt ? " — กำลังส่ง Telegram" : ""}`);
  if (sendIt) {
    const payload = { event: "brief.daily", jobId: brief.id, status: "done", goal: title, summary: lines.join("\n"), resultPath: dashboardUrl ? `${dashboardUrl}/routines#brief` : "เปิดแดชบอร์ด → งานประจำ → สรุปตอนเช้า", costUsd: 0, durationSec: 0, requestedBy: "", brief: { id: brief.id, at: brief.at, title, lines } };
    void deliverImpl(url, payload, { secret, attempts: 2 }).then((r) => {
      brief.notified = { status: r.ok ? "sent" : "failed", at: Date.now(), error: r.ok ? "" : r.error || "" };
      const all = loadAll();
      const i = all.findIndex((b) => b.id === brief.id);
      if (i >= 0) { all[i].notified = brief.notified; try { saveAll(all); } catch {} }
      bus.publish("brief.created", { brief, action: "notified" });
      if (!r.ok) bus.log(`⚠️ ส่งสรุปตอนเช้าไป Telegram ไม่สำเร็จ: ${r.error}`, { level: "warn" });
    }).catch(() => {});
  }
  return brief;
}
