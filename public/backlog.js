// backlog.js — หน้า /backlog: งานค้าง (docs/13-backlog.md) — สมุดงานค้างหนึ่งเล่ม แยกหน้าตามโปรเจกต์
// ซ้าย = สันสมุด (ค้นหา + รายชื่อโปรเจกต์) · ขวา = หน้าของโปรเจกต์ที่เลือก (สรุป / ฟอร์มเพิ่ม / ค้างอยู่ / กำลังทำ / รอตรวจ / เสร็จแล้ว)
// โหลด GET /api/backlog ครั้งเดียว แล้วรับ event backlog.updated ผ่าน SSE; ติ๊ก = optimistic (คืนค่าเมื่อผิดพลาด); ส่งให้ทีม AI / ลบ ต้องยืนยัน
// helper รูปแบบเดียวกับ app.js / settings.js (esc / icon / toast / confirmDialog / openModal / rerender) เพื่อให้โทนและการเข้าถึงเหมือนแดชบอร์ด
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const icon = (name, cls = "") => `<svg class="i${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString("th-TH") : "");
const fmtDT = (ts) => (ts ? new Date(ts).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "");
/** `**หนา**` และ `` `โค้ด` `` ในชื่อ/รายละเอียด (escape ก่อนเสมอ) · ขึ้นบรรทัดใหม่คงไว้ */
const inline = (s) => esc(s).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
/** ชื่อแบบข้อความล้วน (ตัดเครื่องหมาย ** และ `) สำหรับ toast / aria-label / หัวกล่องยืนยัน */
const plain = (s) => String(s ?? "").replace(/`([^`\n]+)`/g, "$1").replace(/\*\*([^*\n]+)\*\*/g, "$1");
const REDUCED_MOTION = matchMedia("(prefers-reduced-motion: reduce)").matches;

const ROLE_TH = { marketer: "นักการตลาด", researcher: "นักวิจัย", finance: "การเงิน", engineer: "วิศวกร AI", coder: "นักพัฒนา" };
const SOURCE_TH = { manual: "เพิ่มเอง", qa: "จาก QA", job: "จากผลงาน" };
const STATUS_TH = { open: "ค้าง", doing: "กำลังทำ", review: "รอตรวจ", done: "เสร็จ" };
const WS_NAME = "ไม่ระบุโปรเจกต์";
const path = (id) => `/api/backlog/${encodeURIComponent(id)}`;

// ---------------------------------------------------------------------------
// สถานะฝั่ง client
// ---------------------------------------------------------------------------
const S = {
  items: [], projects: [], // จาก GET /api/backlog (projects[0] = ไม่ระบุโปรเจกต์ เสมอ)
  sel: "*", // "*" = ทั้งหมด · "" = ไม่ระบุโปรเจกต์ · id ของ Project Pack — เก็บใน location.hash (#all / #ws / #p:<id>)
  q: "", qText: "", // คำค้น (ตัวพิมพ์เล็กสำหรับกรอง / ตามที่พิมพ์สำหรับแสดง)
  mode: "sim", auth: "none", // จาก /api/state + snapshot (LIVE = เตือนค่าใช้จ่ายก่อนส่งให้ทีม)
  expanded: new Set(), // id ที่กด "เพิ่มเติม" (รายละเอียดเต็ม)
  editing: null, // id ที่กำลังแก้ inline (ครั้งละหนึ่ง)
  busy: new Set(), // id ที่กำลังรอเซิร์ฟเวอร์ (ปุ่มเป็น loading)
  doneOpen: false, // <details> เสร็จแล้ว เปิดอยู่ไหม (คงไว้ข้ามการวาดใหม่)
  loaded: false, loadError: "",
  es: null, retry: 0, wasDown: false, pendingRender: false,
};
const projKey = (p) => (p == null ? "" : String(p));
const byId = (id) => S.items.find((x) => x.id === id);
const inSel = (it) => S.sel === "*" || projKey(it.project) === S.sel;
const matchQ = (it) => !S.q || `${it.title}\n${it.detail || ""}`.toLowerCase().includes(S.q);
const selItems = () => S.items.filter(inSel);
const countsOf = (list) => list.reduce((c, it) => { c[it.status] = (c[it.status] || 0) + 1; return c; }, { open: 0, doing: 0, review: 0, done: 0 });
const projName = (id) => (id === "*" ? "ทั้งหมด" : id === "" ? WS_NAME : S.projects.find((p) => p.id === id)?.name || S.items.find((it) => projKey(it.project) === id)?.projectName || id);
const itemProjName = (it) => (projKey(it.project) === "" ? WS_NAME : it.projectName || projName(projKey(it.project)));
/** % ความคืบหน้าของโจทย์ที่ผูกอยู่ — รับทั้ง 0–1 และ 0–100 */
const pctOf = (job) => { const v = Number(job?.progress); if (!Number.isFinite(v) || v <= 0) return null; return Math.min(100, Math.round(v <= 1 ? v * 100 : v)); };

// ---------------------------------------------------------------------------
// API — JSON ทุก endpoint; 401 → หน้า login แล้วกลับมาหน้านี้; POST ส่ง JSON เสมอ (เซิร์ฟเวอร์ตอบ 415 ถ้าไม่มี — กัน CSRF)
// ---------------------------------------------------------------------------
async function api(p, { method = "GET", body } = {}) {
  const init = { method, cache: "no-store", headers: { accept: "application/json" } };
  if (body !== undefined || method === "POST") { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body ?? {}); }
  const res = await fetch(p, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.href = `/login?next=${encodeURIComponent("/backlog")}`; throw new Error("เซสชันหมดอายุ — เข้าสู่ระบบใหม่"); }
  if (!res.ok) {
    const e = new Error(data.error || (res.status >= 500 ? `เซิร์ฟเวอร์ตอบผิดพลาด (HTTP ${res.status}) — ลองใหม่อีกครั้ง` : `คำขอไม่สำเร็จ (HTTP ${res.status})`));
    e.status = res.status; e.data = data; throw e;
  }
  return data;
}

async function load({ quiet = false } = {}) {
  try {
    const d = await api("/api/backlog");
    S.items = Array.isArray(d.items) ? d.items : [];
    S.projects = Array.isArray(d.projects) && d.projects.length ? d.projects : [{ id: "", name: WS_NAME }];
    S.loaded = true; S.loadError = "";
    for (const id of [...S.expanded]) if (!byId(id)) S.expanded.delete(id);
    if (S.editing && !byId(S.editing)) S.editing = null;
    if (S.sel !== "*" && S.sel !== "" && !S.projects.some((p) => p.id === S.sel) && !S.items.some((it) => projKey(it.project) === S.sel)) { S.sel = "*"; writeHash(); } // โปรเจกต์ใน hash ไม่มีแล้ว
    renderAll();
  } catch (e) {
    S.loadError = e.message; renderAll();
    if (!quiet) toast(e.message, "bad");
  }
}

// ---------------------------------------------------------------------------
// hash ↔ โปรเจกต์ที่เลือก
// ---------------------------------------------------------------------------
function readHash() {
  const h = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (!h || h === "all") return "*";
  if (h === "ws") return "";
  if (h.startsWith("p:")) return h.slice(2);
  return "*";
}
function writeHash() { history.replaceState(null, "", `#${S.sel === "*" ? "all" : S.sel === "" ? "ws" : `p:${encodeURIComponent(S.sel)}`}`); }
function selectProject(id, { focus = false } = {}) {
  if (S.sel === id) return;
  S.sel = id; writeHash();
  if (S.editing) S.editing = null;
  renderAll();
  if (focus) $(`#projList [data-proj="${CSS.escape(id)}"]`)?.focus();
  announce(`เปิดหน้า ${projName(id)}`);
}

// ---------------------------------------------------------------------------
// วาด: สัน (รายชื่อโปรเจกต์) · หัวหน้ากระดาษ (ชื่อ + สรุป 4 ตัวเลข + ฟอร์ม) · รายการ 4 ส่วน
// ---------------------------------------------------------------------------
function renderAll() { renderSpine(); renderSheet(); }
/** วาดใหม่โดยคืนโฟกัสให้ปุ่มเดิม (รายการถูกสร้างใหม่ทั้งก้อน — เช่น ติ๊กแล้วรายการย้ายส่วน) */
const FOCUS_KEYS = ["data-tick", "data-run", "data-edit", "data-del", "data-more", "data-reopen", "data-proj", "data-jump", "data-edit-cancel"];
function rerender(fn) {
  const a = document.activeElement;
  const key = a && FOCUS_KEYS.find((k) => a.hasAttribute(k));
  const sel = key ? `[${key}="${CSS.escape(a.getAttribute(key))}"]` : a?.id ? `#${CSS.escape(a.id)}` : null;
  fn();
  if (sel) $(sel)?.focus({ preventScroll: true });
}
const countPill = (n, title) => `<span class="count"${title ? ` title="${esc(title)}"` : ""}>${n > 0 ? n : ""}</span>`;

function renderSpine() {
  const box = $("#projList");
  if (!S.loaded) { box.innerHTML = S.loadError ? `<div class="empty small">${icon("circle-x")}<span>โหลดไม่สำเร็จ</span></div>` : `<div class="empty small">กำลังโหลด…</div>`; return; }
  const all = countsOf(S.items);
  const rows = [{ id: "*", name: "ทั้งหมด", open: all.open, ic: "clipboard-list" }];
  const known = new Set();
  for (const p of S.projects) { known.add(p.id); rows.push({ id: p.id, name: p.id === "" ? WS_NAME : p.name || p.id, open: countsOf(S.items.filter((it) => projKey(it.project) === p.id)).open, ic: p.id === "" ? "file-text" : "folder" }); }
  for (const it of S.items) { const k = projKey(it.project); if (!known.has(k)) { known.add(k); rows.push({ id: k, name: it.projectName || k, open: countsOf(S.items.filter((x) => projKey(x.project) === k)).open, ic: "folder" }); } } // รายการของโปรเจกต์ที่ไม่อยู่ใน projects (ลงทะเบียนหายไป) ยังเข้าถึงได้
  box.innerHTML = rows.map((r) => `<button type="button" class="proj-btn" data-proj="${esc(r.id)}"${S.sel === r.id ? ' aria-current="true"' : ""} title="${esc(r.name)}${r.open ? ` · ค้าง ${r.open}` : ""}">${icon(r.ic, "sm")}<span class="pn">${esc(r.name)}</span>${countPill(r.open, `ค้าง ${r.open} รายการ`)}</button>`).join("");
}

function renderSheet() {
  $("#sheetTitle span").textContent = projName(S.sel);
  document.title = `งานค้าง${S.sel === "*" ? "" : ` · ${projName(S.sel)}`} — AI Workforce Control Center`;
  const c = countsOf(selItems());
  const cells = [["open", "ค้าง"], ["doing", "กำลังทำ"], ["review", "รอตรวจ"], ["done", "เสร็จ"]];
  $("#summary").innerHTML = cells.map(([k, l]) => `<button type="button" class="sum ${k}" data-jump="${k}" aria-label="${l} ${c[k]} รายการ — ไปที่ส่วน${l}"><span class="lbl">${l}</span><span class="n${c[k] ? "" : " zero"}">${c[k]}</span></button>`).join("");
  // ฟอร์มเพิ่ม: เลือกโปรเจกต์ได้เฉพาะตอนดู "ทั้งหมด" (หน้าอื่นเพิ่มเข้าโปรเจกต์นั้นเลย)
  const wrap = $("#a-project-wrap"), sel = $("#a-project");
  const keep = sel.value;
  sel.innerHTML = S.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.id === "" ? WS_NAME : p.name || p.id)}</option>`).join("") || `<option value="">${WS_NAME}</option>`;
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  wrap.hidden = S.sel !== "*";
  $("#addBtn span").textContent = S.sel === "*" ? "เพิ่มงานค้าง" : `เพิ่มใน ${trunc(projName(S.sel), 24)}`;
  renderLists();
}

const SECTIONS = [
  { id: "open", title: "ค้างอยู่", ic: "clipboard-list", empty: "ไม่มีงานค้าง — เพิ่มรายการด้านบน หรือกด “เพิ่มงานค้างจากผลงาน” ที่แท็บผลงานบนแดชบอร์ด" },
  { id: "doing", title: "กำลังทำ", ic: "refresh", empty: "ยังไม่มีรายการที่ทีม AI กำลังทำ — กด “ให้ทีม AI ทำต่อ” ที่รายการค้าง" },
  { id: "review", title: "รอตรวจ", ic: "clipboard-check", note: "ทีมทำเสร็จแล้ว ตรวจผลงานแล้วติ๊กถ้าใช้ได้ (หรือดึงกลับเป็นค้างถ้ายังไม่พอ)", empty: "ไม่มีรายการรอตรวจ — เมื่อทีมทำโจทย์เสร็จ รายการจะมารออยู่ที่นี่" },
  { id: "done", title: "เสร็จแล้ว", ic: "circle-check", collapsible: true, empty: "ยังไม่มีรายการที่เสร็จ" },
];
function renderLists() {
  const box = $("#lists");
  if (!S.loaded) {
    box.innerHTML = S.loadError
      ? `<div class="empty">${icon("circle-x")}<span>โหลดไม่สำเร็จ: ${esc(S.loadError)}</span><button type="button" class="btn small" data-reload>${icon("refresh", "sm")} ลองใหม่</button></div>`
      : `<div class="empty" role="status">กำลังโหลด…</div>`;
    return;
  }
  const list = selItems();
  // ฟอร์มแก้ inline ที่เปิดอยู่: เก็บค่าที่พิมพ์ไว้ก่อนวาดใหม่ (event จากเซิร์ฟเวอร์/ติ๊กรายการอื่นระหว่างแก้ ต้องไม่ทำให้ที่พิมพ์หาย)
  const editSnap = S.editing && $("#lists .bl-edit") ? Object.fromEntries(["e-title", "e-detail", "e-role", "e-priority", "e-project"].map((id) => [id, $(`#${id}`)?.value])) : null;
  box.innerHTML = SECTIONS.map((sec) => {
    const all = list.filter((it) => it.status === sec.id);
    const shown = all.filter(matchQ);
    const n = S.q ? `${shown.length}/${all.length}` : all.length;
    const body = shown.length
      ? `<ul class="bl-list">${shown.map(itemHtml).join("")}</ul>`
      : `<div class="empty small">${icon(all.length ? "search" : sec.ic)}<span>${all.length ? `ไม่พบรายการ${sec.title}ที่ตรงกับ “${esc(S.qText)}”` : sec.empty}</span></div>`;
    const head = `${icon(sec.ic, "sm")}<span>${sec.title}</span>${countPill(S.q ? shown.length : all.length, `${sec.title} ${n} รายการ`)}`;
    if (sec.collapsible) return `<details class="bl-section" id="sec-${sec.id}"${S.doneOpen ? " open" : ""}><summary class="bl-sec-head" aria-controls="sec-${sec.id}-body">${icon("chevron-down", "sm chev")}${head}</summary><div id="sec-${sec.id}-body">${body}</div></details>`;
    return `<section class="bl-section" id="sec-${sec.id}" aria-labelledby="sec-${sec.id}-h"><h3 class="bl-sec-head" id="sec-${sec.id}-h">${head}</h3>${sec.note ? `<p class="bl-sec-note">${sec.note}</p>` : ""}${body}</section>`;
  }).join("");
  if (editSnap) for (const [id, v] of Object.entries(editSnap)) { const el = $(`#${id}`); if (el && v != null) el.value = v; }
  requestAnimationFrame(syncMoreButtons);
}
/** ปุ่ม "เพิ่มเติม" โชว์เฉพาะรายละเอียดที่ยาวเกิน 2 บรรทัดจริง (วัดหลังวาด) */
function syncMoreButtons() {
  for (const btn of $$("#lists .bl-more")) {
    const d = $(`#d-${CSS.escape(btn.dataset.more)}`); if (!d) continue;
    btn.hidden = !(S.expanded.has(btn.dataset.more) || d.scrollHeight > d.clientHeight + 1);
  }
}

function sourceChip(it) {
  const t = it.source?.type || "manual";
  const label = SOURCE_TH[t] || t;
  const title = it.source?.label ? `${label}: ${it.source.label}` : label;
  if (it.source?.jobId) return `<a class="chip src" href="/#result=${encodeURIComponent(it.source.jobId)}" title="${esc(title)} — ดูผลงานบนแดชบอร์ด">${icon(t === "qa" ? "clipboard-check" : "file-text", "sm")} ${esc(label)}</a>`;
  return `<span class="chip${t === "manual" ? "" : " src"}" title="${esc(title)}">${esc(label)}</span>`;
}
function itemHtml(it) {
  if (S.editing === it.id) return editFormHtml(it);
  const id = esc(it.id), st = it.status;
  const done = st === "done", doing = st === "doing", review = st === "review";
  const busy = S.busy.has(it.id);
  const open = S.expanded.has(it.id);
  const chips = [];
  if (S.sel === "*") chips.push(`<span class="chip proj" title="โปรเจกต์">${icon("folder", "sm")} ${esc(itemProjName(it))}</span>`);
  if (doing) { const p = pctOf(it.job); chips.push(`<span class="chip running" data-progress="${esc(it.jobId || "")}" title="${esc(it.job?.goal || "โจทย์ที่ทีมกำลังทำ")}">${icon("refresh", "sm")} กำลังทำ${p != null ? ` ${p}%` : ""}</span>`); }
  if (review) chips.push(`<span class="chip review">${icon("clipboard-check", "sm")} รอตรวจ</span>`);
  if (it.role && ROLE_TH[it.role]) chips.push(`<span class="chip" title="ตำแหน่งที่ควรรับงาน">${icon("user", "sm")} ${ROLE_TH[it.role]}</span>`);
  if (it.priority === "high") chips.push(`<span class="chip prio">${icon("flag", "sm")} สำคัญ</span>`);
  chips.push(sourceChip(it));
  chips.push(`<span class="bl-date" title="เพิ่มเมื่อ ${esc(fmtDT(it.createdAt))}${it.doneAt ? ` · เสร็จ ${esc(fmtDT(it.doneAt))}` : ""}">${esc(fmtDate(it.createdAt))}</span>`);
  if (doing && it.jobId) chips.push(`<a class="bl-link" href="/#job=${encodeURIComponent(it.jobId)}" title="เปิดบนแดชบอร์ด">${icon("external", "sm")} เปิดบนแดชบอร์ด</a>`);
  if (review && it.jobId) chips.push(`<a class="bl-link" href="/#result=${encodeURIComponent(it.jobId)}" title="ดูผลงานที่ทีมทำบนแดชบอร์ด">${icon("external", "sm")} ดูผลงาน</a>`);
  const detail = it.detail
    ? `<div class="bl-detail${open ? "" : " clamp"}" id="d-${id}">${inline(it.detail)}</div><button type="button" class="bl-more" data-more="${id}" aria-expanded="${open ? "true" : "false"}" aria-controls="d-${id}" hidden>${open ? "ย่อ" : "เพิ่มเติม"}</button>`
    : "";
  const err = it.lastError ? `<div class="bl-err">${icon("alert", "sm")}<span>${esc(it.lastError)}</span></div>` : "";
  const acts = [];
  if (!doing && !done) acts.push(`<button type="button" class="btn small primary" data-run="${id}"${busy ? " disabled" : ""} title="สร้างโจทย์ใหม่จากรายการนี้ให้ทีม AI (ต้องยืนยัน)">${icon("send", "sm")} ให้ทีม AI ทำต่อ</button>`);
  if (review) acts.push(`<button type="button" class="btn small ghost" data-reopen="${id}"${busy ? " disabled" : ""} title="ผลงานยังไม่พอ — ดึงกลับเป็นค้างเพื่อแก้แล้วส่งใหม่">${icon("arrow-back-up", "sm")} ดึงกลับ</button>`);
  acts.push(`<button type="button" class="btn small ghost" data-edit="${id}"${busy ? " disabled" : ""} aria-label="แก้ไข ${esc(plain(it.title))}">${icon("pencil", "sm")} แก้ไข</button>`);
  acts.push(`<button type="button" class="btn small ghost del" data-del="${id}"${busy ? " disabled" : ""} aria-label="ลบ ${esc(plain(it.title))}">${icon("trash", "sm")} ลบ</button>`);
  const t = plain(it.title); const tickLabel = done ? `ยกเลิกติ๊กเสร็จ: ${t}` : doing ? `กำลังทำอยู่ — ติ๊กได้เมื่อโจทย์เสร็จ: ${t}` : `ติ๊กว่าเสร็จ: ${t}`;
  return `<li class="bl-item${done ? " is-done" : ""}${busy ? " busy" : ""}" data-id="${id}" data-status="${esc(st)}">
    <span class="bl-tick"><input type="checkbox" data-tick="${id}"${done ? " checked" : ""}${doing || busy ? " disabled" : ""} aria-label="${esc(tickLabel)}"${doing ? ' title="กำลังทำอยู่ — ติ๊กได้เมื่อโจทย์เสร็จ"' : ""}></span>
    <div class="bl-body">
      <div class="bl-title">${inline(it.title)}</div>
      <div class="bl-meta">${chips.join("")}</div>
      ${detail}${err}
    </div>
    <div class="bl-actions">${acts.join("")}</div>
  </li>`;
}
const roleOptions = (cur) => [`<option value=""${!cur ? " selected" : ""}>ไม่ระบุ</option>`, ...Object.entries(ROLE_TH).map(([k, v]) => `<option value="${k}"${cur === k ? " selected" : ""}>${v}</option>`)].join("");
const projectOptions = (cur) => { const opts = S.projects.map((p) => `<option value="${esc(p.id)}"${cur === p.id ? " selected" : ""}>${esc(p.id === "" ? WS_NAME : p.name || p.id)}</option>`); if (cur && !S.projects.some((p) => p.id === cur)) opts.push(`<option value="${esc(cur)}" selected>${esc(projName(cur))}</option>`); return opts.join(""); };
function editFormHtml(it) {
  const id = esc(it.id); const doing = it.status === "doing";
  return `<li class="bl-item editing" data-id="${id}"><form class="bl-edit" data-edit-form="${id}" novalidate autocomplete="off" aria-label="แก้ไข ${esc(plain(it.title))}">
    <div class="f"><label for="e-title">สิ่งที่ยังต้องทำ</label><input id="e-title" type="text" value="${esc(it.title)}" maxlength="200" required></div>
    <div class="f"><label for="e-detail">รายละเอียด</label><textarea id="e-detail" maxlength="2000" rows="3">${esc(it.detail || "")}</textarea></div>
    <div class="bl-edit-row">
      <div class="f"><label for="e-role">ตำแหน่งที่ควรรับ</label><select id="e-role"${doing ? " disabled" : ""}>${roleOptions(it.role || "")}</select></div>
      <div class="f"><label for="e-priority">ความสำคัญ</label><select id="e-priority"><option value="normal"${it.priority !== "high" ? " selected" : ""}>ปกติ</option><option value="high"${it.priority === "high" ? " selected" : ""}>สำคัญ (ขึ้นก่อน)</option></select></div>
      ${doing ? "" : `<div class="f"><label for="e-project">โปรเจกต์</label><select id="e-project">${projectOptions(projKey(it.project))}</select></div>`}
    </div>
    <div class="bl-edit-foot"><span class="r-sub">${doing ? "ระหว่างกำลังทำ แก้ได้เฉพาะชื่อ รายละเอียด และความสำคัญ" : "Esc = ยกเลิก"}</span><button type="button" class="btn small" data-edit-cancel="${id}">ยกเลิก</button><button type="submit" class="btn small primary" id="e-save">${icon("check", "sm")} บันทึก</button></div>
  </form></li>`;
}

// ---------------------------------------------------------------------------
// การกระทำ: เพิ่ม · ติ๊ก · ดึงกลับ · ส่งให้ทีม AI · แก้ไข · ลบ
// ---------------------------------------------------------------------------
/** แทนที่/เพิ่มรายการในสถานะ local (รายการใหม่ขึ้นบน) */
function replaceItem(item, { insert = true } = {}) {
  if (!item?.id) return;
  const i = S.items.findIndex((x) => x.id === item.id);
  if (i >= 0) S.items[i] = item; else if (insert) S.items.unshift(item);
}
function removeItem(id) { S.items = S.items.filter((x) => x.id !== id); S.expanded.delete(id); if (S.editing === id) S.editing = null; }
const liveNote = () => (S.mode === "live" ? `<div class="warn-note">${icon("alert")}<span>โหมด LIVE: โจทย์ใหม่เรียก Claude จริง มีค่าใช้จ่ายเหมือนสั่งโจทย์ปกติ (ประมาณ $1–3 ต่อโจทย์)</span></div>` : "");

async function addItem(form) {
  const titleEl = $("#a-title"), detailEl = $("#a-detail");
  const title = titleEl.value.trim();
  if (!title) { toast("ใส่สิ่งที่ยังต้องทำก่อน", "warn", 3000); titleEl.focus(); return; }
  const project = S.sel === "*" ? ($("#a-project").value || null) : S.sel === "" ? null : S.sel;
  const body = { title, detail: detailEl.value.trim(), role: $("#a-role").value, priority: $("#a-priority").value, project };
  const btn = $("#addBtn"); btn.classList.add("loading"); btn.setAttribute("aria-busy", "true");
  try {
    const r = await api("/api/backlog", { method: "POST", body });
    replaceItem(r.item);
    titleEl.value = ""; detailEl.value = "";
    renderAll();
    toast(`เพิ่ม “${trunc(plain(title), 40)}” แล้ว`, "ok", 3500);
    announce(`เพิ่มงานค้าง: ${plain(title)}`);
    titleEl.focus();
  } catch (e) { toast(e.message, "bad"); }
  finally { btn.classList.remove("loading"); btn.removeAttribute("aria-busy"); }
}
/** ติ๊ก = เสร็จทันที (optimistic) · ยกเลิกติ๊ก/ดึงกลับ = open — คืนค่าเดิมเมื่อเซิร์ฟเวอร์ปฏิเสธ */
async function setStatus(id, status, { verb } = {}) {
  const it = byId(id); if (!it || S.busy.has(id)) return;
  const prev = { status: it.status, doneAt: it.doneAt, updatedAt: it.updatedAt };
  const hadFocus = document.activeElement?.getAttribute?.("data-tick") === id || document.activeElement?.getAttribute?.("data-reopen") === id;
  it.status = status; it.doneAt = status === "done" ? Date.now() : null;
  S.busy.add(id); rerender(renderAll);
  announce(`${verb || (status === "done" ? "ติ๊กเสร็จ" : "ดึงกลับเป็นค้าง")}: ${plain(it.title)}`);
  try { const r = await api(path(id), { method: "PUT", body: { status } }); replaceItem(r.item, { insert: false }); }
  catch (e) { Object.assign(it, prev); toast(`บันทึกไม่สำเร็จ — คืนค่าเดิม: ${e.message}`, "bad"); }
  finally {
    S.busy.delete(id); rerender(renderAll);
    if (hadFocus) { // checkbox ถูก disabled ระหว่างรอ → rerender คืนโฟกัสไม่ได้ จึงคืนเองหลังจบ (รายการอาจย้ายส่วนแล้ว)
      const sec = $(`#sec-${byId(id)?.status === "done" ? "done" : byId(id)?.status || "open"}`); if (sec?.tagName === "DETAILS" && !sec.open) { sec.open = true; S.doneOpen = true; }
      $(`#lists [data-tick="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    }
  }
}
async function runItem(id) {
  const it = byId(id); if (!it || S.busy.has(id)) return;
  const where = projKey(it.project) === "" ? "แบบไม่ระบุโปรเจกต์" : `ในโปรเจกต์ “${itemProjName(it)}”`;
  const r = await confirmDialog({
    title: "ให้ทีม AI ทำต่อ?",
    body: `<p>จะสร้างโจทย์ใหม่${where}จากชื่อและรายละเอียดของรายการนี้ รายการจะเปลี่ยนเป็น “กำลังทำ” และกลับมาเป็น “รอตรวจ” เมื่อทีมทำเสร็จ</p>
      <pre class="goal-preview" aria-label="ข้อความที่จะส่ง">${esc(it.title)}${it.detail ? `\n\n${esc(it.detail)}` : ""}</pre>
      ${it.role && ROLE_TH[it.role] ? `<p class="r-sub">คำใบ้ให้กัปตัน: ควรให้ ${ROLE_TH[it.role]} รับงานนี้</p>` : ""}${liveNote()}`,
    buttons: [{ id: "cancel", label: "ยกเลิก", kind: "" }, { id: "ok", label: S.mode === "live" ? "ส่งให้ทีม AI (มีค่าใช้จ่าย)" : "ส่งให้ทีม AI", kind: "primary" }], focus: "cancel",
  });
  if (r !== "ok") return;
  S.busy.add(id); rerender(renderLists);
  try {
    const res = await api(`${path(id)}/run`, { method: "POST" });
    replaceItem(res.item, { insert: false });
    toast(`ส่งให้ทีมแล้ว — “${trunc(plain(it.title), 40)}” ติดตามได้ที่ส่วนกำลังทำหรือบนแดชบอร์ด`, "ok", 6000);
    announce(`ส่งให้ทีม AI: ${plain(it.title)}`);
    S.busy.delete(id); renderAll();
    $(`#lists [data-id="${CSS.escape(id)}"] [data-edit]`)?.focus({ preventScroll: true }); // ปุ่มที่กดหายไป (รายการย้ายไปกำลังทำ) → โฟกัสปุ่มแก้ไขของรายการเดิม
  } catch (e) {
    toast(e.message, "bad");
    if (e.status === 409) load({ quiet: true }); // กำลังทำอยู่แล้วจากที่อื่น → ดึงสถานะจริง
  } finally { S.busy.delete(id); rerender(renderAll); }
}
async function deleteItem(id) {
  const it = byId(id); if (!it || S.busy.has(id)) return;
  const r = await confirmDialog({
    title: `ลบ “${trunc(plain(it.title), 60)}”?`, danger: true,
    body: `<p>รายการจะถูกลบออกจากสมุดงานค้าง — ย้อนกลับไม่ได้</p>${it.status === "doing" ? `<div class="warn-note">${icon("alert")}<span>ทีมกำลังทำโจทย์ของรายการนี้อยู่ — โจทย์จะเดินต่อบนแดชบอร์ดตามปกติ แค่ไม่ผูกกับงานค้างอีก</span></div>` : ""}`,
    buttons: [{ id: "cancel", label: "เก็บไว้", kind: "" }, { id: "ok", label: "ลบรายการ", kind: "danger solid" }], focus: "cancel",
  });
  if (r !== "ok") return;
  S.busy.add(id); rerender(renderLists);
  try {
    await api(path(id), { method: "DELETE" });
    removeItem(id); S.busy.delete(id); renderAll();
    toast(`ลบ “${trunc(plain(it.title), 40)}” แล้ว`, "warn");
    announce(`ลบแล้ว: ${plain(it.title)}`);
    $("#a-title")?.focus({ preventScroll: true });
  } catch (e) { S.busy.delete(id); rerender(renderLists); toast(e.message, "bad"); }
}
function openEdit(id) {
  if (!byId(id)) return;
  S.editing = id; renderLists();
  $("#e-title")?.focus();
}
function closeEdit() {
  const id = S.editing; if (!id) return;
  S.editing = null;
  if (S.pendingRender) { S.pendingRender = false; renderAll(); } else renderLists();
  $(`#lists [data-edit="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}
async function saveEdit(form) {
  const id = form.dataset.editForm; const it = byId(id); if (!it) return closeEdit();
  const titleEl = form.querySelector("#e-title");
  const title = titleEl.value.trim();
  if (!title) { toast("ใส่สิ่งที่ยังต้องทำก่อน", "warn", 3000); titleEl.focus(); return; }
  const body = { title, detail: form.querySelector("#e-detail").value.trim(), priority: form.querySelector("#e-priority").value };
  if (it.status !== "doing") { body.role = form.querySelector("#e-role").value; const p = form.querySelector("#e-project"); if (p) body.project = p.value || null; }
  const btn = form.querySelector("#e-save"); btn.classList.add("loading");
  try {
    const r = await api(path(id), { method: "PUT", body });
    replaceItem(r.item, { insert: false });
    S.editing = null; S.pendingRender = false; renderAll();
    toast("บันทึกแล้ว", "ok", 3000);
    $(`#lists [data-edit="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  } catch (e) { btn.classList.remove("loading"); toast(e.message, "bad"); }
}

// ---------------------------------------------------------------------------
// SSE: backlog.updated → แทนที่/ลบรายการ · job.* / task.progress ที่มี d.job → อัปเดต % ของรายการที่กำลังทำ · snapshot/mode.updated → โหมด
// ต่อใหม่เองเมื่อหลุด (backoff 1s → 30s) และโหลดรายการใหม่หลังต่อติด (เผื่อพลาด event ระหว่างหลุด)
// ---------------------------------------------------------------------------
function connect() {
  if (S.es) { S.es.onerror = null; S.es.close(); }
  const es = new EventSource("/api/events"); S.es = es;
  es.onopen = () => { S.retry = 0; setConn(true); if (S.wasDown) { S.wasDown = false; load({ quiet: true }); } };
  es.onerror = () => {
    es.close(); if (S.es !== es) return;
    S.wasDown = true; setConn(false);
    const wait = Math.min(30_000, 1000 * 2 ** S.retry++);
    // เซสชันหมดอายุ (โหมด token) → /api/state ตอบ 401 พร้อม login → ไปหน้า login แทนการต่อใหม่ไม่รู้จบ
    fetch("/api/state", { cache: "no-store" }).then((r) => { if (r.status === 401) return r.json().then((b) => { if (b.login) location.href = `${b.login}?next=${encodeURIComponent("/backlog")}`; }); }).catch(() => {});
    setTimeout(() => { if (S.es === es) connect(); }, wait);
  };
  es.onmessage = (e) => { try { handle(JSON.parse(e.data)); } catch { /* ข้าม event ที่อ่านไม่ได้ */ } };
}
function setConn(on) { const b = $("#connBadge"); if (b) b.hidden = on; }
function handle(ev) {
  const d = ev.data || {};
  switch (ev.type) {
    case "snapshot":
      if (d.mode) S.mode = d.mode;
      if (d.online) { S.auth = d.online.auth || "none"; syncLogout(); }
      break;
    case "mode.updated": if (d.mode) S.mode = d.mode; break;
    case "backlog.updated": applyUpdate(d); break;
    case "projects.updated": load({ quiet: true }); break; // ชื่อ/รายชื่อโปรเจกต์เปลี่ยน → projects[] ใหม่
    case "job.created": case "job.planned": case "job.updated": case "job.completed": case "job.failed": case "task.progress":
      if (d.job?.id) jobTouched(d.job);
      break;
  }
}
function applyUpdate(d) {
  const item = d.item; if (!item?.id) return;
  const before = byId(item.id);
  if (d.action === "deleted") removeItem(item.id); else replaceItem(item);
  if (S.editing === item.id && d.action !== "deleted") { S.pendingRender = true; return; } // ไม่ทับฟอร์มที่กำลังพิมพ์ — วาดเมื่อปิดฟอร์ม
  rerender(renderAll);
  // แจ้งเฉพาะการเปลี่ยนที่เกิดจากฝั่งเซิร์ฟเวอร์ (โจทย์เสร็จ/ล้มเหลว, QA สร้างรายการ) — การกระทำของผู้ใช้เองมี toast อยู่แล้ว
  if (d.action === "review") toast(`ทีมทำเสร็จแล้ว รอคุณตรวจ: “${trunc(plain(item.title), 40)}”`, "ok", 7000);
  else if (d.action === "failed") toast(`โจทย์ของ “${trunc(plain(item.title), 40)}” ล้มเหลว${item.lastError ? `: ${trunc(item.lastError, 80)}` : ""} — รายการกลับเป็นค้าง`, "bad", 9000);
  else if (d.action === "created" && item.source?.type === "qa" && !before) toast(`QA เพิ่มงานค้างใหม่: “${trunc(plain(item.title), 40)}”`, "", 5000);
}
/** อัปเดต % บน chip "กำลังทำ" ในที่ โดยไม่วาดรายการใหม่ทั้งก้อน */
function jobTouched(job) {
  for (const it of S.items) {
    if (it.jobId !== job.id || it.status !== "doing") continue;
    it.job = { ...(it.job || {}), id: job.id, status: job.status ?? it.job?.status, progress: job.progress ?? it.job?.progress, goal: job.goal ?? it.job?.goal };
    const chip = $(`#lists [data-progress="${CSS.escape(job.id)}"]`);
    if (chip) { const p = pctOf(it.job); chip.innerHTML = `${icon("refresh", "sm")} กำลังทำ${p != null ? ` ${p}%` : ""}`; }
  }
}
let announceTimer = 0, announceQueue = "";
function announce(msg) { // live region สำหรับ screen reader: รวมข้อความที่มาถี่ ๆ แล้วประกาศทุก 1.5 วิ
  if (!msg) return;
  announceQueue = msg;
  if (announceTimer) return;
  announceTimer = setTimeout(() => { announceTimer = 0; const el = $("#liveStatus"); if (el) { el.textContent = ""; el.textContent = announceQueue; } }, 1500);
}
function syncLogout() { $("#logoutBtn")?.classList.toggle("hidden", S.auth !== "token"); }

// ---------------------------------------------------------------------------
// Toast / dialog (รูปแบบเดียวกับ app.js)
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
function openModal(dlg, focusSel, returnTo) {
  if (!dlg.open) { dlg._returnFocus = returnTo || document.activeElement; dlg.showModal(); }
  setTimeout(() => { const el = (focusSel && $(focusSel)) || dlg.querySelector("button, [href], input, select, textarea"); el?.focus(); }, 0);
}
{
  const dlg = $("#confirm");
  dlg.addEventListener("close", () => { const rf = dlg._returnFocus; dlg._returnFocus = null; if (rf && rf.isConnected) rf.focus(); }); // คืนโฟกัสให้ปุ่มที่เปิด
  dlg.addEventListener("click", (e) => { if (e.target === dlg) resolveConfirm("cancel"); }); // คลิกฉากหลัง
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); resolveConfirm("cancel"); }); // Esc
  dlg.addEventListener("click", (e) => { const b = e.target.closest("[data-confirm]"); if (b) resolveConfirm(b.dataset.confirm); });
}
let confirmResolver = null;
function resolveConfirm(v) { const r = confirmResolver; confirmResolver = null; const dlg = $("#confirm"); if (dlg.open) dlg.close(); if (r) r(v); }
/** กล่องยืนยัน: คืน id ของปุ่มที่กด หรือ "cancel" เมื่อปิดด้วย Esc/ฉากหลัง — โฟกัสเริ่มที่ปุ่มยกเลิก (docs/06 §3) */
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

// ---------------------------------------------------------------------------
// เหตุการณ์ (event delegation ทั้งหน้า)
// ---------------------------------------------------------------------------
document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("#logoutBtn")) { fetch("/logout", { method: "POST", headers: { accept: "application/json" } }).finally(() => { location.href = "/login"; }); return; }
  if (el.closest("[data-reload]")) return load();
  const pj = el.closest("[data-proj]"); if (pj) return selectProject(pj.dataset.proj, { focus: true });
  const jump = el.closest("[data-jump]");
  if (jump) { // สรุปตัวเลข → เลื่อนไปส่วนนั้น (เสร็จแล้ว = เปิด details ก่อน)
    const sec = $(`#sec-${jump.dataset.jump}`); if (!sec) return;
    if (sec.tagName === "DETAILS" && !sec.open) { sec.open = true; S.doneOpen = true; }
    sec.scrollIntoView({ block: "start", behavior: REDUCED_MOTION ? "auto" : "smooth" });
    (sec.querySelector("input, button, summary") || sec).focus?.({ preventScroll: true });
    return;
  }
  const more = el.closest("[data-more]");
  if (more) { const id = more.dataset.more; S.expanded.has(id) ? S.expanded.delete(id) : S.expanded.add(id); rerender(renderLists); return; }
  const run = el.closest("[data-run]"); if (run && !run.disabled) return runItem(run.dataset.run);
  const ro = el.closest("[data-reopen]"); if (ro && !ro.disabled) return setStatus(ro.dataset.reopen, "open", { verb: "ดึงกลับเป็นค้าง" });
  const ed = el.closest("[data-edit]"); if (ed && !ed.disabled) return openEdit(ed.dataset.edit);
  const ec = el.closest("[data-edit-cancel]"); if (ec) return closeEdit();
  const dl = el.closest("[data-del]"); if (dl && !dl.disabled) return deleteItem(dl.dataset.del);
});
document.addEventListener("change", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  const tick = el.closest("[data-tick]"); if (tick) return setStatus(tick.dataset.tick, tick.checked ? "done" : "open");
});
document.addEventListener("submit", (e) => {
  const f = e.target;
  if (f.id === "addForm") { e.preventDefault(); addItem(f); }
  else if (f.classList.contains("bl-edit")) { e.preventDefault(); saveEdit(f); }
});
document.addEventListener("toggle", (e) => { if (e.target.id === "sec-done") S.doneOpen = e.target.open; }, true);
let qTimer = 0;
$("#q").addEventListener("input", (e) => { // กรองฝั่ง client — วาดเฉพาะรายการ ช่องค้นหาไม่ถูกแตะ เคอร์เซอร์จึงอยู่ที่เดิม
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { S.qText = e.target.value.trim(); S.q = S.qText.toLowerCase(); renderLists(); }, 120);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.editing && e.target.closest?.(".bl-edit")) { e.preventDefault(); closeEdit(); return; }
  if (e.key === "Escape" && e.target.id === "q" && e.target.value) { e.target.value = ""; S.q = S.qText = ""; renderLists(); return; }
  if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest?.("input, textarea, select, [contenteditable]") && !$("#confirm").open) { e.preventDefault(); $("#q").focus(); $("#q").select(); }
});
window.addEventListener("hashchange", () => { const h = readHash(); if (h !== S.sel) { S.sel = h; S.editing = null; renderAll(); } });

// ---------------------------------------------------------------------------
// เริ่มต้น: โหมด/auth (ปุ่มออกจากระบบ) → โหลดรายการ → ต่อ SSE
// ---------------------------------------------------------------------------
S.sel = readHash();
api("/api/state").then((d) => { S.mode = d.mode || "sim"; S.auth = d.online?.auth || "none"; syncLogout(); }).catch(() => {});
load();
connect();
window.__backlog = { S, load }; // สำหรับดีบักจาก console
