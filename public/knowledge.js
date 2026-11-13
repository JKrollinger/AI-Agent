// knowledge.js — หน้า /knowledge: ความรู้บริษัท + ความจำรายตัว (docs/17-knowledge.md)
// บน = ตัวแก้ความรู้บริษัท (หัวข้อ + เนื้อหา, แถบขนาดเทียบงบ, นำเข้าไฟล์ .txt .md .csv .json, บันทึกทั้งชุดพร้อม rev กันแก้ทับ)
// ล่าง = ความจำของพนักงานแต่ละคน (เพิ่ม/แก้/ลืม, มาจากเครื่องมือ remember หรือผู้ใช้)
// helper รูปแบบเดียวกับ routines.js (esc / icon / toast / confirmDialog)
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const icon = (name, cls = "") => `<svg class="i${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const fmtDT = (ts) => (ts ? new Date(ts).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "");
const IMPORT_MAX_BYTES = 2_000_000;

const S = {
  kb: null, draft: [], dirty: false, staleRev: null, saving: 0, // saving > 0 = คำขอบันทึก/นำเข้าของหน้านี้ยังไม่กลับ (event knowledge.updated ของเราเองมาถึงก่อนคำตอบได้)
  mem: { agents: [], enabled: true, maxItems: 50, itemMax: 400 }, sel: null, editing: null,
  auth: "none", es: null, retry: 0, wasDown: false,
};
const sizeOf = (sections) => sections.reduce((n, s) => n + (s.body.trim() ? s.title.trim().length + s.body.trim().length + 8 : 0), 0);
const agentOf = (id) => S.mem.agents.find((a) => a.id === id);

async function api(p, { method = "GET", body } = {}) {
  const init = { method, cache: "no-store", headers: { accept: "application/json" } };
  if (body !== undefined || method === "POST") { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body ?? {}); }
  const res = await fetch(p, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.href = `/login?next=${encodeURIComponent("/knowledge")}`; throw new Error("เซสชันหมดอายุ — เข้าสู่ระบบใหม่"); }
  if (!res.ok) { const e = new Error(data.error || `คำขอไม่สำเร็จ (HTTP ${res.status})`); e.status = res.status; throw e; }
  return data;
}

// ---------------------------------------------------------------------------
// ความรู้บริษัท
// ---------------------------------------------------------------------------
async function loadKb() {
  try {
    S.kb = await api("/api/knowledge");
    S.draft = S.kb.sections.map((s) => ({ ...s }));
    S.dirty = false; S.staleRev = null;
    renderKb();
  } catch (e) { $("#kbSections").innerHTML = `<div class="empty small">${icon("circle-x")}<span>โหลดไม่สำเร็จ: ${esc(e.message)}</span></div>`; }
}
function renderMeter() {
  if (!S.kb) return;
  const chars = sizeOf(S.draft), max = S.kb.maxChars, pct = Math.min(100, Math.round((chars / max) * 100));
  const kind = chars > max ? "bad" : pct >= 80 ? "warn" : "ok";
  $("#kbMeter").innerHTML = `<div class="kb-bar ${kind}" role="meter" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${chars}" aria-label="ขนาดความรู้บริษัท"><span style="width:${pct}%"></span></div>
    <div class="kb-meter-text"><b>${chars.toLocaleString()}</b> / ${max.toLocaleString()} ตัวอักษร · ≈ ${Math.ceil(chars / 3).toLocaleString()} โทเคนต่อการเรียก 1 ครั้ง · ${pct}%${chars > max ? ` — <span class="rt-err">เกินที่ตั้งไว้ ย่อหรือลบบางหัวข้อก่อนบันทึก</span>` : ""}${S.kb.enabled ? "" : ` · <span class="rt-err">ปิดอยู่ (KNOWLEDGE=0) — ทีมยังไม่เห็น</span>`}</div>`;
  $("#kbSaveBtn").disabled = !S.dirty || chars > max;
  $("#kbRev").textContent = `rev ${S.kb.rev}${S.kb.updatedAt ? ` · แก้ล่าสุด ${fmtDT(S.kb.updatedAt)}` : ""}${S.dirty ? " · ยังไม่บันทึก" : ""}`;
}
function renderKb() {
  const box = $("#kbSections");
  box.innerHTML = S.draft.length ? S.draft.map((s, i) => `<div class="kb-sec${s.body.trim() ? "" : " empty-sec"}" data-k="${i}">
      <div class="kb-sec-head">
        <label class="sr-only" for="kt-${i}">ชื่อหัวข้อ</label>
        <input id="kt-${i}" class="kb-title" type="text" maxlength="120" value="${esc(s.title)}" data-k-title="${i}" />
        ${s.source?.file ? `<span class="chip src" title="นำเข้าเมื่อ ${esc(fmtDT(s.source.importedAt))}">${icon("upload", "sm")} ${esc(s.source.file)}</span>` : ""}
        <span class="r-sub kb-count">${s.body.trim() ? `${s.body.trim().length.toLocaleString()} ตัวอักษร` : "ว่าง — ทีมไม่เห็นหัวข้อนี้"}</span>
        <button type="button" class="btn small ghost icon-only danger" data-k-del="${i}" aria-label="ลบหัวข้อ ${esc(s.title)}" title="ลบหัวข้อ">${icon("trash", "sm")}</button>
      </div>
      <label class="sr-only" for="kb-${i}">เนื้อหาของ ${esc(s.title)}</label>
      <textarea id="kb-${i}" class="kb-body" rows="${Math.min(14, Math.max(3, s.body.split("\n").length + 1))}" data-k-body="${i}" placeholder="${esc(s.hint || "เนื้อหา (Markdown ได้)")}">${esc(s.body)}</textarea>
    </div>`).join("") : `<div class="empty small">${icon("book")}<span>ยังไม่มีหัวข้อ — กด “เพิ่มหัวข้อ” หรือ “นำเข้าไฟล์”</span></div>`;
  renderMeter();
}
function markDirty() { S.dirty = true; renderMeter(); }
async function saveKb() {
  const btn = $("#kbSaveBtn"); btn.disabled = true;
  S.saving += 1;
  try {
    const d = await api("/api/knowledge", { method: "PUT", body: { rev: S.kb.rev, sections: S.draft.map(({ id, title, body }) => ({ id, title, body })) } });
    S.kb = d; S.draft = d.sections.map((s) => ({ ...s })); S.dirty = false; S.staleRev = null;
    renderKb();
    toast(`บันทึกความรู้บริษัทแล้ว (rev ${d.rev}) — มีผลกับงานถัดไป`, "ok");
    if (d.redacted) toast(`ปิดบังค่าที่ดูเหมือนคีย์/รหัสผ่าน ${d.redacted} จุดก่อนบันทึก`, "warn", 9000);
  } catch (e) {
    toast(e.message, "bad");
    if (e.status === 409) S.staleRev = true;
    renderMeter();
  } finally { S.saving -= 1; }
}
async function importFiles(files) {
  if (!files?.length) return;
  if (S.dirty) { toast("บันทึกหรือโหลดใหม่ก่อน แล้วค่อยนำเข้าไฟล์ (การนำเข้าบันทึกทันที)", "warn", 8000); return; }
  S.saving += 1;
  try { for (const f of files) {
    if (f.size > IMPORT_MAX_BYTES) { toast(`${f.name}: ใหญ่เกิน ${(IMPORT_MAX_BYTES / 1e6).toFixed(0)} MB`, "bad"); continue; }
    try {
      const d = await api("/api/knowledge/import", { method: "POST", body: { name: f.name, content: await f.text(), rev: S.kb.rev } });
      S.kb = d; S.draft = d.sections.map((s) => ({ ...s })); S.dirty = false;
      toast(`นำเข้า ${f.name} เป็นหัวข้อใหม่แล้ว${d.redacted ? ` (ปิดบังค่าลับ ${d.redacted} จุด)` : ""}`, d.redacted ? "warn" : "ok");
    } catch (e) { toast(`${f.name}: ${e.message}`, "bad"); }
  } } finally { S.saving -= 1; }
  renderKb();
}

// ---------------------------------------------------------------------------
// ความจำรายตัว
// ---------------------------------------------------------------------------
async function loadMem() {
  try {
    const d = await api("/api/memory");
    S.mem = { ...d, agents: (d.agents || []).filter((a) => a.role !== "captain") }; // กัปตันวางแผน/สรุป ไม่ได้ใช้ความจำรายตัว
    if (!S.sel || !agentOf(S.sel)) S.sel = (location.hash.startsWith("#mem:") && agentOf(location.hash.slice(5))?.id) || S.mem.agents.find((a) => a.items.length)?.id || S.mem.agents[0]?.id || null;
    if (S.editing && !agentOf(S.sel)?.items.some((x) => x.id === S.editing)) S.editing = null;
    renderMem();
  } catch (e) { $("#memList").innerHTML = `<li class="empty">${icon("circle-x")}<span>${esc(e.message)}</span></li>`; }
}
/** ขอบเขตความจำ: ทุกงาน หรือเฉพาะโปรเจกต์เดียว (งานของโปรเจกต์อื่นไม่เห็น) */
const projName = (id) => S.mem.projects?.find((p) => p.id === id)?.name || id;
const scopeOptions = (sel = "") => `<option value="">ทุกงาน</option>${(S.mem.projects || []).map((p) => `<option value="${esc(p.id)}"${p.id === sel ? " selected" : ""}>เฉพาะ ${esc(p.name)}</option>`).join("")}${sel && !(S.mem.projects || []).some((p) => p.id === sel) ? `<option value="${esc(sel)}" selected>เฉพาะ ${esc(sel)} (ไม่พบโปรเจกต์)</option>` : ""}`;
function renderMem() {
  const scoped = Boolean(S.mem.projects?.length);
  $("#memScopeWrap").classList.toggle("hidden", !scoped);
  $("#memForm").classList.toggle("scoped", scoped);
  const cur = $("#memScope").value;
  if (scoped) $("#memScope").innerHTML = scopeOptions(cur);
  $("#memNote").textContent = S.mem.enabled
    ? `สิ่งที่พนักงานแต่ละคนจดไว้ใช้ในงานถัดไป (คนละไม่เกิน ${S.mem.maxItems} รายการ — เต็มแล้วลบรายการเก่าสุด) · ดู แก้ หรือสั่งให้ลืมได้ทุกเมื่อ`
    : "ความจำรายตัวปิดอยู่ (MEMORY=0) — ยังดู/แก้ได้ แต่ทีมจะไม่เห็นและจดเพิ่มไม่ได้";
  $("#memAgents").innerHTML = S.mem.agents.map((a) => `<button type="button" class="proj-btn" data-mem-agent="${esc(a.id)}"${a.id === S.sel ? ' aria-current="true"' : ""}><span aria-hidden="true">${esc(a.emoji || "🙂")}</span><span class="pn">${esc(a.name)}</span><span class="count">${a.items.length || ""}</span></button>`).join("");
  const a = agentOf(S.sel);
  $("#memWho").textContent = a ? a.name : "พนักงาน";
  const box = $("#memList");
  if (!a) { box.innerHTML = `<li class="empty">ไม่มีพนักงาน</li>`; return; }
  if (!a.items.length) { box.innerHTML = `<li class="empty">${icon("brain")}<span>${esc(a.name)} ยังไม่ได้จดอะไร — ระหว่างทำงาน (LIVE) ใช้เครื่องมือ “จดความจำ” เองได้ หรือเพิ่มด้านบน</span></li>`; return; }
  box.innerHTML = [...a.items].reverse().map((x) => S.editing === x.id
    ? `<li class="rt-item editing mem-item" data-mem-item="${esc(x.id)}"><form class="mem-edit" data-mem-edit="${esc(x.id)}"><label class="sr-only" for="me-${esc(x.id)}">แก้ความจำ</label><input id="me-${esc(x.id)}" type="text" maxlength="${S.mem.itemMax}" value="${esc(x.text)}" />${scoped || x.projectId ? `<label class="sr-only" for="ms-${esc(x.id)}">ใช้กับ</label><select id="ms-${esc(x.id)}" data-mem-scope>${scopeOptions(x.projectId || "")}</select>` : ""}<button type="submit" class="btn small primary">บันทึก</button><button type="button" class="btn small ghost" data-mem-cancel>ยกเลิก</button></form></li>`
    : `<li class="rt-item mem-item" data-mem-item="${esc(x.id)}">
      <span class="mem-dot" aria-hidden="true">${icon(x.source?.by === "agent" ? "brain" : "user", "sm")}</span>
      <div class="rt-main"><div class="mem-text">${esc(x.text)}${x.projectId ? ` <span class="chip scope" title="ใช้เฉพาะงานของโปรเจกต์นี้ — งานโปรเจกต์อื่นไม่เห็น">เฉพาะ ${esc(projName(x.projectId))}</span>` : ""}</div>
        <div class="rt-meta">${x.source?.by === "agent" ? `${esc(a.name)} จดเอง${x.source.jobId ? ` · <a class="rt-link" href="/#job=${encodeURIComponent(x.source.jobId)}">${icon("external", "sm")} จากโจทย์</a>` : ""}` : "คุณเพิ่ม"} · ${esc(fmtDT(x.createdAt))}${x.updatedAt ? ` · แก้ ${esc(fmtDT(x.updatedAt))}` : ""}</div></div>
      <div class="rt-actions"><button type="button" class="btn small ghost icon-only" data-mem-edit-btn="${esc(x.id)}" aria-label="แก้" title="แก้">${icon("pencil", "sm")}</button><button type="button" class="btn small ghost icon-only danger" data-mem-forget="${esc(x.id)}" aria-label="ลืม" title="ลืม (ลบถาวร)">${icon("trash", "sm")}</button></div>
    </li>`).join("");
}
async function memAdd() {
  const a = agentOf(S.sel); const input = $("#memText"); const text = input.value.trim();
  if (!a || !text) return;
  try {
    const projectId = $("#memScope").value || null;
    const d = await api(`/api/memory/${encodeURIComponent(a.id)}`, { method: "POST", body: { text, rev: a.rev, projectId } });
    input.value = "";
    toast(d.duplicate ? `${a.name} จำเรื่องนี้อยู่แล้ว` : `เพิ่มความจำให้ ${a.name} แล้ว${projectId ? ` (เฉพาะ ${projName(projectId)})` : ""}${d.dropped ? " (ลบรายการเก่าสุดเพราะเต็ม)" : ""}`, d.duplicate ? "" : "ok", 3500);
  } catch (e) { toast(e.message, "bad"); }
  await loadMem();
}
async function memSave(id, text, projectId) {
  const a = agentOf(S.sel); if (!a) return;
  try { await api(`/api/memory/${encodeURIComponent(a.id)}/${encodeURIComponent(id)}`, { method: "PUT", body: { text, rev: a.rev, ...(projectId !== undefined ? { projectId: projectId || null } : {}) } }); S.editing = null; toast("แก้แล้ว", "ok", 2500); }
  catch (e) { toast(e.message, "bad"); }
  await loadMem();
}
async function memForget(id) {
  const a = agentOf(S.sel); const x = a?.items.find((i) => i.id === id); if (!x) return;
  const ok = await confirmDialog({ title: `ให้ ${a.name} ลืมเรื่องนี้?`, body: `<blockquote class="rt-quote">${esc(x.text)}</blockquote><p class="r-sub">ลบถาวร — งานถัดไปจะไม่เห็นอีก</p>`, danger: true, okLabel: "ลืม" });
  if (ok !== "ok") return;
  try { await api(`/api/memory/${encodeURIComponent(a.id)}/${encodeURIComponent(id)}?rev=${a.rev}`, { method: "DELETE" }); toast("ลืมแล้ว", "ok", 2500); }
  catch (e) { toast(e.message, "bad"); }
  await loadMem();
}

// ---------------------------------------------------------------------------
// SSE: knowledge.updated (ไม่ทับร่างที่กำลังแก้) · memory.updated
// ---------------------------------------------------------------------------
let memTimer = 0;
function connect() {
  if (S.es) { S.es.onerror = null; S.es.close(); }
  const es = new EventSource("/api/events"); S.es = es;
  es.onopen = () => { S.retry = 0; $("#connBadge").hidden = true; if (S.wasDown) { S.wasDown = false; if (!S.dirty) loadKb(); loadMem(); } };
  es.onerror = () => {
    es.close(); if (S.es !== es) return;
    S.wasDown = true; $("#connBadge").hidden = false;
    fetch("/api/state", { cache: "no-store" }).then((r) => { if (r.status === 401) return r.json().then((b) => { if (b.login) location.href = `${b.login}?next=${encodeURIComponent("/knowledge")}`; }); }).catch(() => {});
    setTimeout(() => { if (S.es === es) connect(); }, Math.min(30_000, 1000 * 2 ** S.retry++));
  };
  es.onmessage = (e) => {
    let ev; try { ev = JSON.parse(e.data); } catch { return; }
    const d = ev.data || {};
    if (ev.type === "snapshot" && d.online) { S.auth = d.online.auth || "none"; $("#logoutBtn").classList.toggle("hidden", S.auth !== "token"); }
    if (ev.type === "knowledge.updated" && S.kb && !S.saving && d.rev !== S.kb.rev) {
      if (!S.dirty) loadKb();
      else if (!S.staleRev) { S.staleRev = true; toast("มีการแก้ความรู้บริษัทจากที่อื่น — บันทึกตอนนี้จะไม่ผ่าน (409) ให้คัดลอกส่วนที่แก้ไว้แล้วโหลดหน้าใหม่", "warn", 12000); }
    }
    if (ev.type === "memory.updated") { clearTimeout(memTimer); memTimer = setTimeout(() => { if (!S.editing) loadMem(); }, 200); }
  };
}

// ---------------------------------------------------------------------------
// Toast / dialog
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
function confirmDialog({ title, body = "", danger = false, okLabel = "ตกลง" }) {
  const dlg = $("#confirm");
  dlg.innerHTML = `<div class="modal"><div class="m-head"><h2 id="confirmTitle">${esc(title)}</h2><button type="button" class="btn ghost icon-only close" data-confirm="cancel" aria-label="ปิด">${icon("x")}</button></div>
    <div class="m-body confirm-body" id="confirmBody">${body}</div>
    <div class="m-foot" style="justify-content:flex-end"><button type="button" class="btn" data-confirm="cancel">ยกเลิก</button><button type="button" class="btn ${danger ? "danger solid" : "primary"}" data-confirm="ok">${esc(okLabel)}</button></div></div>`;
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
document.addEventListener("input", (e) => {
  const t = e.target; if (!(t instanceof Element)) return;
  const ti = t.getAttribute("data-k-title"), bi = t.getAttribute("data-k-body");
  if (ti !== null) { S.draft[Number(ti)].title = t.value; markDirty(); }
  if (bi !== null) {
    S.draft[Number(bi)].body = t.value; markDirty();
    const sec = t.closest(".kb-sec"); const n = t.value.trim().length;
    sec?.classList.toggle("empty-sec", !n);
    const c = sec?.querySelector(".kb-count"); if (c) c.textContent = n ? `${n.toLocaleString()} ตัวอักษร` : "ว่าง — ทีมไม่เห็นหัวข้อนี้";
  }
});
document.addEventListener("click", async (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("#logoutBtn")) { fetch("/logout", { method: "POST", headers: { accept: "application/json" } }).finally(() => { location.href = "/login"; }); return; }
  if (el.closest("#kbSaveBtn")) return saveKb();
  if (el.closest("#kbAddBtn")) { S.draft.push({ id: null, title: "หัวข้อใหม่", body: "", hint: "", source: null }); markDirty(); renderKb(); const i = S.draft.length - 1; $(`#kt-${i}`)?.select(); return; }
  const kd = el.closest("[data-k-del]");
  if (kd) {
    const i = Number(kd.dataset.kDel); const s = S.draft[i];
    if (s.body.trim() && (await confirmDialog({ title: `ลบหัวข้อ “${trunc(s.title, 40)}”?`, body: `<p>เนื้อหา ${s.body.trim().length.toLocaleString()} ตัวอักษรจะหายเมื่อกดบันทึก</p>`, danger: true, okLabel: "ลบ" })) !== "ok") return;
    S.draft.splice(i, 1); markDirty(); renderKb(); return;
  }
  const ag = el.closest("[data-mem-agent]"); if (ag) { S.sel = ag.dataset.memAgent; S.editing = null; history.replaceState(null, "", `#mem:${S.sel}`); renderMem(); return; }
  const eb = el.closest("[data-mem-edit-btn]"); if (eb) { S.editing = eb.dataset.memEditBtn; renderMem(); $(`#me-${CSS.escape(S.editing)}`)?.focus(); return; }
  if (el.closest("[data-mem-cancel]")) { S.editing = null; renderMem(); return; }
  const fg = el.closest("[data-mem-forget]"); if (fg) return memForget(fg.dataset.memForget);
});
document.addEventListener("submit", (e) => {
  const f = e.target;
  if (f.id === "memForm") { e.preventDefault(); memAdd(); }
  else if (f.matches?.("[data-mem-edit]")) { e.preventDefault(); memSave(f.dataset.memEdit, f.querySelector("input").value, f.querySelector("[data-mem-scope]")?.value); }
});
$("#kbFile").addEventListener("change", (e) => { const files = [...e.target.files]; e.target.value = ""; importFiles(files); });
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && S.dirty) { e.preventDefault(); saveKb(); }
  if (e.key === "Escape" && S.editing && e.target.closest?.("[data-mem-edit]")) { S.editing = null; renderMem(); }
});
window.addEventListener("beforeunload", (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });

// เริ่มต้น
api("/api/state").then((d) => { S.auth = d.online?.auth || "none"; $("#logoutBtn").classList.toggle("hidden", S.auth !== "token"); }).catch(() => {});
loadKb();
loadMem();
connect();
window.__knowledge = { S, loadKb, loadMem };
