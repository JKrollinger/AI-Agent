// businesses.js — หน้า /businesses: ชุดธุรกิจ (docs/23-businesses.md)
// บน = ธุรกิจที่เปิดอยู่ (แก้ชื่อ, ส่งออกแม่แบบรูปแบบงาน) · กลาง = เริ่มธุรกิจใหม่ (ว่าง / ใช้รูปแบบของธุรกิจนี้ / นำเข้าไฟล์) + รายชื่อธุรกิจ (สลับ)
// สลับ = เซิร์ฟเวอร์เปิดตัวเองใหม่ → หน้านี้รอ /api/health บอกธุรกิจใหม่แล้วพาไปแดชบอร์ด
// helper รูปแบบเดียวกับ knowledge.js (esc / icon / toast / confirmDialog)
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const icon = (name, cls = "") => `<svg class="i${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const fmtDT = (ts) => (ts ? new Date(ts).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : "");
const PATTERN_MAX_BYTES = 512 * 1024;

const S = { data: null, loadError: "", busy: false, editing: null, filePattern: null, fileSummary: null, auth: "none" };

async function api(p, { method = "GET", body } = {}) {
  const init = { method, cache: "no-store", headers: { accept: "application/json" } };
  if (body !== undefined || method === "POST" || method === "PUT") { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body ?? {}); }
  const res = await fetch(p, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.href = `/login?next=${encodeURIComponent("/businesses")}`; throw new Error("เซสชันหมดอายุ — เข้าสู่ระบบใหม่"); }
  if (!res.ok) { const e = new Error(data.error || `คำขอไม่สำเร็จ (HTTP ${res.status})`); e.status = res.status; throw e; }
  return data;
}

async function load() {
  try { S.data = await api("/api/businesses"); S.loadError = ""; } catch (e) { S.loadError = e.message; }
  render();
}
const active = () => S.data?.businesses.find((b) => b.active) || null;

// ---------------------------------------------------------------------------
// แสดงผล
// ---------------------------------------------------------------------------
function render() {
  const cur = $("#curBody"), list = $("#bizList");
  if (!S.data) {
    const msg = S.loadError ? `${icon("circle-x")}<span>โหลดไม่สำเร็จ: ${esc(S.loadError)}</span>` : "กำลังโหลด…";
    cur.innerHTML = `<div class="empty small">${msg}</div>`; list.innerHTML = `<li class="empty">${msg}</li>`; return;
  }
  const a = active();
  const pendingSel = S.data.selected !== S.data.active.id ? S.data.businesses.find((b) => b.id === S.data.selected) : null;
  cur.innerHTML = `
    <div class="biz-name">${icon("building")}<b>${esc(a?.name || S.data.active.name)}</b>${a?.main ? `<span class="chip src">ธุรกิจหลัก</span>` : ""}${S.data.active.forced ? `<span class="chip review" title="ตั้ง BUSINESS ใน env — สลับจากหน้านี้ไม่มีผลจนกว่าจะเอาออก">กำหนดด้วย BUSINESS</span>` : ""}</div>
    ${a?.note ? `<div class="r-sub">${esc(a.note)}</div>` : ""}
    <div class="biz-path" title="โฟลเดอร์ข้อมูลของธุรกิจนี้">${icon("folder", "sm")} ${esc(a?.dataDir || "")}</div>
    ${pendingSel ? `<div class="biz-warn">${icon("alert", "sm")} เลือก “${esc(pendingSel.name)}” ไว้แล้ว — รีสตาร์ตเซิร์ฟเวอร์เพื่อเปิด</div>` : ""}
    <div class="biz-actions">
      <a class="btn" href="/interview" title="กัปตันถามทีละข้อ แล้วตั้งความรู้บริษัท งานประจำ และงานสั่งบ่อยของธุรกิจนี้">${icon("message-dots", "sm")}<span>ซักประวัติ</span></a>
      <button type="button" class="btn" data-rename="${esc(a?.id || "")}">${icon("pencil", "sm")}<span>แก้ชื่อ</span></button>
      <button type="button" class="btn" id="exportBtn" title="ดาวน์โหลดโครงงานของธุรกิจนี้เป็นไฟล์ .json ไปตั้งธุรกิจอื่นหรือเครื่องอื่น">${icon("download", "sm")}<span>ส่งออกแม่แบบ</span></button>
      <span class="r-sub">แม่แบบมีเฉพาะโครงงาน: หัวข้อความรู้ (ไม่มีเนื้อหา) งานประจำ ทริกเกอร์ กฎขออนุมัติ และทีม</span>
    </div>`;
  $("#optCurrent").textContent = `ใช้รูปแบบงานของ “${a?.name || "ธุรกิจที่เปิดอยู่"}”`;
  $("#listNote").textContent = S.data.restart === "auto" ? "สลับแล้วเซิร์ฟเวอร์จะเปิดตัวเองใหม่ราว 5 วินาที — ข้อมูลของธุรกิจเดิมยังอยู่ครบ" : "สลับแล้วต้องรีสตาร์ตเซิร์ฟเวอร์เอง (BUSINESS_RESTART=0)";
  list.innerHTML = S.data.businesses.map(itemHtml).join("");
}
function itemHtml(b) {
  const meta = [b.main ? "โฟลเดอร์ data เดิม" : b.createdAt ? `สร้าง ${fmtDT(b.createdAt)}` : "", b.lastUsedAt ? `เปิดล่าสุด ${fmtDT(b.lastUsedAt)}` : ""].filter(Boolean).join(" · ");
  if (S.editing === b.id) {
    return `<li class="rt-item biz-item editing" data-id="${esc(b.id)}">
      <span class="biz-ico">${icon("building")}</span>
      <form class="biz-edit" data-edit-form="${esc(b.id)}">
        <div class="f"><label for="en-${esc(b.id)}">ชื่อธุรกิจ</label><input id="en-${esc(b.id)}" type="text" maxlength="60" value="${esc(b.name)}" /></div>
        <div class="f"><label for="eo-${esc(b.id)}">บันทึกสั้น</label><input id="eo-${esc(b.id)}" type="text" maxlength="200" value="${esc(b.note || "")}" /></div>
        <div class="rt-foot"><span class="spacer"></span><button type="button" class="btn ghost" data-cancel-edit>ยกเลิก</button><button type="submit" class="btn primary">${icon("check", "sm")}<span>บันทึก</span></button></div>
      </form>
    </li>`;
  }
  return `<li class="rt-item biz-item${b.active ? " on" : ""}" data-id="${esc(b.id)}">
    <span class="biz-ico">${icon("building")}</span>
    <div class="rt-main">
      <div class="rt-title"><b>${esc(b.name)}</b>${b.active ? `<span class="chip done">${icon("check", "sm")} เปิดอยู่</span>` : ""}${!b.active && b.selected ? `<span class="chip review">รอรีสตาร์ต</span>` : ""}${b.pendingPattern ? `<span class="chip src" title="ใช้แม่แบบตอนเปิดธุรกิจนี้ครั้งแรก">มีแม่แบบรอใช้</span>` : ""}</div>
      ${b.note ? `<div class="rt-goal">${esc(trunc(b.note, 200))}</div>` : ""}
      <div class="rt-meta">${esc(meta || b.id)}</div>
    </div>
    <div class="rt-actions">
      ${b.active ? "" : `<button type="button" class="btn small" data-activate="${esc(b.id)}"${S.busy ? " disabled" : ""}>${icon("switch-horizontal", "sm")}<span>เปิดธุรกิจนี้</span></button>`}
      <button type="button" class="btn small ghost icon-only" data-rename="${esc(b.id)}" aria-label="แก้ชื่อ ${esc(b.name)}" title="แก้ชื่อ/บันทึก">${icon("pencil", "sm")}</button>
    </div>
  </li>`;
}

// ---------------------------------------------------------------------------
// การกระทำ
// ---------------------------------------------------------------------------
async function exportPattern() {
  try {
    const p = await api("/api/businesses/pattern");
    const blob = new Blob([JSON.stringify(p, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `แม่แบบ-${(active()?.name || "ธุรกิจ").replace(/[\\/:*?"<>|]+/g, "-")}.grock.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    toast(`ส่งออกแม่แบบแล้ว: หัวข้อความรู้ ${p.knowledge.length} · งานประจำ ${p.routines.length} · ทริกเกอร์ ${p.triggers.length} · กฎ ${Object.keys(p.approvalRules).length}`, "ok");
  } catch (e) { toast(`ส่งออกไม่สำเร็จ: ${e.message}`, "bad"); }
}

async function readPatternFile(file) {
  S.filePattern = null; S.fileSummary = null;
  const out = $("#fileSummary");
  if (!file) { out.textContent = "ยังไม่ได้เลือกไฟล์"; return; }
  if (file.size > PATTERN_MAX_BYTES) { out.textContent = `ไฟล์ใหญ่เกิน ${Math.round(PATTERN_MAX_BYTES / 1024)} KB`; return; }
  try {
    const pattern = JSON.parse(await file.text());
    const { summary } = await api("/api/businesses/pattern/check", { method: "POST", body: { pattern } });
    S.filePattern = pattern; S.fileSummary = summary;
    out.textContent = `${file.name}: ${summary.name || "ไม่มีชื่อ"}${summary.from ? ` (จาก ${summary.from})` : ""} — หัวข้อความรู้ ${summary.knowledge} · งานประจำ ${summary.routines} · ทริกเกอร์ ${summary.triggers} · กฎ ${summary.rules} · ทีม ${summary.team} คน`;
  } catch (e) { out.textContent = `${file.name}: ใช้ไม่ได้ — ${e instanceof SyntaxError ? "ไม่ใช่ไฟล์ JSON" : e.message}`; }
}

async function createBusiness() {
  if (S.busy) return;
  const name = $("#f-name").value.trim();
  if (!name) { toast("ตั้งชื่อธุรกิจก่อน", "warn"); $("#f-name").focus(); return; }
  const from = document.querySelector('input[name="from"]:checked')?.value || "empty";
  if (from === "file" && !S.filePattern) { toast("เลือกไฟล์แม่แบบที่ใช้ได้ก่อน", "warn"); return; }
  const switchNow = $("#f-switch").checked; // อ่านก่อน form.reset()
  S.busy = true; $("#createBtn").disabled = true;
  try {
    const r = await api("/api/businesses", { method: "POST", body: { name, note: $("#f-note").value.trim(), from, ...(from === "file" ? { pattern: S.filePattern } : {}) } });
    toast(`สร้างธุรกิจ “${r.business.name}” แล้ว${r.pattern ? ` (แม่แบบ: งานประจำ ${r.pattern.routines} · ทริกเกอร์ ${r.pattern.triggers} · หัวข้อความรู้ ${r.pattern.knowledge})` : ""}`, "ok");
    $("#bizForm").reset(); $("#fileRow").classList.add("hidden"); $("#fileSummary").textContent = "ยังไม่ได้เลือกไฟล์"; S.filePattern = null;
    S.busy = false;
    await load();
    if (switchNow) await activate(r.business.id, { skipConfirm: true });
  } catch (e) { toast(`สร้างไม่สำเร็จ: ${e.message}`, "bad"); }
  finally { S.busy = false; $("#createBtn").disabled = false; render(); }
}

async function activate(id, { skipConfirm = false } = {}) {
  const b = S.data?.businesses.find((x) => x.id === id);
  if (!b || S.busy) return;
  const cur = active();
  if (!skipConfirm) {
    const ok = await confirmDialog({
      title: `เปิดธุรกิจ “${trunc(b.name, 40)}”?`,
      body: `<ul><li>เซิร์ฟเวอร์จะเปิดตัวเองใหม่ราว 5 วินาที — หน้าเว็บที่เปิดอยู่จะเชื่อมต่อใหม่เอง</li><li>งานประจำและทริกเกอร์ของ “${esc(cur?.name || "")}” หยุดจนกว่าจะสลับกลับ</li><li>ข้อมูลของ “${esc(cur?.name || "")}” ยังอยู่ครบ ไม่มีอะไรถูกลบ</li>${b.pendingPattern ? "<li>ธุรกิจนี้มีแม่แบบรอใช้ — ระบบจะตั้งค่าตามแม่แบบตอนเปิดครั้งแรก</li>" : ""}</ul>`,
      okLabel: "เปิดธุรกิจนี้",
    });
    if (ok !== "ok") return;
  }
  S.busy = true; render();
  try {
    const r = await api(`/api/businesses/${encodeURIComponent(id)}/activate`, { method: "POST" });
    if (r.restart !== "auto") { toast(`เลือก “${b.name}” แล้ว — รีสตาร์ตเซิร์ฟเวอร์เพื่อเปิด`, "warn", 12_000); S.busy = false; await load(); return; }
    await waitForSwitch(b);
  } catch (e) { toast(`สลับไม่สำเร็จ: ${e.message}`, "bad", 12_000); S.busy = false; await load(); }
}

/** รอเซิร์ฟเวอร์ตัวใหม่ตอบ /api/health ว่าเปิดธุรกิจนี้แล้ว → ไปแดชบอร์ด */
async function waitForSwitch(b) {
  const dlg = $("#confirm");
  dlg.innerHTML = `<div class="modal"><div class="m-head"><h2 id="confirmTitle">${icon("refresh")} กำลังเปิด “${esc(trunc(b.name, 40))}”</h2></div>
    <div class="m-body confirm-body" id="confirmBody"><p id="switchMsg">เซิร์ฟเวอร์กำลังเปิดตัวเองใหม่…</p></div></div>`;
  if (!dlg.open) dlg.showModal();
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const res = await fetch("/api/health", { cache: "no-store", headers: { accept: "application/json" } });
      if (res.ok) {
        const h = await res.json();
        if (h.business?.id === b.id) { $("#switchMsg").textContent = "เปิดแล้ว — กำลังพาไปแดชบอร์ด"; location.href = "/"; return; }
      }
    } catch { /* ระหว่างรีสตาร์ตเชื่อมต่อไม่ได้เป็นเรื่องปกติ */ }
    const msg = $("#switchMsg"); if (msg) msg.textContent = `เซิร์ฟเวอร์กำลังเปิดตัวเองใหม่… ${Math.round((Date.now() - t0) / 1000)} วินาที`;
  }
  $("#switchMsg").textContent = "เซิร์ฟเวอร์ยังไม่กลับมาใน 60 วินาที — ดู logs/server.log หรือรีสตาร์ตด้วย tools/autostart/restart-task.ps1 แล้วโหลดหน้านี้ใหม่";
}

async function saveEdit(id) {
  const name = $(`#en-${CSS.escape(id)}`).value.trim(), note = $(`#eo-${CSS.escape(id)}`).value.trim();
  try {
    await api(`/api/businesses/${encodeURIComponent(id)}`, { method: "PUT", body: { name, note } });
    S.editing = null; toast("บันทึกแล้ว", "ok", 2500); await load();
  } catch (e) { toast(`บันทึกไม่สำเร็จ: ${e.message}`, "bad"); }
}

// ---------------------------------------------------------------------------
// toast + กล่องยืนยัน (เหมือน knowledge.js)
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
function resolveConfirm(v) { const r = confirmResolver; confirmResolver = null; const dlg = $("#confirm"); if (r && dlg.open) dlg.close(); if (r) r(v); }
{
  const dlg = $("#confirm");
  dlg.addEventListener("close", () => { const rf = dlg._returnFocus; dlg._returnFocus = null; if (rf && rf.isConnected) rf.focus(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg && confirmResolver) resolveConfirm("cancel"); const b = e.target.closest?.("[data-confirm]"); if (b) resolveConfirm(b.dataset.confirm); });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); if (confirmResolver) resolveConfirm("cancel"); }); // ระหว่างรอสลับ (ไม่มี resolver) ปิดไม่ได้
}
function confirmDialog({ title, body = "", okLabel = "ตกลง" }) {
  const dlg = $("#confirm");
  dlg.innerHTML = `<div class="modal"><div class="m-head"><h2 id="confirmTitle">${esc(title)}</h2><button type="button" class="btn ghost icon-only close" data-confirm="cancel" aria-label="ปิด">${icon("x")}</button></div>
    <div class="m-body confirm-body" id="confirmBody">${body}</div>
    <div class="m-foot" style="justify-content:flex-end"><button type="button" class="btn" data-confirm="cancel">ยกเลิก</button><button type="button" class="btn primary" data-confirm="ok">${esc(okLabel)}</button></div></div>`;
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
  if (el.closest("#exportBtn")) return void exportPattern();
  const ac = el.closest("[data-activate]"); if (ac) return void activate(ac.dataset.activate);
  const rn = el.closest("[data-rename]"); if (rn) { S.editing = rn.dataset.rename; render(); $(`#en-${CSS.escape(S.editing)}`)?.select(); $("#bizList").querySelector(".editing")?.scrollIntoView({ block: "nearest" }); return; }
  if (el.closest("[data-cancel-edit]")) { S.editing = null; render(); }
});
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.name === "from") $("#fileRow").classList.toggle("hidden", t.value !== "file");
  if (t.id === "f-file") { const f = t.files?.[0]; t.value = ""; void readPatternFile(f); }
});
document.addEventListener("submit", (e) => {
  const f = e.target;
  if (f.id === "bizForm") { e.preventDefault(); void createBusiness(); }
  else if (f.matches?.("[data-edit-form]")) { e.preventDefault(); void saveEdit(f.dataset.editForm); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.editing && e.target.closest?.("[data-edit-form]")) { S.editing = null; render(); } });

// เริ่มต้น
api("/api/state").then((d) => { S.auth = d.online?.auth || "none"; $("#logoutBtn").classList.toggle("hidden", S.auth !== "token"); }).catch(() => {});
load();
window.__businesses = { S, load };
