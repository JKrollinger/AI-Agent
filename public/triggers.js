// triggers.js — ส่วน "ทริกเกอร์ — ปลุก agent โหมดเฝ้าดู" บนหน้า /routines (docs/21-triggers.md)
// ฟอร์มเพิ่ม/แก้ + รายการ (เปิด/ปิด, ทดสอบ, สร้างรหัสใหม่, แก้, ลบ) + บันทึกการยิง · ใช้ helper/SSE ของ routines.js
// รหัสลับของ webhook แสดงครั้งเดียวตอนสร้าง/สร้างใหม่ พร้อมตัวอย่างการเซ็น — เซิร์ฟเวอร์ไม่ส่งกลับอีก
import { $, api, toast, confirmDialog, esc, icon, trunc, fmtDT, rel, S as RS, onEvent } from "./routines.js";

const T = { triggers: [], log: [], agents: [], inboxRoot: "", pollSec: 15, enabled: true, editing: null, busy: new Set(), loaded: false, error: "" };
const tpath = (id) => `/api/triggers/${encodeURIComponent(id)}`;
const byId = (id) => T.triggers.find((t) => t.id === id);
const VIA_TH = { folder: "ไฟล์ใหม่", webhook: "webhook", test: "ทดสอบ" };
const ST_TH = { submitted: ["ส่งงานแล้ว", "done"], skipped: ["ข้าม", "review"], error: ["ผิดพลาด", "failed"] };

async function load({ quiet = false } = {}) {
  try {
    const [d, p] = await Promise.all([api("/api/triggers"), api("/api/projects").catch(() => ({ projects: [] }))]);
    Object.assign(T, { triggers: d.triggers || [], log: d.log || [], agents: d.agents || [], inboxRoot: d.inboxRoot || "", pollSec: d.pollSec || 15, enabled: d.enabled !== false, loaded: true, error: "" });
    const sel = $("#t-agent"), cur = sel.value;
    sel.innerHTML = T.agents.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} — ${esc(a.roleLabel || a.role)}</option>`).join("");
    if (cur) sel.value = cur;
    const tp = $("#t-project"), pcur = tp.value;
    tp.innerHTML = `<option value="">ไม่ระบุโปรเจกต์</option>${(p.projects || []).map((x) => `<option value="${esc(x.id)}">${esc(x.name || x.id)}</option>`).join("")}`; tp.value = pcur;
    if (T.editing && !byId(T.editing)) resetForm();
  } catch (e) { T.error = e.message; if (!quiet) toast(e.message, "bad"); }
  render();
}

// ---------------------------------------------------------------------------
// วาด
// ---------------------------------------------------------------------------
function lastChip(t) {
  if (!t.lastFireAt) return `<span class="chip queued">ยังไม่เคยทำงาน</span>`;
  const when = `<span class="r-sub">${esc(fmtDT(t.lastFireAt))}</span>`;
  if (t.lastStatus === "error") return `<span class="chip failed" title="${esc(t.lastError)}">${icon("circle-x", "sm")} ผิดพลาด</span> ${when} <span class="rt-err">${esc(trunc(t.lastError, 120))}</span>`;
  return `<span class="chip done">${icon("check", "sm")} ปลุกแล้ว ${t.fires} ครั้ง</span> ${when}${t.lastJobId ? ` <a class="rt-link" href="/#job=${encodeURIComponent(t.lastJobId)}">${icon("external", "sm")} ดูโจทย์</a>` : ""}`;
}
function itemHtml(t) {
  const busy = T.busy.has(t.id);
  const where = t.type === "folder"
    ? `${icon("folder", "sm")} วางไฟล์ที่ <code class="tr-path" title="${esc(t.path)}">${esc(t.path)}</code> <button type="button" class="btn small ghost icon-only" data-tr-copy="${esc(t.path)}" aria-label="คัดลอกพาธโฟลเดอร์" title="คัดลอกพาธ">${icon("copy", "sm")}</button>`
    : `${icon("link", "sm")} POST <code class="tr-path">${esc(location.origin + t.hookPath)}</code> <button type="button" class="btn small ghost icon-only" data-tr-copy="${esc(location.origin + t.hookPath)}" aria-label="คัดลอก URL" title="คัดลอก URL">${icon("copy", "sm")}</button>${t.secretSet ? "" : ` <span class="chip failed">ไม่มีรหัสลับ — กดสร้างรหัสใหม่</span>`}`;
  return `<li class="rt-item${t.enabled ? "" : " off"}${T.editing === t.id ? " editing" : ""}" data-trid="${esc(t.id)}">
    <button type="button" class="switch" role="switch" aria-checked="${t.enabled}" data-tr-toggle="${esc(t.id)}" aria-label="${t.enabled ? "ปิด" : "เปิด"}ทริกเกอร์ ${esc(t.name)}"${busy ? " disabled" : ""}></button>
    <div class="rt-main">
      <div class="rt-title">${icon("eye")}<b>${esc(t.name)}</b><span class="chip src">${t.type === "folder" ? "โฟลเดอร์" : "webhook"}</span><span class="chip src">${icon("user", "sm")} ${esc(t.agentName)}</span>${t.project ? `<span class="chip proj">${icon("folder", "sm")} ${esc(t.project)}</span>` : ""}</div>
      <div class="rt-meta">${where}</div>
      <div class="rt-meta">ไม่เกิน ${t.maxPerHour} ครั้งต่อชั่วโมง · ${t.enabled ? `เปิดตั้งแต่ ${esc(fmtDT(t.enabledAt))} (${rel(t.enabledAt)})` : "ปิดอยู่"}</div>
      <div class="rt-goal">${esc(trunc(t.goal, 220))}</div>
      <div class="rt-last">${lastChip(t)}</div>
    </div>
    <div class="rt-actions">
      <button type="button" class="btn small" data-tr-test="${esc(t.id)}"${busy ? " disabled" : ""} title="ปลุกด้วยไฟล์ตัวอย่างตอนนี้ (ไม่นับโควตา)">${icon("play", "sm")}<span>ทดสอบ</span></button>
      ${t.type === "webhook" ? `<button type="button" class="btn small ghost icon-only" data-tr-secret="${esc(t.id)}" aria-label="สร้างรหัสลับใหม่ของ ${esc(t.name)}" title="สร้างรหัสลับใหม่ (รหัสเดิมใช้ไม่ได้ทันที)"${busy ? " disabled" : ""}>${icon("key", "sm")}</button>` : ""}
      <button type="button" class="btn small ghost icon-only" data-tr-edit="${esc(t.id)}" aria-label="แก้ ${esc(t.name)}" title="แก้">${icon("pencil", "sm")}</button>
      <button type="button" class="btn small ghost icon-only danger" data-tr-del="${esc(t.id)}" aria-label="ลบ ${esc(t.name)}" title="ลบ"${busy ? " disabled" : ""}>${icon("trash", "sm")}</button>
    </div>
  </li>`;
}
function render() {
  $("#trNote").textContent = T.enabled
    ? `ไฟล์ใหม่ในโฟลเดอร์ (ตรวจทุก ${T.pollSec} วินาที) หรือ webhook ที่เซ็นแล้ว → ปลุกพนักงานให้อ่าน/ตรวจ/สรุป — สร้าง แก้ หรือส่งข้อมูลออกต้องขออนุญาตคุณทุกครั้ง`
    : "ทริกเกอร์ปิดอยู่ทั้งระบบ (TRIGGERS=0 ใน .env) — ตั้งค่าได้แต่จะไม่ทำงาน";
  $("#t-folder-wrap").hidden = $("#t-type").value !== "folder";
  const box = $("#trList");
  if (!T.loaded) box.innerHTML = `<li class="empty">${T.error ? `${icon("circle-x")}<span>โหลดไม่สำเร็จ: ${esc(T.error)}</span>` : "กำลังโหลด…"}</li>`;
  else if (!T.triggers.length) box.innerHTML = `<li class="empty">${icon("eye")}<span>ยังไม่มีทริกเกอร์ — เช่น ให้นักวิจัยสรุปทุกไฟล์ที่วางในโฟลเดอร์ inbox/bills</span></li>`;
  else {
    const a = document.activeElement;
    const key = a && ["data-tr-toggle", "data-tr-test", "data-tr-edit", "data-tr-del", "data-tr-secret"].find((k) => a.hasAttribute(k));
    const sel = key ? `[${key}="${CSS.escape(a.getAttribute(key))}"]` : null;
    box.innerHTML = T.triggers.map(itemHtml).join("");
    if (sel) $(sel)?.focus({ preventScroll: true });
  }
  $("#trLogCount").textContent = T.log.length ? `(${T.log.length})` : "";
  $("#trLog").innerHTML = T.log.length
    ? `<table class="ttable tr-log-table"><thead><tr><th scope="col">เวลา</th><th scope="col">ทริกเกอร์</th><th scope="col">ทาง</th><th scope="col">ผล</th><th scope="col">รายละเอียด</th></tr></thead><tbody>${T.log.map((e) => `<tr><td class="num">${esc(fmtDT(e.at))}</td><td>${esc(e.name)}</td><td>${esc(VIA_TH[e.via] || e.via)}</td><td><span class="chip ${ST_TH[e.status]?.[1] || "src"}">${esc(ST_TH[e.status]?.[0] || e.status)}</span>${e.jobId ? ` <a class="rt-link" href="/#job=${encodeURIComponent(e.jobId)}">โจทย์</a>` : ""}</td><td class="tr-detail">${esc(e.detail || "")}${e.error ? ` <span class="rt-err">${esc(e.error)}</span>` : ""}</td></tr>`).join("")}</tbody></table>`
    : `<p class="empty small">ยังไม่มีการยิง</p>`;
}

// ---------------------------------------------------------------------------
// ฟอร์ม
// ---------------------------------------------------------------------------
function fill(t) {
  $("#t-type").value = t.type || "folder"; $("#t-type").disabled = Boolean(T.editing);
  $("#t-name").value = t.name || ""; $("#t-goal").value = t.goal || "";
  if (t.agentId) $("#t-agent").value = t.agentId;
  $("#t-folder").value = t.folder || ""; $("#t-project").value = t.project || "";
  $("#t-max").value = t.maxPerHour ?? 12; $("#t-enabled").checked = t.enabled !== false;
  render();
}
function resetForm() {
  T.editing = null;
  $("#trForm").reset();
  fill({ type: "folder", maxPerHour: 12, enabled: true });
  $("#trFormTitle span").textContent = "เพิ่มทริกเกอร์";
  $("#trSaveBtn span").textContent = "เพิ่มทริกเกอร์";
  $("#trCancelBtn").classList.add("hidden");
}
function openEdit(id) {
  const t = byId(id); if (!t) return;
  T.editing = id; fill(t);
  $("#trFormTitle span").textContent = `แก้ “${trunc(t.name, 40)}”`;
  $("#trSaveBtn span").textContent = "บันทึกการแก้";
  $("#trCancelBtn").classList.remove("hidden");
  $("#trForm").scrollIntoView({ block: "start", behavior: "smooth" });
  $("#t-name").focus({ preventScroll: true });
}
const body = () => ({ type: $("#t-type").value, name: $("#t-name").value.trim(), goal: $("#t-goal").value.trim(), agentId: $("#t-agent").value, folder: $("#t-folder").value.trim(), project: $("#t-project").value, maxPerHour: Number($("#t-max").value), enabled: $("#t-enabled").checked });
async function save() {
  const btn = $("#trSaveBtn"); btn.disabled = true;
  try {
    if (T.editing) { await api(tpath(T.editing), { method: "PUT", body: body() }); toast("บันทึกทริกเกอร์แล้ว", "ok"); }
    else {
      const d = await api("/api/triggers", { method: "POST", body: body() });
      toast(`เพิ่มทริกเกอร์ “${trunc(d.trigger.name, 40)}” แล้ว`, "ok");
      if (d.secret) await showSecret(d.trigger, d.secret);
    }
    resetForm(); await load({ quiet: true });
  } catch (e) { toast(e.message, "bad"); }
  finally { btn.disabled = false; }
}
/** รหัสลับแสดงครั้งเดียว + วิธีเซ็น (Node) */
function showSecret(t, secret) {
  const url = location.origin + t.hookPath;
  const sample = `// Node 18+: ส่ง webhook ที่เซ็นแล้วไปยังทริกเกอร์ "${t.name}"
import crypto from "node:crypto";
const secret = process.env.GROCK_HOOK_SECRET; // รหัสลับด้านบน
const body = JSON.stringify({ order: 1001, total: "1,250 บาท" });
const ts = Math.floor(Date.now() / 1000);
const sig = "sha256=" + crypto.createHmac("sha256", secret).update(\`\${ts}.\${body}\`).digest("hex");
await fetch("${url}", { method: "POST", headers: { "content-type": "application/json", "x-grock-timestamp": String(ts), "x-grock-signature": sig }, body });`;
  return confirmDialog({
    title: "รหัสลับของ webhook (แสดงครั้งเดียว)",
    body: `<p>เก็บรหัสนี้ไว้ในระบบที่จะส่ง webhook — เซิร์ฟเวอร์จะไม่แสดงอีก (ลืม = กดสร้างรหัสใหม่)</p>
      <div class="tr-secret"><code id="trSecret">${esc(secret)}</code><button type="button" class="btn small" data-tr-copy="${esc(secret)}">${icon("copy", "sm")} คัดลอก</button></div>
      <p class="r-sub">เซ็นทุกคำขอ: <code>X-Grock-Timestamp</code> = เวลาวินาที (ห่างเซิร์ฟเวอร์ไม่เกิน 5 นาที) · <code>X-Grock-Signature</code> = sha256=HMAC-SHA256(รหัสลับ, "&lt;timestamp&gt;.&lt;body&gt;") · body เป็น JSON ≤ 64 KB · ใช้ลายเซ็นซ้ำไม่ได้</p>
      <pre class="tr-sample">${esc(sample)}</pre>`,
    buttons: [{ id: "ok", label: "เก็บรหัสแล้ว", kind: "primary" }],
  });
}

// ---------------------------------------------------------------------------
// การกระทำ
// ---------------------------------------------------------------------------
async function withBusy(id, fn) {
  T.busy.add(id); render();
  try { await fn(); } catch (e) { toast(e.message, "bad"); } finally { T.busy.delete(id); render(); }
}
const toggle = (id) => { const t = byId(id); if (t) return withBusy(id, async () => { await api(tpath(id), { method: "PUT", body: { enabled: !t.enabled } }); await load({ quiet: true }); toast(`${t.enabled ? "ปิด" : "เปิด"}ทริกเกอร์ “${trunc(t.name, 40)}”${t.enabled ? "" : " — นับไฟล์จากตอนนี้"}`, "ok", 3000); }); };
async function test(id) {
  const t = byId(id); if (!t) return;
  const ok = await confirmDialog({ title: `ทดสอบ “${trunc(t.name, 50)}”?`, body: `<p>ปลุก ${esc(t.agentName)} ด้วยไฟล์ตัวอย่างตอนนี้ในโหมดเฝ้าดู (ไม่นับโควตา)</p>${RS.mode === "live" ? `<p class="warn-text">${icon("alert", "sm")} โหมด LIVE — เรียกโมเดลจริง มีค่าใช้จ่าย</p>` : `<p class="r-sub">โหมดจำลอง (SIM) — ไม่มีค่าใช้จ่าย</p>`}`, buttons: [{ id: "cancel", label: "ยกเลิก" }, { id: "ok", label: "ทดสอบ", kind: "primary" }] });
  if (ok !== "ok") return;
  return withBusy(id, async () => { const d = await api(`${tpath(id)}/test`, { method: "POST", body: {} }); toast(d.entry?.status === "submitted" ? "ส่งงานทดสอบแล้ว — ดูที่แดชบอร์ด" : `ทดสอบไม่สำเร็จ: ${d.entry?.error || ""}`, d.entry?.status === "submitted" ? "ok" : "bad"); await load({ quiet: true }); });
}
async function rotate(id) {
  const t = byId(id); if (!t) return;
  const ok = await confirmDialog({ title: "สร้างรหัสลับใหม่?", body: `<p>รหัสเดิมของ “${esc(t.name)}” จะใช้ไม่ได้ทันที — ต้องอัปเดตระบบที่ส่ง webhook</p>`, danger: true });
  if (ok !== "ok") return;
  return withBusy(id, async () => { const d = await api(`${tpath(id)}/secret`, { method: "POST", body: {} }); await showSecret(t, d.secret); });
}
async function del(id) {
  const t = byId(id); if (!t) return;
  const ok = await confirmDialog({ title: `ลบ “${trunc(t.name, 50)}”?`, body: `<p>${t.type === "folder" ? "ไฟล์ในโฟลเดอร์ไม่ถูกลบ แต่จะไม่ปลุกใครอีก" : "รหัสลับถูกลบด้วย webhook ที่ส่งมาจะได้ 401"}</p>`, danger: true });
  if (ok !== "ok") return;
  return withBusy(id, async () => { await api(tpath(id), { method: "DELETE" }); if (T.editing === id) resetForm(); await load({ quiet: true }); toast("ลบแล้ว", "ok", 3000); });
}

document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  const cp = el.closest("[data-tr-copy]");
  if (cp) { navigator.clipboard?.writeText(cp.dataset.trCopy).then(() => toast("คัดลอกแล้ว", "ok", 2000), () => toast("คัดลอกไม่ได้ — เลือกข้อความแล้วคัดลอกเอง", "warn")); return; }
  if (el.closest("#trCancelBtn")) { resetForm(); return; }
  const tg = el.closest("[data-tr-toggle]"); if (tg && !tg.disabled) return void toggle(tg.dataset.trToggle);
  const ts = el.closest("[data-tr-test]"); if (ts && !ts.disabled) return void test(ts.dataset.trTest);
  const sc = el.closest("[data-tr-secret]"); if (sc && !sc.disabled) return void rotate(sc.dataset.trSecret);
  const ed = el.closest("[data-tr-edit]"); if (ed) return openEdit(ed.dataset.trEdit);
  const dl = el.closest("[data-tr-del]"); if (dl && !dl.disabled) return void del(dl.dataset.trDel);
});
$("#t-type").addEventListener("change", render);
$("#trForm").addEventListener("submit", (e) => { e.preventDefault(); save(); });
let reloadTimer = 0;
onEvent.add((ev) => {
  if (ev.type === "triggers.updated" || ev.type === "projects.updated") { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => load({ quiet: true }), 250); }
});
if (location.hash === "#triggers") setTimeout(() => $("#triggers").scrollIntoView({ block: "start" }), 300);
resetForm();
load();
window.__triggers = { T, load };
