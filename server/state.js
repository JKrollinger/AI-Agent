// state.js — สถานะกลางของระบบ (in-memory) + snapshot สำหรับ dashboard
import { DEFAULT_TEAM, makeAgent, ALLOWED_MODELS, ALLOWED_EFFORTS } from "./agents.js";
import { loadTeamOverrides, applyTeamOverrides } from "./team-store.js";
import { listProjects } from "./projects.js";

let counter = 0;
export const uid = (prefix) => `${prefix}-${Date.now().toString(36)}-${(++counter).toString(36)}`;

export const state = {
  mode: "sim", // sim | live  (ตั้งใน index.js หลังตรวจ credentials)
  startedAt: Date.now(),
  online: { auth: "none", storage: null, stateDb: false }, // สรุปการตั้งค่าออนไลน์ให้แดชบอร์ด (ตั้งใน index.js): auth = token|basic|none, storage = ชื่อ bucket หรือ null
  settings: {
    speed: 1, // ตัวคูณความเร็วโหมดจำลอง
    autoAssign: true, // กัปตันมอบหมายงานอัตโนมัติ
  },
  agents: new Map(),
  tasks: new Map(),
  jobs: new Map(),
};

// สร้างทีมจากค่าเริ่มต้น + การตั้งค่าที่ผู้ใช้บันทึกไว้ (data/team.json: โมเดล ความลึก เครื่องมือ หน้าที่)
const teamOverrides = loadTeamOverrides();
for (const def of DEFAULT_TEAM) {
  const merged = applyTeamOverrides(def, teamOverrides);
  if (!ALLOWED_MODELS.includes(merged.model)) merged.model = def.model;
  if (merged.effort && !ALLOWED_EFFORTS.includes(merged.effort)) merged.effort = def.effort;
  state.agents.set(def.id, makeAgent(merged));
}

export const getAgent = (id) => state.agents.get(id);
export const getTask = (id) => state.tasks.get(id);
export const getJob = (id) => state.jobs.get(id);
export const workers = () => [...state.agents.values()].filter((a) => a.role !== "captain");
export const captain = () => state.agents.get("captain");

/**
 * สร้าง Task ใหม่
 * status: queued | assigned | running | review | done | failed | cancelled
 */
export function createTask({ jobId, seq, title, description, role, dependsOn = [], preferredAgentId = null, note = "สร้างงานโดยกัปตัน", due = null }) {
  const task = {
    id: uid("task"),
    jobId,
    seq,
    title,
    description,
    role,
    due, // กำหนดส่ง "YYYY-MM-DD" ที่ผู้ใช้ตั้งในการ์ดแผน (plan-review.js) หรือ null
    status: "queued",
    assignedTo: null,
    pinnedAgentId: null, // บังคับให้คนนี้ทำ (จากการส่งต่อด้วยมือ)
    preferredAgentId, // คนที่กัปตันเลือกตามหน้าที่ตอนวางแผน (รอคนนี้ถ้ากำลังยุ่ง, ข้ามถ้าหยุดพัก)
    dependsOn,
    attempts: 0,
    progress: 0,
    phase: "",
    output: "",
    review: null, // { approved, score, feedback, reviewerId }
    feedback: "", // feedback จาก QA ที่ต้องนำไปแก้ในรอบถัดไป
    createdAt: Date.now(),
    assignedAt: null,
    startedAt: null,
    finishedAt: null,
    durationMs: 0,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
    toolCalls: 0, // จำนวนครั้งที่ใช้เครื่องมือ (server tools) รวมทุกรอบ
    activeTool: null, // เครื่องมือที่กำลังใช้อยู่ตอนนี้ เช่น web_search (null = ไม่ได้ใช้)
    patch: null, // patch ล่าสุดของงานแก้ไฟล์จริง { rel, status: pending|applied|rejected|superseded|error, files, rejected, preview, ... } (apply.js)
    patches: [], // ประวัติ patch ทุกรอบของงานนี้ (audit)
    deliverables: [], // ไฟล์ผลงานที่เครื่องมือสร้างในงานนี้ (เช่น ภาพจาก generate_image) [{ path, kind, mime, bytes, width, height, prompt, provider, costUsd, url, ... }] (deliverables.js)
    history: [{ t: Date.now(), type: "created", note }],
  };
  state.tasks.set(task.id, task);
  return task;
}

export function createJob(goal, { project = null, files = [], source = "local", sourceKind = "local", requestedBy = "", webhookUrl = null, plan = null, routine = null, attachments = [], reviewPlan = false, watch = null, voice = false } = {}) {
  const job = {
    id: uid("job"),
    goal,
    project, // id ของโปรเจกต์ (Project Pack) ที่งานนี้ทำให้ หรือ null
    routing: null, // กัปตันคัดแยกโปรเจกต์ให้เมื่อไม่ได้เลือก (routing.js) { status: pending|asking|done, project, confidence, reason, by: model|rules|user|timeout, at } หรือ null
    files, // ไฟล์ในโปรเจกต์ที่ผู้สั่งงานแนบมาให้ทีมอ่าน (path สัมพัทธ์)
    outputDir: null, // โฟลเดอร์ผลงานในโปรเจกต์ (เมื่อมี project)
    source, // ใครสั่ง: "local" (เครื่องนี้/หน้าเว็บ), ชื่อโทเคน (เช่น "hermes"), "web:<user>" (Basic Auth)
    sourceKind, // local | token | basic — token = นับเข้างบรายวันของโทเคนนั้น
    requestedBy, // ข้อความอิสระจากผู้เรียก เช่น "telegram:@somchai" (แสดงบนการ์ดงาน/ผลงาน)
    webhookUrl, // ปลายทางแจ้งผลเฉพาะโจทย์นี้ (ตรวจ host แล้ว) หรือ null = ใช้ JOB_WEBHOOK_URL
    routine, // งานประจำที่สั่งโจทย์นี้ตามเวลา { id, name } (routines.js) หรือ null
    attachments, // ไฟล์แนบจากผู้สั่งงาน [{ id, name, mime, kind, bytes }] (uploads.js) — คนทำงานทุกคนได้เห็นเนื้อไฟล์
    webhook: null, // ผลการส่ง webhook { url, status: sending|sent|failed, httpStatus, attempts, error, at }
    storage: null, // ผลการเก็บผลงานขึ้นคลาวด์ (storage.js) { status: uploading|uploaded|failed, uploaded, url, resultUrl, files, bytes, error, at }
    git: null, // ผลการส่งผลงานเป็น branch grock/<jobId> (gitpush.js) { status: pending|pushing|pushed|failed|rejected|skipped, branch, remote, commit, url, error, at }
    deliverables: [], // ไฟล์ผลงานจากทุกงานย่อยของโจทย์ (ภาพ ฯลฯ) — สำเนาจาก task.deliverables เรียงตามเวลา ใช้แสดงในแท็บผลงาน/result.md/job.json (คนละอย่างกับ files = ไฟล์ที่แนบมาให้ทีมอ่าน)
    plan, // แผนจากภายนอกที่ตรวจแล้ว (ใช้ตอนวางแผนแล้วล้างทิ้ง)
    planSource: plan ? "external" : "captain", // ใครวางแผน: กัปตัน หรือผู้ส่งโจทย์
    reviewPlan, // true = กัปตันวางแผนแล้วหยุดรอผู้ใช้ตรวจการ์ดแผนก่อนเริ่ม (plan-review.js)
    voice, // true = สั่งด้วยเสียง (stt.js) — แดชบอร์ดที่สั่งอ่านผลออกเสียงเมื่อเสร็จ
    watch, // โหมดเฝ้าดูจากทริกเกอร์ { triggerId, name, via } (triggers.js) — อ่าน/ตรวจได้ เครื่องมือที่มีผลข้างเคียงต้องขออนุญาตทุกครั้ง หรือ null
    draftPlan: null, // ร่างแผนที่รอตรวจ { tasks: [{ title, description, role, assignee, dependsOn, due, repeat }], at, external } — ล้างเมื่ออนุมัติ/ยกเลิก
    planReview: null, // ผลการตรวจแผน { at, by, edited, tasks, routines } หรือ { at, by, cancelled: true }
    error: null, // สาเหตุที่ล้มเหลว (ส่งต่อใน webhook/ผลลัพธ์)
    status: "planning", // planning | plan_review | running | synthesizing | done | failed
    createdAt: Date.now(),
    finishedAt: null,
    taskIds: [],
    result: "",
    costUsd: 0,
    planCostUsd: 0,
    durationMs: 0,
  };
  state.jobs.set(job.id, job);
  return job;
}

/** ตัวชี้วัดที่คำนวณสด ๆ จาก metrics ดิบ */
export function agentView(agent) {
  const m = agent.metrics;
  const uptime = Math.max(1, Date.now() - agent.createdAt);
  const busyNow =
    agent.status === "working" && agent.currentTaskId
      ? Math.max(0, Date.now() - (getTask(agent.currentTaskId)?.startedAt || Date.now()))
      : 0;
  const avgQuality = m.qualityScores.length
    ? Math.round(m.qualityScores.reduce((a, b) => a + b, 0) / m.qualityScores.length)
    : null;
  return {
    ...agent,
    currentTaskTitle:
      agent.currentLabel ||
      (agent.currentTaskId ? getTask(agent.currentTaskId)?.title || "" : ""),
    computed: {
      utilization: Math.min(1, (m.busyMs + busyNow) / uptime),
      avgDurationMs: m.tasksDone ? Math.round(m.totalDurationMs / m.tasksDone) : 0,
      successRate: m.tasksDone + m.tasksFailed ? m.tasksDone / (m.tasksDone + m.tasksFailed) : null,
      avgQuality,
    },
  };
}

export function snapshot() {
  const tasks = [...state.tasks.values()];
  const jobs = [...state.jobs.values()];
  const agents = [...state.agents.values()].map(agentView);
  const totals = {
    queued: tasks.filter((t) => t.status === "queued" || t.status === "assigned").length,
    running: tasks.filter((t) => t.status === "running").length,
    done: tasks.filter((t) => t.status === "done").length,
    failed: tasks.filter((t) => t.status === "failed").length,
    costUsd: agents.reduce((s, a) => s + a.metrics.costUsd, 0),
    toolCalls: agents.reduce((s, a) => s + (a.metrics.toolCalls || 0), 0),
    pendingPatches: tasks.filter((t) => t.patch?.status === "pending").length, // งานแก้ไฟล์จริงที่รอผู้ควบคุมอนุมัติ
    pendingPushes: jobs.filter((j) => j.git?.status === "pending").length, // โจทย์ที่รออนุมัติ push branch ขึ้น remote
    workersBusy: agents.filter((a) => a.role !== "captain" && a.status === "working").length,
    workersTotal: agents.filter((a) => a.role !== "captain").length,
    jobsDone: jobs.filter((j) => j.status === "done").length,
  };
  return {
    mode: state.mode,
    startedAt: state.startedAt,
    online: state.online,
    settings: state.settings,
    allowedModels: ALLOWED_MODELS,
    projects: listProjects(),
    agents,
    tasks,
    jobs,
    totals,
    now: Date.now(),
  };
}
