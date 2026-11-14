// app.js — Dashboard client: รับเหตุการณ์ผ่าน SSE → อัปเดตสถานะ → วาดแผงควบคุม (โทนสว่างแบบ Tabler, DESIGN.md)
// สัญญากับเซิร์ฟเวอร์ไม่เปลี่ยน: api() เรียก REST เดิม, handle() รับ event เดิม, office3d คุยด้วย postMessage เดิม
import { esc, mdToHtml } from "./markdown.js"; // render markdown ของผลงาน (รูปภายนอกไม่โหลดเอง)
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const fmtMs = (ms) => {
  if (!ms || ms < 1000) return `${Math.round(ms || 0)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} วิ`;
  return `${Math.floor(ms / 60_000)} นาที ${Math.round((ms % 60_000) / 1000)} วิ`;
};
// ต้นทุนแสดง 2 ตำแหน่ง (ค่าเต็ม 4 ตำแหน่งอยู่ใน title) — น้อยกว่า 1 เซนต์แต่ไม่ใช่ศูนย์ → "<$0.01"
const fmtUsd = (v) => { const n = Number(v) || 0; return n > 0 && n < 0.005 ? "<$0.01" : `$${n.toFixed(2)}`; };
const fmtUsdFull = (v) => `$${(Number(v) || 0).toFixed(4)}`;
const usd = (v) => `<span class="num" title="${fmtUsdFull(v)}">${fmtUsd(v)}</span>`;
const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n || 0)));
const fmtTime = (ts) => new Date(ts).toLocaleTimeString("th-TH", { hour12: false });
const pct = (v) => `${Math.round((v || 0) * 100)}%`;
const pctN = (v) => Math.round((v || 0) * 100);
const icon = (name, cls = "") => `<svg class="i${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)").matches;

const STATUS_TH = {
  queued: "รอคิว", assigned: "มอบหมายแล้ว", running: "กำลังทำ", done: "เสร็จ", failed: "ล้มเหลว", cancelled: "ยกเลิก",
  planning: "วางแผน", plan_review: "รอตรวจแผน", synthesizing: "รวบรวมผล", idle: "ว่าง", working: "กำลังทำงาน", paused: "หยุดชั่วคราว",
};
const ROLE_FALLBACK = { label: "ทีม", color: "#8b97ad", emoji: "👤" };
// ไอคอน/ป้ายของเครื่องมือ (server tools ของ Claude + client tool generate_image) — key ตรงกับ name ใน block server_tool_use
const TOOL_UI = {
  web_search: { icon: "search", label: "ค้นเว็บ" },
  web_fetch: { icon: "world", label: "อ่านเว็บ" },
  code_execution: { icon: "terminal", label: "รันโค้ด" },
  bash_code_execution: { icon: "terminal", label: "รันโค้ด" },
  text_editor_code_execution: { icon: "file-text", label: "แก้ไฟล์" },
  claude_code: { icon: "tool", label: "Claude Code" },
  generate_image: { icon: "photo", label: "สร้างภาพ" },
};
// เครื่องมือภายนอกผ่าน MCP (docs/12): allowlist "mcp:<id>" และชื่อเครื่องมือจริง "<id>__<tool>" → ไอคอนปลั๊ก + ชื่อย่อ
const toolUi = (name) => {
  if (!name) return null;
  if (TOOL_UI[name]) return TOOL_UI[name];
  if (name.startsWith("mcp:")) return { icon: "plug", label: name.slice(4) };
  if (name.includes("__")) return { icon: "plug", label: name.split("__").slice(1).join("__") };
  return { icon: "tool", label: name };
};
const toolChip = (name) => { const t = toolUi(name); return t ? `${icon(t.icon)} ${esc(t.label)}` : ""; };
const toolIcons = (names) => (names || []).map((n) => `<span title="${esc(toolUi(n).label)}">${icon(toolUi(n).icon)}</span>`).join("");

// ไฟล์ผลงานที่เครื่องมือสร้าง (ภาพจาก generate_image): thumbnail + เปิด/ดาวน์โหลดผ่าน GET /api/jobs/:id/files/<path>
const fmtKb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round((n || 0) / 1024)} KB`);
function fileThumbs(files, { size = 120 } = {}) {
  const list = (files || []).filter((f) => f && f.url);
  if (!list.length) return "";
  return `<div class="files">${list.map((f) => {
    const img = f.kind === "image" || /^image\//.test(f.mime || "");
    const name = f.name || f.path;
    // ใต้ภาพเหลือชื่อไฟล์กับขนาด — พรอมป์ต์ ผู้ให้บริการ และต้นทุนอยู่ใน tooltip ของภาพ (ภาพจำลองยังบอกว่า sim ให้เห็น) ปุ่มดาวน์โหลดเป็นไอคอนที่มุมภาพ
    const title = [f.path, f.prompt, f.placeholder ? "ภาพจำลอง (sim)" : f.provider, f.costUsd ? fmtUsd(f.costUsd) : ""].filter(Boolean).join(" — ");
    return `<figure class="thumb" style="--thumb:${size}px">
      <a href="${esc(f.url)}" target="_blank" rel="noopener" title="${esc(title)}">${img ? `<img src="${esc(f.url)}" alt="${esc(name)}" loading="lazy" width="${size}" height="${size}">` : `<div class="thumb-doc">${icon("file-text", "lg")}</div>`}</a>
      <a class="dl" href="${esc(f.url)}?download=1" title="ดาวน์โหลด ${esc(name)}" aria-label="ดาวน์โหลด ${esc(name)}" download>${icon("download", "sm")}</a>
      <figcaption><span class="fn" title="${esc(f.path)}">${esc(name)}</span><span class="r-sub">${f.width && f.height ? `${f.width}×${f.height} · ` : ""}${fmtKb(f.bytes)}${f.placeholder ? " · sim" : ""}</span></figcaption>
    </figure>`;
  }).join("")}</div>`;
}

// patch ของงาน "แก้ไฟล์จริง" (Developer ผ่าน Claude Code headless) — รอผู้ควบคุมกด apply/ปฏิเสธ
const PATCH_TH = { pending: "รออนุมัติ", applied: "apply แล้ว", rejected: "ปฏิเสธแล้ว", superseded: "ตกไป (ทำรอบใหม่)", error: "ผิดพลาด" };
const KIND_TH = { added: "เพิ่ม", modified: "แก้", deleted: "ลบ" };
const patchChip = (t) => (t.patch ? `<span class="chip patch ${esc(t.patch.status)}">${icon("code")} ${esc(PATCH_TH[t.patch.status] || t.patch.status)}</span>` : "");
const pendingPatches = () => [...S.tasks.values()].filter((t) => t.patch?.status === "pending").length;
function patchControls(t) {
  if (!t.patch || t.patch.status !== "pending") return "";
  return `<div class="controls patch-controls" data-patch="${t.id}">
    <input type="text" class="note" placeholder="หมายเหตุ/เหตุผล (ไม่บังคับ)" aria-label="หมายเหตุสำหรับ patch" />
    <button type="button" class="btn small ok" data-apply="${t.id}">${icon("check")} นำ patch เข้าโปรเจกต์</button>
    <button type="button" class="btn small danger" data-rejectpatch="${t.id}">${icon("x")} ปฏิเสธ</button>
  </div>`;
}
function diffHtml(text) {
  return String(text || "").split("\n").map((l) => {
    const c = l.startsWith("+++") || l.startsWith("---") || l.startsWith("diff ") ? "hd" : l.startsWith("@@") ? "hk" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : "";
    return c ? `<span class="${c}">${esc(l)}</span>` : esc(l);
  }).join("\n");
}
function patchSection(t) {
  const p = t.patch;
  if (!p) return "";
  const files = (p.files || []).map((f) => `<div class="pf"><span class="k ${esc(f.kind)}">${esc(KIND_TH[f.kind] || f.kind)}</span><span class="p" title="${esc(f.path)}">${esc(f.path)}</span><span class="n">+${f.add} −${f.del}</span></div>`).join("");
  const rejected = (p.rejected || []).length ? `<div class="r-line2" style="margin-top:6px;color:var(--warn-text)">ตัดออกเพราะนอกสิทธิ์: ${p.rejected.map((r) => `${esc(r.path)} (${esc(r.reason)})`).join(", ")}</div>` : "";
  const decided = p.status !== "pending" ? `<div class="r-line2" style="margin-top:6px">${esc(PATCH_TH[p.status] || p.status)}${p.decidedAt ? ` · ${fmtTime(p.decidedAt)}` : ""}${p.note ? ` — ${esc(p.note)}` : ""}</div>` : `<div class="r-line2" style="margin-top:6px">ไฟล์ในโปรเจกต์ยังไม่ถูกแตะ — ตรวจ diff แล้วกด Apply (ระบบรัน git apply --check ก่อนเขียนจริง) หรือปฏิเสธ</div>`;
  const err = p.lastError ? `<div class="r-line2" style="color:var(--bad-text);margin-top:6px">${icon("alert", "sm")} ${esc(p.lastError)}</div>` : "";
  return `<div class="section"><h3>${icon("code")} Patch (แก้ไฟล์จริง) ${patchChip(t)}</h3>
    <div class="patch-box">
      <div class="r-line2">${esc(p.rel)} · ${(p.files || []).length} ไฟล์ · +${p.stats?.add ?? 0} −${p.stats?.del ?? 0} · ${p.mode === "sim" ? "จำลอง (sim)" : "Claude Code"}${p.cli?.costUsd != null ? ` · ${fmtUsd(p.cli.costUsd)}` : ""} <button type="button" class="btn small ghost" data-copytext="${esc(p.path)}">${icon("copy", "sm")} คัดลอกพาธ</button></div>
      <div class="patch-files">${files}</div>${rejected}${decided}${err}
      ${patchControls(t)}
      <pre class="stream diff">${diffHtml(p.preview)}</pre>
    </div></div>`;
}

// ---------------------------------------------------------------------------
// สถานะฝั่ง client
// ---------------------------------------------------------------------------
const S = {
  mode: "sim",
  sceneSel: null, // พนักงานที่ถูกเลือกอยู่ในฉาก 3 มิติ (กันคำสั่ง select ส่งวนไปมาระหว่างหน้าแม่กับ iframe)
  screen: null, // agentId ที่เปิด "หน้าจอการทำงานจริง" อยู่
  toolLog: new Map(), // taskId -> [{t, tool, input, result, ok, file}] จาก task.progress.toolStep
  settings: { speed: 1 },
  agents: new Map(),
  tasks: new Map(),
  jobs: new Map(),
  totals: {},
  logs: [],
  logFilter: "",
  live: new Map(), // agentId -> ข้อความสดล่าสุด
  selected: null, // { type: "agent" | "task", id }
  tab: "tasks",
  collapsed: new Set(),
  userToggled: new Set(), // โจทย์ที่ผู้ใช้ยุบ/ขยายเอง — ไม่ยุบอัตโนมัติทับ
  fcOpen: new Set(), // jobId ที่กางผลตรวจข้อเท็จจริงไว้ (คงไว้ข้ามการวาดใหม่)
  autoCollapsed: new Set(), // โจทย์ที่เสร็จแล้วถูกยุบอัตโนมัติไปแล้วครั้งหนึ่ง
  taskFilter: "all", // all | active | waiting | done
  expandedResults: new Set(),
  resMore: new Set(), // jobId ที่กดปุ่ม "เพิ่มเติม" ในแท็บผลงานไว้ (คงไว้ข้ามการวาดใหม่)
  spark: [], // ตัวอย่างต้นทุนวันนี้ย้อนหลัง [{t, v}] 1 จุดต่อนาที (เก็บใน localStorage)
  returnFocus: null, // ปุ่มที่เปิด drawer — คืนโฟกัสให้เมื่อปิด
  requests: new Map(), // เรื่องที่รอคน (server/approvals.js): ขออนุญาตใช้เครื่องมือ / AI ถามกลางงาน — id -> request
  reqDraft: new Map(), // คำตอบที่พิมพ์ค้างไว้ (ตารางงานวาดใหม่บ่อย — ไม่ให้ข้อความหาย)
};
const dirty = new Set();
// รวมการวาด DOM ที่ค้างไว้ไปทำครั้งเดียว: rAF เมื่อหน้ามองเห็น, setTimeout สำรองเมื่อแท็บอยู่เบื้องหลัง (rAF หยุด)
let flushScheduled = false;
function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  let timer = 0;
  const run = () => { if (!flushScheduled) return; flushScheduled = false; clearTimeout(timer); if (dirty.size) flush(); };
  timer = setTimeout(run, 60);
  requestAnimationFrame(run);
}
const mark = (...kinds) => { kinds.forEach((k) => dirty.add(k)); scheduleFlush(); };
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage เต็ม/ถูกปิด */ } },
};

const roleInfo = (role) => {
  for (const a of S.agents.values()) if (a.role === role) return { label: a.roleLabel, color: a.color, emoji: a.emoji };
  return ROLE_FALLBACK;
};
const agentName = (id) => S.agents.get(id)?.name || (id === "captain" ? "กัปตัน" : "—");
const sortedAgents = () => [...S.agents.values()].sort((a, b) => (a.role === "captain" ? -1 : b.role === "captain" ? 1 : a.id.localeCompare(b.id)));

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
async function api(path, body) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || (res.status === 401 ? "เซสชันหมดอายุ — เข้าสู่ระบบใหม่" : res.status >= 500 ? `เซิร์ฟเวอร์ตอบผิดพลาด (HTTP ${res.status}) — ลองใหม่อีกครั้ง` : `คำขอไม่สำเร็จ (HTTP ${res.status})`));
  return data;
}
const act = (p, fn) => p.then(fn).catch((e) => toast(e.message, "bad"));

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------
function connect() {
  const es = new EventSource("/api/events");
  es.onopen = () => setConn(true);
  es.onerror = () => { // เซสชันหมดอายุ/ยังไม่ล็อกอิน (โหมด token) → /api/state ตอบ 401 พร้อม login → พาไปหน้า login แทนการต่อใหม่ไม่รู้จบ
    setConn(false);
    fetch("/api/state", { cache: "no-store" }).then((r) => { if (r.status === 401) return r.json().then((b) => { if (b.login) location.href = `${b.login}?next=${encodeURIComponent(location.pathname)}`; }); }).catch(() => {});
  };
  es.onmessage = (e) => handle(JSON.parse(e.data));
}
let announceTimer = 0, announceQueue = "";
function announce(msg) { // live region สำหรับ screen reader: รวมข้อความที่มาถี่ ๆ แล้วประกาศทุก 2 วิ
  if (!msg) return;
  announceQueue = msg;
  if (announceTimer) return;
  announceTimer = setTimeout(() => { announceTimer = 0; const el = $("#liveStatus"); if (el) { el.textContent = ""; el.textContent = announceQueue; } }, 2000);
}
function setConn(on) {
  const b = $("#connBadge");
  b.textContent = on ? "เชื่อมต่อแล้ว" : "หลุดการเชื่อมต่อ — กำลังต่อใหม่…";
  b.className = `pill conn ${on ? "on" : "off"}`;
}
/** ป้ายจำนวนที่ค้างบนปุ่ม "งานค้าง" (docs/13): ว่าง = ไม่มี */
function setBacklogCount(n) { const el = $("#backlogCount"); if (el) el.textContent = Number(n) > 0 ? String(n) : ""; }

function upsertTask(t) { S.tasks.set(t.id, t); }
function upsertJob(j) { S.jobs.set(j.id, j); }
/** พนักงานคนล่าสุดที่เกี่ยวกับงานนี้ (ใช้เมื่อ assignedTo ถูกล้างแล้ว) */
const lastAgentOf = (t) => t.assignedTo || [...(t.history || [])].reverse().find((h) => h.agentId)?.agentId || null;

function handle(ev) {
  const d = ev.data || {};
  switch (ev.type) {
    case "snapshot":
      S.mode = d.mode; S.settings = d.settings; S.totals = d.totals; S.projects = d.projects || []; S.online = d.online || { auth: "none" };
      $("#logoutBtn")?.classList.toggle("hidden", S.online.auth !== "token"); // ปุ่มออกจากระบบเฉพาะโหมดล็อกอินด้วยโทเคน (คุกกี้)
      renderBusiness();
      void loadQuick();
      S.agents = new Map(d.agents.map((a) => [a.id, a]));
      S.tasks = new Map(d.tasks.map((t) => [t.id, t]));
      S.jobs = new Map(d.jobs.map((j) => [j.id, j]));
      S.allowedModels = d.allowedModels || [];
      S.requests = new Map((d.requests || []).map((r) => [r.id, r]));
      S.snapshotAt = Date.now();
      mark("kpis", "tasks", "metrics", "results", "drawer", "mode", "roster", "projects");
      if (!S.hashApplied) { S.hashApplied = true; setTimeout(applyHash, 120); } // ลิงก์ลึกจากหน้างานค้าง หลังวาดครั้งแรก
      break;
    case "log.history":
      S.logs = (d.events || []).slice().reverse();
      mark("log");
      break;
    case "log":
      S.logs.unshift(ev);
      if (S.logs.length > 400) S.logs.length = 400;
      announce(ev.data?.message);
      mark("log");
      break;
    case "agent.updated": // รวมกรณีเปลี่ยนชื่อจากตั้งค่า AI → ตาราง/roster/drawer/หน้าจอ ใช้ชื่อใหม่ทันที
      S.agents.set(d.agent.id, d.agent);
      mark("metrics", "drawer", "roster", "screen", "tasks", "kpis");
      break;
    case "inbox.updated": { // เรื่องที่รอคน: added | resolved | cancelled | expired (+ รายการทั้งหมดล่าสุด)
      S.requests = new Map((d.requests || []).map((r) => [r.id, r]));
      for (const id of [...S.reqDraft.keys()]) if (!S.requests.has(id)) S.reqDraft.delete(id);
      const r = d.request;
      if (d.action === "added" && r) {
        toast(r.kind === "approval" ? `${r.agentName || agentName(r.agentId)} ขออนุญาตใช้ ${r.toolLabel || r.tool} — ตอบที่แถบ "รอคุณ"` : `${r.agentName || agentName(r.agentId)} ถามคุณ: ${trunc(r.question, 60)}`, "warn", 8000);
        notifyInbox(r);
      } else if (d.action === "expired" && r) toast(r.kind === "approval" ? `หมดเวลารออนุญาตใช้ ${r.toolLabel || r.tool} — ถือว่าไม่อนุญาต` : `ไม่มีคำตอบภายในเวลา — ${r.agentName || "AI"} ทำต่อด้วยสมมติฐาน`, "warn");
      mark("tasks", "kpis", "drawer");
      break;
    }
    case "task.created": case "task.started": case "task.updated":
      upsertTask(d.task); mark("tasks", "kpis", "drawer", "roster", "screen");
      break;
    case "task.review":
      upsertTask(d.task); mark("tasks", "kpis", "drawer", "screen");
      break;
    case "task.failed":
      upsertTask(d.task); mark("tasks", "kpis", "drawer", "roster", "screen");
      if (!d.retry) toast(`งาน "${trunc(d.task.title, 40)}" ล้มเหลว: ${d.error || "ไม่ทราบสาเหตุ"} — เปิดงานเพื่อสั่งทำใหม่`, "bad");
      break;
    case "task.assigned":
      upsertTask(d.task); // การเดิน/บับเบิลอยู่ในฉาก 3 มิติ (office3d/bridge.js ฟัง SSE เอง)
      mark("tasks", "kpis", "drawer", "roster");
      break;
    case "task.handoff":
      upsertTask(d.task);
      toast(`ส่งต่อ "${trunc(d.task.title, 36)}" จาก ${agentName(d.from)} → ${agentName(d.to)}${d.score != null ? ` (QA ${d.score}/100)` : ""}`, "warn");
      mark("tasks", "drawer");
      break;
    case "task.patch": {
      upsertTask(d.task); mark("tasks", "kpis", "drawer");
      const t = d.task, n = (t.patch?.files || []).length, who = t.patch?.agentName || agentName(lastAgentOf(t));
      if (d.action === "pending") toast(`${who} ส่ง patch ${n} ไฟล์ รออนุมัติ: "${trunc(t.title, 36)}" — ดูที่แท็บงานเพื่อ Apply/ปฏิเสธ`, "warn", 8000);
      else if (d.action === "applied") toast(`Apply patch "${trunc(t.title, 36)}" เข้าโปรเจกต์แล้ว (${(d.files || []).length} ไฟล์)`, "ok");
      else if (d.action === "rejected") toast(`ปฏิเสธ patch "${trunc(t.title, 36)}" — ไฟล์ไม่ถูกแตะ`, "warn");
      else if (d.action === "error") toast(`Apply patch ไม่สำเร็จ: ${d.error || ""}`, "bad", 8000);
      break;
    }
    case "task.completed":
      upsertTask(d.task);
      mark("tasks", "kpis", "drawer", "roster", "screen");
      break;
    case "task.progress": {
      const t = S.tasks.get(d.taskId);
      if (t) {
        t.progress = d.progress; t.phase = d.phase; if ("tool" in d) t.activeTool = d.tool; if (d.toolCalls != null) t.toolCalls = d.toolCalls;
        if (d.toolFile) { t.deliverables = [...(t.deliverables || []).filter((f) => f.path !== d.toolFile.path), d.toolFile]; mark("tasks", "drawer", "results"); }
      }
      const a = S.agents.get(d.agentId);
      if (a) { a.phase = d.phase; if ("tool" in d) a.activeTool = d.tool; if (d.agentToolCalls != null && a.metrics) a.metrics.toolCalls = d.agentToolCalls; }
      S.live.set(d.agentId, d.text || "");
      if (d.toolStep) recordToolStep(ev.ts, d);
      liveUpdate(d);
      if (S.screen === d.agentId) mark("screen");
      break;
    }
    case "job.created": case "job.planned": case "job.updated":
      upsertJob(d.job); mark("tasks", "results", "kpis", "screen");
      // busy = หน้านี้กำลังอนุมัติ/ยกเลิกเอง (event มาก่อนคำตอบของ API) — ไม่ใช่ถูกทำจากที่อื่น
      if (planEd.jobId === d.job.id && d.job.status !== "plan_review" && !planEd.busy) { planEd.jobId = null; if ($("#plan").open) { $("#plan").close(); toast("แผนนี้ถูกอนุมัติหรือยกเลิกจากที่อื่นแล้ว", "warn"); } }
      break;
    case "factcheck.done": { // ผลตรวจข้อเท็จจริง (docs/20-decisions.md §3) — ตัวโจทย์มากับ job.updated แล้ว
      const c = d.counts || {}, j = S.jobs.get(d.jobId);
      if (j) S.fcOpen.add(j.id);
      toast(`ตรวจข้อเท็จจริง${d.simulated ? " (จำลอง)" : ""} “${trunc(j?.goal || "", 40)}”: ถูก ${c.supported || 0} · ไม่ถูก ${c.refuted || 0} · ตรวจไม่ได้ ${c.unverifiable || 0} — ดูที่แท็บผลงาน`, c.refuted ? "warn" : "ok", 9000);
      mark("results");
      break;
    }
    case "plan.review": // กัปตันร่างแผนเสร็จ รอตรวจ (docs/19-plan-review.md)
      if (d.job) { upsertJob(d.job); mark("tasks", "kpis"); toast(`กัปตันร่างแผน ${d.job.draftPlan?.tasks?.length || 0} งานแล้ว — กด “ตรวจและแก้แผน” ที่แถวโจทย์ก่อนเริ่ม`, "warn", 9000); notifyInbox({ id: `plan:${d.job.id}`, kind: "plan", jobId: d.job.id, question: d.job.goal }); }
      break;
    case "job.completed":
      upsertJob(d.job); mark("screen"); S.expandedResults.add(d.job.id);
      if (voiceState.jobs.delete(d.job.id)) setTimeout(() => void speakJob(d.job.id, { auto: true }), 400); // สั่งด้วยเสียงจากหน้านี้ → อ่านผลออกเสียง
      toast(`โจทย์เสร็จสมบูรณ์: "${trunc(d.job.goal, 50)}" ใช้เวลา ${fmtMs(d.job.durationMs)} ต้นทุน ${fmtUsd(d.job.costUsd)} — ดูที่แท็บผลงาน`, "ok", 8000);
      mark("tasks", "results", "kpis");
      break;
    case "job.failed":
      upsertJob(d.job); toast(`โจทย์ "${trunc(d.job.goal, 50)}" ล้มเหลว${d.job.error ? `: ${d.job.error}` : ""}`, "bad", 8000); mark("tasks", "results", "kpis");
      break;
    case "job.webhook":
      upsertJob(d.job); mark("tasks", "results");
      if (!d.ok) toast(`ส่ง webhook ของ "${trunc(d.job.goal, 40)}" ไม่สำเร็จ`, "bad");
      break;
    case "job.storage":
      upsertJob(d.job); mark("tasks", "results");
      if (d.ok === true) toast(`เก็บผลงาน "${trunc(d.job.goal, 40)}" บนคลาวด์แล้ว (${d.job.storage?.files || 0} ไฟล์)`, "ok");
      else if (d.ok === false) toast(`อัปโหลดผลงาน "${trunc(d.job.goal, 40)}" ไม่สำเร็จ: ${d.job.storage?.error || ""}`, "bad", 8000);
      break;
    case "job.git": {
      upsertJob(d.job); mark("tasks", "results", "kpis");
      const g = d.job.git || {};
      if (d.action === "pending") toast(`ผลงาน "${trunc(d.job.goal, 36)}" พร้อม push เป็น ${g.branch} — เปิดแท็บผลงานเพื่ออนุมัติ`, "warn", 8000);
      else if (d.action === "pushed") toast(`push ${g.branch} ไป ${g.remote} แล้ว`, "ok");
      else if (d.action === "failed") toast(`push ${g.branch} ไม่สำเร็จ: ${g.error || ""}`, "bad", 8000);
      else if (d.action === "skipped") toast(`push ไม่ได้: ${g.error || ""}`, "warn");
      break;
    }
    case "metrics.updated":
      S.totals = d.totals;
      for (const m of d.agents) { const a = S.agents.get(m.id); if (a) { a.metrics = m.metrics; a.computed = m.computed; } }
      mark("kpis", "metrics", "roster");
      break;
    case "interview.updated":
      void loadQuick();
      break;
    case "brain.updated": // สมองพักโควตา/กลับมา/ล็อกอินหลุด → ป้าย LIVE บอกตัวที่ใช้อยู่
      S.online = { ...S.online, brain: d.brain };
      renderMode();
      break;
    case "business.updated":
      S.online = { ...S.online, business: d.business };
      renderBusiness();
      break;
    case "settings.updated":
      S.settings = d.settings; mark("mode");
      break;
    case "backlog.updated": // หน้า /backlog เปลี่ยน (เพิ่ม/ติ๊ก/ส่งให้ทีม/โจทย์เสร็จ) → ตัวเลขบนปุ่ม "งานค้าง"
      setBacklogCount(d.counts?.open);
      break;
    case "brief.created": // สรุปตอนเช้าจากงานประจำ (docs/15) → แจ้งให้ไปอ่านที่หน้า /routines
      if (d.brief && d.action !== "notified" && d.brief.by !== "manual") toast(`${d.brief.title} — เปิดอ่านที่หน้างานประจำ`, "ok", 9000);
      break;
    case "mode.updated":
      S.mode = d.mode; mark("mode");
      break;
    case "projects.updated":
      S.projects = d.projects || []; mark("projects");
      break;
  }
}

// ---------------------------------------------------------------------------
// Render loop (รวมการวาด DOM ที่ค้างไว้ไปทำครั้งเดียวต่อเฟรม)
// ---------------------------------------------------------------------------
/** ใส่ HTML เฉพาะเมื่อต่างจากครั้งก่อน (metrics.updated มาทุก 2 วิ — ไม่ต้องวาด roster/KPI ซ้ำถ้าไม่มีอะไรเปลี่ยน) */
function setHtml(root, html) {
  if (!root) return false;
  if (root.__html === html) return false;
  root.__html = html; root.innerHTML = html;
  return true;
}
function flush() {
  const active = document.activeElement;
  const ref = active && active !== document.body && !active.closest("dialog, #drawer") ? focusRef(active) : null;
  if (dirty.has("mode")) renderMode();
  if (dirty.has("projects")) renderProjects();
  if (dirty.has("kpis")) renderKpis();
  if (dirty.has("tasks")) renderTasks();
  if (dirty.has("metrics")) renderMetrics();
  if (dirty.has("log")) renderLog();
  if (dirty.has("results")) renderResults();
  if (dirty.has("drawer")) renderDrawer();
  if (dirty.has("screen")) renderScreen();
  if (dirty.has("roster")) renderRoster();
  dirty.clear();
  if (ref && !active.isConnected) restoreFocus(ref); // ปุ่ม/แถวที่โฟกัสอยู่ถูกวาดใหม่ → คืนโฟกัสให้ตัวใหม่ที่ key เดียวกัน
}

/** รายการโปรเจกต์ (Project Pack) ในช่องเลือกข้างช่องโจทย์ — จำตัวเลือกล่าสุดไว้ในเบราว์เซอร์ */
function renderProjects() {
  const sel = $("#projectSelect"); if (!sel) return;
  const first = !sel.dataset.ready; // ใช้ค่าที่จำไว้เฉพาะครั้งแรก — หลังจากนั้นเคารพสิ่งที่ผู้ใช้เลือกอยู่
  sel.dataset.ready = "1";
  const current = first ? store.get("grock.project", "") : sel.value;
  const list = S.projects || [];
  // ค่าว่าง = ให้กัปตันคัดแยกเข้าโปรเจกต์เอง (docs/26-routing.md) · "-" = งานทั่วไปแน่นอน
  sel.innerHTML = `<option value="">ให้กัปตันเลือกโปรเจกต์เอง</option><option value="${PROJECT_NONE}">ไม่ผูกโปรเจกต์ (งานทั่วไป)</option>` + list.map((p) => `<option value="${esc(p.id)}"${p.ok ? "" : " disabled"}>${esc(p.name || p.id)}${p.ok ? "" : " (ไม่พบโฟลเดอร์)"}</option>`).join("");
  if (current && (current === PROJECT_NONE || list.some((p) => p.id === current && p.ok))) sel.value = current;
  sel.classList.toggle("hidden", !list.length);
}
const PROJECT_NONE = "-";
function selectedProject() {
  const v = $("#projectSelect")?.value || "";
  store.set("grock.project", v);
  return v && v !== PROJECT_NONE ? v : null;
}
/** ส่วนของโจทย์ที่บอกโปรเจกต์: เลือกเอง → { project } · งานทั่วไป → { autoRoute: false } · ว่าง → {} (กัปตันคัดแยก) */
function projectBody() {
  const v = $("#projectSelect")?.value || "";
  store.set("grock.project", v);
  return v === PROJECT_NONE ? { autoRoute: false } : v ? { project: v } : {};
}
/** ป้ายโปรเจกต์ของโจทย์ + ผลการคัดแยกของกัปตัน */
function projChip(j) {
  const r = j.routing;
  if (r?.status === "pending" || r?.status === "asking") return `<span class="chip warn" title="${esc(r.reason || "กัปตันกำลังดูว่าโจทย์นี้เป็นของโปรเจกต์ไหน")}">${icon("folder", "sm")} ${r.status === "asking" ? "รอคุณเลือกโปรเจกต์" : "กำลังคัดแยกโปรเจกต์"}</span>`;
  if (!j.project) return r?.status === "done" ? `<span class="chip" title="${esc(`${r.by === "user" ? "คุณเลือก" : "กัปตันจัด"}เป็นงานทั่วไป — ${r.reason}`)}">${icon("folder", "sm")} งานทั่วไป</span>` : "";
  const auto = r?.status === "done";
  return `<span class="chip proj" title="${esc(auto ? `${r.by === "user" ? "คุณเลือก" : "กัปตันเลือก"}: ${r.reason}` : "โปรเจกต์ที่เลือกตอนสั่งงาน")}">${icon("folder", "sm")} ${esc(j.project)}${auto && r.by !== "user" ? " · กัปตันเลือก" : ""}</span>`;
}

/** งานสั่งบ่อย (docs/24-interview.md) ใต้ช่องสั่งงาน — แตะ = ใส่โจทย์ให้แก้ก่อนส่ง · ยังไม่มี = ชวนซักประวัติ */
let quickTasks = [];
async function loadQuick() {
  try { const r = await fetch("/api/interview/quick", { cache: "no-store", headers: { accept: "application/json" } }); if (!r.ok) return; quickTasks = (await r.json()).quick || []; } catch { return; }
  const row = $("#quickRow");
  row.hidden = false;
  row.innerHTML = quickTasks.length
    ? `<span class="lbl">งานสั่งบ่อย:</span>${quickTasks.map((q, i) => `<button type="button" class="btn small ghost" data-quick="${i}" title="${esc(q.goal)}">${icon("send", "sm")}<span>${esc(q.name)}</span></button>`).join("")}<a class="btn small ghost" href="/interview" title="จัดการงานสั่งบ่อย / ซักประวัติ">${icon("pencil", "sm")}<span>แก้</span></a>`
    : `<a class="btn small ghost" href="/interview" title="กัปตันถามทีละข้อ แล้วตั้งความรู้บริษัท งานประจำ และงานสั่งบ่อยให้">${icon("message-dots", "sm")}<span>ซักประวัติให้ทีมรู้จักงานของคุณ</span></a>`;
}
/** ชื่อธุรกิจที่เปิดอยู่บนแถบบน (docs/23-businesses.md) — แตะไปหน้า /businesses */
function renderBusiness() {
  const b = S.online?.business;
  if (!b) return;
  const name = $("#bizName"), pill = $("#bizBadge");
  if (name) { name.querySelector("span").textContent = b.name; name.title = `ธุรกิจที่เปิดอยู่: ${b.name} — แตะเพื่อสลับหรือเริ่มธุรกิจใหม่ (ข้อมูลแต่ละธุรกิจแยกกัน)`; }
  if (pill) { pill.title = `ธุรกิจที่เปิดอยู่: ${b.name}`; pill.setAttribute("aria-label", `ธุรกิจที่เปิดอยู่: ${b.name} — สลับหรือเริ่มธุรกิจใหม่`); }
}
/** สมองของโหมด LIVE (docs/25-brain.md): ตัวที่ใช้อยู่ + ตัวที่พักโควตา → ข้อความป้าย/คำอธิบาย */
const BRAIN_SHORT = { api: "Claude", "claude-cli": "Claude แพ็กเกจ", "codex-cli": "Codex" };
function brainInfo() {
  const b = S.online?.brain;
  if (!b) return { short: "Claude", cli: false, title: "" };
  const lines = (b.providers || []).map((p) => `${p.label}: ${p.coolingUntil ? `พักโควตาถึง ${new Date(p.coolingUntil).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}` : p.available ? `พร้อม${p.detail ? ` (${p.detail})` : ""}` : `ใช้ไม่ได้ — ${p.reason}`}`);
  return { short: b.active ? BRAIN_SHORT[b.active] || b.active : "ไม่มีสมองที่ใช้ได้", cli: Boolean(b.active && b.active !== "api"), title: [`สมอง (ลำดับ ${b.order.join(" → ")})`, ...lines].join("\n") };
}
function renderMode() {
  const b = $("#modeBadge");
  const bi = brainInfo();
  b.innerHTML = S.mode === "live" ? `${icon("bolt", "sm")} LIVE · ${esc(bi.short)}` : `${icon("flask", "sm")} SIM · จำลอง`;
  b.className = `pill mode ${S.mode}`;
  b.title = S.mode === "live" ? bi.title : "";
  $("#speedCtl").classList.toggle("hidden", S.mode === "live");
  const sr = $("#speedRange");
  const v = String(S.settings.speed);
  if (![...sr.options].some((o) => o.value === v)) sr.add(new Option(`${v}×`, v));
  sr.value = v;
  syncModeSwitch();
}

// ---------------------------------------------------------------------------
// KPI 3 ตัวที่ต้องเห็นก่อน: รอการอนุมัติของคุณ / กำลังทำ / ต้นทุนวันนี้ (+ กราฟย้อนหลัง)
// ---------------------------------------------------------------------------
const startOfToday = () => { const t0 = new Date(); t0.setHours(0, 0, 0, 0); return t0.getTime(); };
function jobCost(j) { return j.costUsd || (j.taskIds || []).reduce((s, id) => s + (S.tasks.get(id)?.usage?.costUsd || 0), 0); }
function todayCost() { const t0 = startOfToday(); return [...S.jobs.values()].filter((j) => (j.createdAt || 0) >= t0).reduce((s, j) => s + jobCost(j), 0); }
const SPARK_KEY = "grock.costSpark.v1";
/** เก็บตัวอย่างต้นทุนวันนี้ 1 จุดต่อนาที (สูงสุด 180 จุด = 3 ชั่วโมง) — ข้อมูลจากฝั่ง client เท่านั้น เซิร์ฟเวอร์ไม่มีประวัติรายนาที */
/** จุดต้นทุนสะสมจากโจทย์วันนี้ (เรียงตามเวลาเสร็จ/สร้าง) — ใช้เป็นประวัติเมื่อเบราว์เซอร์ยังไม่มีตัวอย่างรายนาที */
function costPointsFromJobs() {
  const t0 = startOfToday();
  const jobs = [...S.jobs.values()].filter((j) => (j.createdAt || 0) >= t0).sort((a, b) => (a.finishedAt || a.createdAt) - (b.finishedAt || b.createdAt));
  const pts = []; let acc = 0;
  for (const j of jobs) { const t = Math.floor((j.finishedAt || j.createdAt) / 60_000) * 60_000; acc += jobCost(j); const last = pts[pts.length - 1]; if (last && last.t === t) last.v = acc; else pts.push({ t, v: acc }); }
  return pts;
}
function sampleCost(v) {
  if (!S.snapshotAt) return;
  const t0 = startOfToday();
  if (!S.spark.length) {
    const saved = (store.get(SPARK_KEY, []) || []).filter((p) => p && p.t >= t0);
    S.spark = saved.length > 1 ? saved : costPointsFromJobs();
  }
  const bucket = Math.floor(Date.now() / 60_000) * 60_000;
  let last = S.spark[S.spark.length - 1];
  if (last && v < last.v - 1e-9) { S.spark = []; last = null; } // ต้นทุนสะสมลดลงไม่ได้ — ถ้าลดแปลว่าเป็นคนละชุดข้อมูล
  if (last && last.t === bucket) last.v = v; else S.spark.push({ t: bucket, v });
  if (S.spark.length > 180) S.spark.splice(0, S.spark.length - 180);
  store.set(SPARK_KEY, S.spark);
}
function sparkline(points) {
  if (points.length === 1) points = [{ t: points[0].t - 60_000, v: points[0].v }, points[0]]; // จุดเดียว → เส้นฐานแบน
  if (points.length < 2) return "";
  const w = 112, h = 32, pad = 2;
  const vs = points.map((p) => p.v), min = Math.min(...vs), max = Math.max(...vs), flat = max - min === 0, span = max - min || 1;
  const xy = points.map((p, i) => [pad + (i / (points.length - 1)) * (w - pad * 2), flat ? h / 2 : h - pad - ((p.v - min) / span) * (h - pad * 2)]);
  const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${xy[0][0].toFixed(1)},${h} ${line} ${xy[xy.length - 1][0].toFixed(1)},${h}`;
  const [lx, ly] = xy[xy.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polygon points="${area}"/><polyline points="${line}"/><circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2.5"/></svg>`;
}
function renderKpis() {
  const t = S.totals || {};
  const patches = pendingPatches(), pushes = pendingPushes(), failedJobs = [...S.jobs.values()].filter((j) => j.status === "failed").length;
  const asks = [...S.requests.values()];
  const approvalsN = asks.filter((r) => r.kind === "approval").length, questionsN = asks.length - approvalsN;
  const plans = pendingPlans().length;
  const waiting = patches + pushes + asks.length + plans;
  const cost = todayCost();
  sampleCost(cost);
  const spanMin = S.spark.length > 1 ? Math.round((S.spark[S.spark.length - 1].t - S.spark[0].t) / 60_000) : 0;
  const freeWorkers = (t.workersTotal ?? 0) - (t.workersBusy ?? 0);
  const waitParts = [approvalsN ? `ขออนุญาต ${approvalsN}` : "", questionsN ? `คำถาม ${questionsN}` : "", plans ? `แผน ${plans}` : "", patches ? `patch ${patches}` : "", pushes ? `push ${pushes}` : ""].filter(Boolean);
  setHtml($("#kpis"), `
    <button type="button" class="card kpi${waiting || failedJobs ? " attention" : " zero"}" data-kpi="approvals" title="ไปยังรายการที่รอคุณตัดสินใจ">
      <div class="l">รอการอนุมัติของคุณ</div>
      <div class="v">${waiting}</div>
      <span class="ic">${icon("inbox")}</span>
      <div class="d">${waiting ? waitParts.join(" · ") : "ไม่มีอะไรรอคุณตอนนี้"}${failedJobs ? ` · <span style="color:var(--bad-text)">โจทย์ล้มเหลว ${failedJobs}</span>` : ""}</div>
    </button>
    <button type="button" class="card kpi${t.running ? " busy" : " zero"}" data-kpi="running" title="ไปยังแท็บงาน">
      <div class="l">กำลังทำ</div>
      <div class="v">${t.running ?? 0}<span class="unit"> งาน</span></div>
      <span class="ic">${icon("activity")}</span>
      <div class="d">รอคิว ${t.queued ?? 0} · ว่าง ${freeWorkers}/${t.workersTotal ?? 0} คน · เสร็จแล้ว ${t.done ?? 0}</div>
    </button>
    <button type="button" class="card kpi" data-kpi="cost" title="ไปยังแท็บตัวชี้วัด (ต้นทุนต่อคน)">
      <div class="l">ต้นทุนวันนี้</div>
      <div class="v"><span title="${fmtUsdFull(cost)}">${fmtUsd(cost)}</span></div>
      ${S.spark.length ? sparkline(S.spark) : sparkline([{ t: Date.now(), v: 0 }])}
      <div class="d"><span class="spark-cap">${S.spark.length > 1 && spanMin >= 2 ? `ย้อนหลัง ${spanMin} นาที` : S.spark.length > 1 ? `${S.spark.length} จุดวันนี้` : "ยังไม่มีประวัติวันนี้"} · </span>รวมทั้งหมด ${usd(t.costUsd)} · ${S.mode === "live" ? "เรียก Claude จริง" : "โหมดจำลอง ไม่คิดเงินจริง"}</div>
    </button>`);
  $("#cntTasks").innerHTML = (S.tasks.size ? String(S.tasks.size) : "") + (patches ? ` <span class="pending-badge" title="patch ของ Developer ที่รอคุณอนุมัติ">${patches} รออนุมัติ</span>` : "");
  const doneJobs = [...S.jobs.values()].filter((j) => j.status === "done").length;
  $("#cntResults").innerHTML = (doneJobs ? String(doneJobs) : "") + (pushes ? ` <span class="pending-badge" title="ผลงานที่รอคุณอนุมัติ push ขึ้น remote">${pushes} รอ push</span>` : "");
  $("#demoBtn")?.classList.toggle("hidden", S.jobs.size > 0);
}

// ---------------------------------------------------------------------------
// Roster (แผงรายชื่อซ้าย / ชิปแนวนอนบนจอแคบ) — ทุกแถวเป็นปุ่มจริง
// ---------------------------------------------------------------------------
function highlightRoster(id) {
  $$("#roster .roster-row").forEach((r) => r.classList.toggle("hl", r.dataset.agent === id));
}
function renderRoster() {
  const root = $("#roster"); if (!root) return;
  const agents = sortedAgents();
  const todayMs = startOfToday();
  const selId = S.selected?.type === "agent" ? S.selected.id : null;
  setHtml(root, `<div class="roster-head">${icon("users")} ทีม AI <span class="count">${agents.length}</span><span class="r-sub">${S.totals.workersBusy ?? 0} กำลังทำ · ${S.totals.queued ?? 0} รอคิว</span></div>` +
    agents.map((a) => {
      const task = a.currentTaskId ? S.tasks.get(a.currentTaskId) : null;
      const doneToday = [...S.tasks.values()].filter((t) => t.assignedTo === a.id && t.status === "done" && (t.finishedAt || 0) >= todayMs).length;
      const st = a.status === "working" ? `กำลังทำ ${pct(task?.progress)}` : a.status === "paused" ? "หยุดพัก" : "ว่าง";
      const stCls = a.status === "working" ? "running" : a.status === "paused" ? "paused" : "idle";
      return `<button type="button" class="roster-row ${a.status}" data-agent="${a.id}"${selId === a.id ? ' aria-current="true"' : ""} aria-label="${esc(a.name)} · ${esc(a.roleLabel)} · ${esc(st)}${task ? ` · ${esc(task.title)}` : ""}">
        <span class="r-avatar">${avatarHtml(a, 36)}<i class="r-dot" aria-hidden="true"></i></span>
        <span class="r-body">
          <span class="r-line1"><b>${esc(a.name)}</b><span class="chip ${stCls}" data-rchip>${esc(st)}</span></span>
          <span class="r-line2">${esc(a.roleLabel)}${a.nick && a.nick !== a.name ? ` · ${esc(a.nick)}` : ""}</span>
          ${task ? `<span class="r-task"><span class="t">${esc(trunc(task.title, 40))}</span>${a.activeTool ? `<span class="tool-chip" data-toolchip>${toolChip(a.activeTool)}</span>` : ""}</span>`
            : a.role === "captain" ? `<span class="r-line2">วางแผน ${[...S.jobs.values()].filter((j) => (j.createdAt || 0) >= todayMs).length} โจทย์วันนี้</span>` : `<span class="r-line2">เสร็จวันนี้ ${doneToday} งาน${a.metrics?.toolCalls ? ` · ใช้เครื่องมือ ${a.metrics.toolCalls}` : ""}</span>`}
        </span></button>`;
    }).join(""));
}

// ---------------------------------------------------------------------------
// ตารางงาน (Planner): แถวหัวโจทย์ → แถวงาน แต่ละแถวพกไทม์ไลน์ 5 ขั้น + ความคืบหน้า
// ---------------------------------------------------------------------------
const STEPS = ["สั่งงาน", "รับงาน", "กำลังทำ", "ตรวจ QA", "เสร็จ"];
function stepOf(t) {
  const types = new Set((t.history || []).map((h) => h.type));
  let reached = types.has("created") ? 1 : 0;
  if (types.has("assigned")) reached = 2;
  if (types.has("started")) reached = 3;
  if (t.review || (t.role === "reviewer" && t.status === "done")) reached = 4;
  if (t.status === "done") reached = 5;
  return reached;
}
function timelineHtml(t, { withLabel = "auto" } = {}) {
  const reached = stepOf(t);
  const bad = t.status === "failed" || t.status === "cancelled";
  const label = bad ? STATUS_TH[t.status] : STEPS[reached - 1] || "ยังไม่เริ่ม";
  const showLabel = withLabel === true || (withLabel === "auto" && label !== (STATUS_TH[t.status] || t.status));
  return `<span class="tl" role="img" aria-label="ไทม์ไลน์ ขั้น ${reached}/5: ${esc(label)}">${STEPS.map((s, i) => `<i class="tl-dot${i < reached ? " on" : ""}${i === reached - 1 && !bad && t.status !== "done" ? " now" : ""}${bad && i === reached - 1 ? " bad" : ""}" title="${s}"></i>`).join("")}${showLabel ? `<span class="tl-label${bad ? " bad" : t.status === "done" ? " done" : ""}">${esc(label)}</span>` : ""}</span>`;
}
function progressHtml(t, who) {
  const active = t.status === "running" || t.status === "assigned";
  if (active) {
    const p = pctN(t.progress);
    return `<div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}" aria-label="ความคืบหน้า ${esc(t.title)}"><i style="width:${p}%"></i></div>
      <div class="prog-meta"><span class="pct">${p}%</span><span class="tool-chip${t.activeTool ? "" : " hidden"}" data-toolchip>${toolChip(t.activeTool)}</span><span class="phase">${esc(t.phase || (who ? `${who.name} กำลังเริ่ม…` : "รอรับงาน"))}</span></div>`;
  }
  if (t.status === "done") return `<span class="wait-mark">—</span>`;
  if (t.status === "failed") return `<span class="fail-mark">${icon("circle-x")} ${esc(trunc(t.error || "ล้มเหลว", 48))}</span>`;
  if (t.status === "cancelled") return `<span class="wait-mark">ยกเลิกโดยผู้ควบคุม</span>`;
  const deps = (t.dependsOn || []).map((d) => S.tasks.get(d)).filter((d) => d && d.status !== "done");
  return `<span class="wait-mark">${deps.length ? `รอผลจาก ${esc(trunc(deps[0].title, 30))}${deps.length > 1 ? ` +${deps.length - 1}` : ""}` : t.preferredAgentId ? `รอ ${esc(agentName(t.preferredAgentId))} ว่าง` : "รอคิว"}</span>`;
}
function whoHtml(t) {
  const who = t.assignedTo ? S.agents.get(t.assignedTo) : null;
  const ri = roleInfo(t.role);
  if (who) return `<span class="who">${avatarHtml(who, 24)}<b>${esc(who.name)}</b></span>`;
  const pinned = t.pinnedAgentId ? S.agents.get(t.pinnedAgentId) : t.preferredAgentId ? S.agents.get(t.preferredAgentId) : null;
  if (pinned) return `<span class="who">${avatarHtml(pinned, 24)}<b class="muted">${esc(pinned.name)}</b></span>`;
  return `<span class="who"><span class="avatar-emoji" style="border-color:${ri.color}">${ri.emoji}</span><span class="muted">${esc(ri.label)}</span></span>`;
}
// ---------------------------------------------------------------------------
// เรื่องที่รอคน (server/approvals.js): การ์ดขออนุญาต / คำถาม ใต้แถวงานนั้น + แจ้งเตือนเบราว์เซอร์แบบรวม
// ---------------------------------------------------------------------------
const requestsOf = (taskId) => [...S.requests.values()].filter((r) => r.taskId === taskId).sort((a, b) => a.createdAt - b.createdAt);
function requestCard(r) {
  const who = esc(r.agentName || agentName(r.agentId));
  const mins = r.expiresAt ? Math.max(1, Math.round((r.expiresAt - Date.now()) / 60_000)) : null;
  if (r.kind === "approval") {
    return `<div class="wait-inline" data-req="${r.id}">
      <span class="msg">${icon("alert")} ${who} ขออนุญาตใช้ <b>${esc(r.toolLabel || r.tool)}</b>${r.watch ? ` <span class="chip watch">${icon("eye", "sm")} โหมดเฝ้าดู</span>` : ""}${r.summary ? `<code class="req-args">${esc(r.summary)}</code>` : ""}<small>${r.watch ? "งานนี้ถูกทริกเกอร์ปลุกให้อ่าน/ตรวจเท่านั้น — เครื่องมือที่มีผลข้างเคียงต้องถามทุกครั้ง · " : ""}${mins ? `ไม่ตอบภายใน ${mins} นาที = ไม่อนุญาต · ` : ""}งานหยุดรอจนกว่าคุณจะตอบ</small></span>
      <button type="button" class="btn small ok" data-req-decision="once" data-req-id="${r.id}">${icon("check")} อนุญาตครั้งนี้</button>
      ${r.watch ? "" : `<button type="button" class="btn small" data-req-decision="always" data-req-id="${r.id}" title="ต่อไป AI ใช้เครื่องมือนี้ได้โดยไม่ถาม (แก้ได้ที่หน้าเชื่อมต่อ → กฎอนุมัติ)">อนุญาตเสมอ</button>`}
      <button type="button" class="btn small danger" data-req-decision="deny" data-req-id="${r.id}">${icon("x")} ไม่อนุญาต</button>
    </div>`;
  }
  const draft = S.reqDraft.get(r.id) || "";
  return `<div class="wait-inline question" data-req="${r.id}">
      <span class="msg">${icon("info")} ${who} ถามคุณ: <b>${esc(r.question)}</b><small>${mins ? `ไม่ตอบภายใน ${mins} นาที = AI ทำต่อด้วยสมมติฐาน` : ""}</small></span>
      ${(r.choices || []).map((c, i) => `<button type="button" class="btn small" data-req-choice="${i}" data-req-id="${r.id}">${esc(c)}</button>`).join("")}
      <form class="req-answer" data-req-form="${r.id}"><input type="text" class="note" maxlength="2000" value="${esc(draft)}" data-req-input="${r.id}" placeholder="พิมพ์คำตอบ" aria-label="คำตอบสำหรับคำถามของ ${who}" /><button type="submit" class="btn small ok">${icon("send")} ส่งคำตอบ</button></form>
    </div>`;
}
async function answerRequest(id, body, btn) {
  if (btn) btn.disabled = true;
  try {
    await api(`/api/inbox/${encodeURIComponent(id)}/answer`, body);
    S.reqDraft.delete(id);
  } catch (e) { toast(e.message, "bad"); if (btn) btn.disabled = false; }
}
// แจ้งเตือนเบราว์เซอร์ (เฉพาะตอนแท็บไม่อยู่หน้า): เรื่องที่มาใกล้กันรวมเป็นแจ้งเตือนเดียว — หน่วง 4 วิ (หลายเรื่อง) ถึง 12 วิ (เรื่องเดียว)
const notifyState = { held: [], timer: null };
function notifyInbox(r) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  notifyState.held.push(r);
  clearTimeout(notifyState.timer);
  notifyState.timer = setTimeout(() => {
    const held = notifyState.held.filter((x) => (x.kind === "plan" ? S.jobs.get(x.jobId)?.status === "plan_review" : S.requests.has(x.id))); notifyState.held = [];
    if (!held.length || !document.hidden) return;
    const n = new Notification(held.length > 1 ? `${held.length} เรื่องรอคุณ` : held[0].kind === "approval" ? "ขออนุญาตใช้เครื่องมือ" : held[0].kind === "plan" ? "แผนรอคุณตรวจ" : "AI ถามคุณ", {
      body: held.map((x) => (x.kind === "plan" ? `กัปตัน: แผน “${x.question}”` : `${x.agentName || ""}: ${x.kind === "approval" ? x.toolLabel || x.tool : x.question}`)).join("\n").slice(0, 300), tag: "grock-inbox",
    });
    const hash = held.length === 1 && held[0].kind === "plan" ? `#plan-${held[0].jobId}` : "#inbox";
    n.onclick = () => { window.focus(); location.hash = hash; applyHash(); n.close(); };
  }, notifyState.held.length > 1 ? 4000 : 12_000);
}
function renderNotifyBtn() {
  const b = $("#notifyBtn"); if (!b) return;
  const ok = "Notification" in window;
  b.classList.toggle("hidden", !ok || Notification.permission !== "default");
}

// ---------------------------------------------------------------------------
// การ์ดแผน (docs/19-plan-review.md): โจทย์ที่ติ๊ก "ตรวจแผนก่อนเริ่ม" หยุดที่ plan_review → แก้ในกล่อง #plan → อนุมัติ/ยกเลิก
//   แก้ในกล่อง (ไม่ใช่ในตาราง) เพราะตารางถูกวาดใหม่ตาม SSE — ช่องที่กำลังพิมพ์จะไม่หลุดโฟกัส · เซิร์ฟเวอร์ตรวจทุกช่องซ้ำตอนอนุมัติ
// ---------------------------------------------------------------------------
const pendingPlans = () => [...S.jobs.values()].filter((j) => j.status === "plan_review" && j.draftPlan);
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fmtDue = (s) => { const d = new Date(`${s}T00:00:00`); return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("th-TH", { day: "numeric", month: "short" }); };
function dueChip(t) {
  const late = !["done", "cancelled"].includes(t.status) && t.due < todayIso();
  return `<span class="chip ${late ? "warn" : "src"}" title="กำหนดส่งที่ตั้งในการ์ดแผน (${esc(t.due)})">${icon("calendar", "sm")} ${late ? "เลยกำหนด" : "ส่ง"} ${esc(fmtDue(t.due))}</span>`;
}
const REPEAT_TH = { daily: "ทุกวัน", weekdays: "วันธรรมดา (จ–ศ)", weekly: "รายสัปดาห์" };
const DOW_TH = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const planWho = (t) => (t.assignee && S.agents.has(t.assignee) ? agentName(t.assignee) : roleInfo(t.role).label || t.role);
function planWaitCard(j) {
  const tasks = j.draftPlan?.tasks || [];
  return `<div class="wait-inline plan-wait" data-plan-job="${j.id}">
      <span class="msg">${icon("clipboard-list")} กัปตันร่างแผน <b>${tasks.length} งาน</b> รอคุณตรวจก่อนเริ่ม<small>แก้งาน ผู้รับผิดชอบ ลำดับ กำหนดส่ง หรือตั้งเป็นงานทำซ้ำได้ — ยังไม่มีงานไหนเริ่ม${j.planCostUsd ? ` · ค่าวางแผน ${fmtUsd(j.planCostUsd)}` : ""}</small>
        <ol class="plan-peek">${tasks.map((t) => `<li><span>${esc(t.title)}</span> <span class="r-sub">· ${esc(planWho(t))}</span></li>`).join("")}</ol></span>
      <button type="button" class="btn small ok" data-plan-open="${j.id}">${icon("pencil", "sm")} ตรวจและแก้แผน</button>
      <button type="button" class="btn small" data-plan-approve="${j.id}" title="เริ่มงานตามร่างของกัปตันโดยไม่แก้">เริ่มตามร่าง</button>
      <button type="button" class="btn small danger" data-plan-cancel="${j.id}">${icon("x", "sm")} ยกเลิกโจทย์</button>
    </div>`;
}
const planEd = { jobId: null, tasks: [], error: "", busy: false };
function assigneeOptions(t) {
  const groups = new Map();
  for (const a of sortedAgents()) { if (a.role === "captain") continue; if (!groups.has(a.role)) groups.set(a.role, []); groups.get(a.role).push(a); }
  const cur = t.assignee && S.agents.has(t.assignee) ? t.assignee : `role:${t.role}`;
  return [...groups].map(([role, list]) => `<optgroup label="${esc(roleInfo(role).label || role)}"><option value="role:${esc(role)}"${cur === `role:${role}` ? " selected" : ""}>ใครก็ได้ในตำแหน่งนี้</option>${list.map((a) => `<option value="${esc(a.id)}"${cur === a.id ? " selected" : ""}>${esc(a.name)}${a.nick && a.nick !== a.name ? ` (${esc(a.nick)})` : ""}</option>`).join("")}</optgroup>`).join("");
}
function planTaskHtml(t, i) {
  const rep = t.repeat || null, kind = rep?.kind || "", qa = t.role === "reviewer";
  return `<li class="pl-task${qa ? " is-qa" : ""}${kind ? " is-rep" : ""}" data-i="${i}">
      <div class="pl-head"><span class="pl-num" aria-hidden="true">${i + 1}</span>
        <label class="sr-only" for="pl-title-${i}">ชื่องานที่ ${i + 1}</label><input id="pl-title-${i}" class="input pl-title" data-f="title" maxlength="70" value="${esc(t.title)}" placeholder="ชื่องาน" />
        <label class="sr-only" for="pl-who-${i}">ผู้รับผิดชอบงานที่ ${i + 1}</label><select id="pl-who-${i}" class="input pl-who" data-f="assignee">${assigneeOptions(t)}</select>
        <span class="pl-tools"><button type="button" class="btn ghost icon-only small" data-pl-move="-1" aria-label="เลื่อนงานที่ ${i + 1} ขึ้น"${i === 0 ? " disabled" : ""}>${icon("arrow-up")}</button><button type="button" class="btn ghost icon-only small" data-pl-move="1" aria-label="เลื่อนงานที่ ${i + 1} ลง"${i === planEd.tasks.length - 1 ? " disabled" : ""}>${icon("arrow-down")}</button><button type="button" class="btn ghost icon-only small" data-pl-del aria-label="ลบงานที่ ${i + 1}">${icon("trash")}</button></span></div>
      <label class="sr-only" for="pl-desc-${i}">รายละเอียดงานที่ ${i + 1}</label><textarea id="pl-desc-${i}" class="input pl-desc" data-f="description" rows="2" maxlength="4000" placeholder="สิ่งที่ต้องส่งมอบ">${esc(t.description)}</textarea>
      <div class="pl-opts">
        <fieldset class="pl-deps"${kind ? " disabled" : ""}><legend>ทำหลังงาน</legend>${i === 0 ? `<span class="r-sub">— เริ่มได้ทันที</span>` : planEd.tasks.slice(0, i).map((_, d) => `<label class="pl-dep"><input type="checkbox" data-f="dep" value="${d}"${(t.dependsOn || []).includes(d) ? " checked" : ""} /> ${d + 1}</label>`).join("")}</fieldset>
        <label class="pl-field">${icon("calendar", "sm")} กำหนดส่ง <input type="date" class="input" data-f="due" value="${esc(t.due || "")}"${kind ? " disabled" : ""} /></label>
        <label class="pl-field">${icon("repeat", "sm")} ทำซ้ำ <select class="input" data-f="repeatKind"${qa ? ' disabled title="งานตรวจคุณภาพตั้งทำซ้ำไม่ได้"' : ""}><option value="">ไม่ซ้ำ (ครั้งเดียว)</option>${Object.entries(REPEAT_TH).map(([k, l]) => `<option value="${k}"${kind === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        ${kind ? `<span class="pl-field">${kind === "weekly" ? `<select class="input" data-f="repeatDay" aria-label="วันในสัปดาห์ของงานที่ ${i + 1}">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<option value="${d}"${(rep.days || [1])[0] === d ? " selected" : ""}>วัน${DOW_TH[d]}</option>`).join("")}</select>` : ""}<input type="time" class="input" data-f="repeatTime" value="${esc(rep.time || "08:00")}" aria-label="เวลาของงานที่ ${i + 1}" /></span>` : ""}
      </div>
      ${kind ? `<div class="pl-note">${icon("info", "sm")} งานนี้ไม่อยู่ในโจทย์นี้ — จะกลายเป็นงานประจำตามเวลาไทยที่หน้า /routines (กัปตันวางแผนใหม่ทุกรอบ)</div>` : ""}
    </li>`;
}
function openPlan(jobId) {
  const j = S.jobs.get(jobId);
  if (!j || j.status !== "plan_review" || !j.draftPlan) { toast("โจทย์นี้ไม่ได้รอตรวจแผนแล้ว", "warn"); return; }
  if (planEd.jobId !== jobId) { planEd.jobId = jobId; planEd.tasks = j.draftPlan.tasks.map((t) => ({ ...t, dependsOn: [...(t.dependsOn || [])], repeat: t.repeat ? { ...t.repeat } : null })); planEd.error = ""; }
  const dlg = $("#plan");
  dlg.innerHTML = `<div class="modal"><div class="m-head"><div class="pl-hd"><h2 id="planTitle">ตรวจแผนก่อนเริ่มงาน</h2><div class="m-sub">${esc(trunc(j.goal, 160))}</div></div><button type="button" class="btn ghost icon-only close" data-plan-close aria-label="ปิด">${icon("x")}</button></div>
      <div class="m-body plan-body"><ol class="pl-list" id="plList"></ol>
        <div class="pl-add-row"><button type="button" class="btn small" data-pl-add>${icon("plus", "sm")} เพิ่มงาน</button><span class="r-sub">ตอนอนุมัติระบบตรวจรายชื่อผู้รับผิดชอบและตำแหน่งซ้ำ · งานผลิตชิ้นสุดท้ายที่ไม่มีคนตรวจจะได้งาน QA เพิ่มอัตโนมัติ${S.mode === "live" ? " · โหมด LIVE: งานที่เริ่มมีค่าใช้จ่าย" : ""}</span></div>
        <div class="pl-error" id="plError" role="alert" hidden></div></div>
      <div class="m-foot"><button type="button" class="btn danger" data-plan-cancel="${j.id}">${icon("x", "sm")} ยกเลิกโจทย์</button><span class="r-sub" id="plSummary"></span><button type="button" class="btn" data-plan-close>ปิดไว้ก่อน</button><button type="button" class="btn primary" data-plan-submit>${icon("check", "sm")} อนุมัติและเริ่มงาน</button></div></div>`;
  renderPlanList();
  openModal(dlg, "#pl-title-0");
}
function renderPlanList(focusSel) {
  const list = $("#plList"); if (!list) return;
  list.innerHTML = planEd.tasks.map(planTaskHtml).join("");
  updatePlanSummary(); showPlanError(planEd.error);
  if (focusSel) $(focusSel)?.focus();
}
function updatePlanSummary() {
  const once = planEd.tasks.filter((t) => !t.repeat).length, rep = planEd.tasks.length - once;
  const el = $("#plSummary"); if (el) el.textContent = `${once} งานในโจทย์นี้${rep ? ` · ${rep} งานประจำ` : ""}`;
}
function showPlanError(msg) { planEd.error = msg || ""; const el = $("#plError"); if (el) { el.hidden = !msg; el.textContent = msg || ""; } }
/** จัดลำดับใหม่ (order = ดัชนีเดิมเรียงตามลำดับใหม่) — ปรับ "ทำหลังงาน" ให้ชี้ตำแหน่งใหม่ และตัดที่ชี้ไปข้างหน้า/งานที่ถูกลบ */
function planReorder(order) {
  const pos = new Map(order.map((old, i) => [old, i]));
  planEd.tasks = order.map((old, i) => { const t = planEd.tasks[old]; return { ...t, dependsOn: (t.dependsOn || []).filter((d) => pos.has(d)).map((d) => pos.get(d)).filter((d) => d < i).sort((a, b) => a - b) }; });
}
function planField(el, changed) {
  const li = el.closest?.(".pl-task"); if (!li) return;
  const i = Number(li.dataset.i), t = planEd.tasks[i]; if (!t) return;
  const f = el.dataset.f;
  if (f === "title" || f === "description") t[f] = el.value;
  else if (f === "due") t.due = el.value;
  else if (f === "repeatTime" && t.repeat) t.repeat.time = el.value;
  else if (!changed) return;
  else if (f === "assignee") {
    const before = t.role;
    if (el.value.startsWith("role:")) { t.role = el.value.slice(5); t.assignee = ""; } else { t.assignee = el.value; t.role = S.agents.get(el.value)?.role || t.role; }
    if (t.role === "reviewer") t.repeat = null;
    if (before !== t.role) return renderPlanList(`#pl-who-${i}`);
  } else if (f === "dep") { const d = Number(el.value); t.dependsOn = el.checked ? [...new Set([...(t.dependsOn || []), d])].sort((a, b) => a - b) : (t.dependsOn || []).filter((x) => x !== d); }
  else if (f === "repeatKind") { t.repeat = el.value ? { kind: el.value, time: t.repeat?.time || "08:00", ...(el.value === "weekly" ? { days: t.repeat?.days || [1] } : {}) } : null; return renderPlanList(`.pl-task[data-i="${i}"] [data-f="repeatKind"]`); }
  else if (f === "repeatDay" && t.repeat) t.repeat.days = [Number(el.value)];
  updatePlanSummary();
}
async function submitPlan(btn) {
  if (!planEd.tasks.length) return showPlanError("แผนต้องมีอย่างน้อย 1 งาน — หรือกด “ยกเลิกโจทย์”");
  const bad = planEd.tasks.findIndex((t) => !String(t.title).trim() || !String(t.description).trim());
  if (bad >= 0) { showPlanError(`งานที่ ${bad + 1}: ต้องมีทั้งชื่องานและรายละเอียด`); $(`#pl-${String(planEd.tasks[bad].title).trim() ? "desc" : "title"}-${bad}`)?.focus(); return; }
  btn.classList.add("loading"); planEd.busy = true;
  try {
    const jobId = planEd.jobId;
    const r = await api(`/api/jobs/${encodeURIComponent(jobId)}/plan`, { tasks: planEd.tasks.map(({ title, description, role, assignee, dependsOn, due, repeat }) => ({ title: title.trim(), description: description.trim(), role, assignee, dependsOn, due, repeat })) });
    planEd.jobId = null; planEd.tasks = []; planEd.error = "";
    if ($("#plan").open) $("#plan").close();
    toast(r.job.status === "done" ? `ตั้งเป็นงานประจำ ${r.routines.length} รายการแล้ว — ดู/แก้ได้ที่หน้างานประจำ` : `อนุมัติแผนแล้ว — เริ่ม ${r.job.taskIds.length} งาน${r.routines.length ? ` · ตั้งงานประจำ ${r.routines.length} รายการ` : ""}`, "ok", 8000);
    scrollToJob(jobId);
  } catch (e) { showPlanError(e.message); }
  finally { btn.classList.remove("loading"); planEd.busy = false; }
}
async function cancelPlanJob(jobId) {
  const j = S.jobs.get(jobId);
  const c = await confirmDialog({ title: "ยกเลิกโจทย์นี้?", body: `<p>“${esc(trunc(j?.goal || "", 120))}” จะถูกปิดเป็นล้มเหลว (ไม่อนุมัติแผน) และไม่มีงานไหนเริ่ม</p>`, buttons: [{ id: "cancel", label: "กลับไปแก้แผน" }, { id: "ok", label: "ยกเลิกโจทย์", kind: "danger solid" }] });
  if (c !== "ok") return;
  planEd.busy = true;
  act(api(`/api/jobs/${encodeURIComponent(jobId)}/plan/cancel`, {}), () => { if (planEd.jobId === jobId) { planEd.jobId = null; if ($("#plan").open) $("#plan").close(); } toast("ยกเลิกโจทย์แล้ว", "warn"); }).finally(() => { planEd.busy = false; });
}
$("#plan").addEventListener("input", (e) => planField(e.target, false));
$("#plan").addEventListener("change", (e) => planField(e.target, true));
$("#plan").addEventListener("click", (e) => {
  const el = e.target instanceof Element ? e.target : null; if (!el) return;
  if (el.closest("[data-plan-close]")) return requestClose("plan");
  if (el.closest("[data-plan-submit]")) return void submitPlan(el.closest("[data-plan-submit]"));
  if (el.closest("[data-pl-add]")) { planEd.tasks.push({ title: "", description: "", role: "researcher", assignee: "", dependsOn: [], due: "", repeat: null }); return renderPlanList(`#pl-title-${planEd.tasks.length - 1}`); }
  const li = el.closest(".pl-task"); if (!li) return;
  const i = Number(li.dataset.i), order = planEd.tasks.map((_, k) => k);
  const mv = el.closest("[data-pl-move]");
  if (mv) { const d = Number(mv.dataset.plMove), k = i + d; if (k < 0 || k >= order.length) return; [order[i], order[k]] = [order[k], order[i]]; planReorder(order); return renderPlanList(`.pl-task[data-i="${k}"] [data-pl-move="${d}"]:not(:disabled), .pl-task[data-i="${k}"] .pl-title`); }
  if (el.closest("[data-pl-del]")) { order.splice(i, 1); planReorder(order); return renderPlanList(planEd.tasks.length ? `#pl-title-${Math.min(i, planEd.tasks.length - 1)}` : "[data-pl-add]"); }
});

// ---------------------------------------------------------------------------
// การ์ดตัดสินใจรวม (docs/20-decisions.md): ≥ 2 เรื่องรอคุณ → AI สรุปพร้อมคำแนะนำ (เฉพาะปุ่มที่เรื่องนั้นมีจริง) → คุณยืนยันก่อนทำ
//   AI สรุปไม่ได้ (503) = ตอบทีละการ์ดตามเดิม · ผลการทำแสดงต่อรายการ (เรื่องที่ตอบไปแล้วจากที่อื่นขึ้นว่าไม่รออยู่แล้ว)
// ---------------------------------------------------------------------------
const DG_KIND = { approval: "ขออนุญาต", question: "คำถาม", plan: "แผน", patch: "patch", push: "push" };
const DG_ACTION = { once: "อนุญาตครั้งนี้", deny: "ไม่อนุญาต", answer: "ตอบ", approve: "อนุมัติแผนตามร่าง", cancel: "ยกเลิกโจทย์", apply: "Apply patch", reject: "ปฏิเสธ patch", push: "Push", nopush: "ไม่ push" };
const DG_STOP = new Set(["deny", "cancel", "reject", "nopush"]);
const DG_RISKY = new Set(["apply", "push"]); // แตะไฟล์จริง/ส่งขึ้น remote — ยืนยันแยกให้เห็นชัด
const waitingTotal = () => S.requests.size + pendingPlans().length + pendingPatches() + pendingPushes();
const dg = { digest: null, busy: false, done: new Map() }; // done: ref → { ok, error }
const dgRecText = (rec) => `${DG_ACTION[rec.action] || rec.action}${rec.answer ? ` “${trunc(rec.answer, 80)}”` : ""}`;
function digestItemHtml(it) {
  const rec = it.recommendation, res = dg.done.get(it.ref);
  return `<li class="dg-item${res ? (res.ok ? " is-ok" : " is-bad") : ""}" data-ref="${esc(it.ref)}">
      <div class="dg-top"><span class="chip src">${esc(DG_KIND[it.kind] || it.kind)}</span><b>${esc(it.who || "")}</b><span class="dg-title">${esc(it.title)}</span></div>
      ${it.detail ? `<div class="dg-detail">${esc(it.detail)}</div>` : ""}
      <div class="dg-rec">${rec ? `<span class="chip ${DG_STOP.has(rec.action) ? "warn" : "done"}">${icon("sparkles", "sm")} แนะนำ: ${esc(dgRecText(rec))}</span>${rec.reason ? `<span class="r-sub">${esc(rec.reason)}</span>` : ""}` : `<span class="chip src">ตัดสินเอง</span><span class="r-sub">AI ไม่แนะนำเรื่องนี้ — ดูรายละเอียดก่อน</span>`}</div>
      <div class="dg-actions">${res ? `<span class="dg-res">${icon(res.ok ? "circle-check" : "circle-x", "sm")} ${esc(res.ok ? `ทำแล้ว: ${DG_ACTION[res.action] || ""}` : res.error)}</span>` : `${rec ? `<button type="button" class="btn small ${DG_STOP.has(rec.action) ? "" : "ok"}" data-dg-one="${esc(it.ref)}">${icon("check", "sm")} ทำตามนี้</button>` : ""}<button type="button" class="btn small ghost" data-dg-goto="${esc(it.ref)}">ไปที่เรื่องนี้</button>`}</div>
    </li>`;
}
function renderDigest() {
  const d = dg.digest, dlg = $("#digest"); if (!d) return;
  const todo = d.items.filter((it) => it.recommendation && !dg.done.has(it.ref));
  dlg.innerHTML = `<div class="modal"><div class="m-head"><div class="pl-hd"><h2 id="digestTitle">${icon("sparkles")} สรุปเรื่องที่รอคุณ ${d.items.length} เรื่อง</h2><div class="m-sub">${d.simulated ? "จำลอง (ไม่ได้ใช้โมเดล) — " : ""}AI แนะนำ คุณเป็นคนยืนยัน · ตั้งแต่ ${fmtTime(d.at)}${d.costUsd ? ` · ${fmtUsd(d.costUsd)}` : ""}</div></div><button type="button" class="btn ghost icon-only close" data-dg-close aria-label="ปิด">${icon("x")}</button></div>
      <div class="m-body dg-body">${d.summary ? `<p class="dg-sum">${esc(d.summary)}</p>` : ""}<ol class="dg-list">${d.items.map(digestItemHtml).join("")}</ol></div>
      <div class="m-foot"><span class="r-sub">แนะนำได้ ${d.items.filter((it) => it.recommendation).length}/${d.items.length} เรื่อง · ที่เหลือตอบเองที่การ์ดของเรื่องนั้น</span><button type="button" class="btn" data-dg-close>ปิด</button><button type="button" class="btn primary" data-dg-all${todo.length ? "" : " disabled"}>${icon("check", "sm")} ทำตามคำแนะนำ (${todo.length})</button></div></div>`;
}
async function openDigest(btn) {
  if (dg.busy) return;
  dg.busy = true; btn?.classList.add("loading");
  try {
    const r = await api("/api/inbox/digest", {});
    dg.digest = r.digest; dg.done = new Map();
    renderDigest();
    openModal($("#digest"), "#digest [data-dg-all]:not(:disabled), #digest [data-dg-close]", btn);
  } catch (e) { toast(e.message, "warn", 8000); }
  finally { dg.busy = false; btn?.classList.remove("loading"); }
}
async function applyDigest(items, btn) {
  btn?.classList.add("loading");
  try {
    const r = await api("/api/inbox/digest/apply", { items: items.map((it) => ({ ref: it.ref, action: it.recommendation.action, ...(it.recommendation.answer ? { answer: it.recommendation.answer } : {}), ...(Number.isInteger(it.recommendation.choice) ? { choice: it.recommendation.choice } : {}) })) });
    for (const x of r.results) dg.done.set(x.ref, x);
    const ok = r.results.filter((x) => x.ok).length;
    toast(`ทำตามคำแนะนำแล้ว ${ok}/${r.results.length} เรื่อง`, ok === r.results.length ? "ok" : "warn");
  } catch (e) { toast(e.message, "bad"); }
  finally { btn?.classList.remove("loading"); renderDigest(); }
}
$("#digest").addEventListener("click", async (e) => {
  const el = e.target instanceof Element ? e.target : null; if (!el || !dg.digest) return;
  if (el.closest("[data-dg-close]")) return requestClose("digest");
  const one = el.closest("[data-dg-one]");
  if (one) { const it = dg.digest.items.find((x) => x.ref === one.dataset.dgOne); if (!it?.recommendation) return; if (DG_RISKY.has(it.recommendation.action) && (await confirmDialog({ title: `${DG_ACTION[it.recommendation.action]}?`, body: `<p>${esc(it.title)}</p><p>${it.recommendation.action === "apply" ? "แก้ไฟล์จริงในโปรเจกต์" : "ส่ง branch ขึ้น remote"} — ย้อนกลับเองภายหลัง</p>`, buttons: [{ id: "cancel", label: "ยกเลิก" }, { id: "ok", label: DG_ACTION[it.recommendation.action], kind: "primary" }] })) !== "ok") return; return void applyDigest([it], one); }
  const go = el.closest("[data-dg-goto]");
  if (go) { const it = dg.digest.items.find((x) => x.ref === go.dataset.dgGoto); requestClose("digest"); if (!it) return; location.hash = it.kind === "plan" ? `#plan-${it.id}` : it.kind === "push" ? `#result=${it.jobId}` : it.jobId ? `#job=${it.jobId}` : "#inbox"; applyHash(); return; }
  const all = el.closest("[data-dg-all]");
  if (all) {
    const todo = dg.digest.items.filter((it) => it.recommendation && !dg.done.has(it.ref));
    if (!todo.length) return;
    const c = await confirmDialog({ title: `ทำตามคำแนะนำ ${todo.length} เรื่อง?`, body: `<ul>${todo.map((it) => `<li>${DG_RISKY.has(it.recommendation.action) ? `${icon("alert", "sm")} ` : ""}<b>${esc(dgRecText(it.recommendation))}</b> — ${esc(trunc(it.title, 90))}</li>`).join("")}</ul>${todo.some((it) => DG_RISKY.has(it.recommendation.action)) ? `<div class="warn-note">${icon("alert")}<span>มีรายการที่แก้ไฟล์จริงหรือ push ขึ้น remote</span></div>` : ""}`, buttons: [{ id: "cancel", label: "ยกเลิก" }, { id: "ok", label: "ยืนยันทำตามทั้งหมด", kind: "primary" }] });
    if (c === "ok") void applyDigest(todo, all);
  }
});

// ---------------------------------------------------------------------------
// ปุ่ม 🔎 ตรวจข้อเท็จจริงใต้ผลงาน (docs/20-decisions.md §3): QA ตรวจข้อความสำคัญกับเว็บที่อ้าง + ความรู้บริษัท
// ---------------------------------------------------------------------------
const FC_UI = { supported: ["circle-check", "ถูก", "done"], refuted: ["circle-x", "ไม่ถูก", "failed"], unverifiable: ["info", "ตรวจไม่ได้", "src"] };
const hostOfUrl = (u) => { try { return new URL(u).host; } catch { return u; } };
function factCheckSection(j) {
  const f = j.factCheck; if (!f) return "";
  if (f.status === "running") return `<div class="outdir fc-run">${icon("zoom-check")} ${esc(f.agentName || "QA")} กำลังตรวจข้อเท็จจริง${f.simulated ? " (จำลอง)" : ""}…</div>`;
  if (f.status === "failed") return `<div class="outdir" style="color:var(--bad-text)">${icon("alert")} ตรวจข้อเท็จจริงไม่สำเร็จ: ${esc(f.error || "")}</div>`;
  const c = f.counts || {};
  return `<details class="fc-box" data-fc="${j.id}"${S.fcOpen.has(j.id) ? " open" : ""}><summary>${icon("zoom-check")} ตรวจข้อเท็จจริงโดย ${esc(f.agentName || "QA")}${f.simulated ? " (จำลอง)" : ""}
      ${VERDICT_ORDER.map((v) => `<span class="chip ${FC_UI[v][2]}">${icon(FC_UI[v][0], "sm")} ${FC_UI[v][1]} ${c[v] || 0}</span>`).join(" ")}${f.costUsd ? ` <span class="r-sub">${usd(f.costUsd)}</span>` : ""}</summary>
      ${f.summary ? `<p class="fc-sum">${esc(f.summary)}</p>` : ""}
      ${(f.claims || []).length ? `<ul class="fc-list">${f.claims.map((cl) => `<li class="fc-item fc-${esc(cl.verdict)}"><span class="chip ${FC_UI[cl.verdict]?.[2] || "src"}">${icon(FC_UI[cl.verdict]?.[0] || "info", "sm")} ${FC_UI[cl.verdict]?.[1] || ""}</span><div class="fc-main"><div class="fc-claim">${esc(cl.claim)}</div>${cl.evidence ? `<div class="fc-ev">${esc(cl.evidence)}</div>` : ""}${(cl.sources || []).length ? `<div class="fc-src">${cl.sources.map((s) => (/^https?:\/\//i.test(s) ? `<a href="${esc(s)}" target="_blank" rel="noopener noreferrer" title="${esc(s)}">${icon("external", "sm")} ${esc(hostOfUrl(s))}</a>` : `<span>${icon("book", "sm")} ${esc(s)}</span>`)).join("")}</div>` : ""}</div></li>`).join("")}</ul>` : `<p class="r-sub">ไม่พบข้อความที่ตรวจได้</p>`}
    </details>`;
}
const VERDICT_ORDER = ["supported", "refuted", "unverifiable"];
async function startFactCheckUi(jobId, btn) {
  const j = S.jobs.get(jobId); if (!j) return;
  if (S.mode === "live") {
    const c = await confirmDialog({ title: "ตรวจข้อเท็จจริงของผลงานนี้?", body: `<p>QA จะเลือกข้อความสำคัญ (ตัวเลข ชื่อ วันที่ ข้อมูลอ้างอิง) แล้วตรวจกับเว็บที่อ้างและความรู้บริษัท</p><div class="warn-note">${icon("alert")}<span>โหมด LIVE: เรียก Claude 1 ครั้ง (ประมาณ $0.05–0.3 ตามความยาวผลงาน)</span></div>`, buttons: [{ id: "cancel", label: "ยกเลิก" }, { id: "ok", label: "ตรวจเลย", kind: "primary" }] });
    if (c !== "ok") return;
  }
  btn?.classList.add("loading");
  act(api(`/api/jobs/${encodeURIComponent(jobId)}/factcheck`, {}), (r) => { upsertJob(r.job); mark("results"); toast("เริ่มตรวจข้อเท็จจริงแล้ว — ผลจะขึ้นใต้ผลงานนี้", "ok"); }).finally(() => btn?.classList.remove("loading"));
}
document.addEventListener("toggle", (e) => { const id = e.target?.dataset?.fc; if (id) { if (e.target.open) S.fcOpen.add(id); else S.fcOpen.delete(id); } }, true);

// ---------------------------------------------------------------------------
// คำติ → เสนอกฎ "ต้องขออนุญาต" (docs/21-triggers.md §5): ข้อความแนว "ต่อไปให้ถามก่อน / อย่า…เอง" ในช่องสั่งงานหรือคำตอบถึง AI
//   → เสนอติ๊กเครื่องมือที่ทีมเพิ่งใช้จริง แล้วตั้งกฎด้วย PUT /api/approval-rules เดิม — เสนอเท่านั้น ไม่ตั้งเอง
// ---------------------------------------------------------------------------
const COMPLAINT_HINT = /ก่อน|เอง|ask|without|yourself/i; // กรองเบื้องต้นฝั่งหน้าเว็บ (ไม่ยิง API ทุกโจทย์) — ตัดสินจริงที่เซิร์ฟเวอร์
const RULE_NOW_TH = { ask: "ต้องขออนุญาตอยู่แล้ว", allow: "อนุญาตเสมอ", default: "ใช้ได้ตามสิทธิ์ (ไม่ถาม)" };
async function apiPut(path, body) {
  const res = await fetch(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `คำขอไม่สำเร็จ (HTTP ${res.status})`);
  return data;
}
/** → "rules" (ตั้งกฎแล้ว) | "submit" | "cancel" | null (ไม่ใช่คำติ หรือไม่มีเครื่องมือให้เสนอ) */
async function offerRules(text, { jobId = null, allowSubmit = false } = {}) {
  if (!COMPLAINT_HINT.test(text)) return null;
  let d;
  try { d = await api("/api/rules/suggest", { text, ...(jobId ? { jobId } : {}) }); } catch { return null; }
  if (!d.matched || !d.candidates?.length) return null;
  const body = `<p>ดูเหมือนคุณอยากให้ทีม<b>ถามก่อน</b> (“${esc(d.phrase)}”) — ตั้งกฎ “ต้องขออนุญาต” ให้เครื่องมือที่ทีมเพิ่งใช้ได้ (เปลี่ยนกลับได้ที่หน้าเชื่อมต่อ → กฎอนุมัติ)</p>
    <ul class="rule-cands">${d.candidates.map((c) => `<li><label><input type="checkbox" data-rule-key="${esc(c.key)}"${c.current === "ask" ? " checked disabled" : c.key.startsWith("mcp:") ? "" : " checked"} /><span><b>${esc(c.label)}</b><span class="r-sub">ตอนนี้: ${esc(RULE_NOW_TH[c.current] || c.current)} · ใช้ในงาน “${esc(trunc(c.usedIn.taskTitle, 50))}”${c.usedIn.agentName ? ` โดย ${esc(c.usedIn.agentName)}` : ""}</span></span></label></li>`).join("")}</ul>`;
  const buttons = [{ id: "cancel", label: "ปิด" }, ...(allowSubmit ? [{ id: "submit", label: "ไม่ตั้งกฎ ส่งเป็นโจทย์" }] : []), { id: "rules", label: "ตั้งกฎที่เลือก", kind: "primary" }];
  const c = await confirmDialog({ title: "ตั้งกฎให้ทีมถามก่อนไหม?", body, buttons, focus: "rules" });
  if (c !== "rules") return c;
  const keys = $$("#confirm [data-rule-key]").filter((x) => x.checked && !x.disabled).map((x) => x.dataset.ruleKey);
  if (!keys.length) { toast("ไม่ได้เลือกเครื่องมือ — ไม่ได้ตั้งกฎ", "warn"); return "cancel"; }
  try {
    for (const key of keys) await apiPut("/api/approval-rules", { key, effect: "ask" });
    toast(`ตั้งกฎ “ต้องขออนุญาต” แล้ว ${keys.length} รายการ — ต่อไปทีมจะถามคุณก่อนใช้`, "ok", 8000);
  } catch (e) { toast(e.message, "bad"); }
  return "rules";
}

// ---------------------------------------------------------------------------
// เสียง (docs/22-voice.md): 🎤 พูดสั่งงาน — ตัวแปลงในเครื่องผ่าน /api/stt (อุ่นโมเดลตอนเริ่มอัด) ถ้าไม่มี ใช้ Web Speech ของเบราว์เซอร์หลังผู้ใช้ยินยอม
//   ข้อความที่ได้ใส่ในช่องให้ตรวจก่อนส่งเสมอ (ไม่ส่งเอง) · 🔊 อ่านผลออกเสียงด้วยเสียงไทยในเครื่องเท่านั้น (เสียงออนไลน์ต้องยินยอมก่อน)
//   อ่านออกเสียงอัตโนมัติเฉพาะโจทย์ที่สั่งด้วยเสียงจากหน้านี้
// ---------------------------------------------------------------------------
const voiceState = { stt: null, rec: null, recognition: null, btn: null, timer: 0, fromVoice: new Set(), jobs: new Set(), speakingJob: null };
const WebSpeech = window.SpeechRecognition || window.webkitSpeechRecognition;
async function sttStatus() {
  if (voiceState.stt) return voiceState.stt;
  try { voiceState.stt = await fetch("/api/stt", { cache: "no-store" }).then((r) => r.json()); } catch { voiceState.stt = { available: false, reason: "ติดต่อเซิร์ฟเวอร์ไม่ได้" }; }
  return voiceState.stt;
}
function setMicUi(btn, on) {
  if (!btn) return;
  btn.classList.toggle("recording", on);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.setAttribute("aria-label", on ? "หยุดฟัง" : "พูดสั่งงาน");
}
function insertVoiceText(target, text) {
  const t = String(text || "").trim(); if (!t || !target) return;
  target.value = `${target.value.trim() ? `${target.value.trim()} ` : ""}${t}`.slice(0, Number(target.maxLength) > 0 ? target.maxLength : 2000);
  target.dispatchEvent(new Event("input", { bubbles: true }));
  voiceState.fromVoice.add(target.id);
  target.focus();
  toast(`ได้ยินว่า: “${trunc(t, 80)}” — ตรวจแล้วกดส่ง`, "ok");
}
function stopMic() {
  clearTimeout(voiceState.timer);
  if (voiceState.rec?.state === "recording") voiceState.rec.stop();
  if (voiceState.recognition) voiceState.recognition.stop();
}
async function startRecording(btn, target) {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { toast(`เปิดไมโครโฟนไม่ได้: ${e.message}`, "bad"); return; }
  fetch("/api/stt/warm", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {}); // อุ่นโมเดลระหว่างพูด
  const mime = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"].find((m) => window.MediaRecorder.isTypeSupported?.(m)) || "";
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop());
    voiceState.rec = null; clearTimeout(voiceState.timer); setMicUi(btn, false);
    const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
    if (blob.size < 1000) { toast("ไม่ได้ยินเสียง — กดแล้วพูดใหม่", "warn"); return; }
    btn.classList.add("loading");
    try {
      const r = await api("/api/stt", { data: await fileToBase64(blob) });
      if (r.text) insertVoiceText(target, r.text); else toast("ไม่ได้ยินข้อความ — ลองพูดใหม่ใกล้ไมค์ขึ้น", "warn");
    } catch (e) { toast(e.message, "bad", 9000); }
    finally { btn.classList.remove("loading"); }
  };
  rec.start();
  voiceState.rec = rec; voiceState.btn = btn;
  setMicUi(btn, true);
  toast("กำลังฟัง… พูดโจทย์แล้วกดไมค์อีกครั้งเพื่อหยุด (สูงสุด 60 วินาที)", "", 4000);
  voiceState.timer = setTimeout(stopMic, 60_000);
}
function startWebSpeech(btn, target) {
  const r = new WebSpeech();
  r.lang = "th-TH"; r.interimResults = false; r.continuous = true;
  r.onresult = (e) => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) insertVoiceText(target, e.results[i][0].transcript); };
  r.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") toast(`ตัวแปลงเสียงของเบราว์เซอร์: ${e.error}`, "warn"); };
  r.onend = () => { voiceState.recognition = null; clearTimeout(voiceState.timer); setMicUi(btn, false); };
  r.start();
  voiceState.recognition = r; voiceState.btn = btn;
  setMicUi(btn, true);
  voiceState.timer = setTimeout(stopMic, 60_000);
}
async function toggleMic(btn) {
  if (voiceState.rec || voiceState.recognition) return stopMic();
  if (!window.isSecureContext) return void toast("เบราว์เซอร์ให้ใช้ไมค์เฉพาะหน้าที่เปิดผ่าน https (ลิงก์ออนไลน์) หรือบนเครื่องนี้ (localhost) — มือถือให้เปิดผ่านลิงก์ https", "warn", 10_000);
  const target = $(btn.dataset.micTarget);
  const st = await sttStatus();
  if (st.available && navigator.mediaDevices?.getUserMedia && window.MediaRecorder) return startRecording(btn, target);
  if (WebSpeech) {
    if (!store.get("grock.webSpeechOk", false)) {
      const c = await confirmDialog({ title: "ใช้ตัวแปลงเสียงของเบราว์เซอร์?", body: `<p>${esc(st.reason || "เครื่องนี้ยังไม่มีตัวแปลงเสียงในเครื่อง")}</p><p>ใช้ตัวแปลงของเบราว์เซอร์แทนได้ แต่<b>เสียงจะถูกส่งไปประมวลผลที่บริการออนไลน์ของผู้ผลิตเบราว์เซอร์</b> (เช่น Google)</p>`, buttons: [{ id: "cancel", label: "ไม่ใช้" }, { id: "ok", label: "ใช้ตัวแปลงของเบราว์เซอร์", kind: "primary" }] });
      if (c !== "ok") return;
      store.set("grock.webSpeechOk", true);
    }
    return startWebSpeech(btn, target);
  }
  toast(st.reason || "เบราว์เซอร์นี้อัดเสียงไม่ได้", "warn", 9000);
}
/** Markdown → ข้อความอ่านออกเสียง (ตัดโค้ด ลิงก์ ภาพ สัญลักษณ์) */
const stripMd = (md) => String(md || "").replace(/```[\s\S]*?```/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "").replace(/https?:\/\/\S+/g, "").replace(/[*_`~|#>]/g, "").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
const speechText = (j) => { const t = stripMd(j.result); return t.length > 1500 ? `${t.slice(0, 1500)} … อ่านต่อได้ในแท็บผลงาน` : t; };
const thaiVoices = () => ("speechSynthesis" in window ? speechSynthesis.getVoices().filter((v) => /^th/i.test(v.lang)) : []);
const pickVoice = (allowCloud) => thaiVoices().find((v) => v.localService) || (allowCloud ? thaiVoices()[0] : null) || null;
async function speakJob(jobId, { auto = false } = {}) {
  if (!("speechSynthesis" in window)) { if (!auto) toast("เบราว์เซอร์นี้อ่านออกเสียงไม่ได้", "warn"); return; }
  if (voiceState.speakingJob === jobId) { speechSynthesis.cancel(); voiceState.speakingJob = null; mark("results"); return; }
  const j = S.jobs.get(jobId); if (!j?.result) return;
  let voice = pickVoice(store.get("grock.cloudTtsOk", false) === true);
  if (!voice) {
    if (auto) { toast("โจทย์ที่สั่งด้วยเสียงเสร็จแล้ว — ยังไม่มีเสียงภาษาไทยในเครื่องจึงไม่ได้อ่านออกเสียง (ดูผลที่แท็บผลงาน)", "warn", 9000); return; }
    const cloud = thaiVoices().length > 0;
    const c = await confirmDialog({ title: "ยังไม่มีเสียงภาษาไทยในเครื่อง", body: `<p>ติดตั้งเสียงไทยใน Windows: Settings → Time &amp; language → Speech → Add voices → ไทย แล้วเปิดหน้านี้ใหม่ (เสียงในเครื่อง ไม่ส่งข้อความออก)</p>${cloud ? "<p>หรือใช้เสียงออนไลน์ของเบราว์เซอร์ — <b>ข้อความผลงานจะถูกส่งไปสังเคราะห์เสียงที่บริการออนไลน์</b></p>" : ""}`, buttons: [{ id: "cancel", label: "ปิด" }, ...(cloud ? [{ id: "cloud", label: "ใช้เสียงออนไลน์", kind: "primary" }] : [])] });
    if (c !== "cloud") return;
    store.set("grock.cloudTtsOk", true);
    voice = pickVoice(true); if (!voice) return;
  }
  speechSynthesis.cancel();
  const parts = speechText(j).match(/[^\n.!?]{1,220}[\n.!?]?/g) || [];
  if (!parts.length) return;
  // ท่อนสั้น: เบราว์เซอร์บางตัวตัดเสียงที่ยาวเกิน ~15 วินาที
  parts.forEach((p, i) => { const u = new SpeechSynthesisUtterance(p); u.voice = voice; u.lang = voice.lang; if (i === parts.length - 1) u.onend = u.onerror = () => { if (voiceState.speakingJob === jobId) { voiceState.speakingJob = null; mark("results"); } }; speechSynthesis.speak(u); });
  voiceState.speakingJob = jobId; mark("results");
}
if ("speechSynthesis" in window) speechSynthesis.getVoices(); // ให้เบราว์เซอร์เริ่มโหลดรายชื่อเสียงตั้งแต่เปิดหน้า
$("#goalInput").addEventListener("input", (e) => { if (!e.target.value.trim()) voiceState.fromVoice.delete("goalInput"); });

// แผนยาว: พิมพ์ (หรือพูด) แผนแบบไม่เรียบเรียง → กัปตันแตกเป็นการ์ดแผนให้แก้ก่อนเริ่ม (reviewPlan เสมอ)
function openLongPlan() {
  const dlg = $("#longplan");
  if (!dlg.firstChild) {
    dlg.innerHTML = `<div class="modal"><div class="m-head"><h2 id="longPlanTitle">พิมพ์แผนยาว</h2><button type="button" class="btn ghost icon-only close" data-longplan-close aria-label="ปิด">${icon("x")}</button></div>
      <form class="m-body longplan-body" id="longPlanForm"><label for="longPlanText">เล่าแผนแบบไม่ต้องเรียบเรียง — กัปตันจะแตกเป็นงาน ผู้รับผิดชอบ และลำดับ ให้คุณแก้ในการ์ดแผนก่อนเริ่ม</label>
        <textarea id="longPlanText" class="input" rows="9" maxlength="2000" placeholder="เช่น อาทิตย์หน้าจะเปิดตัวเมนูใหม่ อยากได้ข้อมูลคู่แข่งแถวสีลม ทำโพสต์เปิดตัว 3 แบบ คำนวณต้นทุนต่อจาน แล้วทุกเช้าวันจันทร์สรุปยอดขายสัปดาห์ก่อนให้ด้วย"></textarea>
        <div class="longplan-tools"><button type="button" class="btn small mic-btn" data-mic-target="#longPlanText" aria-pressed="false" aria-label="พูดสั่งงาน" title="พูดแผน — กดแล้วพูด กดอีกครั้งเพื่อหยุด">${icon("microphone", "sm")} พูดแผน</button><span class="r-sub" id="longPlanCount">0/2000</span></div></form>
      <div class="m-foot" style="justify-content:flex-end"><button type="button" class="btn" data-longplan-close>ยกเลิก</button><button type="submit" form="longPlanForm" class="btn primary">${icon("clipboard-list", "sm")} ให้กัปตันแตกเป็นการ์ดแผน</button></div></div>`;
    $("#longPlanText").addEventListener("input", (e) => { $("#longPlanCount").textContent = `${e.target.value.length}/2000`; });
    $("#longPlanForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const goal = $("#longPlanText").value.trim();
      if (!goal) { toast("พิมพ์แผนก่อน", "warn"); $("#longPlanText").focus(); return; }
      const btn = $("#longplan .btn.primary"); btn.classList.add("loading");
      try {
        const byVoice = voiceState.fromVoice.has("longPlanText");
        const r = await api("/api/jobs", { goal, ...projectBody(), reviewPlan: true, ...(byVoice ? { voice: true } : {}) });
        if (byVoice) voiceState.jobs.add(r.job.id);
        voiceState.fromVoice.delete("longPlanText");
        $("#longPlanText").value = ""; $("#longPlanCount").textContent = "0/2000";
        dlg.close(); selectTab("tasks");
        toast("ส่งแผนให้กัปตันแล้ว — การ์ดแผนจะขึ้นที่แถวโจทย์ให้คุณตรวจก่อนเริ่ม", "ok");
        scrollToJob(r.job?.id);
      } catch (err) { toast(err.message, "bad"); }
      finally { btn.classList.remove("loading"); }
    });
  }
  openModal(dlg, "#longPlanText", $("#longPlanBtn"));
}
$("#longplan").addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("[data-longplan-close]")) requestClose("longplan"); });
$("#longPlanBtn").addEventListener("click", openLongPlan);
{
  const chk = $("#reviewPlanChk");
  chk.checked = store.get("grock.reviewPlan", false) === true;
  chk.addEventListener("change", () => store.set("grock.reviewPlan", chk.checked));
}

function taskRow(t) {
  const ri = roleInfo(t.role);
  const who = t.assignedTo ? S.agents.get(t.assignedTo) : null;
  const selected = S.selected?.type === "task" && S.selected.id === t.id;
  const sub = [esc(ri.label), t.attempts > 1 ? `รอบที่ ${t.attempts}` : "", t.due ? dueChip(t) : "", t.patch ? patchChip(t) : "", (t.deliverables || []).length ? `${icon("photo", "sm")} ${t.deliverables.length} ไฟล์` : ""].filter(Boolean);
  const meta = [
    t.review ? `<span class="qa${t.review.approved ? "" : " low"}" title="คะแนน QA">QA ${t.review.score}</span>` : "",
    t.toolCalls ? `<span title="ใช้เครื่องมือ ${t.toolCalls} ครั้ง">${icon("tool", "sm")} ${t.toolCalls}</span>` : "",
    t.usage?.costUsd ? usd(t.usage.costUsd) : "",
  ].filter(Boolean).join(" · ");
  const done = t.status === "done";
  return `<tr class="task-row${selected ? " selected" : ""}${done ? " is-done" : ""}" data-task="${t.id}">
      <td class="c-title"><button type="button" class="row-btn" data-open-task="${t.id}" title="${esc(t.title)}"${selected ? ' aria-current="true"' : ""}>${esc(t.title)}</button><div class="sub">${sub.join(" · ")}</div></td>
      <td class="c-who">${whoHtml(t)}</td>
      <td class="c-status">${t.waiting && t.status === "running" ? `<span class="chip waiting" title="${esc(t.waiting.kind === "approval" ? `รออนุญาตใช้ ${t.waiting.tool}` : `ถามคุณ: ${t.waiting.question}`)}">${icon("alert", "sm")} รอคุณ</span>` : `<span class="chip ${esc(t.status)}">${t.status === "done" ? `${icon("check", "sm")} เสร็จ · ${fmtMs(t.durationMs)}` : esc(STATUS_TH[t.status] || t.status)}</span>`}</td>
      <td class="c-tl">${timelineHtml(t)}</td>
      <td class="c-prog" data-prog>${done ? `<span class="c-meta-inline">${meta || "—"}</span>` : progressHtml(t, who) + (meta ? `<div class="c-meta-inline sub-meta">${meta}</div>` : "")}</td>
    </tr>${t.patch?.status === "pending" ? `<tr class="patch-row"><td colspan="5"><div class="patch-inline"><span class="msg">${icon("code")} patch ${(t.patch.files || []).length} ไฟล์ รอคุณอนุมัติ — ไฟล์จริงยังไม่ถูกแตะ (ดู diff ในรายละเอียดงาน)</span>${patchControls(t)}</div></td></tr>` : ""}${requestsOf(t.id).map((r) => `<tr class="wait-row"><td colspan="5">${requestCard(r)}</td></tr>`).join("")}`;
}

/** ชิปบอกว่าใครสั่งโจทย์ (ระบบภายนอกผ่านโทเคน), ผู้ขอ, แผนจากภายนอก, ผลส่ง webhook, คลาวด์, push */
function originChips(j, { channels = true } = {}) { // channels:false = ไม่รวมป้ายคลาวด์/git (แท็บผลงานมีแถวของมันเองในส่วนที่กาง)
  const parts = [];
  if (j.routine) parts.push(`<a class="chip src" href="/routines" title="สั่งโดยงานประจำตามเวลา (หน้า /routines)">${icon("clock", "sm")} งานประจำ: ${esc(j.routine.name)}</a>`);
  if (j.voice) parts.push(`<span class="chip src" title="สั่งด้วยเสียง (แดชบอร์ด หรือ voice note ใน Telegram)">${icon("microphone", "sm")} สั่งด้วยเสียง</span>`);
  if (j.watch) parts.push(`<a class="chip watch" href="/routines#triggers" title="ปลุกโดยทริกเกอร์ (${esc(j.watch.via === "webhook" ? "webhook" : j.watch.via === "test" ? "ปุ่มทดสอบ" : "ไฟล์ใหม่")}) — โหมดเฝ้าดู: อ่าน/ตรวจได้ เครื่องมือที่มีผลข้างเคียงต้องขออนุญาตทุกครั้ง">${icon("eye", "sm")} เฝ้าดู: ${esc(j.watch.name)}</a>`);
  if (j.source && j.source !== "local" && j.source !== "routine" && j.source !== "trigger") parts.push(`<span class="chip src" title="สั่งผ่านโทเคน/บัญชี">${icon("link", "sm")} ${esc(j.source)}</span>`);
  if (j.requestedBy && !j.routine && !j.watch) parts.push(`<span class="chip src" title="ผู้ขอ">${icon("user", "sm")} ${esc(j.requestedBy)}</span>`);
  for (const a of j.attachments || []) parts.push(`<a class="chip src" href="/api/uploads/${encodeURIComponent(a.id)}/file" target="_blank" rel="noopener" title="ไฟล์แนบจากผู้สั่งงาน (${esc(a.mime || "")})">${icon(a.kind === "image" ? "photo" : "file-text", "sm")} ${esc(trunc(a.name, 28))}</a>`);
  if (j.planSource === "external" && !j.watch) parts.push(`<span class="chip src" title="แผนงานถูกส่งมาพร้อมโจทย์ กัปตันตรวจและเติม QA">${icon("clipboard-list", "sm")} แผนจากภายนอก</span>`);
  if (j.webhook) parts.push(`<span class="chip ${j.webhook.status === "sent" ? "done" : j.webhook.status === "failed" ? "failed" : "running"}" title="${esc(j.webhook.url)}${j.webhook.error ? ` — ${esc(j.webhook.error)}` : ""}">${icon("broadcast", "sm")} ${j.webhook.status === "sent" ? "แจ้งผลแล้ว" : j.webhook.status === "failed" ? "แจ้งผลไม่สำเร็จ" : "กำลังแจ้งผล"}</span>`);
  if (j.restored?.from && j.restored.from !== "done") parts.push(`<span class="chip src" title="โจทย์นี้ถูกโหลดกลับมาจากฐานข้อมูลหลังรีสตาร์ต (สถานะเดิม: ${esc(j.restored.from)})">${icon("database", "sm")} หลังรีสตาร์ต</span>`);
  if (channels) parts.push(storageChip(j), gitChip(j));
  return parts.filter(Boolean).join(" ");
}
const STORAGE_TH = { uploading: "กำลังอัปโหลดขึ้นคลาวด์…", uploaded: "เก็บบนคลาวด์แล้ว", failed: "อัปโหลดคลาวด์ไม่สำเร็จ" };
function storageChip(j) {
  const s = j.storage; if (!s) return "";
  const cls = s.status === "uploaded" ? "done" : s.status === "failed" ? "failed" : "running";
  const title = `${esc(s.bucket || "")}/${esc(s.keyPrefix || "")}${s.files ? ` · ${s.files} ไฟล์ ${(s.bytes / 1024).toFixed(1)} KB` : ""}${s.error ? ` — ${esc(s.error)}` : ""}`;
  return `<span class="chip cloud ${cls}" title="${title}">${icon("cloud", "sm")} ${STORAGE_TH[s.status] || esc(s.status)}</span>`;
}
const GIT_TH = { pending: "รออนุมัติ push", pushing: "กำลัง push…", pushed: "push แล้ว", failed: "push ไม่สำเร็จ", rejected: "ไม่ push", skipped: "push ไม่ได้" };
function gitChip(j) {
  const g = j.git; if (!g) return "";
  const cls = g.status === "pushed" ? "done" : g.status === "failed" ? "failed" : g.status === "pending" ? "pending" : g.status === "pushing" ? "running" : "muted";
  const title = `${esc(g.branch)} → ${esc(g.remote)}${g.remoteHost ? ` (${esc(g.remoteHost)})` : ""}${g.commit ? ` · ${esc(g.commit.slice(0, 7))}` : ""}${g.error ? ` — ${esc(g.error)}` : ""}`;
  return `<span class="chip git ${cls}" title="${title}">${icon("git-branch", "sm")} ${GIT_TH[g.status] || esc(g.status)}</span>`;
}
const pendingPushes = () => [...S.jobs.values()].filter((j) => j.git?.status === "pending").length;

function renderTasks() {
  const root = $("#tab-tasks");
  const jobs = [...S.jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
  if (!jobs.length) {
    setHtml(root, `<div class="empty">${icon("inbox")}<div><b>ยังไม่มีโจทย์</b><br>พิมพ์โจทย์ในช่องด้านบนแล้วกด “มอบหมายงาน” — หรือลองโจทย์ตัวอย่างเพื่อดูทีมทำงาน</div><button type="button" class="btn" data-demo>ลองงานตัวอย่าง</button></div>`);
    return;
  }
  // โจทย์ที่จบแล้ว (ยกเว้นใบล่าสุด และใบที่ยังรอ push) ยุบไว้ตั้งแต่แรก — ผู้ใช้ขยายเองได้และระบบจะไม่ยุบซ้ำ
  const finished = jobs.filter((j) => j.status === "done" || j.status === "failed");
  finished.slice(1).forEach((j) => { if (j.git?.status !== "pending" && !S.userToggled.has(j.id) && !S.autoCollapsed.has(j.id)) { S.collapsed.add(j.id); S.autoCollapsed.add(j.id); } });
  const matches = (t) => S.taskFilter === "all" ? true : S.taskFilter === "active" ? ["queued", "assigned", "running"].includes(t.status) : S.taskFilter === "waiting" ? (t.patch?.status === "pending" || S.jobs.get(t.jobId)?.git?.status === "pending" || (t.waiting && t.status === "running") || requestsOf(t.id).length > 0) : ["done", "failed", "cancelled"].includes(t.status);
  const FILTERS = [["all", "ทั้งหมด"], ["active", "กำลังทำ"], ["waiting", "รอคุณ"], ["done", "เสร็จแล้ว"]];
  const allFinishedCollapsed = finished.length > 0 && finished.every((j) => S.collapsed.has(j.id));
  const visibleJobs = jobs.filter((j) => S.taskFilter === "all" || (S.taskFilter === "waiting" && j.status === "plan_review") || j.taskIds.some((id) => { const t = S.tasks.get(id); return t && matches(t); }));
  const nWait = waitingTotal();
  const toolbar = `<div class="table-tools"><div class="seg" role="group" aria-label="กรองงาน">${FILTERS.map(([k, l]) => `<button type="button" class="btn small${S.taskFilter === k ? " on" : ""}" data-filter="${k}" aria-pressed="${S.taskFilter === k ? "true" : "false"}">${l}</button>`).join("")}</div>
      ${nWait >= 2 ? `<button type="button" class="btn small digest-btn" data-digest title="AI สรุปทุกเรื่องที่รอคุณในการ์ดเดียวพร้อมคำแนะนำ — คุณยืนยันก่อนทำ${S.mode === "live" ? " (เรียก Claude 1 ครั้ง)" : ""}">${icon("sparkles", "sm")} ให้ AI สรุป ${nWait} เรื่องที่รอคุณ</button>` : ""}
      ${finished.length ? `<button type="button" class="btn small ghost" data-collapse-done="${allFinishedCollapsed ? "expand" : "collapse"}">${icon(allFinishedCollapsed ? "chevron-down" : "chevron-up", "sm")} ${allFinishedCollapsed ? "ขยายโจทย์ที่เสร็จ" : "ยุบโจทย์ที่เสร็จ"} (${finished.length})</button>` : ""}</div>`;
  setHtml(root, toolbar + (visibleJobs.length ? "" : `<div class="empty">${icon("filter")}<div>ไม่มีงานในหมวดนี้ — ลองเลือก “ทั้งหมด”</div></div>`) + `<table class="ttable tasks-table${visibleJobs.length ? "" : " hidden"}"><thead><tr>
      <th scope="col">งาน</th><th scope="col">ผู้รับ</th><th scope="col">สถานะ</th>
      <th scope="col" title="สั่งงาน → รับงาน → กำลังทำ → ตรวจ QA → เสร็จ">ไทม์ไลน์<span class="th-legend">สั่งงาน → รับงาน → กำลังทำ → ตรวจ QA → เสร็จ</span><span class="th-legend short">สั่ง · รับ · ทำ · QA · เสร็จ</span></th>
      <th scope="col">ความคืบหน้า · ผล <span class="th-legend">QA · เครื่องมือ · ต้นทุน</span></th>
    </tr></thead><tbody>${visibleJobs.map((j) => {
      const tasks = j.taskIds.map((id) => S.tasks.get(id)).filter(Boolean).filter(matches).sort((a, b) => a.seq - b.seq);
      const done = tasks.filter((t) => t.status === "done").length;
      const collapsed = S.collapsed.has(j.id);
      const dur = j.finishedAt ? fmtMs(j.durationMs || j.finishedAt - j.createdAt) : fmtMs(Date.now() - j.createdAt);
      return `<tr class="job-row" data-jobrow="${j.id}"><td colspan="5"><div class="job-head">
          <button type="button" class="job-toggle" data-job="${j.id}" aria-expanded="${collapsed ? "false" : "true"}">${icon("chevron-down")}<span class="job-goal" title="${esc(j.goal)}">${esc(j.goal)}</span></button>
          <div class="job-meta"><span class="num">${done}/${tasks.length} งาน</span><span class="sep">·</span><span class="num">${dur}</span><span class="sep">·</span>${usd(jobCost(j))}${projChip(j)}${originChips(j)}<span class="chip ${esc(j.status)}">${esc(STATUS_TH[j.status] || j.status)}</span></div>
        </div></td></tr>` + (collapsed ? "" : j.status === "plan_review" ? `<tr class="wait-row"><td colspan="5">${planWaitCard(j)}</td></tr>` : tasks.length ? tasks.map(taskRow).join("") : `<tr><td colspan="5" class="muted" style="padding:10px 12px 10px 48px">${j.status === "failed" ? esc(j.error || "ล้มเหลว") : "กัปตันกำลังวางแผน…"}</td></tr>`);
    }).join("")}</tbody></table>`);
}

// ---------------------------------------------------------------------------
// ตัวชี้วัด: สรุปรวม + ตารางรายคน (คลิกแถว → รายละเอียด)
// ---------------------------------------------------------------------------
function renderMetrics() {
  const root = $("#tab-metrics");
  const tasks = [...S.tasks.values()];
  const done = tasks.filter((t) => t.status === "done");
  const avg = done.length ? done.reduce((s, t) => s + t.durationMs, 0) / done.length : 0;
  const agents = sortedAgents();
  const scores = agents.flatMap((a) => a.metrics?.qualityScores || []);
  const avgQ = scores.length ? Math.round(scores.reduce((s, v) => s + v, 0) / scores.length) : "—";
  setHtml(root, `<div class="summary">
      <div class="sum"><div class="v">${tasks.length}</div><div class="l">งานทั้งหมด</div></div>
      <div class="sum"><div class="v">${done.length}</div><div class="l">งานเสร็จ</div></div>
      <div class="sum"><div class="v">${S.totals.jobsDone ?? 0}</div><div class="l">โจทย์สำเร็จ</div></div>
      <div class="sum"><div class="v">${S.totals.toolCalls ?? 0}</div><div class="l">ใช้เครื่องมือ (ครั้ง)</div></div>
      <div class="sum"><div class="v">${usd(S.totals.costUsd)}</div><div class="l">ต้นทุนรวมทุกวัน</div></div>
      <div class="sum"><div class="v">${fmtMs(avg)}</div><div class="l">เวลาเฉลี่ยต่องาน</div></div>
      <div class="sum"><div class="v">${avgQ}</div><div class="l">คุณภาพเฉลี่ย (QA /100)</div></div>
    </div>
    <div style="overflow:auto"><table class="ttable agent-table"><thead><tr>
      <th scope="col">พนักงาน</th><th scope="col">สถานะ</th><th scope="col" data-col="cost">ต้นทุน</th><th scope="col">QA</th><th scope="col">เสร็จ / ล้ม</th><th scope="col">เวลาเฉลี่ย</th><th scope="col">อัตราใช้งาน</th>
      <th scope="col">โทเคน เข้า / ออก</th><th scope="col">ส่งต่อ เข้า / ออก</th><th scope="col">เครื่องมือ</th><th scope="col">สำเร็จ</th>
    </tr></thead><tbody>${agents.map((a) => {
      const m = a.metrics || {}, c = a.computed || {};
      return `<tr class="task-row" data-open-agent="${a.id}">
        <td><button type="button" class="row-btn" data-open-agent="${a.id}"><span class="who">${avatarHtml(a, 30)}<span><b>${esc(a.name)}</b><br><span class="muted">${esc(a.roleLabel)} · ${esc(a.model)}</span></span></span></button></td>
        <td><span class="chip ${a.status === "working" ? "running" : a.status === "paused" ? "paused" : "idle"}">${STATUS_TH[a.status]}</span></td>
        <td class="num">${usd(m.costUsd)}</td>
        <td class="num">${c.avgQuality ?? "—"}</td>
        <td class="num">${m.tasksDone ?? 0} / ${m.tasksFailed ?? 0}</td>
        <td class="num">${m.tasksDone ? fmtMs(c.avgDurationMs) : "—"}</td>
        <td><span class="util"><i style="width:${pctN(c.utilization)}%;background:${a.color}"></i></span><span class="num">${pct(c.utilization)}</span></td>
        <td class="num">${fmtK(m.inputTokens)} / ${fmtK(m.outputTokens)}${m.cacheReadTokens ? `<br><span class="muted">แคช ${pct(m.cacheReadTokens / Math.max(1, m.inputTokens))}</span>` : ""}</td>
        <td class="num">${m.handoffsIn ?? 0} / ${m.handoffsOut ?? 0}</td>
        <td class="num">${m.toolCalls || 0}${a.activeTool ? ` <span class="tool-chip">${toolChip(a.activeTool)}</span>` : ""}${(a.tools || []).length ? `<br><span class="muted" title="เครื่องมือประจำตำแหน่ง">${toolIcons(a.tools)}</span>` : ""}</td>
        <td class="num">${c.successRate == null ? "—" : pct(c.successRate)}</td>
      </tr>`;
    }).join("")}</tbody></table></div>`);
}

// ---------------------------------------------------------------------------
// บันทึกเหตุการณ์ (ค้นหาได้)
// ---------------------------------------------------------------------------
function renderLog() {
  const root = $("#tab-log");
  if (!root.querySelector(".log-filter")) root.innerHTML = `<div class="log-filter">${icon("filter")}<input type="search" id="logFilter" placeholder="ค้นในบันทึก…" aria-label="ค้นในบันทึกเหตุการณ์" /><span class="r-sub" id="logCount"></span></div><div class="log-list" id="logList"></div>`;
  const q = S.logFilter.trim().toLowerCase();
  const list = q ? S.logs.filter((e) => String(e.data?.message || "").toLowerCase().includes(q)) : S.logs;
  $("#logCount").textContent = q ? `${list.length}/${S.logs.length}` : S.logs.length ? `${S.logs.length} รายการ` : "";
  setHtml($("#logList"), list.length
    ? list.map((e) => `<div class="log-item ${esc(e.data?.level || "")}"><time>${fmtTime(e.ts)}</time><div>${esc(e.data?.message)}</div></div>`).join("")
    : `<div class="empty">${S.logs.length ? "ไม่พบบันทึกที่ตรงกับคำค้น" : "ยังไม่มีเหตุการณ์ตั้งแต่เปิดหน้านี้ — เซิร์ฟเวอร์นี้ปิดการเก็บประวัติ จึงเห็นเฉพาะเหตุการณ์ใหม่"}</div>`);
}

// ---------------------------------------------------------------------------
// ผลงาน: render markdown (markdown.js) + ดาวน์โหลด .md (ไฟล์ภาพของโจทย์อ้างด้วย files/… → /api/jobs/:id/files/…)
// ---------------------------------------------------------------------------
// safeUrl / mdInline / mdToHtml อยู่ใน markdown.js
function downloadText(name, text, type = "text/markdown") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
/** ส่วนคลาวด์/push ของการ์ดผลงาน: ลิงก์บนคลาวด์ + ปุ่มอนุมัติ push */
function onlineSection(j, part = "all") { // part: "push" = เฉพาะกล่องอนุมัติ push ที่รอคุณ (แสดงเสมอ) · "rest" = ลิงก์คลาวด์ + สถานะ push อื่น (ในส่วนที่กาง) · "all"
  const rows = [];
  const s = j.storage;
  if (s && part !== "push") {
    if (s.status === "uploaded") rows.push(`<div class="outdir">${icon("cloud")} <a href="${esc(s.url)}" target="_blank" rel="noopener" title="เปิดได้เมื่อ bucket เป็นสาธารณะหรือตั้ง S3_PUBLIC_URL">${esc(s.bucket)}/${esc(s.keyPrefix)}/</a> <span class="r-sub">${s.files} ไฟล์ · ${(s.bytes / 1024).toFixed(1)} KB${(s.skipped || []).length ? ` · ข้าม ${s.skipped.length}` : ""}</span> <button type="button" class="btn small ghost" data-copytext="${esc(s.resultUrl || s.url)}">${icon("copy", "sm")} คัดลอกลิงก์ result.md</button></div>`);
    else if (s.status === "failed") rows.push(`<div class="outdir" style="color:var(--bad-text)">${icon("cloud")} ${esc(s.error || "อัปโหลดไม่สำเร็จ")}</div>`);
    else rows.push(`<div class="outdir">${icon("cloud")} กำลังอัปโหลดขึ้น ${esc(s.bucket)}/${esc(s.keyPrefix)}/ …</div>`);
  }
  const g = j.git;
  if (g) {
    const where = `${esc(g.branch)} → ${esc(g.remote)}${g.remoteHost ? ` (${esc(g.remoteHost)})` : ""}`;
    if (g.status === "pending" || g.status === "failed") { if (part !== "rest") rows.push(`<div class="outdir push-controls" data-push-box="${j.id}">${icon("git-branch")} ${where}${g.status === "failed" ? ` <span style="color:var(--bad-text)">— ${esc(g.error || "ไม่สำเร็จ")}</span>` : ""}
      <input type="text" class="note" placeholder="หมายเหตุ (ไม่บังคับ)" aria-label="หมายเหตุสำหรับ push" />
      <button type="button" class="btn small ok" data-push="${j.id}">${icon("upload", "sm")} ${g.status === "failed" ? "ลอง push ใหม่" : `Push ไป ${esc(g.remote)}`}</button>
      <button type="button" class="btn small danger" data-nopush="${j.id}">${icon("x", "sm")} ไม่ push</button></div>`); }
    else if (part === "push") { /* สถานะ push อื่น ๆ อยู่ในส่วนที่กาง */ }
    else if (g.status === "pushed") rows.push(`<div class="outdir">${icon("git-branch")} ${g.url ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">${where}</a>` : where} <span class="r-sub">${esc((g.commit || "").slice(0, 7))} · ${g.mode === "patch" ? "HEAD + patch + ผลงาน" : "เฉพาะผลงาน"}</span> <button type="button" class="btn small ghost" data-copytext="${esc(g.url || g.branch)}">${icon("copy", "sm")} คัดลอก</button></div>`);
    else if (g.status === "pushing") rows.push(`<div class="outdir">${icon("git-branch")} กำลัง push ${where} …</div>`);
    else if (g.status === "rejected") rows.push(`<div class="outdir">${icon("git-branch")} ไม่ push ${where}${g.note ? ` — ${esc(g.note)}` : ""}</div>`);
    else if (g.status === "skipped") rows.push(`<div class="outdir" style="color:var(--warn-text)">${icon("git-branch")} push ไม่ได้: ${esc(g.error || "")}</div>`);
  }
  return rows.join("");
}
/** ป้ายที่ต้องเห็นแม้ยังไม่กางผลงาน: สิ่งที่กำลังเกิดขึ้นหรือล้มเหลว — ของที่สำเร็จแล้ว (แจ้งผลแล้ว / เก็บบนคลาวด์แล้ว / push แล้ว) และที่มาของโจทย์ อยู่ในส่วนที่กาง
 *  (push ที่รอคุณอนุมัติไม่ต้องมีป้าย: กล่องอนุมัติของมันแสดงใต้แถวเสมอ) */
function resultFlags(j) {
  const out = [], g = j.git, s = j.storage, w = j.webhook, f = j.factCheck;
  if (g && g.status === "pushing") out.push(gitChip(j));
  if (s && s.status !== "uploaded") out.push(storageChip(j));
  if (w && w.status !== "sent") out.push(`<span class="chip ${w.status === "failed" ? "failed" : "running"}" title="${esc(w.url)}${w.error ? ` — ${esc(w.error)}` : ""}">${icon("broadcast", "sm")} ${w.status === "failed" ? "แจ้งผลไม่สำเร็จ" : "กำลังแจ้งผล"}</span>`);
  if (f?.status === "running") out.push(`<span class="chip running">${icon("zoom-check", "sm")} กำลังตรวจข้อเท็จจริง</span>`);
  else if (f?.status === "failed") out.push(`<span class="chip failed" title="${esc(f.error || "")}">${icon("zoom-check", "sm")} ตรวจข้อเท็จจริงไม่สำเร็จ</span>`);
  return out.join("");
}
/** ส่วนที่กางของผลงานหนึ่งโจทย์ เรียงตามที่ใช้: เครื่องมือ → ที่มาและการส่งมอบ (กล่องเดียว) → ผลตรวจข้อเท็จจริง → ไฟล์ → ผลลัพธ์ */
function resultBody(j) {
  const done = j.status === "done", speaking = voiceState.speakingJob === j.id, more = S.resMore.has(j.id);
  const files = j.deliverables || [];
  const extra = [ // เครื่องมือที่ใช้นาน ๆ ครั้ง ซ่อนหลังปุ่ม "เพิ่มเติม"
    done ? `<button type="button" class="btn small ghost" data-backlog-from="${j.id}" title="ดึงหัวข้อย่อยใต้ “ขั้นตอนถัดไป / ข้อเสนอแนะ / สิ่งที่ยังค้าง” ในผลลัพธ์มาเป็นงานค้าง">${icon("clipboard-list", "sm")} เพิ่มงานค้างจากผลงาน</button>` : "",
    j.outputDir ? `<button type="button" class="btn small ghost" data-copytext="${esc(j.outputDir)}" title="${esc(j.outputDir)}">${icon("folder", "sm")} คัดลอกพาธโฟลเดอร์</button>` : "",
  ].filter(Boolean);
  const chips = originChips(j, { channels: false }), online = onlineSection(j, "rest");
  return `<div class="actions">
      <button type="button" class="btn small" data-download="${j.id}">${icon("download", "sm")} ดาวน์โหลด .md</button>
      <button type="button" class="btn small ghost" data-copy="${j.id}">${icon("copy", "sm")} คัดลอกผลลัพธ์</button>
      ${done && j.result ? `<button type="button" class="btn small ghost" data-speak="${j.id}" aria-pressed="${speaking ? "true" : "false"}" title="อ่านสรุปผลงานออกเสียง (เสียงภาษาไทยในเครื่อง)">${icon(speaking ? "stop" : "volume", "sm")} ${speaking ? "หยุดอ่าน" : "อ่านออกเสียง"}</button>` : ""}
      ${done && j.result ? `<button type="button" class="btn small ghost" data-factcheck="${j.id}"${j.factCheck?.status === "running" ? " disabled" : ""} title="ให้ QA ตรวจข้อความสำคัญกับเว็บที่อ้างและความรู้บริษัท แล้วติดป้าย ถูก / ไม่ถูก / ตรวจไม่ได้">${icon("zoom-check", "sm")} ${j.factCheck?.status === "done" ? "ตรวจข้อเท็จจริงอีกครั้ง" : "ตรวจข้อเท็จจริง"}</button>` : ""}
      ${extra.length ? `<button type="button" class="btn small ghost res-more" data-resmore="${j.id}" aria-expanded="${more ? "true" : "false"}" title="เครื่องมืออื่นของผลงานนี้">${icon("chevron-down", "sm")} เพิ่มเติม</button>${more ? extra.join("") : ""}` : ""}
    </div>
    ${chips || online ? `<div class="res-info">${chips ? `<div class="chips">${chips}</div>` : ""}${online}</div>` : ""}
    ${factCheckSection(j)}
    ${files.length ? `<div class="res-files"><div class="res-label">${icon("photo", "sm")} ไฟล์ภาพที่ทีมสร้าง ${files.length} ไฟล์</div>${fileThumbs(files)}</div>` : ""}
    <div class="md">${j.result ? mdToHtml(j.result, j.id) : `<p class="muted">${j.status === "failed" ? `โจทย์ล้มเหลว${j.error ? `: ${esc(j.error)}` : ""} — ผลงานที่เสร็จแล้วยังอยู่ในโฟลเดอร์ผลงาน` : "(ไม่มีผลลัพธ์)"}</p>`}</div>`;
}
function renderResults() {
  const jobs = [...S.jobs.values()].filter((j) => j.status === "done" || j.status === "failed").sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));
  // แถวที่ยังไม่กาง = ชื่อโจทย์ + ข้อเท็จจริงหนึ่งบรรทัด + ดาวน์โหลด (+ สิ่งที่กำลังเกิด/ล้มเหลว และกล่องอนุมัติ push ที่รอคุณ)
  // เครื่องมือ ที่มา การส่งมอบ ไฟล์ และผลลัพธ์อยู่ในส่วนที่กาง (resultBody) — รายการจึงไล่อ่านได้ทีละสองบรรทัด
  setHtml($("#tab-results"), jobs.length
    ? jobs.map((j) => { const open = S.expandedResults.has(j.id), files = (j.deliverables || []).length; return `<div class="result${open ? " open" : ""}">
        <button type="button" class="head" data-result="${j.id}" aria-expanded="${open ? "true" : "false"}" aria-controls="result-${j.id}">${icon("chevron-down", "chev")}<span class="goal">${esc(j.goal)}</span><span class="chip ${esc(j.status)}">${esc(STATUS_TH[j.status])}</span></button>
        <div class="meta"><span class="facts">${fmtMs(j.durationMs)} · ${usd(j.costUsd)} · ${j.taskIds.length} งานย่อย${files ? ` · ${files} ไฟล์ภาพ` : ""}</span>${projChip(j)}${open ? "" : resultFlags(j)}${open ? "" : `<button type="button" class="btn small ghost quick-dl" data-download="${j.id}" title="ดาวน์โหลดผลลัพธ์เป็นไฟล์ .md โดยไม่ต้องกางดู">${icon("download", "sm")} ดาวน์โหลด .md</button>`}</div>
        ${onlineSection(j, "push")}
        <div id="result-${j.id}" class="res-body"${open ? "" : " hidden"}>${open ? resultBody(j) : ""}</div>
      </div>`; }).join("")
    : `<div class="empty">${icon("file-text")}<div>ยังไม่มีผลงานที่เสร็จ — โจทย์ที่เสร็จหรือล้มเหลวจะมาอยู่ที่นี่พร้อมปุ่มดาวน์โหลด</div></div>`);
}

// ---------------------------------------------------------------------------
// Drawer (รายละเอียด + ควบคุม) — role=dialog ไม่ modal: ย้ายโฟกัสเข้า ปิดด้วย Esc คืนโฟกัสให้ปุ่มที่เปิด
// ---------------------------------------------------------------------------
/** จำปุ่มที่เปิด drawer ไว้เป็น selector (ตาราง/รายชื่อถูกวาดใหม่ระหว่างเปิด element เดิมจึงหายไป) */
function focusRef(el) {
  if (!el || !(el instanceof Element)) return null;
  for (const k of ["openTask", "agent", "openAgent", "screen", "kpi", "job", "result", "tab", "reqInput"]) if (el.dataset?.[k]) return { sel: `[data-${k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}="${el.dataset[k]}"]`, el };
  return { sel: el.id ? `#${el.id}` : null, el };
}
function restoreFocus(ref) {
  if (!ref) return;
  const target = (ref.sel && [...document.querySelectorAll(ref.sel)].find((e) => e.offsetParent !== null && !e.closest("[hidden]"))) || (ref.el?.isConnected ? ref.el : null);
  target?.focus({ preventScroll: true });
}
const isNarrow = () => matchMedia("(max-width: 900px)").matches;
window.addEventListener("popstate", () => { // ปุ่ม Back ของเครื่อง (จอแคบ) ปิดชั้นบนสุดก่อน
  const open = document.querySelector("dialog[open]");
  if (open) { if (open.id === "settings") closeSettings(); else if (open.id === "screen") closeScreen(); else if (open.id === "confirm") resolveConfirm("cancel"); else open.close(); return; }
  if (S.selected) closeDrawer();
});
function openDrawer(type, id, trigger) {
  const wasOpen = !!S.selected;
  if (!wasOpen && isNarrow() && !history.state?.grockLayer) history.pushState({ grockLayer: "drawer" }, "");
  S.selected = { type, id };
  if (!wasOpen) S.returnFocus = focusRef(trigger || document.activeElement);
  renderDrawer();
  document.body.classList.add("drawer-open");
  mark("roster", "tasks");
  if (!wasOpen) setTimeout(() => $("#drawer .close")?.focus(), 0);
}
function closeDrawer() {
  if (!S.selected) return;
  S.selected = null; $("#drawer").hidden = true; $("#drawer").innerHTML = ""; $("#drawer").dataset.sig = ""; document.body.classList.remove("drawer-open");
  if (history.state?.grockLayer === "drawer") history.back();
  if (S.sceneSel) { S.sceneSel = null; office.send("select", null); } // เอาวงเลือกในฉาก 3 มิติออกด้วย
  mark("roster", "tasks");
  const rf = S.returnFocus; S.returnFocus = null;
  if (rf) setTimeout(() => restoreFocus(rf), 80); // หลังตาราง/รายชื่อวาดใหม่
}
/** เปิดรายละเอียดพนักงานจากรายชื่อ/ตาราง — ให้วงเลือกในฉาก 3 มิติตามไปด้วย */
function focusAgent(id, trigger) { openDrawer("agent", id, trigger); S.sceneSel = id; office.send("select", id); }

const liveCostNote = () => (S.mode === "live" ? `<div class="warn-note">${icon("alert")}<span>โหมด LIVE: การทำงานใหม่เรียก Claude อีกครั้ง มีค่าใช้จ่ายเพิ่ม (ประมาณ $0.1–0.4 ต่องาน)</span></div>` : "");
function agentOptions(excludeId, role) {
  const list = [...S.agents.values()].filter((a) => a.role !== "captain" && a.id !== excludeId)
    .sort((a, b) => (a.role === role ? -1 : b.role === role ? 1 : 0) || (a.status === "idle" ? -1 : b.status === "idle" ? 1 : 0));
  return `<option value="" disabled selected>เลือกคนที่จะรับงาน…</option>` + list.map((a) => `<option value="${a.id}">${esc(a.name)} · ${esc(a.roleLabel)}${a.status === "idle" ? " (ว่าง)" : a.status === "paused" ? " (หยุด)" : " (กำลังทำงานอื่น)"}</option>`).join("");
}
function handoffControls(task, excludeId) {
  return `<div class="controls" data-handoff="${task.id}">
    <select class="to" aria-label="ส่งต่อให้">${agentOptions(excludeId, task.role)}</select>
    <input type="text" class="reason" placeholder="เหตุผล/คำแนะนำ (ไม่บังคับ)" aria-label="เหตุผลการส่งต่อ" />
    <button type="button" class="btn small go" disabled>${icon("exchange", "sm")} ส่งต่องาน</button>
  </div>`;
}
const reviewBox = (r) => `<div class="review-box"><div class="score ${r.approved ? "ok" : "warn"}">${r.score}/100 <span style="font-size:var(--fs)">${r.approved ? "ผ่าน" : r.acceptedWithNotes ? "รับพร้อมหมายเหตุ" : "ส่งกลับแก้"}</span></div>
  <div style="margin-top:4px">${esc(r.summary || "")}</div>${r.feedback ? `<pre class="stream" style="margin-top:8px">${esc(r.feedback)}</pre>` : ""}</div>`;
function miniTaskRow(t) {
  return `<button type="button" class="mini-row" data-open-task="${t.id}"><span class="t" title="${esc(t.title)}">${esc(t.title)}</span><span class="chip ${esc(t.status)}">${esc(STATUS_TH[t.status] || t.status)}${t.status === "running" ? ` ${pct(t.progress)}` : ""}</span></button>`;
}
function renderDrawer() {
  const box = $("#drawer");
  if (!S.selected) { box.hidden = true; return; }
  const { type, id } = S.selected;
  // เก็บค่าที่ผู้ใช้กำลังพิมพ์/เลือกในกล่องส่งต่อไว้ ไม่ให้หายเมื่อมี event ใหม่เข้ามา
  const keep = { to: $("#drawer .controls .to")?.value, reason: $("#drawer .controls .reason")?.value, note: $("#drawer .patch-controls .note")?.value,
    openDetails: $$("#drawer details[open] > summary").map((e) => e.textContent.trim()), scrollTop: $("#drawer .d-body")?.scrollTop || 0 };
  const hadFocus = box.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = hadFocus ? (hadFocus.className || "") + "|" + (hadFocus.dataset ? JSON.stringify(hadFocus.dataset) : "") : null;
  let html = "";
  // ลายเซ็นของสิ่งที่แสดง — event ที่ไม่เปลี่ยนข้อมูลของคน/งานนี้ (เช่น metrics ของคนอื่น) ไม่ต้องวาดใหม่ (ข้อความสดอัปเดตใน liveUpdate อยู่แล้ว)
  const sigObj = type === "agent" ? { a: S.agents.get(id), live: !!S.live.get(id), tasks: [...S.tasks.values()].filter((t) => t.assignedTo === id || t.history?.some((h) => h.agentId === id)).map((t) => [t.id, t.status, t.progress, t.attempts]) }
    : { t: S.tasks.get(id), job: S.jobs.get(S.tasks.get(id)?.jobId)?.goal, agents: [...S.agents.values()].map((x) => [x.id, x.name, x.status]) };
  const sig = JSON.stringify(sigObj);
  if (!box.hidden && box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  if (type === "agent") {
    const a = S.agents.get(id);
    if (!a) return closeDrawer();
    const task = a.currentTaskId ? S.tasks.get(a.currentTaskId) : null;
    const m = a.metrics || {}, c = a.computed || {};
    const live = S.live.get(a.id) || a.lastOutput || "";
    const mine = [...S.tasks.values()].filter((t) => t.assignedTo === a.id || t.history?.some((h) => h.agentId === a.id)).sort((a2, b2) => b2.createdAt - a2.createdAt).slice(0, 6);
    html = `<div class="d-head"><span class="avatar">${avatarHtml(a, 40)}</span>
        <div class="d-title"><h2 id="drawerTitle">${esc(a.name)}</h2><div class="role">${esc(a.roleLabel)}${a.nick && a.nick !== a.name ? ` (${esc(a.nick)})` : ""} · ${esc(a.model)} · <span class="chip ${a.status === "working" ? "running" : a.status === "paused" ? "paused" : "idle"}">${STATUS_TH[a.status]}</span></div></div>
        <div class="d-tools"><button type="button" class="btn small" data-screen="${a.id}" title="ข้อความที่สตรีม เครื่องมือที่ใช้ และผลตรวจ QA ของคนนี้">${icon("desktop", "sm")} หน้าจอการทำงาน</button>
        <button type="button" class="btn ghost small icon-only close" aria-label="ปิดรายละเอียด (Esc)">${icon("x")}</button></div></div>
      <div class="d-body">
        <div class="section"><h3>หน้าที่</h3><div class="duty">${esc(a.duties || "—")}</div><div class="r-sub" style="margin-top:4px">แก้ได้ที่ปุ่ม “ตั้งค่า AI” — กัปตันใช้หน้าที่นี้เลือกคนทำงาน</div></div>
        ${a.role === "captain" ? `<div class="section"><h3>บทบาท</h3><div class="body">รับโจทย์ แตกงาน มอบหมาย ติดตาม และรวบรวมผลลัพธ์ — ${esc(a.currentTaskTitle || "พร้อมรับโจทย์")}</div></div>` : `
        <div class="section"><h3>การควบคุม</h3><div class="controls">
          ${a.status === "paused"
            ? `<button type="button" class="btn small ok" data-resume="${a.id}">${icon("play", "sm")} ให้กลับมาทำงาน</button>`
            : `<button type="button" class="btn small danger" data-pause="${a.id}" data-name="${esc(a.name)}" data-tasktitle="${esc(task?.title || "")}">${icon("pause", "sm")} หยุดชั่วคราว</button>`}
          <span class="r-sub">${a.status === "paused" ? "งานที่เคยทำอยู่กลับเข้าคิวแล้ว" : task ? "งานที่ทำอยู่จะกลับเข้าคิวให้คนอื่น" : "ไม่มีงานในมือ"}</span>
        </div></div>`}
        <div class="section"><h3>งานปัจจุบัน</h3>
          ${task ? `${miniTaskRow(task)}
            <div class="prog" style="margin-top:8px" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pctN(task.progress)}" aria-label="ความคืบหน้า ${esc(task.title)}"><i id="dBar" style="width:${pctN(task.progress)}%"></i></div>
            <div class="prog-meta"><span class="pct" id="dPct">${pct(task.progress)}</span><span class="tool-chip${task.activeTool ? "" : " hidden"}" id="dToolChip">${toolChip(task.activeTool)}</span><span class="phase" id="dPhase">${esc(task.phase || "")}</span></div>
            <div style="margin-top:10px">${handoffControls(task, a.id)}</div>
            <div class="controls" style="margin-top:8px"><button type="button" class="btn small danger" data-cancel="${task.id}" data-tasktitle="${esc(task.title)}" data-name="${esc(a.name)}">${icon("stop", "sm")} ยกเลิกงานนี้</button></div>`
            : `<div class="muted">ไม่มีงานในมือ</div>`}
        </div>
        <div class="section"><h3>สิ่งที่กำลังทำ (สด)</h3><pre class="stream ${a.status === "working" ? "live" : ""}" id="streamBox">${esc(live || (a.status === "working" ? "กำลังเริ่ม…" : "—"))}</pre></div>
        <div class="section"><h3>ตัวชี้วัด</h3><div class="kv">
          <div>งานเสร็จ <b>${m.tasksDone ?? 0}</b></div><div>ล้มเหลว <b>${m.tasksFailed ?? 0}</b></div>
          <div>เวลาเฉลี่ย <b>${fmtMs(c.avgDurationMs)}</b></div><div>อัตราใช้งาน <b>${pct(c.utilization)}</b></div>
          <div>โทเคนเข้า <b>${fmtK(m.inputTokens)}</b></div><div>โทเคนออก <b>${fmtK(m.outputTokens)}</b></div>
          <div>ต้นทุน <b>${usd(m.costUsd)}</b></div><div>คุณภาพ QA <b>${c.avgQuality ?? "—"}</b></div>
          <div>รับงานต่อ <b>${m.handoffsIn ?? 0}</b></div><div>ส่งงานต่อ <b>${m.handoffsOut ?? 0}</b></div>
          <div>ใช้เครื่องมือ <b id="dAgentTools">${m.toolCalls || 0}</b></div><div>เครื่องมือตอนนี้ <b id="dAgentTool">${toolChip(a.activeTool) || "—"}</b></div>
        </div></div>
        <div class="section"><h3>เครื่องมือประจำตำแหน่ง</h3><div class="body">${(a.tools || []).length ? a.tools.map((n) => `<span class="tool-chip still">${toolChip(n)}</span>`).join(" ") : `<span class="muted">ไม่มี — ใช้ความรู้ในโมเดลอย่างเดียว</span>`}</div></div>
        <div class="section"><h3>งานล่าสุดของคนนี้</h3><div class="mini-list">${mine.length ? mine.map(miniTaskRow).join("") : `<div class="muted">—</div>`}</div></div>
      </div>`;
  } else {
    const t = S.tasks.get(id);
    if (!t) return closeDrawer();
    const ri = roleInfo(t.role);
    const job = S.jobs.get(t.jobId);
    const who = t.assignedTo ? S.agents.get(t.assignedTo) : null;
    const active = ["queued", "assigned", "running"].includes(t.status);
    const live = t.status === "running" && who ? S.live.get(who.id) || "" : "";
    const deps = (t.dependsOn || []).map((d) => S.tasks.get(d)).filter(Boolean);
    const face = who || S.agents.get(lastAgentOf(t)); // ใบหน้าของคนที่ทำ/เคยทำงานนี้ · ยังไม่มีใคร → อีโมจิประจำตำแหน่ง
    html = `<div class="d-head"><span class="avatar">${face ? avatarHtml(face, 40) : `<span class="avatar-emoji" style="width:40px;height:40px;border-color:${ri.color}">${ri.emoji}</span>`}</span>
        <div class="d-title"><h2 id="drawerTitle" title="${esc(t.title)}">${esc(t.title)}</h2><div class="role">${esc(ri.label)} · ${who ? `ผู้รับ: ${esc(who.name)}` : "ยังไม่มอบหมาย"} · รอบที่ ${t.attempts} · <span class="chip ${esc(t.status)}">${STATUS_TH[t.status]}</span></div></div>
        <div class="d-tools">${who ? `<button type="button" class="btn small" data-screen="${who.id}" title="หน้าจอการทำงานของ ${esc(who.name)}">${icon("desktop", "sm")} หน้าจอ</button>` : ""}
        <button type="button" class="btn ghost small icon-only close" aria-label="ปิดรายละเอียด (Esc)">${icon("x")}</button></div></div>
      <div class="d-body">
        <div class="section"><h3>ไทม์ไลน์ 5 ขั้น</h3>${timelineHtml(t, { withLabel: true })}</div>
        <div class="section"><h3>โจทย์หลัก</h3><div class="body">${esc(job?.goal || "")}</div></div>
        <div class="section"><h3>รายละเอียดงาน</h3><div class="body">${esc(t.description)}</div>
          ${deps.length ? `<div class="r-sub" style="margin-top:4px">รอผลจาก: ${deps.map((d) => esc(d.title)).join(", ")}</div>` : ""}</div>
        ${t.status === "running" ? `<div class="section"><h3>ความคืบหน้า</h3><div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pctN(t.progress)}" aria-label="ความคืบหน้า ${esc(t.title)}"><i id="dBar" style="width:${pctN(t.progress)}%"></i></div>
          <div class="prog-meta"><span class="pct" id="dPct">${pct(t.progress)}</span><span class="tool-chip${t.activeTool ? "" : " hidden"}" id="dToolChip">${toolChip(t.activeTool)}</span><span class="phase" id="dPhase">${esc(t.phase || "")}</span> · ใช้เครื่องมือ <span id="dTools">${t.toolCalls || 0}</span> ครั้ง</div></div>` : ""}
        <div class="section"><h3>ควบคุม</h3>
          ${active ? `${handoffControls(t, t.assignedTo)}<div class="controls" style="margin-top:8px"><button type="button" class="btn small danger" data-cancel="${t.id}" data-tasktitle="${esc(t.title)}" data-name="${esc(who?.name || "")}">${icon("stop", "sm")} ยกเลิกงาน</button></div>`
            : `<div class="controls"><button type="button" class="btn small" data-retry="${t.id}">${icon("refresh", "sm")} ทำใหม่</button></div><details class="more"><summary>${icon("chevron-right", "sm")} ส่งต่อให้คนอื่นทำใหม่</summary>${handoffControls(t, t.assignedTo)}</details>`}
        </div>
        ${patchSection(t)}
        ${(t.deliverables || []).length ? `<div class="section"><h3>${icon("photo")} ไฟล์ที่สร้าง (${t.deliverables.length})</h3>${fileThumbs(t.deliverables)}</div>` : ""}
        ${t.review ? `<div class="section"><h3>ผลตรวจ QA</h3>${reviewBox(t.review)}</div>` : ""}
        <div class="section"><h3>${t.status === "running" ? "ผลงานที่กำลังเขียน (สด)" : "ผลงาน"}</h3>${t.status === "running" ? `<pre class="stream live" id="streamBox">${esc(live || "กำลังเริ่ม…")}</pre>` : t.output ? `<div class="md compact">${mdToHtml(t.output, t.jobId)}</div>` : `<div class="muted">—</div>`}</div>
        <div class="section"><h3>ประวัติ</h3><div class="timeline-list">${(t.history || []).slice(-12).map((h) => `<div><time>${fmtTime(h.t)}</time><span>${esc(h.note || h.type)}${h.agentId ? ` — ${esc(agentName(h.agentId))}` : ""}</span></div>`).join("")}</div></div>
      </div>`;
  }
  box.innerHTML = html;
  box.hidden = false;
  const toSel = $("#drawer .controls .to"), reasonIn = $("#drawer .controls .reason");
  if (toSel && keep.to && [...toSel.options].some((o) => o.value === keep.to)) toSel.value = keep.to;
  if (reasonIn && keep.reason) reasonIn.value = keep.reason;
  const noteIn = $("#drawer .patch-controls .note"); if (noteIn && keep.note) noteIn.value = keep.note;
  const sb = $("#streamBox"); if (sb) sb.scrollTop = sb.scrollHeight;
  $$("#drawer details").forEach((d) => { if (keep.openDetails.includes(d.querySelector("summary")?.textContent.trim())) d.open = true; });
  const body = $("#drawer .d-body"); if (body && keep.scrollTop) body.scrollTop = keep.scrollTop;
  if (focusKey) { // วาดใหม่ขณะผู้ใช้โฟกัสอยู่ในกล่อง → คืนโฟกัสให้ปุ่ม/ช่อง/summary เดิมถ้ายังมี
    const same = $$("#drawer button, #drawer input, #drawer select, #drawer summary").find((el) => (el.className || "") + "|" + JSON.stringify(el.dataset) === focusKey);
    if (same) same.focus({ preventScroll: true });
  }
}

/** อัปเดตแถว/การ์ดที่แสดงความคืบหน้า โดยไม่วาดใหม่ทั้งหมด */
function patchProgress(root, d) {
  if (!root) return;
  const i = root.querySelector(".prog > i"); if (i) i.style.width = `${pctN(d.progress)}%`;
  const bar = root.querySelector(".prog[role=progressbar]"); if (bar) bar.setAttribute("aria-valuenow", pctN(d.progress));
  const p = root.querySelector(".pct"); if (p) p.textContent = pct(d.progress);
  const ph = root.querySelector(".phase"); if (ph) ph.textContent = d.phase || "";
  const chip = root.querySelector("[data-toolchip]");
  if (chip && "tool" in d) { chip.innerHTML = toolChip(d.tool); chip.classList.toggle("hidden", !d.tool); }
}
/** อัปเดตเฉพาะส่วนที่เปลี่ยนบ่อย (ข้อความสด / เฟส / % / เครื่องมือที่ใช้) */
function liveUpdate(d) {
  patchProgress($(`#tab-tasks .task-row[data-task="${d.taskId}"]`), d);
  const rr = $(`#roster .roster-row[data-agent="${d.agentId}"]`);
  if (rr) { const c = rr.querySelector("[data-rchip]"); if (c) c.textContent = `กำลังทำ ${pct(d.progress)}`; const tc = rr.querySelector("[data-toolchip]"); if (tc && "tool" in d) { tc.innerHTML = toolChip(d.tool); tc.classList.toggle("hidden", !d.tool); } }
  if (!S.selected) return;
  const sel = S.selected;
  const match = (sel.type === "agent" && sel.id === d.agentId) || (sel.type === "task" && sel.id === d.taskId);
  if (!match) return;
  const sb = $("#streamBox");
  if (sb) { sb.textContent = d.text || ""; sb.classList.add("live"); sb.scrollTop = sb.scrollHeight; }
  const ph = $("#dPhase"); if (ph) ph.textContent = d.phase || "";
  const pc = $("#dPct"); if (pc) pc.textContent = pct(d.progress);
  const bar = $("#dBar"); if (bar) { bar.style.width = `${pctN(d.progress)}%`; bar.parentElement?.setAttribute("aria-valuenow", pctN(d.progress)); }
  const chip = $("#dToolChip"); if (chip && "tool" in d) { chip.innerHTML = toolChip(d.tool); chip.classList.toggle("hidden", !d.tool); }
  const dt = $("#dTools"); if (dt && d.toolCalls != null) dt.textContent = d.toolCalls;
  const at = $("#dAgentTools"); if (at && d.agentToolCalls != null) at.textContent = d.agentToolCalls;
  const atool = $("#dAgentTool"); if (atool && "tool" in d) atool.innerHTML = toolChip(d.tool) || "—";
  const mini = $(`#drawer .mini-row[data-open-task="${d.taskId}"] .chip`); if (mini) mini.textContent = `กำลังทำ ${pct(d.progress)}`;
}

// ---------------------------------------------------------------------------
// Toast (มุมขวาบน ปิดเองได้ ค้างนานขึ้นเมื่อเป็นข้อผิดพลาด)
// ---------------------------------------------------------------------------
function toast(msg, kind = "", ms) {
  const box = $("#toasts");
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.setAttribute("role", kind === "bad" ? "alert" : "status");
  el.innerHTML = `${icon(kind === "ok" ? "circle-check" : kind === "bad" ? "circle-x" : kind === "warn" ? "alert" : "info")}<div class="msg"></div><button type="button" class="close" aria-label="ปิดข้อความ">${icon("x")}</button>`;
  el.querySelector(".msg").textContent = msg;
  el.querySelector(".close").addEventListener("click", () => el.remove());
  box.appendChild(el);
  while (box.children.length > 4) box.firstChild.remove();
  const life = ms || (kind === "bad" ? 9000 : 5000);
  let timer = setTimeout(() => el.remove(), life);
  el.addEventListener("mouseenter", () => clearTimeout(timer));
  el.addEventListener("mouseleave", () => { timer = setTimeout(() => el.remove(), 2500); });
}

// ---------------------------------------------------------------------------
// หน้าจอการทำงานจริง (dialog ต่อคน) — ข้อมูลทั้งหมดมาจาก event จริง
// ---------------------------------------------------------------------------
function recordToolStep(ts, d) { // start → input (คำค้น/URL/คำสั่ง) → result (สรุปผล) ต่อการใช้เครื่องมือ 1 ครั้ง
  const log = S.toolLog.get(d.taskId) || [];
  if (d.toolStep === "start") log.push({ t: ts, tool: d.tool, input: "", result: "", ok: null, file: null });
  else {
    const e = [...log].reverse().find((x) => x.tool === d.tool && (d.toolStep === "input" ? !x.input : !x.result));
    if (e) { if (d.toolStep === "input") e.input = d.toolInput || ""; else { e.result = d.toolResult || ""; e.ok = d.toolOk !== false; if (d.toolFile) e.file = d.toolFile; } }
    else log.push({ t: ts, tool: d.tool, input: d.toolInput || "", result: d.toolResult || "", ok: d.toolOk ?? null, file: d.toolFile || null });
  }
  if (log.length > 60) log.splice(0, log.length - 60);
  S.toolLog.set(d.taskId, log);
}
const ENTRY_TH = { queued: "รอคิว", assigned: "รับงานแล้ว", running: "กำลังทำ", review: "รอตรวจ", done: "เสร็จ", failed: "ล้มเหลว", cancelled: "ยกเลิก" };
let screenRenderedAt = 0, screenTimer = 0;
function openScreen(agentId) {
  if (!agentId || !S.agents.has(agentId)) return;
  const dlg = $("#screen");
  const first = !S.screen;
  S.screen = agentId; S.screenStick = true;
  renderScreen(true);
  if (first) openModal(dlg, "#screen [data-close-screen]");
}
function closeScreen() { S.screen = null; const dlg = $("#screen"); dlg.dataset.agent = ""; if (dlg.open) dlg.close(); dlg.innerHTML = ""; }
/** งานของคนนี้เรียงใหม่→เก่า (งานปัจจุบันก่อน) */
function tasksOf(agentId) {
  const a = S.agents.get(agentId);
  const mine = [...S.tasks.values()].filter((t) => t.assignedTo === agentId || t.history?.some((h) => h.agentId === agentId)).sort((x, y) => (y.startedAt || y.createdAt) - (x.startedAt || x.createdAt));
  const cur = a?.currentTaskId ? S.tasks.get(a.currentTaskId) : null;
  return cur ? [cur, ...mine.filter((t) => t.id !== cur.id)] : mine;
}
function renderScreen(force = false) {
  if (!S.screen) return;
  const wait = 100 - (performance.now() - screenRenderedAt); // ≤10 ครั้ง/วินาที แม้ stream จะถี่
  if (!force && wait > 0) { if (!screenTimer) screenTimer = setTimeout(() => { screenTimer = 0; mark("screen"); }, wait); return; }
  screenRenderedAt = performance.now();
  const box = $("#screen"), a = S.agents.get(S.screen);
  if (!a) return closeScreen();
  const list = tasksOf(a.id), t = list[0] || null;
  const isCap = a.role === "captain";
  const jobs = isCap ? [...S.jobs.values()].sort((x, y) => y.createdAt - x.createdAt) : [];
  const capJob = isCap ? jobs.find((j) => ["planning", "synthesizing"].includes(j.status)) || jobs.find((j) => j.status === "done" && j.result) || jobs[0] || null : null;
  const working = isCap ? a.status === "working" : a.status === "working" && t && t.assignedTo === a.id && ["assigned", "running"].includes(t.status);
  const live = working ? S.live.get(a.id) || "" : "";
  const body = isCap
    ? (working ? `${a.currentTaskTitle || ""}\n${a.phase || ""}` : capJob?.result || a.lastOutput || "—")
    : working ? live || "กำลังเริ่ม…" : t ? t.output || S.live.get(a.id) || a.lastOutput || "—" : a.lastOutput || "—";
  const tools = t ? S.toolLog.get(t.id) || [] : [];
  const termEl = box.querySelector(".scr-term");
  const stick = termEl ? termEl.scrollTop + termEl.clientHeight >= termEl.scrollHeight - 8 : true;
  if (box.dataset.agent !== a.id) {
    box.dataset.agent = a.id;
    box.innerHTML = `<div class="modal">
      <div class="m-head"><span class="avatar">${avatarHtml(a, 32)}</span>
        <div><h2 id="screenTitle">${esc(a.name)} <span class="m-sub">${esc(a.roleLabel)}</span></h2><div class="m-sub" id="scrStatus"></div></div>
        <button type="button" class="btn ghost icon-only close" data-close-screen aria-label="ปิดหน้าจอการทำงาน (Esc)">${icon("x")}</button></div>
      <div class="m-body">
        <div class="section scr-task"><h3>งาน</h3><div id="scrTask"></div></div>
        <div class="section"><h3 id="scrTermTitle">ข้อความที่สตรีมออกมา (สด)</h3><div class="scr-term"><pre id="scrTerm"></pre><div class="md compact hidden" id="scrMd"></div></div></div>
        <div class="section"><h3>การใช้เครื่องมือตามลำดับ</h3><ol class="tool-log" id="scrTools"></ol></div>
        <div class="section hidden" id="scrFilesBox"><h3>${icon("photo")} ภาพที่เพิ่งสร้าง</h3><div id="scrFiles"></div></div>
        <div class="section"><h3>ผลตรวจ QA</h3><div id="scrReview"></div></div>
        <div class="section"><h3>งานย้อนหลังของคนนี้</h3><ul class="scr-hist" id="scrHist"></ul></div>
      </div></div>`;
  }
  $("#scrStatus").textContent = `${STATUS_TH[a.status]} · ${a.model}${a.metrics ? ` · เสร็จแล้ว ${a.metrics.tasksDone} งาน · ใช้เครื่องมือ ${a.metrics.toolCalls || 0} ครั้ง` : ""}`;
  $("#scrTask").innerHTML = isCap
    ? (working
      ? `<div><b>งานปัจจุบัน:</b> ${esc(a.currentTaskTitle || "โจทย์ของทีม")} <span class="chip running">${STATUS_TH[a.status]}</span></div><div class="r-sub">เฟส: ${esc(a.phase || "—")}</div>`
      : capJob
        ? `<div><b>โจทย์ล่าสุด:</b> ${esc(capJob.goal)} <span class="chip ${esc(capJob.status)}">${esc(STATUS_TH[capJob.status] || capJob.status)}</span></div><div class="r-sub">${capJob.taskIds?.length || 0} งานย่อย · ${fmtMs(capJob.durationMs)} · ${fmtUsd(capJob.costUsd)}</div>`
        : `<div class="muted">ยังไม่มีโจทย์</div>`)
    : t
    ? `<div><b>${working ? "งานปัจจุบัน" : "งานล่าสุด"}:</b> ${esc(t.title)}${t.attempts > 1 ? ` <span class="chip">รอบที่ ${t.attempts}</span>` : ""} <span class="chip ${esc(t.status)}">${ENTRY_TH[t.status] || esc(t.status)}</span></div>
       <div class="r-sub">เฟส: ${esc(t.phase || "—")} · ${pct(t.progress)}${t.activeTool ? ` · <span class="tool-chip">${toolChip(t.activeTool)}</span>` : ""}${t.toolCalls ? ` · ใช้เครื่องมือ ${t.toolCalls} ครั้ง` : ""}</div>
       ${["assigned", "running"].includes(t.status) ? `<div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pctN(t.progress)}" aria-label="ความคืบหน้า ${esc(t.title)}"><i style="width:${pctN(t.progress)}%"></i></div>` : ""}`
    : `<div class="muted">${working ? "กำลังเริ่มงาน…" : "ยังไม่มีงาน"}</div>`;
  $("#scrTermTitle").textContent = isCap ? (working ? "สิ่งที่กัปตันกำลังทำ (สด)" : "ผลสรุปของโจทย์ล่าสุด") : working ? "ข้อความที่สตรีมออกมา (สด)" : "ผลงาน";
  const pre = $("#scrTerm"); if (pre.textContent !== body) pre.textContent = body; pre.classList.toggle("live", !!working);
  const termBox = $("#screen .scr-term"); termBox.classList.toggle("done", !working);
  const mdBox = $("#scrMd"); const mdKey = working ? "" : body;
  if (mdBox.dataset.key !== mdKey) { mdBox.dataset.key = mdKey; mdBox.innerHTML = working || !body || body === "—" ? "" : mdToHtml(body, t?.jobId); }
  mdBox.classList.toggle("hidden", !!working || !mdBox.innerHTML); pre.classList.toggle("hidden", !working && !!mdBox.innerHTML);
  if (stick) { const w = $("#screen .scr-term"); w.scrollTop = w.scrollHeight; }
  $("#scrTools").innerHTML = tools.length
    ? tools.map((x) => `<li><div>${fmtTime(x.t)} ${toolChip(x.tool)}${x.ok === false ? " · ไม่สำเร็จ" : ""}</div>${x.input ? `<code>${esc(x.input)}</code>` : ""}${x.result ? `<div class="res">→ ${esc(x.result)}</div>` : ""}${x.file?.url ? `<a href="${esc(x.file.url)}" target="_blank" rel="noopener"><img class="mini" src="${esc(x.file.url)}" alt="${esc(x.file.name || "")}" loading="lazy"></a>` : ""}</li>`).join("")
    : `<li class="muted" style="list-style:none;margin-left:-20px">${t ? t.toolCalls ? `ใช้เครื่องมือ ${t.toolCalls} ครั้ง — รายละเอียด (คำค้น/คำสั่ง) มีเฉพาะขณะดูสดตั้งแต่เปิดหน้า` : "ยังไม่ได้ใช้เครื่องมือในงานนี้" : "—"}</li>`;
  const files = t?.deliverables || [];
  $("#scrFilesBox").classList.toggle("hidden", !files.length);
  const key = files.map((f) => f.path).join("|");
  if ($("#scrFiles").dataset.key !== key) { $("#scrFiles").dataset.key = key; $("#scrFiles").innerHTML = files.length ? fileThumbs(files, { size: 150 }) : ""; }
  $("#scrReview").innerHTML = t?.review ? reviewBox(t.review) : `<div class="muted">${working ? "รอ QA ตรวจเมื่อเสร็จ" : "—"}</div>`;
  $("#scrReview").closest(".section")?.classList.toggle("hidden", !t?.review && !working);
  $("#scrHist").innerHTML = isCap
    ? (jobs.length ? jobs.slice(0, 6).map((j) => `<li>${fmtTime(j.finishedAt || j.createdAt)} · ${esc(trunc(j.goal, 48))} · ${esc(STATUS_TH[j.status] || j.status)}${j.costUsd ? ` · ${fmtUsd(j.costUsd)}` : ""}</li>`).join("") : `<li>—</li>`)
    : list.length > 1
    ? list.slice(1, 7).map((x) => `<li>${fmtTime(x.finishedAt || x.startedAt || x.createdAt)} · ${esc(x.title)}${x.attempts > 1 ? ` (รอบ ${x.attempts})` : ""} · ${ENTRY_TH[x.status] || esc(x.status)}${x.review ? ` · QA ${x.review.score}` : ""}</li>`).join("")
    : `<li>—</li>`;
}

// ---------------------------------------------------------------------------
// รูปแทนตัว = ใบหน้าตัวละคร 3 มิติของคนนั้น (docs/09-office3d.md §8)
//   1) ไฟล์ที่ผู้ใช้วางเอง public/office3d/portraits/<jobId>.png — GET /api/portraits บอกว่ามีไฟล์ไหน
//   2) ภาพศีรษะที่ฉาก 3 มิติเรนเดอร์จากโมเดล (postMessage office3d:portraits) — จำใน localStorage
//   3) ไม่มีทั้งสองอย่าง → อีโมจิประจำตำแหน่ง
// ---------------------------------------------------------------------------
const PORTRAIT_CACHE = "grock.portraits";
const PORTRAIT_KEY = /^[\w-]{1,64}$/;
const portraits = { files: {}, rendered: {}, blobs: [], bad: new Set(), gen: 0 };
function portraitOf(a) {
  const keys = [a.jobId, a.id].filter(Boolean);
  for (const src of [...keys.map((k) => portraits.files[k]), ...keys.map((k) => portraits.rendered[k])]) if (src && !portraits.bad.has(src)) return src;
  return null;
}
const avatarHtml = (a, size = 30) => {
  const src = portraitOf(a);
  return src
    ? `<img class="avatar-face" data-face="${esc(a.id)}" data-size="${size}" src="${esc(src)}" width="${size}" height="${size}" alt="" draggable="false" style="border-color:${a.color || "var(--line)"}">`
    : `<span class="avatar-emoji" data-face="${esc(a.id)}" data-size="${size}" style="width:${size}px;height:${size}px;border-color:${a.color || "var(--line)"}">${a.emoji || "👤"}</span>`;
};
/** สลับรูปแทนตัวที่แสดงอยู่แล้วทั้งหน้าให้ตรงกับภาพล่าสุด โดยไม่ render แผงใหม่ (ช่องที่พิมพ์ค้างในตั้งค่าไม่หาย) */
function refreshFaces() {
  $$("[data-face]").forEach((el) => {
    const a = S.agents.get(el.dataset.face); if (!a) return;
    const want = portraitOf(a);
    if (el.tagName === "IMG" ? el.getAttribute("src") === want : !want) return;
    el.outerHTML = avatarHtml(a, Number(el.dataset.size) || 30);
  });
}
const preload = (src) => new Promise((ok) => { const im = new Image(); im.onload = () => (im.decode ? im.decode().then(() => ok(true), () => ok(true)) : ok(true)); im.onerror = () => ok(false); im.src = src; });
function dataUrlToBlobUrl(u) {
  const m = /^data:(image\/(?:png|webp|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(u); if (!m) return null;
  const bin = atob(m[2]), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: m[1] }));
}
async function setRenderedPortraits(map, { save = true } = {}) {
  const gen = ++portraits.gen, next = {}, made = [];
  for (const [k, v] of Object.entries(map || {})) {
    if (!PORTRAIT_KEY.test(k) || typeof v !== "string" || v.length > 2_000_000) continue;
    const url = dataUrlToBlobUrl(v); if (!url) continue;
    made.push(url);
    if (await preload(url)) next[k] = url;
  }
  if (gen !== portraits.gen) { made.forEach((u) => URL.revokeObjectURL(u)); return; }
  const old = portraits.blobs;
  portraits.rendered = next; portraits.blobs = made;
  refreshFaces();
  setTimeout(() => old.forEach((u) => URL.revokeObjectURL(u)), 1000);
  if (save) try {
    const keep = Object.fromEntries(Object.entries(map || {}).filter(([k]) => next[k]));
    if (Object.keys(keep).length) localStorage.setItem(PORTRAIT_CACHE, JSON.stringify(keep)); else localStorage.removeItem(PORTRAIT_CACHE);
  } catch { /* storage เต็ม/ถูกปิด */ }
}
async function initPortraits() {
  document.addEventListener("error", (e) => {
    const el = e.target;
    if (!(el instanceof HTMLImageElement) || !el.classList.contains("avatar-face")) return;
    portraits.bad.add(el.getAttribute("src")); refreshFaces();
  }, true);
  try { const cached = JSON.parse(localStorage.getItem(PORTRAIT_CACHE) || "null"); if (cached) setRenderedPortraits(cached, { save: false }); } catch { /* แคชเสีย */ }
  try {
    const res = await fetch("/api/portraits", { cache: "no-store" });
    if (!res.ok) return;
    const files = {};
    for (const [k, src] of Object.entries((await res.json()).portraits || {})) {
      if (PORTRAIT_KEY.test(k) && typeof src === "string" && src.startsWith("/office3d/portraits/") && (await preload(src))) files[k] = src;
    }
    portraits.files = files; refreshFaces();
  } catch { /* ออฟไลน์ — ใช้อีโมจิ/ภาพจากฉาก */ }
}

// ---------------------------------------------------------------------------
// ฉากออฟฟิศ 3 มิติ (iframe) — แม่ → ลูก {type:"office3d", cmd, args} · ลูก → แม่ {type:"office3d:…", data}
// ---------------------------------------------------------------------------
const office = {
  frame: $("#office3d"),
  ready: false,
  send(cmd, ...args) { if (this.ready && this.frame?.contentWindow) this.frame.contentWindow.postMessage({ type: "office3d", cmd, args }, location.origin); },
};
const STAGE_KEY = "grock.stage";
const STAGE_SIZE_KEY = "grock.stageSize"; // ขนาดฉาก: s เล็ก (แถบเตี้ย) · m กลาง (ค่าเริ่มต้น) · l ใหญ่ (สูงเต็มจอ) — ความสูงจริงอยู่ที่ .stage-card[data-size] ใน styles.css
function setStageSize(size, { save = true, reveal = false } = {}) {
  if (!["s", "m", "l"].includes(size)) size = "m";
  const card = $("#stageCard"); if (!card) return;
  card.dataset.size = size;
  $$("#stageSize [data-stage-size]").forEach((b) => { const on = b.dataset.stageSize === size; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });
  if (save) store.set(STAGE_SIZE_KEY, size);
  if (reveal && size === "l") card.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); // ให้เห็นฉากเต็มใบทันที
}
function setStage(open, { save = true } = {}) {
  const card = $("#stageCard"), btn = $("#stageToggle");
  card.classList.toggle("collapsed", !open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.innerHTML = open ? `${icon("collapse")}<span>ยุบ</span>` : `${icon("expand")}<span>ขยายฉาก</span>`;
  btn.title = open ? "ยุบฉาก 3 มิติเพื่อให้เห็นตารางงานมากขึ้น" : "ขยายฉาก 3 มิติ";
  $("#camReset").classList.toggle("hidden", !open);
  $("#stageSize")?.classList.toggle("hidden", !open);
  if (open && office.frame && !office.frame.getAttribute("src") && office.frame.dataset.src) office.frame.src = office.frame.dataset.src;
  office.send("pause", !open); // หยุดเรนเดอร์ขณะยุบ ประหยัดเครื่อง
  if (save) store.set(STAGE_KEY, open ? "open" : "closed");
}
function initOffice() {
  $("#camReset")?.addEventListener("click", () => office.send("resetView"));
  $("#stageToggle")?.addEventListener("click", () => setStage($("#stageCard").classList.contains("collapsed")));
  $("#stageSize")?.addEventListener("click", (e) => { const b = e.target.closest("[data-stage-size]"); if (b) setStageSize(b.dataset.stageSize, { reveal: true }); });
  setStageSize(store.get(STAGE_SIZE_KEY, "m"), { save: false });
  if (office.frame && !matchMedia("(pointer: coarse)").matches && office.frame.dataset.src) office.frame.src = office.frame.dataset.src; // เดสก์ท็อป: โหลดฉากเสมอ (ภาพใบหน้า)
  const savedStage = store.get(STAGE_KEY, null);
  setStage(savedStage ? savedStage !== "closed" : window.innerHeight >= 720 && !matchMedia("(pointer: coarse)").matches, { save: false });
  window.addEventListener("message", (e) => {
    if (!office.frame || e.source !== office.frame.contentWindow || e.origin !== location.origin) return; // รับเฉพาะจาก iframe ของเราเอง
    const d = e.data || {};
    if (d.type === "office3d:ready") { office.ready = true; if ($("#stageCard").classList.contains("collapsed")) office.send("pause", true); return; }
    if (d.type === "office3d:screen") { if (d.data?.agentId) openScreen(d.data.agentId); return; }
    if (d.type === "office3d:portraits") { setRenderedPortraits(d.data); return; }
    if (d.type === "office3d:select") {
      const id = d.data?.agentId || null;
      S.sceneSel = id;
      if (id) { if (S.agents.has(id)) openDrawer("agent", id, $(`#roster .roster-row[data-agent="${id}"]`)); } else closeDrawer();
    }
  });
}

// ---------------------------------------------------------------------------
// Dialogs: <dialog> ขังโฟกัสให้เอง — ที่นี่ย้ายโฟกัสเข้า/คืนให้ผู้เปิด และกล่องยืนยันสำหรับการกระทำที่เสียเงิน/ย้อนไม่ได้
// ---------------------------------------------------------------------------
function openModal(dlg, focusSel, returnTo) {
  if (!dlg.open) { dlg._returnFocus = returnTo || document.activeElement; dlg.showModal(); }
  setTimeout(() => { const el = (focusSel && $(focusSel)) || dlg.querySelector("button, [href], input, select, textarea"); el?.focus(); }, 0); // setTimeout ไม่ใช่ rAF: แท็บเบื้องหลังก็ยังย้ายโฟกัส
}
for (const id of ["settings", "screen", "confirm", "help", "search", "plan", "longplan", "digest"]) {
  const dlg = $(`#${id}`);
  dlg.addEventListener("close", () => { const rf = dlg._returnFocus; dlg._returnFocus = null; if (rf && rf.isConnected && !document.querySelector("dialog[open]")) rf.focus(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) requestClose(id); }); // คลิกฉากหลัง
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); requestClose(id); }); // Esc
}
function requestClose(id) {
  if (id === "settings") return closeSettings();
  if (id === "screen") return closeScreen();
  if (id === "confirm") return resolveConfirm("cancel");
  if (id === "help" || id === "search" || id === "plan" || id === "longplan" || id === "digest") { const d = $(`#${id}`); if (d.open) d.close(); } // ปิดการ์ดแผน = เก็บที่แก้ไว้ในหน้านี้ (planEd) เปิดใหม่ได้
}

// ---------------------------------------------------------------------------
// ค้นหาทั้งระบบ (GET /api/search — docs/16-data.md §5): ปุ่มแว่นขยาย / Ctrl+K · พิมพ์ ≥ 2 ตัวอักษร หน่วง 250 ms
// ผลแยกชนิด (โจทย์ · งานย่อย · ไฟล์ผลงาน · งานค้าง · งานประจำ) · ไฮไลต์คำค้นหลัง escape · ↑↓ เลือก Enter เปิด
// ---------------------------------------------------------------------------
const SEARCH_KIND = { job: ["โจทย์", "clipboard-list"], task: ["งานย่อย", "users"], file: ["ไฟล์ผลงาน", "file-text"], backlog: ["งานค้าง", "clipboard-check"], routine: ["งานประจำ", "clock"] };
const SEARCH_STATUS = { done: "เสร็จ", failed: "ล้มเหลว", running: "กำลังทำ", planning: "วางแผน", synthesizing: "กำลังสรุป", cancelled: "ยกเลิก", review: "รอตรวจ", open: "ค้าง", doing: "กำลังทำ", enabled: "เปิด", disabled: "ปิด" };
/** escape ทุกส่วนก่อน แล้วค่อยครอบคำที่ตรง (ไม่สนตัวพิมพ์) ด้วย <mark> — ข้อความจากผลงาน/ไฟล์ไม่มีทางกลายเป็น HTML */
function highlight(text, q) {
  const t = String(text || ""), lt = t.toLowerCase(), lq = String(q || "").toLowerCase();
  if (!lq || lt.length !== t.length) return esc(t); // ตัวพิมพ์เล็กที่ยาวไม่เท่าเดิม (อักษรพิเศษ) — ไม่ไฮไลต์ดีกว่าไฮไลต์ผิดตำแหน่ง
  let out = "", i = 0, j;
  while ((j = lt.indexOf(lq, i)) >= 0) { out += `${esc(t.slice(i, j))}<mark>${esc(t.slice(j, j + lq.length))}</mark>`; i = j + lq.length; }
  return out + esc(t.slice(i));
}
let searchTimer = 0, searchSeq = 0;
function openSearch() {
  const dlg = $("#search");
  if (!dlg.firstChild) {
    dlg.innerHTML = `<div class="modal search-modal"><div class="m-head"><label class="search-field" for="searchInput">${icon("search")}<span class="sr-only">ค้นหาทั้งระบบ</span><input id="searchInput" type="search" placeholder="ค้นหาโจทย์ ผลงาน ไฟล์ งานค้าง งานประจำ…" autocomplete="off" spellcheck="false" maxlength="100" aria-describedby="searchHint" aria-controls="searchResults" /></label><button type="button" class="btn ghost icon-only close" data-close-search aria-label="ปิด">${icon("x")}</button></div>
      <div class="m-body search-results" id="searchResults" aria-live="polite"><div class="empty small">${icon("search")}<span>พิมพ์อย่างน้อย 2 ตัวอักษร — ค้นได้ทั้งภาษาไทยและอังกฤษ</span></div></div>
      <div class="m-foot search-foot" id="searchHint"><span><kbd>↑</kbd><kbd>↓</kbd> เลือก · <kbd>Enter</kbd> เปิด · <kbd>Esc</kbd> ปิด</span></div></div>`;
    $("#searchInput").addEventListener("input", (e) => { clearTimeout(searchTimer); const q = e.target.value.trim(); searchTimer = setTimeout(() => runSearch(q), 250); });
  }
  openModal(dlg, "#searchInput");
  setTimeout(() => $("#searchInput")?.select(), 0);
}
async function runSearch(q) {
  const box = $("#searchResults"); if (!box) return;
  const seq = ++searchSeq;
  if ([...q].length < 2) { box.innerHTML = `<div class="empty small">${icon("search")}<span>พิมพ์อย่างน้อย 2 ตัวอักษร — ค้นได้ทั้งภาษาไทยและอังกฤษ</span></div>`; return; }
  box.setAttribute("aria-busy", "true");
  try {
    const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { cache: "no-store", headers: { accept: "application/json" } });
    const d = await r.json().catch(() => ({}));
    if (seq !== searchSeq) return; // คำค้นใหม่กว่ามาแล้ว
    if (!r.ok) throw new Error(d.error || `ค้นหาไม่สำเร็จ (HTTP ${r.status})`);
    box.innerHTML = searchHtml(d);
  } catch (e) { if (seq === searchSeq) box.innerHTML = `<div class="empty small">${icon("circle-x")}<span>${esc(e.message)}</span></div>`; }
  finally { if (seq === searchSeq) box.removeAttribute("aria-busy"); }
}
function searchHtml(d) {
  if (!d.results?.length) return `<div class="empty small">${icon("search")}<span>ไม่พบ “${esc(d.q)}”</span></div>`;
  const groups = new Map();
  for (const x of d.results) { if (!groups.has(x.kind)) groups.set(x.kind, []); groups.get(x.kind).push(x); }
  return [...groups].map(([kind, list]) => {
    const [label, ic] = SEARCH_KIND[kind] || [kind, "search"];
    const more = (d.counts?.[kind] || 0) - list.length;
    return `<section class="sr-group" aria-label="${esc(label)}"><h3>${icon(ic, "sm")} ${esc(label)} <span class="count">${d.counts?.[kind] || list.length}</span></h3><ul>${list.map((x) => `<li><a class="sr-item" href="${esc(x.href)}"${x.kind === "file" ? ' target="_blank" rel="noopener"' : ""}>
      <span class="sr-title">${highlight(x.title, d.q)}</span>${x.snippet ? `<span class="sr-snip">${highlight(x.snippet, d.q)}</span>` : ""}
      <span class="sr-meta">${x.status ? `<span class="chip ${esc(x.status)}">${esc(SEARCH_STATUS[x.status] || x.status)}</span>` : ""}${x.ts ? `<span>${esc(new Date(x.ts).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }))}</span>` : ""}</span></a></li>`).join("")}</ul>${more > 0 ? `<p class="sr-more">อีก ${more} รายการ — พิมพ์ให้เจาะจงขึ้น</p>` : ""}</section>`;
  }).join("");
}
document.addEventListener("click", (e) => {
  const el = e.target instanceof Element ? e.target : null; if (!el) return;
  if (el.closest("#searchBtn")) { openSearch(); return; }
  if (el.closest("[data-close-search]")) { requestClose("search"); return; }
  const a = el.closest(".sr-item");
  if (a && a.getAttribute("href").startsWith("/#") && location.pathname === "/") { // ลิงก์ในหน้าเดียวกัน: ปิดกล่องแล้วให้ applyHash เปิดโจทย์/ผลงาน
    e.preventDefault();
    requestClose("search");
    const h = a.getAttribute("href").slice(1);
    if (location.hash === h) applyHash(); else location.hash = h;
  } else if (a) requestClose("search");
});
$("#search").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const items = $$("#searchResults .sr-item"); if (!items.length) return;
  const i = items.indexOf(document.activeElement);
  e.preventDefault();
  if (e.key === "ArrowDown") items[i < 0 ? 0 : Math.min(items.length - 1, i + 1)].focus();
  else if (i <= 0) $("#searchInput").focus(); else items[i - 1].focus();
});
function openHelp() {
  const dlg = $("#help");
  dlg.innerHTML = `<div class="modal"><div class="m-head"><h2 id="helpTitle">ช่วยเหลือและคีย์ลัด</h2><button type="button" class="btn ghost icon-only close" data-close-help aria-label="ปิด">${icon("x")}</button></div>
    <div class="m-body help-body">
      <section><h3>คีย์ลัด</h3><dl><dt><kbd>/</kbd></dt><dd>ไปที่ช่องพิมพ์โจทย์</dd><dt><kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>ค้นหาทั้งระบบ: โจทย์ ผลงาน ไฟล์ งานค้าง งานประจำ</dd><dt><kbd>?</kbd></dt><dd>เปิดหน้านี้</dd><dt><kbd>Esc</kbd></dt><dd>ปิดรายละเอียด/กล่องที่เปิดอยู่</dd><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>สลับแท็บ งาน · ตัวชี้วัด · บันทึก · ผลงาน (เมื่อโฟกัสอยู่ที่แท็บ)</dd><dt><kbd>Tab</kbd> <kbd>Enter</kbd></dt><dd>ทุกแถว/การ์ดเป็นปุ่ม เปิดรายละเอียดด้วยคีย์บอร์ดได้</dd></dl></section>
      <section><h3>ไทม์ไลน์ 5 ขั้นของงาน</h3><p>สั่งงาน → รับงาน → กำลังทำ → ตรวจ QA → เสร็จ — จุดเขียว = ผ่านแล้ว, จุดน้ำเงินเต้น = ขั้นปัจจุบัน, จุดแดง = ล้มเหลว/ยกเลิก</p></section>
      <section><h3>คะแนน QA</h3><p>ผู้ตรวจคุณภาพให้ 0–100 ต่อผลงาน ต่ำกว่าเกณฑ์ (ค่าเริ่มต้น 70 — โปรเจกต์ตั้งเองได้) จะส่งกลับให้คนเดิมแก้ ไม่เกิน 3 รอบ; สีเขียว = ผ่าน สีส้ม = ไม่ผ่านเกณฑ์</p></section>
      <section><h3>รอการอนุมัติของคุณ</h3><p>patch ที่นักพัฒนาแก้ไฟล์จริง (แท็บงาน → แถว “patch รออนุมัติ”) และผลงานที่พร้อม push ขึ้น remote (แท็บผลงาน) — ไฟล์จริง/remote ไม่ถูกแตะจนกว่าคุณจะกดอนุมัติ</p></section>
      <section><h3>โหมด SIM / LIVE</h3><p>SIM จำลองการทำงาน ไม่เรียก API ไม่มีค่าใช้จ่าย · LIVE เรียก Claude จริง คิดเงินตามโทเคน (ประมาณ $1–3 ต่อโจทย์) — เปลี่ยนได้ในปุ่ม “ตั้งค่า AI” และต้องยืนยันก่อน</p></section>
      <section><h3>ฉากออฟฟิศ 3 มิติ</h3><p>ทุกการเคลื่อนไหวมาจากเหตุการณ์จริง: แตะตัวละคร = รายละเอียดคนนั้น · แตะจอคอม = หน้าจอการทำงาน · ลากขวาหมุน ลากซ้ายเลื่อน ล้อซูม · ปุ่ม “มุมกล้อง” กลับมุมเดิม · ยุบฉากได้ (จำค่าไว้)</p></section>
    </div></div>`;
  openModal(dlg, "#help [data-close-help]", $("#helpBtn"));
}
let confirmResolver = null;
function resolveConfirm(v) { const r = confirmResolver; confirmResolver = null; const dlg = $("#confirm"); if (dlg.open) dlg.close(); if (r) r(v); }
/**
 * กล่องยืนยัน: title, body (HTML ที่ escape แล้ว), buttons [{id,label,kind}], focus = id ของปุ่มที่โฟกัสก่อน (ค่าเริ่มต้น = ปุ่มยกเลิก)
 * คืนค่า id ของปุ่มที่กด หรือ "cancel" เมื่อปิดด้วย Esc/ฉากหลัง
 */
function confirmDialog({ title, body = "", buttons, focus, danger = false }) {
  const btns = buttons || [{ id: "cancel", label: "ยกเลิก", kind: "" }, { id: "ok", label: "ตกลง", kind: danger ? "danger solid" : "primary" }];
  const dlg = $("#confirm");
  dlg.innerHTML = `<div class="modal"><div class="m-head"><h2 id="confirmTitle">${esc(title)}</h2><button type="button" class="btn ghost icon-only close" data-confirm="cancel" aria-label="ปิด">${icon("x")}</button></div>
    <div class="m-body confirm-body" id="confirmBody">${body}</div>
    <div class="m-foot" style="justify-content:flex-end">${btns.map((b) => `<button type="button" class="btn ${b.kind || ""}" data-confirm="${esc(b.id)}">${esc(b.label)}</button>`).join("")}</div></div>`;
  return new Promise((resolve) => {
    resolveConfirm("cancel");
    confirmResolver = resolve;
    openModal(dlg, `#confirm .m-foot [data-confirm="${focus || "cancel"}"]`);
  });
}
$("#confirm").addEventListener("click", (e) => { const b = e.target.closest("[data-confirm]"); if (b) resolveConfirm(b.dataset.confirm); });

// ---------------------------------------------------------------------------
// ตั้งค่า AI: โหมด SIM/LIVE (toggle + ยืนยันพร้อมประมาณการค่าใช้จ่าย) + ต่อคน (dirty state + บันทึกทั้งหมด + ถามก่อนปิด)
// ---------------------------------------------------------------------------
const MODELS_FALLBACK = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-1"];
const EFFORTS = ["low", "medium", "high", "xhigh"];
const rowValues = (row) => {
  const duty = $(`#settings [data-cfg-duty="${row.dataset.cfg}"] .cfg-duties`);
  const tools = row.querySelector(".cfg-tools");
  return { name: row.querySelector(".cfg-name").value.trim(), nick: row.querySelector(".cfg-nick").value.trim(), model: row.querySelector(".cfg-model").value, effort: row.querySelector(".cfg-effort").value, toolsEnabled: tools && !tools.disabled ? tools.checked : null, duties: duty ? duty.value.trim() : "" };
};
function dirtyRows() { return $$("#settings tr[data-cfg]").filter((row) => JSON.stringify(rowValues(row)) !== row.dataset.orig); }
function updateDirty() {
  const rows = $$("#settings tr[data-cfg]");
  let n = 0;
  for (const row of rows) { const d = JSON.stringify(rowValues(row)) !== row.dataset.orig; row.classList.toggle("dirty", d); const duty = $(`#settings [data-cfg-duty="${row.dataset.cfg}"]`); duty?.classList.toggle("dirty", d); if (d) n++; }
  const save = $("#cfgSaveAll"); if (save) { save.disabled = !n; save.innerHTML = `${icon("check")} บันทึกทั้งหมด${n ? ` (${n})` : ""}`; }
  const lbl = $("#cfgDirty"); if (lbl) lbl.textContent = n ? `แก้ไขแล้ว ${n} คน ยังไม่บันทึก` : "ยังไม่มีการแก้ไข";
  return n;
}
function renderSettings() {
  const box = $("#settings"); if (!box) return;
  const models = S.allowedModels?.length ? S.allowedModels : MODELS_FALLBACK;
  const agents = sortedAgents();
  box.innerHTML = `<div class="modal">
    <div class="m-head"><h2 id="settingsTitle">ตั้งค่า AI</h2><span class="m-sub">บันทึกลง data/team.json · ชื่อเปลี่ยนทันทีทุกที่ · โมเดล/ความลึก/เครื่องมือมีผลกับงานถัดไปในโหมด LIVE · หน้าที่มีผลทั้งสองโหมด</span><button type="button" class="btn ghost icon-only close" data-close-settings aria-label="ปิดตั้งค่า (Esc)">${icon("x")}</button></div>
    <div class="m-body">
      <section class="set-section" aria-labelledby="modeTitle"><h3 id="modeTitle">โหมดการทำงาน</h3>
        <div class="mode-row">
          <div class="mode-opt${S.mode === "sim" ? " on" : ""}"><b>${icon("flask")} SIM · จำลอง</b><small>ทีมจำลองการทำงานเป็นเฟส ไม่เรียก API ไม่มีค่าใช้จ่าย ใช้ทดสอบ flow ได้ทันที</small></div>
          <button type="button" role="switch" id="modeSwitch" class="switch" aria-checked="${S.mode === "live" ? "true" : "false"}" aria-label="เปิดโหมด LIVE เรียก Claude จริง"></button>
          <div class="mode-opt${S.mode === "live" ? " on" : ""}"><b>${icon("bolt")} LIVE · ${esc(brainInfo().short)}</b><small>${brainInfo().cli ? "ใช้ CLI ที่ล็อกอินด้วยแพ็กเกจสมาชิก (โควตาแพ็กเกจ ไม่คิดเงินตามโทเคน) — สลับตัวถัดไปเองเมื่อโควตาหมด" : "เรียก Anthropic API จริง มีค่าใช้จ่ายตามโทเคนและเครื่องมือ — ต้องมี ANTHROPIC_API_KEY ใน .env หรือตั้ง BRAIN ให้ใช้ CLI"}</small></div>
        </div>
      </section>
      <section class="set-section" aria-labelledby="perTitle"><h3 id="perTitle">ตั้งค่าต่อคน</h3>
      <div style="overflow:auto"><table class="ttable cfg"><thead><tr><th scope="col">ชื่อ · ชื่อเล่น</th><th scope="col">ตำแหน่ง</th><th scope="col">โมเดล</th><th scope="col">ความลึก</th><th scope="col">เครื่องมือ</th><th scope="col">โทเคน · ต้นทุน</th></tr></thead><tbody>
      ${agents.map((a) => `<tr data-cfg="${a.id}">
        <td><div class="who">${avatarHtml(a, 28)}<span class="cfg-names"><input class="cfg-name" type="text" maxlength="40" value="${esc(a.name)}" placeholder="ชื่อที่แสดง" aria-label="ชื่อที่แสดงของ ${esc(a.roleLabel)}" title="ชื่อที่แสดงบนตาราง รายชื่อ ป้ายในฉาก 3 มิติ และใน prompt ของ AI"><input class="cfg-nick" type="text" maxlength="24" value="${esc(a.nick && a.nick !== a.name ? a.nick : "")}" placeholder="ชื่อเล่น (ไม่บังคับ)" aria-label="ชื่อเล่นของ ${esc(a.roleLabel)}"></span></div></td>
        <td class="r-line2">${esc(a.roleLabel)}<div class="r-line2">${esc(a.id)} <span class="chip pending dirty-mark">แก้แล้ว</span></div></td>
        <td data-label="โมเดล"><select class="cfg-model" aria-label="โมเดลของ ${esc(a.name)}">${models.map((m) => `<option value="${m}"${m === a.model ? " selected" : ""}>${m}</option>`).join("")}</select></td>
        <td data-label="ความลึก"><select class="cfg-effort" aria-label="ความลึกการคิดของ ${esc(a.name)}">${EFFORTS.map((e) => `<option value="${e}"${e === (a.effort || "medium") ? " selected" : ""}>${e}</option>`).join("")}</select></td>
        <td data-label="เครื่องมือ"><label class="sw"><input type="checkbox" class="cfg-tools"${a.toolsEnabled === false ? "" : " checked"}${(a.tools || []).length ? "" : " disabled"}> ${(a.tools || []).length ? toolIcons(a.tools) : "<span class=\"muted\">ไม่มี</span>"}</label></td>
        <td class="r-line2 num" data-label="โทเคน · ต้นทุน">${fmtK((a.metrics?.inputTokens || 0) + (a.metrics?.outputTokens || 0))} · ${fmtUsd(a.metrics?.costUsd)}</td>
      </tr>
      <tr class="cfg-duty-row" data-cfg-duty="${a.id}"><td colspan="6">
        <label class="cfg-duty-label" for="duty-${a.id}">หน้าที่ของ ${esc(a.name)} <span class="r-sub">(กัปตันใช้เลือกคนทำงาน และ AI เห็นหน้าที่นี้ใน prompt — ไม่เกิน 600 ตัวอักษร)</span></label>
        <textarea id="duty-${a.id}" class="cfg-duties" rows="2" maxlength="600" placeholder="เช่น ค้นข้อมูลพื้นฐาน สถิติ และแหล่งอ้างอิง">${esc(a.duties || "")}</textarea>
      </td></tr>`).join("")}</tbody></table></div></section>
    </div>
    <div class="m-foot"><span class="r-sub" id="cfgDirty">ยังไม่มีการแก้ไข</span><button type="button" class="btn" data-close-settings>ปิด</button><button type="button" class="btn primary" id="cfgSaveAll" disabled>${icon("check")} บันทึกทั้งหมด</button></div>
  </div>`;
  $$("#settings tr[data-cfg]").forEach((row) => { row.dataset.orig = JSON.stringify(rowValues(row)); });
  updateDirty();
}
function syncModeSwitch() {
  const sw = $("#modeSwitch"); if (!sw) return;
  sw.setAttribute("aria-checked", S.mode === "live" ? "true" : "false");
  $$("#settings .mode-opt").forEach((el, i) => el.classList.toggle("on", (i === 0) === (S.mode !== "live")));
}
function openSettings() { renderSettings(); openModal($("#settings"), "#modeSwitch", $("#settingsBtn")); }
async function closeSettings() {
  const dlg = $("#settings"); if (!dlg.open) return;
  const n = updateDirty();
  if (n) {
    const r = await confirmDialog({ title: "มีการแก้ไขที่ยังไม่บันทึก", body: `<p>คุณแก้ไขการตั้งค่าของ ${n} คน แต่ยังไม่ได้บันทึก</p>`,
      buttons: [{ id: "discard", label: "ทิ้งการแก้ไข", kind: "danger" }, { id: "back", label: "กลับไปแก้ต่อ", kind: "" }, { id: "save", label: "บันทึกแล้วปิด", kind: "primary" }], focus: "save" });
    if (r === "back" || r === "cancel") return;
    if (r === "save") { const ok = await saveAllSettings(); if (!ok) return; }
  }
  dlg.close();
}
async function saveAllSettings() {
  const rows = dirtyRows();
  if (!rows.length) return true;
  const btn = $("#cfgSaveAll"); btn.classList.add("loading");
  let saved = 0, failed = 0;
  for (const row of rows) {
    const v = rowValues(row);
    if (!v.name) { toast(`กรุณาระบุชื่อของ ${row.dataset.cfg} ก่อนบันทึก`, "warn"); row.querySelector(".cfg-name").focus(); btn.classList.remove("loading"); return false; }
    if (!v.duties) { toast(`กรุณาระบุหน้าที่ของ ${v.name} ก่อนบันทึก`, "warn"); $(`#settings [data-cfg-duty="${row.dataset.cfg}"] .cfg-duties`)?.focus(); btn.classList.remove("loading"); return false; }
    const body = { name: v.name, nick: v.nick, model: v.model, effort: v.effort, duties: v.duties };
    if (v.toolsEnabled != null) body.toolsEnabled = v.toolsEnabled;
    try { await api(`/api/agents/${row.dataset.cfg}/config`, body); row.dataset.orig = JSON.stringify(v); saved++; }
    catch (e) { failed++; toast(`บันทึก ${v.name} ไม่สำเร็จ: ${e.message}`, "bad"); }
  }
  btn.classList.remove("loading");
  updateDirty();
  if (saved) toast(`บันทึกการตั้งค่า ${saved} คนแล้ว`, "ok");
  return !failed;
}
/** สลับโหมด: → LIVE ต้องยืนยันพร้อมโมเดลที่ใช้และประมาณการค่าใช้จ่าย (ตัวเลขจาก docs/08 §5) · → SIM สลับทันที */
async function requestMode(mode) {
  if (mode === S.mode) return;
  if (mode === "live" && brainInfo().cli) { // สมองแบบ CLI: ไม่มีค่าใช้จ่ายตามโทเคน แต่ใช้โควตาแพ็กเกจร่วมกับงานอื่นของผู้ใช้
    const r = await confirmDialog({
      title: `เปิดโหมด LIVE — สมอง ${brainInfo().short}`,
      body: `<p>ทุกโจทย์ใหม่จะให้ CLI ที่ล็อกอินด้วยแพ็กเกจสมาชิกคิดงานจริง (ไม่คิดเงินตามโทเคน)</p>
        <ul><li>ลำดับสมอง: ${esc(S.online.brain.order.map((id) => BRAIN_SHORT[id] || id).join(" → "))} — โควตาตัวแรกหมดจะใช้ตัวถัดไปเอง</li>
        <li>ใช้โควตาแพ็กเกจร่วมกับการใช้งานอื่นของคุณ (เช่น Claude Code) — ทีม 7 ตำแหน่งใช้โควตาเร็ว</li>
        <li>สมองแบบ CLI ไม่มี code_execution · ไฟล์ PDF ใช้กับ Codex ไม่ได้</li></ul>`,
      buttons: [{ id: "cancel", label: "ยังไม่เปิด", kind: "" }, { id: "ok", label: "เปิด LIVE", kind: "warn" }], focus: "cancel",
    });
    if (r !== "ok") { syncModeSwitch(); return; }
  } else if (mode === "live") {
    const models = [...new Set(sortedAgents().map((a) => a.model))];
    const r = await confirmDialog({
      title: "เปิดโหมด LIVE — เรียก Claude จริง มีค่าใช้จ่าย",
      body: `<p>ทุกโจทย์ใหม่จะเรียก Anthropic API จริงด้วยโมเดลที่ตั้งไว้ต่อคน และคิดเงินตามโทเคน/เครื่องมือที่ใช้</p>
        <ul><li>โมเดลที่ใช้: ${models.map(esc).join(", ")}</li>
        <li>ประมาณการต่อโจทย์: <b>$1–3</b> (กัปตันวางแผน + รวมผล ≈ $0.3–0.6 · งานละ ≈ $0.1–0.4 · QA ส่งกลับแก้ได้ถึง 3 รอบ) — ค้นเว็บ $0.01 ต่อครั้ง · สร้างภาพคิดตามผู้ให้บริการ</li>
        <li>ตั้งเพดานต่อโจทย์ได้ด้วย <code>budget.maxUsdPerJob</code> ในโปรเจกต์ หรือ <code>MAX_USD_PER_JOB</code> ใน .env</li></ul>
        <div class="warn-note">${icon("alert")}<span>ต้องมี ANTHROPIC_API_KEY ใน .env ของเซิร์ฟเวอร์ ไม่เช่นนั้นระบบจะปฏิเสธการสลับ · โจทย์ที่กำลังวิ่งอยู่ในโหมด SIM ยังจำลองต่อจนจบ</span></div>`,
      buttons: [{ id: "cancel", label: "ยังไม่เปิด", kind: "" }, { id: "ok", label: "เปิด LIVE", kind: "warn" }], focus: "cancel",
    });
    if (r !== "ok") { syncModeSwitch(); return; }
  }
  try { await api("/api/mode", { mode }); toast(mode === "live" ? `เปิดโหมด LIVE แล้ว — โจทย์ถัดไปใช้สมอง ${brainInfo().short}` : "กลับมาโหมดจำลอง (SIM) แล้ว", mode === "live" ? "warn" : "ok"); }
  catch (e) { toast(e.message, "bad"); }
  syncModeSwitch();
}

// ---------------------------------------------------------------------------
// Tabs (role=tablist: ลูกศรซ้าย/ขวา Home/End)
// ---------------------------------------------------------------------------
const TAB_IDS = ["tasks", "metrics", "log", "results"];
function selectTab(name, { focus = false } = {}) {
  if (!TAB_IDS.includes(name)) name = "tasks";
  S.tab = name; store.set("grock.tab", name);
  $$("#tabs [role=tab]").forEach((b) => { const on = b.dataset.tab === name; b.setAttribute("aria-selected", on ? "true" : "false"); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
  $$(".tab-body").forEach((p) => { p.hidden = p.id !== `tab-${name}`; });
}
$("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[role=tab]"); if (b) selectTab(b.dataset.tab); });
// ลิงก์ลึกจากหน้างานค้าง (/backlog): /#result=<jobId> เปิดแท็บผลงานและกางผลลัพธ์นั้น · /#job=<jobId> เปิดแท็บงานและกางโจทย์นั้น
function applyHash() {
  if (location.hash === "#inbox" && S.snapshotAt) { // ลิงก์จากแจ้งเตือน (เบราว์เซอร์/Telegram): เปิดแท็บงานที่ตัวกรอง "รอคุณ"
    S.taskFilter = "waiting"; selectTab("tasks"); renderTasks();
    setTimeout(() => ($("#tab-tasks .wait-row") || $("#tab-tasks .patch-row"))?.scrollIntoView({ block: "center", behavior: REDUCED_MOTION ? "auto" : "smooth" }), 60);
    return;
  }
  const pm = /^#plan-([\w-]+)$/.exec(location.hash || ""); // ลิงก์การ์ดแผนจากแจ้งเตือน (docs/19-plan-review.md)
  if (pm && S.snapshotAt) { selectTab("tasks"); if (S.jobs.get(pm[1])?.status === "plan_review") openPlan(pm[1]); else toast("แผนนี้ถูกอนุมัติหรือยกเลิกไปแล้ว", "warn"); return; }
  const m = /^#(result|job)=([\w-]+)$/.exec(location.hash || "");
  if (!m || !S.snapshotAt) return;
  const [, kind, id] = m;
  if (kind === "result") {
    if (!S.jobs.has(id)) return;
    S.expandedResults.add(id); selectTab("results"); renderResults();
    setTimeout(() => $(`#tab-results [data-result="${id}"]`)?.scrollIntoView({ block: "start", behavior: REDUCED_MOTION ? "auto" : "smooth" }), 60);
  } else {
    if (!S.jobs.has(id)) return;
    S.collapsed.delete(id); S.userToggled.add(id); selectTab("tasks"); renderTasks();
    setTimeout(() => $(`#tab-tasks .job-toggle[data-job="${id}"]`)?.scrollIntoView({ block: "start", behavior: REDUCED_MOTION ? "auto" : "smooth" }), 60);
  }
}
window.addEventListener("hashchange", applyHash);
$("#tabs").addEventListener("keydown", (e) => {
  const i = TAB_IDS.indexOf(S.tab); let n = null;
  if (e.key === "ArrowRight") n = (i + 1) % TAB_IDS.length; else if (e.key === "ArrowLeft") n = (i - 1 + TAB_IDS.length) % TAB_IDS.length; else if (e.key === "Home") n = 0; else if (e.key === "End") n = TAB_IDS.length - 1;
  if (n != null) { e.preventDefault(); selectTab(TAB_IDS[n], { focus: true }); }
});

// ---------------------------------------------------------------------------
// UI events
// ---------------------------------------------------------------------------
document.addEventListener("submit", (e) => { // ตอบคำถามของ AI แบบพิมพ์เอง
  const form = e.target instanceof Element ? e.target.closest("[data-req-form]") : null;
  if (!form) return;
  e.preventDefault();
  const text = form.querySelector("input")?.value.trim() || "";
  if (!text) { toast("พิมพ์คำตอบก่อนส่ง", "warn"); return; }
  const jobId = S.requests.get(form.dataset.reqForm)?.jobId || null;
  void answerRequest(form.dataset.reqForm, { answer: text }, form.querySelector("button[type=submit]")).then(() => offerRules(text, { jobId })); // คำตอบแนว "ต่อไปถามก่อน" → เสนอกฎ
});
document.addEventListener("input", (e) => { const id = e.target?.dataset?.reqInput; if (id) S.reqDraft.set(id, e.target.value); });
// ---------------------------------------------------------------------------
// ไฟล์แนบตอนสั่งงาน (docs/18-uploads.md): ปุ่มคลิปหนีบ / ลากวาง → อัปโหลดตอนกดมอบหมายงาน (POST /api/uploads ทีละไฟล์) → POST /api/jobs { attachments }
// ---------------------------------------------------------------------------
const ATTACH_EXT = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf", ".txt", ".md", ".csv", ".json"];
const ATTACH_MAX = 4, ATTACH_MAX_BYTES = 10 * 1024 * 1024;
const attachState = { files: [] }; // [{ file, id?: string (อัปโหลดแล้ว) }]
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
function addAttachments(list) {
  for (const f of list) {
    const ext = (f.name.match(/\.[^.]+$/)?.[0] || "").toLowerCase();
    if (!ATTACH_EXT.includes(ext)) { toast(`${f.name}: แนบได้เฉพาะ ${ATTACH_EXT.join(" ")}`, "warn"); continue; }
    if (f.size > ATTACH_MAX_BYTES) { toast(`${f.name}: ใหญ่เกิน 10 MB`, "warn"); continue; }
    if (attachState.files.length >= ATTACH_MAX) { toast(`แนบได้ไม่เกิน ${ATTACH_MAX} ไฟล์ต่อโจทย์`, "warn"); break; }
    if (attachState.files.some((x) => x.file.name === f.name && x.file.size === f.size)) continue;
    attachState.files.push({ file: f });
  }
  renderAttachments();
}
function renderAttachments() {
  const box = $("#attachList");
  box.hidden = !attachState.files.length;
  box.innerHTML = attachState.files.map((x, i) => `<span class="chip attach-chip" title="${esc(x.file.name)} · ${fmtSize(x.file.size)}">${icon(/^image\//.test(x.file.type) ? "photo" : "file-text", "sm")}<span class="an">${esc(trunc(x.file.name, 32))}</span><span class="as">${fmtSize(x.file.size)}</span><button type="button" class="ax" data-attach-remove="${i}" aria-label="เอา ${esc(x.file.name)} ออก">${icon("x", "sm")}</button></span>`).join("");
}
async function fileToBase64(f) {
  const buf = new Uint8Array(await f.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
/** อัปโหลดไฟล์ที่ยังไม่ได้อัปโหลด → รายการ id (ไฟล์ที่อัปโหลดแล้วไม่ส่งซ้ำเมื่อกดใหม่หลังผิดพลาด) */
async function uploadAttachments() {
  for (const x of attachState.files) {
    if (x.id) continue;
    const r = await api("/api/uploads", { name: x.file.name, data: await fileToBase64(x.file) });
    x.id = r.upload.id;
  }
  return attachState.files.map((x) => x.id);
}
$("#attachInput").addEventListener("change", (e) => { addAttachments([...e.target.files]); e.target.value = ""; });
$("#attachList").addEventListener("click", (e) => { const b = e.target.closest("[data-attach-remove]"); if (b) { attachState.files.splice(Number(b.dataset.attachRemove), 1); renderAttachments(); $("#goalInput").focus(); } });
{
  const form = $("#jobForm");
  form.addEventListener("dragover", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { e.preventDefault(); form.classList.add("drop"); } });
  form.addEventListener("dragleave", (e) => { if (!form.contains(e.relatedTarget)) form.classList.remove("drop"); });
  form.addEventListener("drop", (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); form.classList.remove("drop"); addAttachments([...e.dataTransfer.files]); });
  $("#goalInput").addEventListener("paste", (e) => { const files = [...(e.clipboardData?.files || [])]; if (files.length) { e.preventDefault(); addAttachments(files.map((f, i) => (f.name && f.name !== "image.png" ? f : new File([f], `วางจากคลิปบอร์ด-${Date.now()}-${i + 1}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type })))); } }); // วางภาพหน้าจอได้
}
$("#jobForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#goalInput");
  const goal = input.value.trim();
  if (!goal) { toast("พิมพ์โจทย์ก่อน แล้วกด “มอบหมายงาน”", "warn"); input.focus(); return; }
  const btn = $("#jobForm .primary");
  if (btn.classList.contains("loading")) return;
  const offered = await offerRules(goal, { allowSubmit: true }); // คำติแทนที่จะเป็นโจทย์ → เสนอตั้งกฎก่อน (ไม่เสียค่าโจทย์โดยไม่ตั้งใจ)
  if (offered === "rules" || offered === "cancel") { input.focus(); return; }
  btn.classList.add("loading");
  const project = selectedProject();
  const pb = projectBody();
  try {
    const attachments = attachState.files.length ? await uploadAttachments() : undefined;
    const reviewPlan = $("#reviewPlanChk").checked;
    const byVoice = voiceState.fromVoice.has("goalInput");
    const r = await api("/api/jobs", { goal, ...pb, ...(attachments ? { attachments } : {}), ...(reviewPlan ? { reviewPlan: true } : {}), ...(byVoice ? { voice: true } : {}) });
    if (byVoice) voiceState.jobs.add(r.job.id); // เสร็จแล้วอ่านผลออกเสียง (เฉพาะหน้านี้)
    voiceState.fromVoice.delete("goalInput");
    input.value = ""; attachState.files = []; renderAttachments();
    selectTab("tasks");
    toast(reviewPlan ? "ส่งโจทย์แล้ว — กัปตันจะร่างแผนแล้วรอคุณตรวจก่อนเริ่ม" : project ? `ส่งโจทย์ให้กัปตันแล้ว (โปรเจกต์ ${project}) — ผลงานจะอยู่ที่ ${r.job?.outputDir || ""}` : r.job?.routing ? "ส่งโจทย์ให้กัปตันแล้ว — กัปตันจะดูว่าเป็นงานของโปรเจกต์ไหน (ไม่แน่ใจจะถามคุณที่ “เรื่องที่รอคุณ”)" : `ส่งโจทย์ให้กัปตันแล้ว${attachments ? ` พร้อมไฟล์แนบ ${attachments.length} ไฟล์` : ""} — ดูความคืบหน้าในตารางงาน`, "ok");
    scrollToJob(r.job?.id);
  } catch (err) { toast(err.message, "bad"); }
  finally { btn.classList.remove("loading"); }
});
$("#projectSelect")?.addEventListener("change", (e) => store.set("grock.project", e.target.value));
const runDemo = () => act(api("/api/demo", { project: selectedProject() }), (r) => { selectTab("tasks"); toast(`มอบหมายงานตัวอย่าง: "${trunc(r.job.goal, 50)}"`, "ok"); scrollToJob(r.job?.id); });
/** เลื่อนไปแถวหัวโจทย์ (รอให้ตารางวาดแถวก่อน) */
function scrollToJob(id, tries = 10) {
  if (!id) return;
  const row = $(`#tab-tasks [data-jobrow="${id}"]`);
  if (row) row.scrollIntoView({ block: "start", behavior: REDUCED_MOTION ? "auto" : "smooth" });
  else if (tries > 0) setTimeout(() => scrollToJob(id, tries - 1), 150);
}
$("#demoBtn").addEventListener("click", runDemo);
$("#speedRange").addEventListener("change", (e) => act(api("/api/settings", { speed: Number(e.target.value) }), () => {}));
document.addEventListener("change", (e) => { if (e.target.matches?.("[data-handoff] .to")) { const go = e.target.closest("[data-handoff]").querySelector(".go"); if (go) go.disabled = !e.target.value; } });
$("#settings").addEventListener("input", () => updateDirty());
$("#settings").addEventListener("change", () => updateDirty());
$("#tab-log").addEventListener("input", (e) => { if (e.target.id === "logFilter") { S.logFilter = e.target.value; renderLog(); } });

document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element ? e.target : null; if (!el) return;
  const kpi = el.closest("[data-kpi]");
  if (kpi) {
    if (kpi.dataset.kpi === "cost") { selectTab("metrics"); $(".panel")?.scrollIntoView({ block: "start", behavior: REDUCED_MOTION ? "auto" : "smooth" }); setTimeout(() => $('#tab-metrics th[data-col="cost"]')?.scrollIntoView({ block: "nearest", inline: "center", behavior: REDUCED_MOTION ? "auto" : "smooth" }), 450); return; }
    if (kpi.dataset.kpi === "approvals" && pendingPushes() && !pendingPatches() && !S.requests.size) { selectTab("results"); $("#tab-results .push-controls")?.scrollIntoView({ block: "center", behavior: REDUCED_MOTION ? "auto" : "smooth" }); return; }
    selectTab("tasks");
    const row = kpi.dataset.kpi === "approvals" ? ($("#tab-tasks .wait-row") || $("#tab-tasks .patch-row") || $$("#tab-tasks .job-row").find((r) => r.querySelector(".chip.failed"))) : $$("#tab-tasks .task-row").find((r) => r.querySelector(".chip.running, .chip.assigned"));
    if (row) row.scrollIntoView({ block: "center", behavior: REDUCED_MOTION ? "auto" : "smooth" });
    else toast(kpi.dataset.kpi === "approvals" ? "ไม่มีรายการที่รอคุณอนุมัติตอนนี้" : "ไม่มีงานที่กำลังทำอยู่ตอนนี้ — พิมพ์โจทย์ด้านบนเพื่อเริ่ม", "", 3500);
    return;
  }
  const jobToggle = el.closest(".job-toggle");
  if (jobToggle) { const id = jobToggle.dataset.job; S.userToggled.add(id); S.collapsed.has(id) ? S.collapsed.delete(id) : S.collapsed.add(id); renderTasks(); $(`#tab-tasks .job-toggle[data-job="${id}"]`)?.focus(); return; }
  const filt = el.closest("[data-filter]");
  if (filt) { S.taskFilter = filt.dataset.filter; store.set("grock.taskFilter", S.taskFilter); renderTasks(); $(`#tab-tasks [data-filter="${S.taskFilter}"]`)?.focus(); return; }
  const cd = el.closest("[data-collapse-done]");
  if (cd) { const expand = cd.dataset.collapseDone === "expand"; [...S.jobs.values()].filter((j) => j.status === "done" || j.status === "failed").forEach((j) => { S.userToggled.add(j.id); expand ? S.collapsed.delete(j.id) : S.collapsed.add(j.id); }); renderTasks(); $("#tab-tasks [data-collapse-done]")?.focus(); return; }
  const resMore = el.closest("[data-resmore]"); // ปุ่ม "เพิ่มเติม" ในผลงานที่กาง: โชว์/ซ่อนเครื่องมือที่ใช้นาน ๆ ครั้ง
  if (resMore) { const id = resMore.dataset.resmore; S.resMore.has(id) ? S.resMore.delete(id) : S.resMore.add(id); renderResults(); $(`#tab-results [data-resmore="${id}"]`)?.focus(); return; }
  const resHead = el.closest("[data-result]");
  if (resHead) { const id = resHead.dataset.result; S.expandedResults.has(id) ? S.expandedResults.delete(id) : S.expandedResults.add(id); renderResults(); $(`#tab-results [data-result="${id}"]`)?.focus(); return; }
  const copyText = el.closest("[data-copytext]");
  if (copyText) { navigator.clipboard?.writeText(copyText.dataset.copytext).then(() => toast("คัดลอกแล้ว", "ok", 2500)); return; }
  const dl = el.closest("[data-download]");
  if (dl) { const j = S.jobs.get(dl.dataset.download); if (j) downloadText(`result-${j.id}.md`, j.result || ""); return; }
  const cp = el.closest("[data-copy]");
  if (cp) { const j = S.jobs.get(cp.dataset.copy); navigator.clipboard?.writeText(j?.result || "").then(() => toast("คัดลอกผลลัพธ์แล้ว", "ok", 2500)); return; }
  const bf = el.closest("[data-backlog-from]");
  if (bf) { // เพิ่มงานค้างจากหัวข้อ "ขั้นตอนถัดไป" ในผลลัพธ์ของโจทย์ที่เสร็จ (docs/13 §1)
    bf.disabled = true;
    return act(api(`/api/backlog/from-job/${encodeURIComponent(bf.dataset.backlogFrom)}`).finally(() => { bf.disabled = false; }), (r) => {
      if (!r.found) return toast("ไม่พบหัวข้อ 'ขั้นตอนถัดไป' ในผลลัพธ์", "warn");
      toast(`สร้างงานค้าง ${(r.items || []).length} รายการ (ข้าม ${r.skipped || 0})`, "ok", 8000);
      const msg = $("#toasts")?.lastElementChild?.querySelector(".msg"); // ต่อท้ายด้วยลิงก์ไปหน้างานค้าง (toast() รับเฉพาะข้อความ)
      if (msg) { msg.append(" — "); const a = document.createElement("a"); a.href = "/backlog"; a.textContent = "เปิดหน้างานค้าง"; msg.appendChild(a); }
    });
  }
  const push = el.closest("[data-push], [data-nopush]");
  if (push) { // ด่านอนุมัติ push ผลงานเป็น branch grock/<jobId>
    const id = push.dataset.push || push.dataset.nopush;
    const note = push.closest("[data-push-box]")?.querySelector(".note")?.value.trim() || "";
    if (push.dataset.nopush) { const r = await confirmDialog({ title: "ไม่ push ผลงานนี้?", body: `<p>branch ${esc(S.jobs.get(id)?.git?.branch || "")} จะไม่ถูกส่งขึ้น remote — ผลงานยังอยู่ในโฟลเดอร์ผลงานตามปกติ</p>`, buttons: [{ id: "cancel", label: "กลับ", kind: "" }, { id: "ok", label: "ไม่ push", kind: "danger" }], focus: "cancel" }); if (r !== "ok") return; }
    push.disabled = true;
    const p = push.dataset.push ? api(`/api/jobs/${id}/push`, { note }) : api(`/api/jobs/${id}/push/reject`, { reason: note });
    return act(p.finally(() => { push.disabled = false; }), () => {});
  }
  if (el.closest("#logoutBtn")) { fetch("/logout", { method: "POST", headers: { accept: "application/json" } }).finally(() => { location.href = "/login"; }); return; }
  if (el.closest("[data-demo]")) return runDemo();
  const rosterRow = el.closest(".roster-row");
  if (rosterRow) return focusAgent(rosterRow.dataset.agent, rosterRow);
  if (el.closest("#settingsBtn") || el.closest("#modeBadge")) return openSettings();
  const qk = el.closest("[data-quick]"); // งานสั่งบ่อย → ใส่โจทย์ในช่อง (ไม่ส่งเอง)
  if (qk) { const q = quickTasks[Number(qk.dataset.quick)]; if (q) { const box = $("#goalInput"); box.value = q.goal; box.focus(); box.setSelectionRange(box.value.length, box.value.length); } return; }
  if (el.closest("#helpBtn")) return openHelp();
  if (el.closest("[data-close-help]")) return requestClose("help");
  if (el.closest("[data-close-settings]")) return closeSettings();
  if (el.closest("#modeSwitch")) return requestMode(S.mode === "live" ? "sim" : "live");
  if (el.closest("#cfgSaveAll")) return saveAllSettings();
  const scrBtn = el.closest("[data-screen]");
  if (scrBtn) return openScreen(scrBtn.dataset.screen);
  if (el.closest("[data-close-screen]")) return closeScreen();
  const agentBtn = el.closest("[data-open-agent]");
  if (agentBtn && !el.closest("button, a") || (agentBtn && agentBtn.tagName === "BUTTON")) return focusAgent(agentBtn.dataset.openAgent, agentBtn.closest("button") || agentBtn);
  if (el.closest("#drawer .close")) return closeDrawer();
  const pause = el.closest("[data-pause]");
  if (pause) {
    const r = await confirmDialog({ title: `หยุด ${pause.dataset.name} ชั่วคราว?`, body: `<p>${pause.dataset.tasktitle ? `งาน “${esc(pause.dataset.tasktitle)}” ที่กำลังทำจะถูกหยุดและกลับเข้าคิวให้คนอื่นหรือรอจนกว่าจะกลับมาทำงาน` : "จะไม่ได้รับงานใหม่จนกว่าจะกด “ให้กลับมาทำงาน”"}</p>`, buttons: [{ id: "cancel", label: "ไม่หยุด", kind: "" }, { id: "ok", label: "หยุดชั่วคราว", kind: "danger" }], focus: "cancel" });
    if (r === "ok") act(api(`/api/agents/${pause.dataset.pause}/pause`), () => toast(`หยุด ${pause.dataset.name} ชั่วคราวแล้ว`, "warn"));
    return;
  }
  const resume = el.closest("[data-resume]");
  if (resume) return act(api(`/api/agents/${resume.dataset.resume}/resume`), () => toast("ให้กลับมาทำงานแล้ว", "ok"));
  const cancel = el.closest("[data-cancel]");
  if (cancel) {
    const r = await confirmDialog({ title: "ยกเลิกงานนี้?", body: `<p>งาน “${esc(cancel.dataset.tasktitle)}”${cancel.dataset.name ? ` ของ ${esc(cancel.dataset.name)}` : ""} จะหยุดทันทีและกลายเป็น “ยกเลิก” — ย้อนกลับไม่ได้ (สั่งทำใหม่ได้ภายหลังด้วยปุ่ม “ทำใหม่”)</p>`, buttons: [{ id: "cancel", label: "เก็บงานไว้", kind: "" }, { id: "ok", label: "ยกเลิกงาน", kind: "danger solid" }], focus: "cancel" });
    if (r === "ok") act(api(`/api/tasks/${cancel.dataset.cancel}/cancel`), () => toast("ยกเลิกงานแล้ว", "warn"));
    return;
  }
  const retry = el.closest("[data-retry]");
  if (retry) {
    const t = S.tasks.get(retry.dataset.retry);
    const r = await confirmDialog({ title: "สั่งทำงานนี้ใหม่?", body: `<p>งาน “${esc(t?.title || "")}” จะกลับเข้าคิวและทำใหม่ตั้งแต่ต้น ผลงานเดิมยังอยู่ในประวัติ</p>${liveCostNote()}`, buttons: [{ id: "cancel", label: "ไม่ทำใหม่", kind: "" }, { id: "ok", label: "ทำใหม่", kind: "primary" }], focus: "cancel" });
    if (r === "ok") act(api(`/api/tasks/${retry.dataset.retry}/retry`), () => toast("สั่งทำใหม่แล้ว", "ok"));
    return;
  }
  const micBtn = el.closest("[data-mic-target]");
  if (micBtn) return void toggleMic(micBtn); // พูดสั่งงาน (docs/22-voice.md)
  const spk = el.closest("[data-speak]");
  if (spk) return void speakJob(spk.dataset.speak); // อ่านผลออกเสียง / หยุดอ่าน
  const dgBtn = el.closest("[data-digest]");
  if (dgBtn) return void openDigest(dgBtn); // การ์ดตัดสินใจรวม (docs/20-decisions.md)
  const fcBtn = el.closest("[data-factcheck]");
  if (fcBtn) return void startFactCheckUi(fcBtn.dataset.factcheck, fcBtn); // 🔎 ตรวจข้อเท็จจริงใต้ผลงาน
  const planBtn = el.closest("[data-plan-open], [data-plan-approve], [data-plan-cancel]");
  if (planBtn && !planBtn.closest("#plan")) { // การ์ดแผนที่แถวโจทย์ (docs/19-plan-review.md)
    if (planBtn.dataset.planOpen) return openPlan(planBtn.dataset.planOpen);
    if (planBtn.dataset.planCancel) return void cancelPlanJob(planBtn.dataset.planCancel);
    const id = planBtn.dataset.planApprove, j = S.jobs.get(id);
    const c = await confirmDialog({ title: "เริ่มงานตามร่างของกัปตัน?", body: `<p>เริ่ม ${j?.draftPlan?.tasks?.length || 0} งานตามที่กัปตันร่างไว้โดยไม่แก้${S.mode === "live" ? " — โหมด LIVE มีค่าใช้จ่ายตามจำนวนงาน" : ""}</p>`, buttons: [{ id: "cancel", label: "ยกเลิก" }, { id: "ok", label: "เริ่มงาน", kind: "primary" }] });
    if (c === "ok") act(api(`/api/jobs/${encodeURIComponent(id)}/plan`, {}), (r) => toast(`เริ่ม ${r.job.taskIds.length} งานตามแผนแล้ว`, "ok"));
    return;
  }
  if (planBtn) return void cancelPlanJob(planBtn.dataset.planCancel); // ปุ่มยกเลิกในกล่องการ์ดแผน
  const reqBtn = el.closest("[data-req-decision], [data-req-choice]");
  if (reqBtn) { // การ์ดเรื่องที่รอคน (ผลลัพธ์มาทาง event inbox.updated)
    const id = reqBtn.dataset.reqId, r = S.requests.get(id);
    if (reqBtn.dataset.reqDecision === "always") {
      const c = await confirmDialog({ title: `อนุญาต “${r?.toolLabel || r?.tool || "เครื่องมือนี้"}” เสมอ?`, body: `<p>ต่อไป AI ทุกคนใช้เครื่องมือนี้ได้โดยไม่ถามคุณอีก — เปลี่ยนกลับได้ที่หน้า <a href="/settings#rules">เชื่อมต่อ → กฎอนุมัติ</a></p>`, buttons: [{ id: "cancel", label: "ยกเลิก" }, { id: "ok", label: "อนุญาตเสมอ", kind: "primary" }] });
      if (c !== "ok") return;
    }
    if (reqBtn.dataset.reqDecision) return answerRequest(id, { decision: reqBtn.dataset.reqDecision }, reqBtn);
    return answerRequest(id, { choice: Number(reqBtn.dataset.reqChoice) }, reqBtn);
  }
  if (el.closest("#notifyBtn")) { // ขอสิทธิ์แจ้งเตือนเบราว์เซอร์ (ต้องมาจากการกดของผู้ใช้)
    const p = await Notification.requestPermission().catch(() => "denied");
    toast(p === "granted" ? "เปิดการแจ้งเตือนแล้ว — เมื่อแท็บนี้ไม่ได้อยู่หน้าจอ จะเด้งเตือนเมื่อมีเรื่องรอคุณ" : "ไม่ได้เปิดการแจ้งเตือน (เปลี่ยนได้ที่การตั้งค่าของเบราว์เซอร์)", p === "granted" ? "ok" : "warn");
    renderNotifyBtn();
    return;
  }
  const patchBtn = el.closest("[data-apply], [data-rejectpatch]");
  if (patchBtn) { // ด่านอนุมัติ patch ของ Developer (ผลลัพธ์มาทาง event task.patch)
    const id = patchBtn.dataset.apply || patchBtn.dataset.rejectpatch;
    const note = patchBtn.closest("[data-patch]")?.querySelector(".note")?.value.trim() || "";
    if (patchBtn.dataset.apply) {
      const t = S.tasks.get(id), files = (t?.patch?.files || []);
      const r = await confirmDialog({ title: `นำ patch เข้าโปรเจกต์ (${files.length} ไฟล์)?`, body: `<p>ไฟล์ต่อไปนี้ในโปรเจกต์จะถูกเขียนจริง (ระบบตรวจ sha256, สิทธิ์ และ git apply --check ก่อน):</p><ul>${files.slice(0, 12).map((f) => `<li><code>${esc(f.path)}</code> ${esc(KIND_TH[f.kind] || f.kind)} +${f.add} −${f.del}</li>`).join("")}${files.length > 12 ? `<li>… อีก ${files.length - 12} ไฟล์</li>` : ""}</ul>`, buttons: [{ id: "cancel", label: "ยังไม่นำเข้า", kind: "" }, { id: "ok", label: "นำเข้าโปรเจกต์", kind: "primary" }], focus: "cancel" });
      if (r !== "ok") return;
    }
    if (patchBtn.dataset.rejectpatch) { const r = await confirmDialog({ title: "ปฏิเสธ patch นี้?", body: `<p>ไฟล์ในโปรเจกต์จะไม่ถูกแตะ และ patch จะถูกบันทึกว่า “ปฏิเสธแล้ว”${note ? ` พร้อมเหตุผล “${esc(note)}”` : ""}</p>`, buttons: [{ id: "cancel", label: "กลับ", kind: "" }, { id: "ok", label: "ปฏิเสธ patch", kind: "danger" }], focus: "cancel" }); if (r !== "ok") return; }
    patchBtn.disabled = true;
    const p = patchBtn.dataset.apply ? api(`/api/tasks/${id}/apply`, { note }) : api(`/api/tasks/${id}/reject`, { reason: note });
    return act(p.finally(() => { patchBtn.disabled = false; }), () => {});
  }
  if (el.closest(".controls .go")) {
    const box = el.closest("[data-handoff]");
    const agentId = box.querySelector(".to").value;
    if (!agentId) { toast("เลือกคนที่จะรับงานก่อน", "warn", 3000); box.querySelector(".to").focus(); return; }
    const reason = box.querySelector(".reason").value.trim();
    const t = S.tasks.get(box.dataset.handoff);
    const activeNow = t && ["assigned", "running"].includes(t.status);
    const r = await confirmDialog({ title: `ส่งต่องานให้ ${esc(agentName(agentId))}?`, body: `<p>งาน “${esc(t?.title || "")}”${activeNow ? ` ที่ ${esc(agentName(t.assignedTo))} กำลังทำจะถูกหยุดทันที แล้ว` : " จะ"}ถูกมอบหมายให้ ${esc(agentName(agentId))} ทำใหม่ตั้งแต่ต้น${reason ? ` พร้อมเหตุผล “${esc(reason)}”` : ""}</p>${liveCostNote()}`, buttons: [{ id: "cancel", label: "ไม่ส่งต่อ", kind: "" }, { id: "ok", label: "ส่งต่องาน", kind: "primary" }], focus: "cancel" });
    if (r === "ok") act(api(`/api/tasks/${box.dataset.handoff}/handoff`, { agentId, reason }), () => toast(`ส่งต่องานให้ ${agentName(agentId)} แล้ว`, "ok"));
    return;
  }
  const openTask = el.closest("[data-open-task]");
  if (openTask) return openDrawer("task", openTask.dataset.openTask, openTask);
  const taskRowEl = el.closest(".task-row[data-task]");
  if (taskRowEl && !el.closest("button, a, input, select")) return openDrawer("task", taskRowEl.dataset.task, taskRowEl.querySelector(".row-btn"));
  // คลิกนอก drawer (ไม่ใช่ใน dialog) → ปิด drawer
  if (S.selected && !el.closest("#drawer, dialog, #toasts, #tabs, .table-tools, .command, #kpis, .card-tools, .topbar, #roster, #stageCard")) closeDrawer();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]") && S.selected) { e.preventDefault(); closeDrawer(); }
  if (e.key === "/" && !e.ctrlKey && !e.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") && !document.querySelector("dialog[open]")) { e.preventDefault(); $("#goalInput").focus(); }
  if (e.key === "?" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") && !document.querySelector("dialog[open]")) { e.preventDefault(); openHelp(); }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k" && (!document.querySelector("dialog[open]") || $("#search").open)) { e.preventDefault(); openSearch(); } // ค้นหาทั้งระบบ (ทำงานแม้อยู่ในช่องพิมพ์)
});
// นาฬิกาบนหัวแดชบอร์ด: เวลาจริงของเครื่องที่เปิดหน้าเว็บ + วันที่ไทย (พ.ศ.) อัปเดตทุกวินาที
function startClock() {
  const el = $("#clock"); if (!el) return;
  const tf = new Intl.DateTimeFormat("th-TH", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  const df = new Intl.DateTimeFormat("th-TH", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const tick = () => { const d = new Date(); el.querySelector("b").textContent = tf.format(d); el.querySelector("small").textContent = df.format(d); el.dateTime = d.toISOString(); };
  tick(); setInterval(tick, 1000);
}
S.taskFilter = ["all", "active", "waiting", "done"].includes(store.get("grock.taskFilter", "all")) ? store.get("grock.taskFilter", "all") : "all";
selectTab(store.get("grock.tab", "tasks"));
initOffice();
initPortraits();
startClock();
connect();
renderNotifyBtn();
// ตัวเลขงานค้างบนปุ่ม "งานค้าง": โหลดครั้งเดียว แล้วอัปเดตผ่าน event backlog.updated (ไม่มี endpoint = ปล่อยว่าง)
fetch("/api/backlog", { cache: "no-store", headers: { accept: "application/json" } }).then((r) => (r.ok ? r.json() : null)).then((d) => setBacklogCount(d?.counts?.open)).catch(() => {});
window.__grock = { S, mark }; // สำหรับดีบักจาก console
