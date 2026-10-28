// routines.js — หน้า /routines: งานประจำตามเวลา + สรุปตอนเช้า (docs/15-routines.md)
// บน = สรุปตอนเช้าล่าสุด (ปุ่มสรุปตอนนี้) · ล่าง = ฟอร์มเพิ่ม/แก้ (แม่แบบตามตำแหน่ง) + รายการงานประจำ (เปิด/ปิด, รันเลย, แก้, ลบ)
// โหลด GET /api/routines + /api/brief แล้วรับ routines.updated / brief.created / job.* ผ่าน SSE
// helper รูปแบบเดียวกับ backlog.js (esc / icon / toast / confirmDialog) เพื่อให้โทนและการเข้าถึงเหมือนหน้าอื่น
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const icon = (name, cls = "") => `<svg class="i${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const DOW_TH = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // แสดงจันทร์ก่อน
const JOB_TH = { planning: "กำลังวางแผน", running: "กำลังทำ", synthesizing: "กำลังสรุป", done: "เสร็จ", failed: "ล้มเหลว" };
const rpath = (id) => `/api/routines/${encodeURIComponent(id)}`;

const S = {
  routines: [], templates: [], projects: [], tz: "Asia/Bangkok", enabled: true,
  brief: null, mode: "sim", auth: "none",
  editing: null, busy: new Set(), loaded: false, loadError: "",
  es: null, retry: 0, wasDown: false,
};
const byId = (id) => S.routines.find((r) => r.id === id);
const fmtDT = (ts) => (ts ? new Date(ts).toLocaleString("th-TH", { timeZone: S.tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
function rel(ts) {
  const d = ts - Date.now();
  const m = Math.round(Math.abs(d) / 60_000);
  const txt = m < 1 ? "ไม่ถึงนาที" : m < 60 ? `${m} นาที` : m < 1440 ? `${Math.round(m / 60)} ชม.` : `${Math.round(m / 1440)} วัน`;
  return d >= 0 ? `อีก ${txt}` : `${txt}ที่แล้ว`;
}

// ---------------------------------------------------------------------------
// API — 401 → หน้า login แล้วกลับมาหน้านี้; POST ส่ง JSON เสมอ (เซิร์ฟเวอร์ตอบ 415 ถ้าไม่มี — กัน CSRF)
// ---------------------------------------------------------------------------
async function api(p, { method = "GET", body } = {}) {
  const init = { method, cache: "no-store", headers: { accept: "application/json" } };
  if (body !== undefined || method === "POST") { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body ?? {}); }
  const res = await fetch(p, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.href = `/login?next=${encodeURIComponent("/routines")}`; throw new Error("เซสชันหมดอายุ — เข้าสู่ระบบใหม่"); }
  if (!res.ok) { const e = new Error(data.error || `คำขอไม่สำเร็จ (HTTP ${res.status})`); e.status = res.status; throw e; }
  return data;
}
async function loadRoutines({ quiet = false } = {}) {
  try {
    const d = await api("/api/routines");
    S.routines = d.routines || []; S.templates = d.templates || []; S.tz = d.tz || S.tz; S.enabled = d.enabled !== false;
    S.loaded = true; S.loadError = "";
    if (S.editing && !byId(S.editing)) resetForm();
  } catch (e) { S.loadError = e.message; if (!quiet) toast(e.message, "bad"); }
  renderTop(); renderList();
}
async function loadBrief() {
  try { S.brief = (await api("/api/brief")).latest; } catch { S.brief = null; }
  renderBrief();
}
async function loadProjects() {
  try {
    S.projects = (await api("/api/projects")).projects || [];
    const sel = $("#f-project"); const cur = sel.value;
    sel.innerHTML = `<option value="">ไม่ระบุโปรเจกต์</option>${S.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name || p.id)}</option>`).join("")}`;
    sel.value = cur;
  } catch { /* ไม่มีโปรเจกต์ก็ใช้ได้ */ }
}

// ---------------------------------------------------------------------------
// วาด
// ---------------------------------------------------------------------------
function renderTop() {
  $("#tzNote").textContent = S.enabled
    ? `ตั้งเวลาให้ทีม AI ทำโจทย์ซ้ำเอง — เวลาตามโซน ${S.tz} · ตรวจทุก 20 วินาที · โจทย์รอบก่อนยังไม่เสร็จ = ข้ามรอบนั้น`
    : "ตัวจับเวลาปิดอยู่ (ROUTINES=0 ใน .env) — ตั้งค่าและกดรันเลยได้ แต่จะไม่รันตามเวลา";
  $("#tplRow").innerHTML = S.templates.length ? `<span class="r-sub">แม่แบบ:</span>${S.templates.map((t) => `<button type="button" class="btn small ghost tpl" data-tpl="${esc(t.id)}" title="${esc(t.goal || t.note || "")}">${icon(t.type === "brief" ? "sun" : "repeat", "sm")}${esc(t.name)}</button>`).join("")}` : "";
}
function statusChip(r) {
  if (!r.lastRunAt) return `<span class="chip queued">ยังไม่เคยรัน</span>`;
  const when = `<span class="r-sub">${esc(fmtDT(r.lastRunAt))}</span>`;
  if (r.lastStatus === "error") return `<span class="chip failed" title="${esc(r.lastError)}">${icon("circle-x", "sm")} ผิดพลาด</span> ${when} <span class="rt-err">${esc(trunc(r.lastError, 120))}</span>`;
  if (r.lastStatus === "skipped") return `<span class="chip review" title="${esc(r.lastError)}">${icon("alert", "sm")} ข้ามรอบ</span> ${when}`;
  if (r.lastStatus === "brief") return `<span class="chip done">${icon("sun", "sm")} สรุปแล้ว</span> ${when} <a href="#brief" class="rt-link">ดูสรุป</a>`;
  const j = r.lastJob;
  const st = j?.status || "planning";
  return `<span class="chip ${esc(st)}">${icon(st === "done" ? "check" : st === "failed" ? "circle-x" : "refresh", "sm")} ${esc(JOB_TH[st] || st)}</span> ${when}${r.lastJobId ? ` <a class="rt-link" href="/#job=${encodeURIComponent(r.lastJobId)}">${icon("external", "sm")} ดูโจทย์</a>` : ""}`;
}
function itemHtml(r) {
  const busy = S.busy.has(r.id);
  const next = r.enabled ? (r.nextRunAt ? `ถัดไป ${esc(fmtDT(r.nextRunAt))} (${rel(r.nextRunAt)})` : "ไม่มีรอบใน 1 ปีข้างหน้า") : "ปิดอยู่";
  return `<li class="rt-item${r.enabled ? "" : " off"}${S.editing === r.id ? " editing" : ""}" data-id="${esc(r.id)}">
    <button type="button" class="switch" role="switch" aria-checked="${r.enabled}" data-toggle="${esc(r.id)}" aria-label="${r.enabled ? "ปิด" : "เปิด"}งานประจำ ${esc(r.name)}"${busy ? " disabled" : ""}></button>
    <div class="rt-main">
      <div class="rt-title">${icon(r.type === "brief" ? "sun" : "repeat")}<b>${esc(r.name)}</b>${r.type === "brief" ? `<span class="chip src">สรุปตอนเช้า</span>` : ""}${r.projectName ? `<span class="chip proj">${icon("folder", "sm")} ${esc(r.projectName)}</span>` : ""}</div>
      <div class="rt-meta">${icon("clock", "sm")} ${esc(r.scheduleText)} · ${next}${r.runs ? ` · รันแล้ว ${r.runs} ครั้ง` : ""}</div>
      ${r.goal ? `<div class="rt-goal">${esc(trunc(r.goal, 220))}</div>` : ""}
      <div class="rt-last">${statusChip(r)}</div>
    </div>
    <div class="rt-actions">
      <button type="button" class="btn small" data-run="${esc(r.id)}"${busy ? " disabled" : ""} title="${r.type === "brief" ? "สรุปตอนนี้ (ส่ง Telegram ด้วยถ้าตั้ง JOB_WEBHOOK_URL)" : "ส่งโจทย์นี้ให้ทีมตอนนี้"}">${icon("play", "sm")}<span>รันเลย</span></button>
      <button type="button" class="btn small ghost icon-only" data-edit="${esc(r.id)}" aria-label="แก้ ${esc(r.name)}" title="แก้">${icon("pencil", "sm")}</button>
      <button type="button" class="btn small ghost icon-only danger" data-del="${esc(r.id)}" aria-label="ลบ ${esc(r.name)}" title="ลบ">${icon("trash", "sm")}</button>
    </div>
  </li>`;
}
function renderList() {
  const box = $("#rtList");
  if (!S.loaded) { box.innerHTML = `<li class="empty">${S.loadError ? `${icon("circle-x")}<span>โหลดไม่สำเร็จ: ${esc(S.loadError)}</span>` : "กำลังโหลด…"}</li>`; return; }
  if (!S.routines.length) { box.innerHTML = `<li class="empty">${icon("repeat")}<span>ยังไม่มีงานประจำ — เลือกแม่แบบด้านบน หรือกรอกฟอร์มเพื่อเพิ่ม</span></li>`; return; }
  const a = document.activeElement;
  const key = a && ["data-toggle", "data-run", "data-edit", "data-del"].find((k) => a.hasAttribute(k));
  const sel = key ? `[${key}="${CSS.escape(a.getAttribute(key))}"]` : null;
  box.innerHTML = S.routines.map(itemHtml).join("");
  if (sel) $(sel)?.focus({ preventScroll: true });
}
function renderBrief() {
  const box = $("#briefBody");
  const b = S.brief;
  if (!b) { box.innerHTML = `<div class="empty small">${icon("sun")}<span>ยังไม่มีสรุป — กด “สรุปตอนนี้” หรือเพิ่มงานประจำแบบสรุปตอนเช้า (แม่แบบด้านล่าง)</span></div>`; return; }
  const sent = b.notified ? (b.notified.status === "sent" ? `<span class="chip done">${icon("send", "sm")} ส่ง Telegram แล้ว</span>` : b.notified.status === "failed" ? `<span class="chip failed" title="${esc(b.notified.error || "")}">ส่ง Telegram ไม่สำเร็จ</span>` : `<span class="chip running">กำลังส่ง Telegram</span>`) : "";
  box.innerHTML = `<div class="brief-meta"><b>${esc(b.title)}</b> <span class="r-sub">${esc(fmtDT(b.at))} · ${b.by === "manual" ? "สั่งเอง" : "งานประจำ"}</span> ${sent}</div>
    <ul class="brief-lines">${b.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
}

// ---------------------------------------------------------------------------
// ฟอร์ม เพิ่ม/แก้
// ---------------------------------------------------------------------------
$("#f-days").innerHTML = DAY_ORDER.map((d) => `<label class="day"><input type="checkbox" value="${d}" /> ${DOW_TH[d]}</label>`).join("");
function syncForm() {
  const kind = $("#f-kind").value;
  for (const el of $$("[data-for]")) el.hidden = !el.dataset.for.split(" ").includes(kind);
  const brief = $("#f-type").value === "brief";
  $("#f-goal-wrap").hidden = brief;
  $("#f-project-wrap").hidden = brief;
}
function fillForm(r) {
  $("#f-type").value = r.type || "job";
  $("#f-name").value = r.name || "";
  $("#f-goal").value = r.goal || "";
  $("#f-project").value = r.project || "";
  const s = r.schedule || { kind: "daily", time: "08:00" };
  $("#f-kind").value = s.kind;
  $("#f-time").value = s.time || "08:00";
  $("#f-minute").value = s.minute ?? 0;
  $("#f-expr").value = s.expr || "";
  for (const c of $$("#f-days input")) c.checked = (s.days || []).includes(Number(c.value));
  $("#f-catchup").value = r.catchUpMin ?? 120;
  $("#f-enabled").checked = r.enabled !== false;
  syncForm();
}
function formBody() {
  const kind = $("#f-kind").value;
  const schedule = { kind };
  if (["daily", "weekdays", "weekly"].includes(kind)) schedule.time = $("#f-time").value;
  if (kind === "weekly") schedule.days = $$("#f-days input:checked").map((c) => Number(c.value));
  if (kind === "hourly") schedule.minute = Number($("#f-minute").value);
  if (kind === "cron") schedule.expr = $("#f-expr").value.trim();
  const type = $("#f-type").value;
  return { type, name: $("#f-name").value.trim(), goal: type === "job" ? $("#f-goal").value.trim() : "", project: type === "job" ? $("#f-project").value : "", schedule, catchUpMin: Number($("#f-catchup").value), enabled: $("#f-enabled").checked };
}
function resetForm() {
  S.editing = null;
  $("#rtForm").reset();
  fillForm({ type: "job", schedule: { kind: "daily", time: "08:00" }, catchUpMin: 120, enabled: true });
  $("#formTitle span").textContent = "เพิ่มงานประจำ";
  $("#saveBtn span").textContent = "เพิ่มงานประจำ";
  $("#cancelEditBtn").classList.add("hidden");
}
function openEdit(id) {
  const r = byId(id); if (!r) return;
  S.editing = id;
  fillForm(r);
  $("#formTitle span").textContent = `แก้ “${trunc(r.name, 40)}”`;
  $("#saveBtn span").textContent = "บันทึกการแก้";
  $("#cancelEditBtn").classList.remove("hidden");
  renderList();
  $("#rtForm").scrollIntoView({ block: "start", behavior: "smooth" });
  $("#f-name").focus({ preventScroll: true });
}
async function saveForm() {
  const body = formBody();
  const btn = $("#saveBtn"); btn.disabled = true;
  try {
    if (S.editing) { const { routine } = await api(rpath(S.editing), { method: "PUT", body }); replace(routine); toast(`บันทึก “${trunc(routine.name, 40)}” แล้ว`, "ok"); }
    else { const { routine } = await api("/api/routines", { method: "POST", body }); replace(routine); toast(`เพิ่มงานประจำ “${trunc(routine.name, 40)}” — ${routine.scheduleText}`, "ok"); }
    resetForm(); renderList();
  } catch (e) { toast(e.message, "bad"); }
  finally { btn.disabled = false; }
}
function replace(r) { const i = S.routines.findIndex((x) => x.id === r.id); if (i >= 0) S.routines[i] = r; else S.routines.push(r); }

// ---------------------------------------------------------------------------
// การกระทำในรายการ
// ---------------------------------------------------------------------------
async function withBusy(id, fn) {
  S.busy.add(id); renderList();
  try { await fn(); } catch (e) { toast(e.message, "bad"); } finally { S.busy.delete(id); renderList(); }
}
function toggle(id) {
  const r = byId(id); if (!r) return;
  return withBusy(id, async () => { const { routine } = await api(rpath(id), { method: "PUT", body: { enabled: !r.enabled } }); replace(routine); toast(`${routine.enabled ? "เปิด" : "ปิด"} “${trunc(routine.name, 40)}”`, "ok", 3000); });
}
async function runNow(id) {
  const r = byId(id); if (!r) return;
  if (r.type === "job") {
    const live = S.mode === "live";
    const ok = await confirmDialog({ title: `รัน “${trunc(r.name, 50)}” ตอนนี้?`, body: `<p>ส่งโจทย์นี้ให้กัปตันวางแผนทันที (ไม่กระทบรอบตามเวลา)</p><blockquote class="rt-quote">${esc(trunc(r.goal, 400))}</blockquote>${live ? `<p class="warn-text">${icon("alert", "sm")} โหมด LIVE — เรียกโมเดลจริง มีค่าใช้จ่าย</p>` : `<p class="r-sub">โหมดจำลอง (SIM) — ไม่มีค่าใช้จ่าย</p>`}`, buttons: [{ id: "cancel", label: "ยกเลิก" }, { id: "ok", label: "ส่งให้ทีม", kind: "primary" }] });
    if (ok !== "ok") return;
  }
  const nonce = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return withBusy(id, async () => {
    const d = await api(`${rpath(id)}/run`, { method: "POST", body: { nonce } });
    if (d.routine) replace(d.routine);
    if (d.brief) { S.brief = d.brief; renderBrief(); toast("สรุปตอนเช้าพร้อมแล้ว", "ok"); }
    else if (d.job) toast(`ส่งโจทย์ให้ทีมแล้ว — ติดตามที่แดชบอร์ด`, "ok");
  });
}
async function del(id) {
  const r = byId(id); if (!r) return;
  const ok = await confirmDialog({ title: `ลบ “${trunc(r.name, 50)}”?`, body: `<p>${esc(r.scheduleText)} — จะไม่รันอีก (โจทย์ที่สั่งไปแล้วยังอยู่)</p>`, danger: true });
  if (ok !== "ok") return;
  return withBusy(id, async () => { await api(rpath(id), { method: "DELETE" }); S.routines = S.routines.filter((x) => x.id !== id); if (S.editing === id) resetForm(); toast("ลบแล้ว", "ok", 3000); });
}
async function briefNow() {
  const btn = $("#briefNowBtn"); btn.disabled = true;
  try { S.brief = (await api("/api/brief", { method: "POST", body: {} })).brief; renderBrief(); }
  catch (e) { toast(e.message, "bad"); }
  finally { btn.disabled = false; }
}

// ---------------------------------------------------------------------------
// SSE: routines.updated → โหลดรายการใหม่ (เวลารอบถัดไปคำนวณที่เซิร์ฟเวอร์) · brief.created → สรุปใหม่ · job.* → สถานะโจทย์ล่าสุดของงานประจำ
// ---------------------------------------------------------------------------
let reloadTimer = 0;
const reloadSoon = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => loadRoutines({ quiet: true }), 250); };
function connect() {
  if (S.es) { S.es.onerror = null; S.es.close(); }
  const es = new EventSource("/api/events"); S.es = es;
  es.onopen = () => { S.retry = 0; $("#connBadge").hidden = true; if (S.wasDown) { S.wasDown = false; loadRoutines({ quiet: true }); loadBrief(); } };
  es.onerror = () => {
    es.close(); if (S.es !== es) return;
    S.wasDown = true; $("#connBadge").hidden = false;
    fetch("/api/state", { cache: "no-store" }).then((r) => { if (r.status === 401) return r.json().then((b) => { if (b.login) location.href = `${b.login}?next=${encodeURIComponent("/routines")}`; }); }).catch(() => {});
    setTimeout(() => { if (S.es === es) connect(); }, Math.min(30_000, 1000 * 2 ** S.retry++));
  };
  es.onmessage = (e) => { try { handle(JSON.parse(e.data)); } catch { /* ข้าม */ } };
}
function handle(ev) {
  const d = ev.data || {};
  for (const fn of onEvent) { try { fn(ev); } catch { /* ส่วนอื่นล้มไม่กระทบงานประจำ */ } }
  switch (ev.type) {
    case "snapshot": if (d.mode) S.mode = d.mode; if (d.online) { S.auth = d.online.auth || "none"; $("#logoutBtn").classList.toggle("hidden", S.auth !== "token"); } break;
    case "mode.updated": if (d.mode) S.mode = d.mode; break;
    case "routines.updated": reloadSoon(); break;
    case "brief.created": if (d.brief) { const fresh = !S.brief || S.brief.id !== d.brief.id; S.brief = d.brief; renderBrief(); if (fresh && d.action !== "notified" && d.brief.by !== "manual") toast("สรุปตอนเช้าใหม่มาแล้ว", "ok"); } break;
    case "projects.updated": loadProjects(); break;
    case "job.planned": case "job.completed": case "job.failed": case "job.updated":
      if (d.job?.id && S.routines.some((r) => r.lastJobId === d.job.id)) {
        for (const r of S.routines) if (r.lastJobId === d.job.id) r.lastJob = { ...(r.lastJob || {}), id: d.job.id, status: d.job.status, costUsd: d.job.costUsd || 0, error: d.job.error || null };
        renderList();
      }
      break;
  }
}

// ---------------------------------------------------------------------------
// Toast / dialog (รูปแบบเดียวกับ backlog.js)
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
  setTimeout(() => el.remove(), ms || (kind === "bad" ? 9000 : 5000));
}
let confirmResolver = null;
function resolveConfirm(v) { const r = confirmResolver; confirmResolver = null; const dlg = $("#confirm"); if (dlg.open) dlg.close(); if (r) r(v); }
{
  const dlg = $("#confirm");
  dlg.addEventListener("close", () => { const rf = dlg._returnFocus; dlg._returnFocus = null; if (rf && rf.isConnected) rf.focus(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) resolveConfirm("cancel"); const b = e.target.closest?.("[data-confirm]"); if (b) resolveConfirm(b.dataset.confirm); });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); resolveConfirm("cancel"); });
}
function confirmDialog({ title, body = "", buttons, danger = false }) {
  const btns = buttons || [{ id: "cancel", label: "ยกเลิก" }, { id: "ok", label: "ตกลง", kind: danger ? "danger solid" : "primary" }];
  const dlg = $("#confirm");
  dlg.innerHTML = `<div class="modal"><div class="m-head"><h2 id="confirmTitle">${esc(title)}</h2><button type="button" class="btn ghost icon-only close" data-confirm="cancel" aria-label="ปิด">${icon("x")}</button></div>
    <div class="m-body confirm-body" id="confirmBody">${body}</div>
    <div class="m-foot" style="justify-content:flex-end">${btns.map((b) => `<button type="button" class="btn ${b.kind || ""}" data-confirm="${esc(b.id)}">${esc(b.label)}</button>`).join("")}</div></div>`;
  return new Promise((resolve) => {
    resolveConfirm("cancel");
    confirmResolver = resolve;
    if (!dlg.open) { dlg._returnFocus = document.activeElement; dlg.showModal(); }
    setTimeout(() => $('#confirm .m-foot [data-confirm="cancel"]')?.focus(), 0);
  });
}

// ---------------------------------------------------------------------------
// เหตุการณ์
// ---------------------------------------------------------------------------
document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("#logoutBtn")) { fetch("/logout", { method: "POST", headers: { accept: "application/json" } }).finally(() => { location.href = "/login"; }); return; }
  if (el.closest("#briefNowBtn")) return briefNow();
  if (el.closest("#cancelEditBtn")) { resetForm(); renderList(); return; }
  const tpl = el.closest("[data-tpl]");
  if (tpl) { const t = S.templates.find((x) => x.id === tpl.dataset.tpl); if (t) { if (S.editing) resetForm(); fillForm({ ...t, catchUpMin: 120, enabled: true }); $("#f-name").focus(); } return; }
  const tg = el.closest("[data-toggle]"); if (tg && !tg.disabled) return toggle(tg.dataset.toggle);
  const rn = el.closest("[data-run]"); if (rn && !rn.disabled) return runNow(rn.dataset.run);
  const ed = el.closest("[data-edit]"); if (ed) return openEdit(ed.dataset.edit);
  const dl = el.closest("[data-del]"); if (dl && !dl.disabled) return del(dl.dataset.del);
});
document.addEventListener("change", (e) => { if (e.target.id === "f-kind" || e.target.id === "f-type") syncForm(); });
$("#rtForm").addEventListener("submit", (e) => { e.preventDefault(); saveForm(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.editing && e.target.closest?.("#rtForm")) { resetForm(); renderList(); } });
setInterval(() => { if (!document.hidden && !$("#confirm").open) renderList(); }, 60_000); // "อีก N นาที" เดินเอง

// เริ่มต้น
resetForm();
api("/api/state").then((d) => { S.mode = d.mode || "sim"; S.auth = d.online?.auth || "none"; $("#logoutBtn").classList.toggle("hidden", S.auth !== "token"); }).catch(() => {});
loadProjects();
loadRoutines();
loadBrief();
connect();
window.__routines = { S, loadRoutines };
/** ส่วนอื่นของหน้านี้ (triggers.js — ทริกเกอร์โหมดเฝ้าดู) ใช้ helper และ SSE ชุดเดียวกัน */
export const onEvent = new Set();
export { $, $$, api, toast, confirmDialog, esc, icon, trunc, fmtDT, rel, S };
