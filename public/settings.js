// settings.js — หน้า /settings: เชื่อมต่อ API (คีย์ผู้ให้บริการในตัว) · ระบบภายนอกผ่าน MCP · คลังคีย์ลับ (docs/12-integrations.md §5–6)
// หน้าเดี่ยว ไม่มี SSE: โหลด GET /api/integrations ครั้งเดียวแล้ววาด 3 การ์ด ทุกการแก้ไขเรียก REST แล้วโหลดใหม่
// ใช้ helper รูปแบบเดียวกับ app.js (esc / icon / toast / confirmDialog / openModal / requestClose) เพื่อให้โทนและการเข้าถึงเหมือนแดชบอร์ด
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const icon = (name, cls = "") => `<svg class="i${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const fmtMs = (ms) => {
  if (!ms || ms < 1000) return `${Math.round(ms || 0)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} วิ`;
  return `${Math.floor(ms / 60_000)} นาที ${Math.round((ms % 60_000) / 1000)} วิ`;
};
const fmtDT = (ts) => (ts ? new Date(ts).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }) : "—");
const fmtClock = (ts) => new Date(ts).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
const hostOf = (u) => { try { return new URL(u).host; } catch { return u || ""; } };
const isLocalUrl = (u) => { try { const h = new URL(u).hostname; return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(h) || h.endsWith(".localhost"); } catch { return false; } };

const MASK = "••••••"; // ค่าที่เซิร์ฟเวอร์ส่งแทนคีย์จริง — ส่งกลับไปเหมือนเดิม = คงค่าเดิม
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const SECRET_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const NO_TOOL_ROLES = ["captain", "reviewer"]; // กัปตัน/QA ไม่ได้รับเครื่องมือภายนอก (docs/12 §2)

// ---------------------------------------------------------------------------
// สถานะฝั่ง client
// ---------------------------------------------------------------------------
const S = {
  enabled: true, local: true, remoteStdio: false,
  roles: [], servers: [], secrets: [], providers: [], catalog: [],
  expanded: new Map(), // serverId -> { kind: "test" | "calls", html }
  toolsCache: new Map(), // serverId -> [{ name, description }] จากการทดสอบในเซสชันนี้ (ใช้ในฟอร์ม "เรียกเอง")
  editor: null, // { mode: "new" | "edit", id, orig, catalog }
  auth: "none",
};
const canStdio = () => S.local || S.remoteStdio; // จัดการ integration แบบ stdio / เรียกเครื่องมือเอง ได้จาก localhost เท่านั้น (docs/12 §4)

// ---------------------------------------------------------------------------
// API — JSON ทุก endpoint; 401 → หน้า login แล้วกลับมาหน้านี้; ข้อผิดพลาดเป็นข้อความไทยจากเซิร์ฟเวอร์ (e.status / e.data สำหรับ 409)
// ---------------------------------------------------------------------------
async function api(path, { method = "GET", body } = {}) {
  const init = { method, cache: "no-store", headers: { accept: "application/json" } };
  if (body !== undefined || method === "POST") { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body ?? {}); } // POST ต้องมี JSON เสมอ (เซิร์ฟเวอร์ตอบ 415 ถ้าไม่มี — กัน CSRF)
  const res = await fetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.href = `/login?next=${encodeURIComponent("/settings")}`; throw new Error("เซสชันหมดอายุ — เข้าสู่ระบบใหม่"); }
  if (!res.ok) {
    const e = new Error(data.error || (res.status >= 500 ? `เซิร์ฟเวอร์ตอบผิดพลาด (HTTP ${res.status}) — ลองใหม่อีกครั้ง` : `คำขอไม่สำเร็จ (HTTP ${res.status})`));
    e.status = res.status; e.data = data; throw e;
  }
  return data;
}
const serverPath = (id) => `/api/integrations/${encodeURIComponent(id)}`;
/** ฟิลด์ที่ PUT/POST ต้องส่ง (ตัดฟิลด์ที่เซิร์ฟเวอร์คำนวณให้: lastTest / calls / connected / createdAt …) */
const serverBody = (s) => ({
  id: s.id, name: s.name, transport: s.transport, command: s.command || "", args: s.args || [], cwd: s.cwd || "", env: s.env || {},
  url: s.url || "", headers: s.headers || {}, roles: s.roles || [], tools: s.tools ?? null, maxCallsPerTask: s.maxCallsPerTask ?? 10,
  timeoutMs: s.timeoutMs ?? 60000, enabled: s.enabled !== false, note: s.note || "",
});

async function load() {
  try {
    const d = await api("/api/integrations");
    S.enabled = d.enabled !== false; S.local = d.local !== false; S.remoteStdio = !!d.remoteStdio;
    S.roles = (d.roles || []).filter((r) => !NO_TOOL_ROLES.includes(r.id));
    S.servers = d.servers || []; S.secrets = d.secrets || []; S.providers = d.providers || []; S.catalog = d.catalog || [];
    for (const id of [...S.expanded.keys()]) if (!S.servers.some((s) => s.id === id)) S.expanded.delete(id);
    renderAll();
    void loadRules(); // ระบบที่เพิ่ม/ลบ → รายการกฎตามทัน
    if (S.editor && $("#editor").open) rerender(renderEditorNotes); // คีย์ที่เพิ่งเพิ่มจากกล่องซ้อน → สถานะ "มีแล้ว" ในฟอร์ม
  } catch (e) {
    toast(e.message, "bad");
    for (const sel of ["#providersBody", "#serversBody", "#secretsBody"]) $(sel).innerHTML = `<div class="empty">${icon("circle-x")}<span>โหลดไม่สำเร็จ: ${esc(e.message)}</span><button type="button" class="btn small" data-reload>${icon("refresh")} ลองใหม่</button></div>`;
  }
}
function renderAll() { renderProviders(); renderBanners(); renderServers(); renderSecrets(); }

/** วาดใหม่โดยคืนโฟกัสให้ปุ่มเดิม (ตารางถูกสร้างใหม่ทั้งก้อน) */
const FOCUS_KEYS = ["data-toggle", "data-test", "data-calls", "data-edit", "data-del", "data-setkey", "data-chsecret", "data-delsecret", "data-collapse", "data-addsecret"];
function rerender(fn) {
  const a = document.activeElement;
  const key = a && FOCUS_KEYS.find((k) => a.hasAttribute(k));
  const val = key ? CSS.escape(a.getAttribute(key)) : null;
  const sel = key ? `[${key}="${val}"]` : a?.id ? `#${CSS.escape(a.id)}` : null;
  fn();
  if (!sel) return;
  const target = $(sel) || (key === "data-addsecret" ? $(`[data-need="${val}"]`) : null); // ปุ่ม "เพิ่มคีย์" หายไปเมื่อคีย์มีแล้ว → โฟกัสที่รายการนั้นแทน
  target?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// 1) ผู้ให้บริการในตัว
// ---------------------------------------------------------------------------
function providerStatus(p) {
  if (p.set && p.source === "env") return `<span class="chip done">${icon("check", "sm")} ตั้งแล้ว · .env</span>`;
  if (p.set) return `<span class="chip done">${icon("check", "sm")} ตั้งแล้ว · คลัง</span>`;
  return `<span class="chip queued">ยังไม่ตั้ง</span>`;
}
function renderProviders() {
  const box = $("#providersBody");
  if (!S.providers.length) { box.innerHTML = `<div class="empty">${icon("bolt")}<span>ไม่มีรายการผู้ให้บริการ</span></div>`; return; }
  box.innerHTML = `<table class="ttable providers"><thead><tr><th scope="col">ผู้ให้บริการ</th><th scope="col">ใช้ทำอะไร</th><th scope="col">ตัวแปร</th><th scope="col">สถานะ</th><th scope="col">มีผล</th><th scope="col"><span class="sr-only">การกระทำ</span></th></tr></thead><tbody>
    ${S.providers.map((p) => {
      const envLocked = p.source === "env";
      const btn = !p.secretName ? "" : `<button type="button" class="btn small" data-setkey="${esc(p.secretName)}" data-provider="${esc(p.label)}"${envLocked ? ` disabled title="ค่าอยู่ใน .env — แก้ที่ไฟล์"` : ` title="ตั้งค่า ${esc(p.secretName)} ในคลังคีย์"`}>${icon("key", "sm")} ใส่คีย์</button>`;
      return `<tr data-provider="${esc(p.id)}">
        <td><b>${esc(p.label)}</b></td>
        <td class="muted cell-detail">${esc(p.detail || "")}</td>
        <td><div class="mono-list">${(p.envKeys || []).map((k) => `<code>${esc(k)}</code>`).join("")}</div></td>
        <td>${providerStatus(p)}</td>
        <td class="muted">${p.restart ? "หลังรีสตาร์ต" : "ทันที"}</td>
        <td class="actions">${btn}</td>
      </tr>`;
    }).join("")}</tbody></table>`;
}

// ---------------------------------------------------------------------------
// 2) ระบบภายนอก (MCP): แบนเนอร์ + ตาราง + แถวขยาย (ผลทดสอบ / ประวัติ)
// ---------------------------------------------------------------------------
function renderBanners() {
  const b = $("#intBanners"); const parts = [];
  if (!S.enabled) parts.push(`<div class="s-note warn">${icon("alert")}<span>INTEGRATIONS=0 — ทีมจะไม่ได้รับเครื่องมือภายนอก (ตั้งค่า/ทดสอบได้ตามปกติ)</span></div>`);
  if (!canStdio()) parts.push(`<div class="s-note info">${icon("info")}<span>เปิดจากนอกเครื่อง: เพิ่ม/แก้ระบบแบบ stdio และเรียกเครื่องมือเองทำได้จากเครื่องที่รันเซิร์ฟเวอร์เท่านั้น</span></div>`);
  b.innerHTML = parts.join(""); b.hidden = !parts.length;
}
const roleMeta = (id) => S.roles.find((r) => r.id === id) || { id, label: id, color: "#8b97ad" };
const roleChip = (id) => { const r = roleMeta(id); return `<span class="chip role" title="${esc(r.id)}"><i class="dot" style="background:${esc(r.color)}"></i>${esc(r.label)}</span>`; };
const cmdLine = (s) => [s.command, ...(s.args || [])].filter(Boolean).join(" ");
function lastTestCell(s) {
  const lt = s.lastTest;
  if (!lt) return `<span class="muted">ยังไม่ทดสอบ</span>`;
  if (lt.ok) return `<span class="t-ok" title="${esc(`${lt.server?.name || ""} ${lt.server?.version || ""}`.trim())} · ${esc(fmtDT(lt.at))}">${icon("circle-check", "sm")} ${lt.tools ?? 0} เครื่องมือ · ${fmtMs(lt.ms)} · ${fmtClock(lt.at)}</span>`;
  return `<span class="t-bad" title="${esc(lt.error || "")} · ${esc(fmtDT(lt.at))}">${icon("circle-x", "sm")} ${esc(trunc(lt.error || "ล้มเหลว", 44))}</span>`;
}
function serverRow(s) {
  const stdio = s.transport !== "http";
  const type = stdio
    ? `<span class="chip queued">stdio</span> <code class="cmd" title="${esc(cmdLine(s))}">${esc(trunc(cmdLine(s), 40))}</code>`
    : `<span class="chip src">http</span> <code class="cmd" title="${esc(s.url || "")}">${esc(trunc(hostOf(s.url), 40))}</code>`;
  const roles = (s.roles || []).length ? s.roles.map(roleChip).join(" ") : `<span class="muted">ไม่มี</span>`;
  const calls = `<span class="num">${s.calls?.total || 0}</span>${s.calls?.failed ? ` · <span class="t-bad">ล้ม ${s.calls.failed}</span>` : ""}`;
  const x = S.expanded.get(s.id);
  const stdioLocked = stdio && !canStdio();
  return `<tr data-server="${esc(s.id)}"${s.enabled ? "" : ' class="is-off"'}>
    <td class="cell-name"><b>${esc(s.name)}</b><div class="r-sub"><code>${esc(s.id)}</code>${s.connected ? ` · <span class="t-ok">เชื่อมต่ออยู่</span>` : ""}</div>${s.note ? `<div class="r-sub note-line" title="${esc(s.note)}">${esc(trunc(s.note, 80))}</div>` : ""}</td>
    <td class="cell-type">${type}</td>
    <td class="cell-roles">${roles}</td>
    <td class="cell-test">${lastTestCell(s)}</td>
    <td class="cell-calls" title="จำนวนครั้งที่ทีมเรียกระบบนี้${s.calls?.lastAt ? ` · ล่าสุด ${esc(fmtDT(s.calls.lastAt))}` : ""}">${calls}</td>
    <td class="cell-switch"><button type="button" role="switch" class="switch" aria-checked="${s.enabled ? "true" : "false"}" data-toggle="${esc(s.id)}" aria-label="เปิดใช้ ${esc(s.name)}"${stdioLocked ? ' disabled title="แก้ระบบแบบ stdio ได้จากเครื่องที่รันเซิร์ฟเวอร์เท่านั้น"' : ""}></button></td>
    <td class="actions"><div class="act-row">
      <button type="button" class="btn small" data-test="${esc(s.id)}" aria-expanded="${x?.kind === "test" ? "true" : "false"}" title="ต่อ MCP server ใหม่ → initialize + tools/list">${icon("play", "sm")} ทดสอบ</button>
      <button type="button" class="btn small" data-edit="${esc(s.id)}"${stdioLocked ? ' disabled title="แก้ระบบแบบ stdio ได้จากเครื่องที่รันเซิร์ฟเวอร์เท่านั้น"' : ""}>${icon("pencil", "sm")} แก้ไข</button>
      <button type="button" class="btn small" data-calls="${esc(s.id)}" aria-expanded="${x?.kind === "calls" ? "true" : "false"}" title="การเรียกล่าสุดของระบบนี้ (สูงสุด 50)">${icon("history", "sm")} ประวัติ</button>
      <button type="button" class="btn small danger" data-del="${esc(s.id)}" aria-label="ลบ ${esc(s.name)}">${icon("trash", "sm")} ลบ</button>
    </div></td>
  </tr>${x ? `<tr class="x-row" data-x="${esc(s.id)}"><td colspan="7">${x.html}</td></tr>` : ""}`;
}
function renderServers() {
  const box = $("#serversBody");
  if (!S.servers.length) {
    box.innerHTML = `<div class="empty">${icon("plug")}<span>ยังไม่มีระบบภายนอก — เพิ่มจากแคตตาล็อก (GitHub, Playwright, ระบบไฟล์ …) หรือกรอกคำสั่ง/URL ของ MCP server เอง</span>
      <div class="act-row"><button type="button" class="btn primary" data-open-catalog>${icon("plus")} เพิ่มจากแคตตาล็อก</button><button type="button" class="btn" data-open-manual>${icon("plus")} เพิ่มเอง</button></div></div>`;
    return;
  }
  box.innerHTML = `<table class="ttable servers"><thead><tr><th scope="col">ชื่อ</th><th scope="col">ประเภท</th><th scope="col">ตำแหน่งที่ใช้ได้</th><th scope="col">ทดสอบล่าสุด</th><th scope="col">การเรียก</th><th scope="col">เปิดใช้</th><th scope="col"><span class="sr-only">การกระทำ</span></th></tr></thead><tbody>${S.servers.map(serverRow).join("")}</tbody></table>`;
}
function setExpanded(id, kind, html) { if (html == null) S.expanded.delete(id); else S.expanded.set(id, { kind, html }); rerender(renderServers); }

/** ผลทดสอบในแถวขยาย: ชื่อ/เวอร์ชัน/โปรโตคอล + รายการเครื่องมือ (+ ฟอร์มเรียกเองเมื่อเปิดจากเครื่องเดียวกัน) */
function testResultHtml(id, r) {
  const close = `<button type="button" class="btn ghost small" data-collapse="${esc(id)}">${icon("x", "sm")} ปิด</button>`;
  if (!r.ok) return `<div class="x-box"><div class="x-head"><span class="chip failed">${icon("circle-x", "sm")} ทดสอบไม่ผ่าน</span><span class="muted">${r.ms ? fmtMs(r.ms) : ""}</span>${close}</div><div class="s-note bad">${icon("alert")}<span>${esc(r.error || "ไม่ทราบสาเหตุ")}</span></div></div>`;
  const tools = r.tools || [];
  return `<div class="x-box">
    <div class="x-head"><span class="chip done">${icon("check", "sm")} เชื่อมต่อได้</span><b>${esc(r.server?.name || "MCP server")}</b><span class="muted">v${esc(r.server?.version || "?")} · protocol ${esc(r.protocolVersion || "—")} · ${tools.length} เครื่องมือ · ${fmtMs(r.ms)}</span>${close}</div>
    ${tools.length ? `<ul class="tool-list">${tools.map((t) => `<li><code>${esc(t.name)}</code><span class="muted">${esc(t.description || "")}</span></li>`).join("")}</ul>` : `<p class="muted">server นี้ไม่ประกาศเครื่องมือ</p>`}
    ${manualCallForm(id, tools)}
  </div>`;
}
function manualCallForm(id, tools) {
  if (!canStdio()) return "";
  const pick = tools?.length
    ? `<select name="tool" required>${tools.map((t) => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join("")}</select>`
    : `<input name="tool" type="text" placeholder="ชื่อเครื่องมือ" required>`;
  return `<form class="call-form" data-call="${esc(id)}" novalidate>
    <h4>${icon("terminal", "sm")} เรียกเครื่องมือเอง (ทดสอบกับระบบจริง)</h4>
    <div class="call-row">
      <label class="f"><span class="lbl">เครื่องมือ</span>${pick}</label>
      <label class="f"><span class="lbl">อาร์กิวเมนต์ (JSON)</span><textarea name="args" rows="2" spellcheck="false">{}</textarea></label>
      <button type="submit" class="btn small">${icon("play", "sm")} เรียก</button>
    </div>
    <pre class="call-out" hidden></pre>
  </form>`;
}
function callsHtml(id, calls) {
  const close = `<button type="button" class="btn ghost small" data-collapse="${esc(id)}">${icon("x", "sm")} ปิด</button>`;
  const who = (c) => (c.by === "dashboard" ? "ผู้ดูแล (หน้าเว็บ)" : c.agentName || c.agentId || c.by || "—");
  const body = !calls.length ? `<p class="muted">ยังไม่มีการเรียก</p>` : `<div class="tbl-wrap"><table class="ttable calls"><thead><tr><th scope="col">เวลา</th><th scope="col">เครื่องมือ</th><th scope="col">ผู้เรียก</th><th scope="col">ผล</th><th scope="col">เวลาที่ใช้</th><th scope="col">อาร์กิวเมนต์</th></tr></thead><tbody>
    ${calls.map((c) => `<tr><td class="num">${esc(fmtDT(c.at))}</td><td><code>${esc(c.tool)}</code></td><td>${esc(who(c))}${c.taskId ? `<div class="r-sub">งาน ${esc(c.taskId)}</div>` : ""}</td>
      <td>${c.ok ? `<span class="chip done">${icon("check", "sm")} สำเร็จ</span>` : `<span class="chip failed" title="${esc(c.error || "")}">${icon("x", "sm")} ${esc(trunc(c.error || "ล้มเหลว", 36))}</span>`}</td>
      <td class="num">${fmtMs(c.ms)}${c.chars ? `<div class="r-sub">${c.chars.toLocaleString("th-TH")} ตัวอักษร</div>` : ""}</td>
      <td><code class="args" title="${esc(c.args || "")}">${esc(trunc(c.args || "", 60))}</code></td></tr>`).join("")}</tbody></table></div>`;
  return `<div class="x-box"><div class="x-head"><b>${icon("history", "sm")} ประวัติการเรียก</b><span class="muted">${calls.length} รายการล่าสุด</span>${close}</div>${body}${manualCallForm(id, S.toolsCache.get(id))}</div>`;
}

async function testServer(id, btn) {
  const s = S.servers.find((x) => x.id === id); if (!s) return;
  btn.classList.add("loading"); btn.setAttribute("aria-busy", "true"); btn.innerHTML = `${icon("refresh", "sm")} กำลังทดสอบ…`;
  try {
    const r = await api(`${serverPath(id)}/test`, { method: "POST" });
    s.lastTest = { at: Date.now(), ok: !!r.ok, server: r.server || null, tools: (r.tools || []).length, ms: r.ms || 0, error: r.error || "" };
    if (r.ok) S.toolsCache.set(id, r.tools || []);
    setExpanded(id, "test", testResultHtml(id, r));
    toast(r.ok ? `“${s.name}” เชื่อมต่อได้ — ${(r.tools || []).length} เครื่องมือ (${fmtMs(r.ms)})` : `“${s.name}” ทดสอบไม่ผ่าน: ${r.error || "ไม่ทราบสาเหตุ"}`, r.ok ? "ok" : "bad");
  } catch (e) {
    setExpanded(id, "test", testResultHtml(id, { ok: false, error: e.message }));
    toast(e.message, "bad");
  }
}
async function showCalls(id, btn) {
  if (S.expanded.get(id)?.kind === "calls") return setExpanded(id, null, null); // กดซ้ำ = ยุบ
  btn.classList.add("loading");
  try { const r = await api(`${serverPath(id)}/calls`); setExpanded(id, "calls", callsHtml(id, r.calls || [])); }
  catch (e) { btn.classList.remove("loading"); toast(e.message, "bad"); }
}
async function toggleServer(id, btn) {
  const s = S.servers.find((x) => x.id === id); if (!s) return;
  const next = !s.enabled;
  s.enabled = next; btn.setAttribute("aria-checked", String(next)); btn.disabled = true; // optimistic
  try {
    const r = await api(serverPath(id), { method: "PUT", body: serverBody(s) });
    if (r.server) Object.assign(s, r.server);
    toast(next ? `เปิดใช้ “${s.name}” แล้ว — มีผลกับงานถัดไป` : `ปิด “${s.name}” แล้ว — ทีมจะไม่ได้รับเครื่องมือของระบบนี้`, next ? "ok" : "warn");
  } catch (e) { s.enabled = !next; toast(`เปลี่ยนสถานะ “${s.name}” ไม่สำเร็จ: ${e.message}`, "bad"); }
  rerender(renderServers);
}
async function deleteServer(id) {
  const s = S.servers.find((x) => x.id === id); if (!s) return;
  const r = await confirmDialog({
    title: `ลบระบบ “${s.name}”?`, danger: true,
    body: `<p>การตั้งค่า ผลทดสอบ และการเชื่อมต่อที่ค้างของ <code>${esc(s.id)}</code> จะถูกลบ — ย้อนกลับไม่ได้ (คีย์ในคลังไม่ถูกลบ)</p>
      ${(s.roles || []).length && s.enabled ? `<div class="warn-note">${icon("alert")}<span>ตำแหน่ง ${s.roles.map((x) => esc(roleMeta(x).label)).join(", ")} จะไม่มีเครื่องมือของระบบนี้ในงานถัดไปทันที</span></div>` : ""}`,
    buttons: [{ id: "cancel", label: "เก็บไว้", kind: "" }, { id: "ok", label: "ลบระบบ", kind: "danger solid" }], focus: "cancel",
  });
  if (r !== "ok") return;
  try { await api(serverPath(id), { method: "DELETE" }); S.expanded.delete(id); toast(`ลบ “${s.name}” แล้ว`, "warn"); await load(); }
  catch (e) { toast(e.message, "bad"); }
}
async function manualCall(form) {
  const id = form.dataset.call; const s = S.servers.find((x) => x.id === id); if (!s) return;
  const tool = form.elements.tool.value.trim();
  if (!tool) { toast("เลือกเครื่องมือก่อน", "warn", 3000); form.elements.tool.focus(); return; }
  let args;
  try { args = JSON.parse(form.elements.args.value.trim() || "{}"); if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("x"); }
  catch { toast("อาร์กิวเมนต์ต้องเป็น JSON object เช่น {\"query\": \"...\"}", "warn"); form.elements.args.focus(); return; }
  const r = await confirmDialog({
    title: `เรียก ${tool} ของ “${s.name}”?`,
    body: `<p>เครื่องมือจะทำงานกับระบบปลายทาง<b>จริง</b>ทันที (อาจอ่าน/สร้าง/แก้ข้อมูลได้ตามสิทธิ์ของคีย์) และถูกบันทึกในประวัติว่าเรียกโดยผู้ดูแล</p><pre class="args-preview">${esc(JSON.stringify(args, null, 2))}</pre><div class="warn-note">${icon("alert")}<span>ไม่มีด่านอนุมัติหลังจากนี้ — ตรวจอาร์กิวเมนต์ให้ดีก่อนกดเรียก</span></div>`,
    buttons: [{ id: "cancel", label: "ยกเลิก", kind: "" }, { id: "ok", label: "เรียกเครื่องมือ", kind: "primary" }], focus: "cancel",
  });
  if (r !== "ok") return;
  const btn = form.querySelector('button[type="submit"]'); const out = form.querySelector(".call-out");
  btn.classList.add("loading"); out.hidden = false; out.className = "call-out"; out.textContent = "กำลังเรียก…";
  try {
    const res = await api(`${serverPath(id)}/call`, { method: "POST", body: { tool, args } });
    const bad = !res.ok || res.isError;
    out.classList.toggle("bad", bad);
    out.textContent = `${bad ? "ผิดพลาด" : "สำเร็จ"} · ${fmtMs(res.ms)}\n${res.error || res.content || "(ไม่มีข้อความตอบกลับ)"}`;
    s.calls = { ...(s.calls || {}), total: (s.calls?.total || 0) + 1, failed: (s.calls?.failed || 0) + (bad ? 1 : 0), lastAt: Date.now() };
    $(`[data-server="${CSS.escape(id)}"] .cell-calls`).innerHTML = `<span class="num">${s.calls.total}</span>${s.calls.failed ? ` · <span class="t-bad">ล้ม ${s.calls.failed}</span>` : ""}`;
    toast(bad ? `เรียก ${tool} ผิดพลาด: ${trunc(res.error || res.content || "", 80)}` : `เรียก ${tool} สำเร็จ (${fmtMs(res.ms)})`, bad ? "bad" : "ok");
  } catch (e) { out.classList.add("bad"); out.textContent = e.message; toast(e.message, "bad"); }
  finally { btn.classList.remove("loading"); }
}

// ---------------------------------------------------------------------------
// 3) คลังคีย์ลับ
// ---------------------------------------------------------------------------
function sourceChip(sec) {
  if (sec.source === "both") return `<span class="chip done" title="ค่าใน .env ถูกใช้ก่อน">ทั้งคู่</span>`;
  if (sec.source === "env") return `<span class="chip done">.env</span>`;
  return `<span class="chip proj">คลัง</span>`;
}
function renderSecrets() {
  const box = $("#secretsBody");
  if (!S.secrets.length) { box.innerHTML = `<div class="empty">${icon("key")}<span>ยังไม่มีคีย์ในคลัง — เพิ่มคีย์แล้วอ้างถึงในระบบภายนอกด้วย <code>\${secret:NAME}</code></span><button type="button" class="btn primary" data-open-secret>${icon("plus")} เพิ่มคีย์</button></div>`; return; }
  box.innerHTML = `<table class="ttable secrets"><thead><tr><th scope="col">ชื่อ</th><th scope="col">คำใบ้</th><th scope="col">แก้ล่าสุด</th><th scope="col">ที่มา</th><th scope="col">ใช้โดย</th><th scope="col"><span class="sr-only">การกระทำ</span></th></tr></thead><tbody>
    ${S.secrets.map((sec) => {
      const envOnly = sec.source === "env";
      return `<tr data-secret="${esc(sec.name)}">
        <td><code>${esc(sec.name)}</code>${sec.provider ? `<div class="r-sub">ผู้ให้บริการในตัว</div>` : ""}</td>
        <td><code class="hint">${esc(sec.hint || "••••")}</code></td>
        <td class="muted num">${esc(fmtDT(sec.updatedAt))}</td>
        <td>${sourceChip(sec)}</td>
        <td>${(sec.usedBy || []).length ? sec.usedBy.map((u) => `<span class="chip">${esc(u)}</span>`).join(" ") : `<span class="muted">—</span>`}</td>
        <td class="actions"><div class="act-row">
          <button type="button" class="btn small" data-chsecret="${esc(sec.name)}" title="${envOnly ? "ตั้งค่าในคลัง (ค่าใน .env ยังถูกใช้ก่อน)" : "ตั้งค่าใหม่ (ค่าเดิมไม่แสดง)"}">${icon("key", "sm")} เปลี่ยน</button>
          <button type="button" class="btn small danger" data-delsecret="${esc(sec.name)}" aria-label="ลบคีย์ ${esc(sec.name)}"${envOnly ? ' disabled title="ค่าอยู่ใน .env เท่านั้น — แก้ที่ไฟล์"' : ""}>${icon("trash", "sm")} ลบ</button>
        </div></td>
      </tr>`;
    }).join("")}</tbody></table>`;
}
async function deleteSecret(name, force = false) {
  if (!force) {
    const sec = S.secrets.find((x) => x.name === name);
    const r = await confirmDialog({
      title: `ลบคีย์ ${name}?`, danger: true,
      body: `<p>ค่าจะถูกลบออกจาก <code>data/secrets.json</code> — ย้อนกลับไม่ได้ (ต้องหาค่าจากผู้ให้บริการมาใส่ใหม่)</p>${(sec?.usedBy || []).length ? `<p>ถูกอ้างถึงโดย: ${sec.usedBy.map((u) => `<code>${esc(u)}</code>`).join(", ")}</p>` : ""}${sec?.source === "both" ? `<p class="muted">ค่าใน .env ยังอยู่และถูกใช้ต่อไป</p>` : ""}`,
      buttons: [{ id: "cancel", label: "เก็บไว้", kind: "" }, { id: "ok", label: "ลบคีย์", kind: "danger solid" }], focus: "cancel",
    });
    if (r !== "ok") return;
  }
  try { await api(`/api/secrets/${encodeURIComponent(name)}${force ? "?force=1" : ""}`, { method: "DELETE" }); toast(`ลบคีย์ ${name} แล้ว`, "warn"); await load(); }
  catch (e) {
    if (e.status !== 409) return toast(e.message, "bad");
    const used = e.data?.usedBy || [];
    const r = await confirmDialog({
      title: "คีย์นี้ยังถูกอ้างถึงอยู่", danger: true,
      body: `<p>${esc(e.message)}</p>${used.length ? `<ul>${used.map((u) => `<li><code>${esc(u)}</code></li>`).join("")}</ul>` : ""}<div class="warn-note">${icon("alert")}<span>ถ้าลบ ระบบเหล่านี้จะเชื่อมต่อไม่ได้จนกว่าจะตั้งคีย์ใหม่หรือแก้การอ้างอิง</span></div>`,
      buttons: [{ id: "cancel", label: "ยกเลิก", kind: "" }, { id: "force", label: "ลบทั้งที่ยังถูกอ้างถึง", kind: "danger solid" }], focus: "cancel",
    });
    if (r === "force") return deleteSecret(name, true);
  }
}

// กล่องใส่คีย์: ชื่อ (ตัวพิมพ์ใหญ่อัตโนมัติ, ล็อกเมื่อเปิดจากปุ่ม "ใส่คีย์"/"เปลี่ยน") + ค่า (password + ปุ่มแสดง/ซ่อน) → PUT /api/secrets/:name
function openSecretDialog({ name = "", fixed = false, returnTo } = {}) {
  const dlg = $("#secret");
  const sec = S.secrets.find((x) => x.name === name);
  dlg.innerHTML = `<form class="modal" id="secretForm" novalidate autocomplete="off">
    <div class="m-head"><h2 id="secretTitle">${fixed ? (sec ? "เปลี่ยนค่าคีย์" : "ใส่คีย์") : "เพิ่มคีย์"}</h2><button type="button" class="btn ghost icon-only close" data-close-secret aria-label="ปิด (Esc)">${icon("x")}</button></div>
    <div class="m-body">
      <label class="f"><span class="lbl">ชื่อคีย์</span><input id="s-name" type="text" value="${esc(name)}" maxlength="64" pattern="^[A-Z][A-Z0-9_]{1,63}$" spellcheck="false" autocapitalize="characters" placeholder="เช่น GITHUB_TOKEN"${fixed ? " readonly" : ""} required><small>A-Z 0-9 และ _ ขึ้นต้นด้วยตัวอักษร ไม่เกิน 64 ตัว — อ้างถึงด้วย <code>\${secret:ชื่อ}</code></small></label>
      <label class="f"><span class="lbl">ค่า</span><span class="pw-wrap"><input id="s-value" type="password" autocomplete="new-password" spellcheck="false" maxlength="4000" required placeholder="วางค่าคีย์ที่นี่"><button type="button" class="btn ghost icon-only" id="s-toggle" aria-label="แสดงค่า" aria-pressed="false" title="แสดง/ซ่อนค่า">${icon("eye")}</button></span><small>${sec ? `ค่าปัจจุบัน <code>${esc(sec.hint || "••••")}</code> จะถูกแทนที่ · ` : ""}ไม่เกิน 4,000 ตัวอักษร · บันทึกแล้วจะไม่แสดงอีก (เห็นแค่คำใบ้ 4 ตัวท้าย)</small></label>
    </div>
    <div class="m-foot"><span class="r-sub">เก็บใน data/secrets.json · ไม่พิมพ์ลง log</span><button type="button" class="btn" data-close-secret>ยกเลิก</button><button type="submit" class="btn primary" id="s-save">${icon("check")} บันทึกคีย์</button></div>
  </form>`;
  openModal(dlg, fixed ? "#s-value" : "#s-name", returnTo);
}
async function saveSecret(form) {
  const nameEl = form.querySelector("#s-name"), valEl = form.querySelector("#s-value");
  const name = nameEl.value.trim().toUpperCase(); nameEl.value = name;
  if (!SECRET_RE.test(name)) { toast("ชื่อคีย์ต้องเป็น A-Z 0-9 _ ขึ้นต้นด้วยตัวอักษร ยาว 2–64 ตัว", "warn"); nameEl.focus(); return; }
  const value = valEl.value;
  if (!value.trim()) { toast("ใส่ค่าคีย์ก่อนบันทึก", "warn", 3000); valEl.focus(); return; }
  const btn = form.querySelector("#s-save"); btn.classList.add("loading");
  try {
    await api(`/api/secrets/${encodeURIComponent(name)}`, { method: "PUT", body: { value } });
    valEl.value = ""; // ไม่ทิ้งค่าไว้ใน DOM
    $("#secret").close();
    toast(`บันทึกคีย์ ${name} แล้ว`, "ok");
    await load();
  } catch (e) { toast(e.message, "bad"); }
  finally { btn.classList.remove("loading"); }
}

// ---------------------------------------------------------------------------
// แคตตาล็อก MCP server
// ---------------------------------------------------------------------------
function catalogItem(c) {
  const exists = S.servers.some((s) => s.id === c.id);
  const secrets = (c.secrets || []).map((sec) => { const has = S.secrets.some((x) => x.name === sec.name); return `<span class="chip ${has ? "done" : "queued"}" title="${esc(sec.label || sec.name)}">${icon(has ? "check" : "key", "sm")} ${esc(sec.name)} · ${has ? "มีแล้ว" : "ยังไม่มี"}</span>`; }).join(" ");
  const line = c.transport === "http" ? c.url : [c.command, ...(c.args || [])].join(" ");
  return `<li class="cat-item">
    <div class="cat-main">
      <div class="cat-title"><b>${esc(c.name)}</b><span class="chip ${c.transport === "http" ? "src" : "queued"}">${esc(c.transport)}</span>${c.requires ? `<span class="chip">${c.requires === "python" ? "Python + uv" : "Node.js"}</span>` : ""}${exists ? `<span class="chip proj" title="มี id นี้อยู่แล้ว — จะตั้ง id ใหม่ให้">มีอยู่แล้ว</span>` : ""}</div>
      <p class="muted">${esc(c.description || "")}</p>
      <code class="cat-line" title="${esc(line)}">${esc(line)}</code>
      ${secrets ? `<div class="cat-secrets"><span class="r-sub">คีย์ที่ต้องมี:</span> ${secrets}</div>` : ""}
      ${c.note ? `<div class="r-sub">${esc(c.note)}</div>` : ""}
      ${c.homepage ? `<a class="r-sub ext" href="${esc(c.homepage)}" target="_blank" rel="noopener">${icon("external", "sm")} ${esc(hostOf(c.homepage))}</a>` : ""}
    </div>
    <div class="cat-act"><button type="button" class="btn primary small" data-pick="${esc(c.id)}" aria-label="เลือก ${esc(c.name)}">เลือก</button></div>
  </li>`;
}
function openCatalog(returnTo) {
  const dlg = $("#catalog");
  dlg.innerHTML = `<div class="modal">
    <div class="m-head"><h2 id="catalogTitle">เพิ่มจากแคตตาล็อก</h2><span class="m-sub">ค่าเริ่มต้นให้กรอกน้อยลง — ปุ่ม “ทดสอบ” คือตัวตัดสินว่าใช้ได้จริง</span><button type="button" class="btn ghost icon-only close" data-close-catalog aria-label="ปิด (Esc)">${icon("x")}</button></div>
    <div class="m-body">${S.catalog.length ? `<ul class="cat-list">${S.catalog.map(catalogItem).join("")}</ul>` : `<div class="empty">${icon("plug")}<span>ไม่มีรายการในแคตตาล็อก</span></div>`}</div>
    <div class="m-foot"><span class="r-sub">ไม่มีที่ต้องการ? กด “เพิ่มเอง” แล้วกรอกคำสั่งหรือ URL จาก README ของ MCP server นั้น</span><button type="button" class="btn" data-close-catalog>ปิด</button></div>
  </div>`;
  openModal(dlg, "#catalog [data-pick]", returnTo);
}
function uniqueId(base) { let id = base, n = 2; while (S.servers.some((s) => s.id === id)) id = `${base.slice(0, 29)}-${n++}`; return id; }
function pickCatalog(cid) {
  const c = S.catalog.find((x) => x.id === cid); if (!c) return;
  const returnTo = $("#catalog")._returnFocus;
  $("#catalog").close();
  const server = { id: uniqueId(c.id), name: c.name, transport: c.transport, command: c.command || "", args: [...(c.args || [])], cwd: "", env: { ...(c.env || {}) }, url: c.url || "", headers: { ...(c.headers || {}) }, roles: [...(c.roles || [])].filter((r) => S.roles.some((x) => x.id === r)), tools: null, maxCallsPerTask: 10, timeoutMs: 60000, enabled: true, note: "" };
  openEditor({ mode: "new", server, catalog: c, returnTo, idTouched: true });
}

// ---------------------------------------------------------------------------
// ฟอร์มเพิ่ม/แก้ระบบภายนอก (dialog ใหญ่): ทดสอบก่อนบันทึกได้, dirty-check ก่อนปิด
// ---------------------------------------------------------------------------
const slug = (name) => String(name || "").toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9_-]/g, "").replace(/-{2,}/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 32);
const kvText = (obj, sep) => Object.entries(obj || {}).map(([k, v]) => `${k}${sep}${v}`).join("\n");
function fieldHtml(id, label, control, help = "") { return `<div class="f"><label for="${id}"><span class="lbl">${label}</span></label>${control}${help ? `<small>${help}</small>` : ""}</div>`; }
function openEditor({ mode, server, catalog = null, returnTo, idTouched = false }) {
  const s = server || { id: "", name: "", transport: "stdio", command: "", args: [], cwd: "", env: {}, url: "", headers: {}, roles: [], tools: null, maxCallsPerTask: 10, timeoutMs: 60000, enabled: true, note: "" };
  const edit = mode === "edit";
  S.editor = { mode, id: s.id, catalog, orig: "", idTouched: edit || idTouched };
  const dlg = $("#editor");
  dlg.innerHTML = `<form class="modal" id="serverForm" novalidate autocomplete="off">
    <div class="m-head"><h2 id="editorTitle">${edit ? `แก้ไข “${esc(s.name)}”` : catalog ? `เพิ่ม ${esc(catalog.name)}` : "เพิ่มระบบภายนอก"}</h2><span class="m-sub">${edit ? "บันทึกแล้วมีผลกับงานถัดไปทันที · การเชื่อมต่อที่ค้างจะถูกต่อใหม่" : "กด “ทดสอบการเชื่อมต่อ” ก่อนบันทึกได้ — ไม่บันทึกจนกว่าจะกดบันทึก"}</span><button type="button" class="btn ghost icon-only close" data-close-editor aria-label="ปิด (Esc)">${icon("x")}</button></div>
    <div class="m-body">
      <div id="f-notes"></div>
      <div class="f-grid">
        ${fieldHtml("f-name", "ชื่อ", `<input id="f-name" type="text" value="${esc(s.name)}" maxlength="80" required placeholder="เช่น GitHub">`)}
        ${fieldHtml("f-id", "id", `<input id="f-id" type="text" value="${esc(s.id)}" maxlength="32" pattern="^[a-z0-9][a-z0-9_\\-]{0,31}$" spellcheck="false"${edit ? " readonly" : ""} placeholder="ตั้งให้อัตโนมัติจากชื่อ">`, edit ? "เปลี่ยนไม่ได้ (เป็นคำนำหน้าชื่อเครื่องมือและใช้ใน allowlist ของโปรเจกต์)" : "a-z 0-9 _ - ไม่เกิน 32 ตัว — เป็นคำนำหน้าชื่อเครื่องมือ <code>id__tool</code> และ allowlist <code>mcp:id</code>")}
      </div>
      <fieldset class="fs"><legend>ประเภท</legend>
        <div class="opts">
          <label class="sw"><input type="radio" name="transport" value="stdio" id="f-transport-stdio"${s.transport !== "http" ? " checked" : ""}> stdio — รันคำสั่งบนเครื่องที่รันเซิร์ฟเวอร์ (npx / uvx / node …)</label>
          <label class="sw"><input type="radio" name="transport" value="http" id="f-transport-http"${s.transport === "http" ? " checked" : ""}> http — ต่อไปยัง URL (Streamable HTTP)</label>
        </div>
      </fieldset>
      <div class="f-group" id="g-stdio">
        <div class="f-grid">
          ${fieldHtml("f-command", "คำสั่ง", `<input id="f-command" type="text" value="${esc(s.command || "")}" spellcheck="false" placeholder="npx">`, "บน Windows เรียก npx/uvx ผ่าน cmd.exe ให้เอง")}
          ${fieldHtml("f-cwd", "โฟลเดอร์ทำงาน (cwd)", `<input id="f-cwd" type="text" value="${esc(s.cwd || "")}" spellcheck="false" placeholder="ไม่บังคับ">`)}
          ${fieldHtml("f-args", "อาร์กิวเมนต์ (บรรทัดละ 1)", `<textarea id="f-args" rows="4" spellcheck="false" placeholder="-y&#10;@playwright/mcp@latest&#10;--headless">${esc((s.args || []).join("\n"))}</textarea>`, "อ้างคีย์ได้ด้วย <code>\${secret:NAME}</code> / <code>\${env:NAME}</code>")}
          ${fieldHtml("f-env", "env (บรรทัดละ KEY=value)", `<textarea id="f-env" rows="4" spellcheck="false" placeholder="BRAVE_API_KEY=\${secret:BRAVE_API_KEY}">${esc(kvText(s.env, "="))}</textarea>`, "โปรเซสไม่สืบทอด .env ของเซิร์ฟเวอร์ — ใส่เฉพาะที่ต้องใช้ · ค่าที่เห็นเป็น <code>${MASK}</code> คือคีย์เดิม ส่งกลับเหมือนเดิม = คงค่าเดิม")}
        </div>
      </div>
      <div class="f-group" id="g-http">
        <div class="f-grid">
          ${fieldHtml("f-url", "URL", `<input id="f-url" type="url" value="${esc(s.url || "")}" spellcheck="false" placeholder="https://api.githubcopilot.com/mcp/">`, "ต้องเป็น http(s):// และไม่มี user:pass ใน URL")}
          ${fieldHtml("f-headers", "headers (บรรทัดละ Name: value)", `<textarea id="f-headers" rows="4" spellcheck="false" placeholder="Authorization: Bearer \${secret:GITHUB_TOKEN}">${esc(kvText(s.headers, ": "))}</textarea>`, "อ้างคีย์ได้ด้วย <code>\${secret:NAME}</code> · ค่าที่เห็นเป็น <code>${MASK}</code> คือคีย์เดิม")}
        </div>
        <div class="s-note warn" id="f-httpwarn" hidden>${icon("alert")}<span>URL เป็น http:// ไปยังเครื่องอื่น — คีย์ใน headers จะเดินทางโดยไม่เข้ารหัส ใช้ https:// ถ้าทำได้</span></div>
      </div>
      <fieldset class="fs" id="f-roles"><legend>ตำแหน่งที่ใช้ได้</legend>
        <div class="opts">${S.roles.map((r) => `<label class="sw role-opt"><input type="checkbox" name="roles" value="${esc(r.id)}"${(s.roles || []).includes(r.id) ? " checked" : ""}> <i class="dot" style="background:${esc(r.color)}"></i>${esc(r.label)}</label>`).join("")}</div>
        <small class="muted">ไม่เลือกเลย = ไม่มีใครใช้ · กัปตัน (วางแผน/รวมผล) และ QA ไม่ได้รับเครื่องมือภายนอก</small>
      </fieldset>
      <div class="f-grid">
        ${fieldHtml("f-tools", "เครื่องมือที่อนุญาต (บรรทัดละ 1 · ว่าง = ทั้งหมด)", `<textarea id="f-tools" rows="4" spellcheck="false" placeholder="ว่าง = ทุกเครื่องมือที่ server ประกาศ">${esc((s.tools || []).join("\n"))}</textarea>`, "แนะนำจำกัดเฉพาะตัวอ่าน (search_* get_* list_*) ถ้าไม่ต้องการให้ AI เขียนระบบจริง — กดทดสอบเพื่อเลือกจากรายการจริง")}
        <div class="f" id="f-toolpick-wrap" hidden><span class="lbl">เลือกจากรายการจริง</span><div id="f-toolpick"></div></div>
      </div>
      <div class="f-grid three">
        ${fieldHtml("f-maxcalls", "จำกัดครั้งต่องาน", `<input id="f-maxcalls" type="number" min="1" max="100" step="1" value="${Number(s.maxCallsPerTask) || 10}">`, "1–100 · เกินแล้วโมเดลได้รับแจ้งว่าหมดโควตา")}
        ${fieldHtml("f-timeout", "timeout ต่อครั้ง (วินาที)", `<input id="f-timeout" type="number" min="1" max="600" step="1" value="${Math.round((Number(s.timeoutMs) || 60000) / 1000)}">`, "1–600 · การเชื่อมต่อครั้งแรกรออย่างน้อย 90 วิ")}
        <div class="f"><span class="lbl">สถานะ</span><label class="sw sw-box"><input type="checkbox" id="f-enabled"${s.enabled !== false ? " checked" : ""}> เปิดใช้ (ทีมได้รับเครื่องมือในงานถัดไป)</label></div>
      </div>
      ${fieldHtml("f-note", "หมายเหตุ", `<input id="f-note" type="text" value="${esc(s.note || "")}" maxlength="300" placeholder="เช่น ใช้ token อ่านอย่างเดียว">`)}
      <div id="f-result" hidden></div>
    </div>
    <div class="m-foot"><span class="r-sub" id="f-status"></span><button type="button" class="btn" id="f-test">${icon("play")} ทดสอบการเชื่อมต่อ</button><button type="button" class="btn" id="f-cancel" data-close-editor>ยกเลิก</button><button type="submit" class="btn primary" id="f-save">${icon("check")} บันทึก</button></div>
  </form>`;
  syncTransport();
  renderEditorNotes();
  S.editor.orig = JSON.stringify(formToServer());
  openModal(dlg, "#f-name", returnTo);
}
/** สลับกลุ่มฟิลด์ตามประเภท + ล็อก stdio เมื่อเปิดจากนอกเครื่อง */
function syncTransport() {
  const stdio = !$("#f-transport-http").checked;
  $("#g-stdio").hidden = !stdio; $("#g-http").hidden = stdio;
  const locked = stdio && !canStdio();
  $("#f-save").disabled = locked; $("#f-test").disabled = locked;
  $("#f-status").textContent = locked ? "stdio = รันคำสั่งบนเซิร์ฟเวอร์ — ทำได้จากเครื่องที่รันเซิร์ฟเวอร์เท่านั้น (หรือตั้ง INTEGRATIONS_REMOTE_STDIO=1)" : "";
  syncHttpWarn();
}
function syncHttpWarn() { const u = $("#f-url")?.value.trim() || ""; const w = $("#f-httpwarn"); if (w) w.hidden = !( /^http:\/\//i.test(u) && !isLocalUrl(u)); }
/** คีย์ที่แคตตาล็อกบอกว่าต้องมี (+ ปุ่มเพิ่มทันที) และหมายเหตุของแคตตาล็อก */
function renderEditorNotes() {
  const box = $("#f-notes"); if (!box) return;
  const c = S.editor?.catalog; const parts = [];
  if (c?.secrets?.length) {
    parts.push(`<div class="s-note info"><span class="i-wrap">${icon("key")}</span><div class="s-note-body"><b>คีย์ที่ระบบนี้ต้องใช้</b><ul class="need-list">${c.secrets.map((sec) => {
      const has = S.secrets.some((x) => x.name === sec.name);
      return `<li data-need="${esc(sec.name)}" tabindex="-1"><code>${esc(sec.name)}</code> <span class="chip ${has ? "done" : "queued"}">${has ? "มีแล้ว" : "ยังไม่มี"}</span> <span class="muted">${esc(sec.label || "")}${sec.help ? ` — ${esc(sec.help)}` : ""}</span>${sec.url ? ` <a class="ext" href="${esc(sec.url)}" target="_blank" rel="noopener">${icon("external", "sm")} ขอคีย์</a>` : ""}${has ? "" : ` <button type="button" class="btn small" data-addsecret="${esc(sec.name)}">${icon("plus", "sm")} เพิ่มคีย์</button>`}</li>`;
    }).join("")}</ul></div></div>`);
  }
  if (c?.note) parts.push(`<div class="s-note">${icon("info")}<span>${esc(c.note)}</span></div>`);
  box.innerHTML = parts.join(""); box.hidden = !parts.length;
}
function parseKv(text, sep) {
  const map = {}, bad = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    const i = line.indexOf(sep);
    if (i <= 0) { bad.push(line); continue; }
    map[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { map, bad };
}
const parseLines = (text) => String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const parseTools = (text) => { const t = parseLines(text); return t.length ? t : null; };
function formToServer() {
  const f = $("#serverForm"); if (!f) return null;
  const transport = $("#f-transport-http").checked ? "http" : "stdio";
  return {
    id: $("#f-id").value.trim(), name: $("#f-name").value.trim(), transport,
    command: $("#f-command").value.trim(), args: parseLines($("#f-args").value), cwd: $("#f-cwd").value.trim(), env: parseKv($("#f-env").value, "=").map,
    url: $("#f-url").value.trim(), headers: parseKv($("#f-headers").value, ":").map,
    roles: $$('#f-roles input[name="roles"]:checked').map((c) => c.value), tools: parseTools($("#f-tools").value),
    maxCallsPerTask: Number($("#f-maxcalls").value) || 0, timeoutMs: Math.round((Number($("#f-timeout").value) || 0) * 1000),
    enabled: $("#f-enabled").checked, note: $("#f-note").value.trim(),
  };
}
/** ตรวจค่าฝั่งหน้าเว็บก่อนส่ง (เซิร์ฟเวอร์ตรวจอีกชั้น) → { msg, focus } หรือ null */
function validateForm({ forTest = false } = {}) {
  const v = formToServer();
  if (!forTest && !v.name) return { msg: "ใส่ชื่อระบบก่อน", focus: "#f-name" };
  if (!forTest && v.id && !ID_RE.test(v.id)) return { msg: "id ต้องเป็น a-z 0-9 _ - ขึ้นต้นด้วยตัวอักษรหรือตัวเลข ไม่เกิน 32 ตัว", focus: "#f-id" };
  if (v.transport === "stdio") {
    if (!v.command) return { msg: "ใส่คำสั่งที่ใช้รัน MCP server (เช่น npx)", focus: "#f-command" };
    const env = parseKv($("#f-env").value, "="); if (env.bad.length) return { msg: `env ต้องเป็น KEY=value บรรทัดละ 1 — ผิดรูปแบบ: ${trunc(env.bad[0], 40)}`, focus: "#f-env" };
  } else {
    if (!/^https?:\/\//i.test(v.url)) return { msg: "URL ต้องขึ้นต้นด้วย http:// หรือ https://", focus: "#f-url" };
    try { const u = new URL(v.url); if (u.username || u.password) return { msg: "URL ต้องไม่มี user:pass — ใส่คีย์ใน headers แทน", focus: "#f-url" }; } catch { return { msg: "URL ไม่ถูกต้อง", focus: "#f-url" }; }
    const h = parseKv($("#f-headers").value, ":"); if (h.bad.length) return { msg: `headers ต้องเป็น Name: value บรรทัดละ 1 — ผิดรูปแบบ: ${trunc(h.bad[0], 40)}`, focus: "#f-headers" };
  }
  if (!forTest && (v.maxCallsPerTask < 1 || v.maxCallsPerTask > 100)) return { msg: "จำกัดครั้งต่องานต้องอยู่ระหว่าง 1–100", focus: "#f-maxcalls" };
  if (v.timeoutMs < 1000 || v.timeoutMs > 600_000) return { msg: "timeout ต้องอยู่ระหว่าง 1–600 วินาที", focus: "#f-timeout" };
  return null;
}
function formResult(r) {
  const box = $("#f-result"); box.hidden = false;
  if (!r.ok) { box.innerHTML = `<div class="s-note bad">${icon("circle-x")}<span><b>ทดสอบไม่ผ่าน</b> — ${esc(r.error || "ไม่ทราบสาเหตุ")}${r.ms ? ` <span class="muted">(${fmtMs(r.ms)})</span>` : ""}</span></div>`; return; }
  const tools = r.tools || [];
  box.innerHTML = `<div class="x-box f-ok">
    <div class="x-head"><span class="chip done">${icon("check", "sm")} เชื่อมต่อได้</span><b>${esc(r.server?.name || "MCP server")}</b><span class="muted">v${esc(r.server?.version || "?")} · protocol ${esc(r.protocolVersion || "—")} · ${tools.length} เครื่องมือ · ${fmtMs(r.ms)}</span></div>
    ${tools.length ? `<ul class="tool-list">${tools.map((t) => `<li><code>${esc(t.name)}</code><span class="muted">${esc(t.description || "")}</span></li>`).join("")}</ul>` : `<p class="muted">server นี้ไม่ประกาศเครื่องมือ</p>`}
  </div>`;
}
/** รายการ checkbox เครื่องมือจริง (หลังทดสอบผ่าน) ↔ textarea เครื่องมือที่อนุญาต */
function buildToolPick(tools) {
  const wrap = $("#f-toolpick-wrap"), box = $("#f-toolpick");
  if (!tools.length) { wrap.hidden = true; box.innerHTML = ""; return; }
  const allowed = parseTools($("#f-tools").value);
  box.innerHTML = `<div class="tp-head"><label class="sw"><input type="checkbox" id="f-toolpick-all"${allowed === null ? " checked" : ""}> ทั้งหมด</label><span class="r-sub">ติ๊ก = อนุญาต · ติ๊กครบหรือไม่ติ๊กเลย = ว่าง = ทุกเครื่องมือ</span></div>
    <div class="tp-list">${tools.map((t) => `<label class="sw" title="${esc(t.description || "")}"><input type="checkbox" name="toolpick" value="${esc(t.name)}"${allowed === null || allowed.includes(t.name) ? " checked" : ""}> <code>${esc(t.name)}</code></label>`).join("")}</div>`;
  wrap.hidden = false;
  syncTextToToolPick();
}
function syncToolPickToText() {
  const boxes = $$('#f-toolpick input[name="toolpick"]'); if (!boxes.length) return;
  const on = boxes.filter((b) => b.checked);
  $("#f-tools").value = on.length === boxes.length || on.length === 0 ? "" : on.map((b) => b.value).join("\n");
  $("#f-toolpick-all").checked = on.length === boxes.length;
  $("#f-toolpick-all").indeterminate = on.length > 0 && on.length < boxes.length;
}
function syncTextToToolPick() {
  const boxes = $$('#f-toolpick input[name="toolpick"]'); if (!boxes.length) return;
  const allowed = parseTools($("#f-tools").value);
  boxes.forEach((b) => { b.checked = allowed === null || allowed.includes(b.value); });
  const on = boxes.filter((b) => b.checked).length;
  $("#f-toolpick-all").checked = on === boxes.length; $("#f-toolpick-all").indeterminate = on > 0 && on < boxes.length;
}
async function testEditor() {
  const err = validateForm({ forTest: true }); if (err) { toast(err.msg, "warn"); $(err.focus)?.focus(); return; }
  const btn = $("#f-test"); btn.classList.add("loading"); btn.setAttribute("aria-busy", "true"); btn.innerHTML = `${icon("refresh")} กำลังทดสอบ…`;
  const box = $("#f-result"); box.hidden = false; box.innerHTML = `<p class="muted" role="status">กำลังเชื่อมต่อ… (รอบแรกของ npx อาจใช้เวลาถึง 1–2 นาทีเพราะต้องดาวน์โหลดแพ็กเกจ)</p>`;
  try {
    const v = formToServer();
    const r = await api("/api/integrations/test", { method: "POST", body: { ...v, name: v.name || v.id || "ทดสอบ" } }); // ทดสอบได้ก่อนตั้งชื่อ
    formResult(r);
    if (r.ok) buildToolPick(r.tools || []);
    toast(r.ok ? `เชื่อมต่อได้ — ${(r.tools || []).length} เครื่องมือ` : `ทดสอบไม่ผ่าน: ${r.error || "ไม่ทราบสาเหตุ"}`, r.ok ? "ok" : "bad");
  } catch (e) { formResult({ ok: false, error: e.message }); toast(e.message, "bad"); }
  finally { btn.classList.remove("loading"); btn.removeAttribute("aria-busy"); btn.innerHTML = `${icon("play")} ทดสอบการเชื่อมต่อ`; box.querySelector(".x-head, .s-note")?.scrollIntoView({ block: "nearest" }); }
}
async function saveEditor() {
  const err = validateForm(); if (err) { toast(err.msg, "warn"); $(err.focus)?.focus(); return false; }
  const body = formToServer();
  const btn = $("#f-save"); btn.classList.add("loading");
  try {
    const edit = S.editor.mode === "edit";
    const r = edit ? await api(serverPath(S.editor.id), { method: "PUT", body }) : await api("/api/integrations", { method: "POST", body });
    const name = r.server?.name || body.name;
    S.editor.orig = JSON.stringify(formToServer()); // ไม่ถามซ้ำตอนปิด
    $("#editor").close(); // event close ล้าง S.editor
    toast(edit ? `บันทึก “${name}” แล้ว — มีผลกับงานถัดไป` : `เพิ่ม “${name}” แล้ว${body.enabled && body.roles.length ? " — ทีมได้รับเครื่องมือในงานถัดไป" : body.roles.length ? "" : " — ยังไม่มีตำแหน่งที่ใช้ได้"}`, "ok");
    await load();
    return true;
  } catch (e) { toast(e.message, "bad"); return false; }
  finally { btn.classList.remove("loading"); }
}
async function closeEditor() {
  const dlg = $("#editor"); if (!dlg.open) return;
  const dirty = S.editor && JSON.stringify(formToServer()) !== S.editor.orig;
  if (dirty) {
    const r = await confirmDialog({ title: "มีการแก้ไขที่ยังไม่บันทึก", body: `<p>ปิดตอนนี้ ค่าที่กรอกในฟอร์มจะหายไป</p>`,
      buttons: [{ id: "discard", label: "ทิ้งการแก้ไข", kind: "danger" }, { id: "back", label: "กลับไปแก้ต่อ", kind: "" }, { id: "save", label: "บันทึก", kind: "primary" }], focus: "save" });
    if (r === "back" || r === "cancel") return;
    if (r === "save") { await saveEditor(); return; }
  }
  dlg.close();
}

// ---------------------------------------------------------------------------
// Toast / dialogs (รูปแบบเดียวกับ app.js)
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
for (const id of ["catalog", "editor", "secret", "confirm"]) {
  const dlg = $(`#${id}`);
  dlg.addEventListener("close", () => { // คืนโฟกัสให้ผู้เปิด — รวมกรณีกล่องซ้อน (กล่องคีย์เปิดจากในฟอร์ม → คืนให้ปุ่มในฟอร์ม)
    const rf = dlg._returnFocus; dlg._returnFocus = null; if (id === "editor") S.editor = null;
    const top = $$("dialog[open]").pop();
    if (rf && rf.isConnected && (!top || top.contains(rf))) rf.focus();
  });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) requestClose(id); }); // คลิกฉากหลัง
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); requestClose(id); }); // Esc
}
function requestClose(id) {
  if (id === "editor") return closeEditor();
  if (id === "confirm") return resolveConfirm("cancel");
  const d = $(`#${id}`); if (d.open) d.close();
}
let confirmResolver = null;
function resolveConfirm(v) { const r = confirmResolver; confirmResolver = null; const dlg = $("#confirm"); if (dlg.open) dlg.close(); if (r) r(v); }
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
// เหตุการณ์ (event delegation ทั้งหน้า)
// ---------------------------------------------------------------------------
document.addEventListener("click", async (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("#logoutBtn")) { fetch("/logout", { method: "POST", headers: { accept: "application/json" } }).finally(() => { location.href = "/login"; }); return; }
  if (el.closest("#rulesPresetBtn")) { const b = el.closest("#rulesPresetBtn"); b.disabled = true; try { const d = await api("/api/approval-rules/recommended", { method: "POST" }); S.rules = d.rules || {}; renderRules(); toast(d.applied?.length ? `ตั้ง “ต้องขออนุญาต” ให้ ${d.applied.length} ระบบ: ${d.applied.join(", ")}` : "ไม่มีระบบที่เสี่ยงในรายการตอนนี้", d.applied?.length ? "ok" : "warn"); } catch (e2) { toast(e2.message, "bad"); } b.disabled = false; return; }
  if (el.closest("#reloadBtn, [data-reload]")) { const b = el.closest("#reloadBtn"); b?.classList.add("loading"); await load(); b?.classList.remove("loading"); return; }
  if (el.closest("#addCatalogBtn, [data-open-catalog]")) return openCatalog(el.closest("button"));
  if (el.closest("#addManualBtn, [data-open-manual]")) return openEditor({ mode: "new", returnTo: el.closest("button") });
  if (el.closest("#addSecretBtn, [data-open-secret]")) return openSecretDialog({ returnTo: el.closest("button") });
  if (el.closest("[data-close-catalog]")) return requestClose("catalog");
  if (el.closest("[data-close-editor]")) return requestClose("editor");
  if (el.closest("[data-close-secret]")) return requestClose("secret");
  const pick = el.closest("[data-pick]"); if (pick) return pickCatalog(pick.dataset.pick);
  const setkey = el.closest("[data-setkey]"); if (setkey && !setkey.disabled) return openSecretDialog({ name: setkey.dataset.setkey, fixed: true, returnTo: setkey });
  const addsec = el.closest("[data-addsecret]"); if (addsec) return openSecretDialog({ name: addsec.dataset.addsecret, fixed: true, returnTo: addsec });
  const ch = el.closest("[data-chsecret]"); if (ch) return openSecretDialog({ name: ch.dataset.chsecret, fixed: true, returnTo: ch });
  const ds = el.closest("[data-delsecret]"); if (ds && !ds.disabled) return deleteSecret(ds.dataset.delsecret);
  const tg = el.closest("[data-toggle]"); if (tg && !tg.disabled) return toggleServer(tg.dataset.toggle, tg);
  const ts = el.closest("[data-test]"); if (ts) return testServer(ts.dataset.test, ts);
  const cl = el.closest("[data-calls]"); if (cl) return showCalls(cl.dataset.calls, cl);
  const ed = el.closest("[data-edit]"); if (ed && !ed.disabled) { const s = S.servers.find((x) => x.id === ed.dataset.edit); if (s) openEditor({ mode: "edit", server: s, returnTo: ed }); return; }
  const dl = el.closest("[data-del]"); if (dl) return deleteServer(dl.dataset.del);
  const co = el.closest("[data-collapse]"); if (co) return setExpanded(co.dataset.collapse, null, null);
  if (el.closest("#s-toggle")) { const b = el.closest("#s-toggle"), inp = $("#s-value"), show = inp.type === "password"; inp.type = show ? "text" : "password"; b.setAttribute("aria-pressed", String(show)); b.setAttribute("aria-label", show ? "ซ่อนค่า" : "แสดงค่า"); b.innerHTML = icon(show ? "eye-off" : "eye"); inp.focus(); return; }
  if (el.closest("#f-test")) return testEditor();
});
document.addEventListener("submit", (e) => {
  const f = e.target;
  if (f.id === "serverForm") { e.preventDefault(); saveEditor(); }
  else if (f.id === "secretForm") { e.preventDefault(); saveSecret(f); }
  else if (f.classList.contains("call-form")) { e.preventDefault(); manualCall(f); }
});
document.addEventListener("input", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.id === "f-name" && S.editor && !S.editor.idTouched) $("#f-id").value = slug(el.value); // id ตามชื่อจนกว่าผู้ใช้จะพิมพ์ id เอง
  else if (el.id === "f-id") { if (S.editor) S.editor.idTouched = true; el.value = el.value.toLowerCase(); }
  else if (el.id === "f-url") syncHttpWarn();
  else if (el.id === "f-tools") syncTextToToolPick();
  else if (el.id === "s-name") { const p = el.selectionStart; el.value = el.value.toUpperCase().replace(/[\s-]+/g, "_").replace(/[^A-Z0-9_]/g, ""); try { el.setSelectionRange(p, p); } catch { /* readonly */ } } // "my api-key" → MY_API_KEY
});
document.addEventListener("change", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.dataset?.rule) { void setRule(el.dataset.rule, el.value, el); return; }
  if (el.name === "transport") syncTransport();
  else if (el.id === "f-toolpick-all") { $$('#f-toolpick input[name="toolpick"]').forEach((b) => { b.checked = el.checked; }); syncToolPickToText(); }
  else if (el.name === "toolpick") syncToolPickToText();
});

// ---------------------------------------------------------------------------
// 2b) กฎอนุมัติเครื่องมือ (server/approvals.js) — ask = หยุดขออนุญาตก่อนใช้ · allow = ไม่ถาม · ไม่มีกฎ = ตามสิทธิ์ตำแหน่ง
// ---------------------------------------------------------------------------
const RULE_OPTIONS = [["default", "ปกติ (ไม่ถาม)"], ["ask", "ต้องขออนุญาต"], ["allow", "อนุญาตเสมอ"]];
async function loadRules() {
  try {
    const d = await api("/api/approval-rules");
    S.rules = d.rules || {}; S.ruleTools = d.tools || [];
    renderRules();
  } catch (e) { $("#rulesBody").innerHTML = `<div class="empty">${icon("circle-x")}<span>โหลดกฎไม่สำเร็จ: ${esc(e.message)}</span></div>`; }
}
function renderRules() {
  const known = new Set(S.ruleTools.map((t) => t.key));
  const rows = [...S.ruleTools, ...Object.keys(S.rules).filter((k) => !known.has(k)).map((k) => ({ key: k, label: k, group: "อื่น ๆ" }))];
  if (!rows.length) { $("#rulesBody").innerHTML = `<div class="empty">${icon("info")}<span>ยังไม่มีเครื่องมือให้ตั้งกฎ — เพิ่มระบบภายนอกก่อน</span></div>`; return; }
  $("#rulesBody").innerHTML = `<table class="ttable rules"><thead><tr><th scope="col">เครื่องมือ</th><th scope="col">ชื่อในระบบ</th><th scope="col">กฎ</th></tr></thead><tbody>
    ${rows.map((t) => { const cur = S.rules[t.key] || "default"; return `<tr>
      <td>${esc(t.label)}${t.risky ? ` <span class="chip warn" title="เปิดเว็บ เขียนไฟล์ ส่งข้อความ หรือแก้ข้อมูลภายนอก — แนะนำให้ขออนุญาต">เสี่ยง</span>` : ""}</td>
      <td><code>${esc(t.key)}</code></td>
      <td><select data-rule="${esc(t.key)}" aria-label="กฎของ ${esc(t.label)}">${RULE_OPTIONS.map(([v, l]) => `<option value="${v}"${v === cur ? " selected" : ""}>${l}</option>`).join("")}</select></td>
    </tr>`; }).join("")}</tbody></table>
    <p class="muted r-sub" style="margin:8px 12px">กฎชื่อเครื่องมือรายตัว (เช่น <code>fetch__fetch</code>) มาก่อนกฎทั้งระบบ (<code>mcp:fetch</code>) · ปุ่ม “อนุญาตเสมอ” บนการ์ดในแดชบอร์ดจะสร้างกฎรายตัวให้</p>`;
}
async function setRule(key, effect, el) {
  if (el) el.disabled = true;
  try { const d = await api("/api/approval-rules", { method: "PUT", body: { key, effect } }); S.rules = d.rules || {}; toast(effect === "ask" ? `${key}: ต้องขออนุญาตก่อนใช้` : effect === "allow" ? `${key}: อนุญาตเสมอ` : `${key}: กลับเป็นปกติ`, "ok"); }
  catch (e) { toast(e.message, "bad"); }
  renderRules();
  $(`[data-rule="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------
// 4) ข้อมูล: สำรอง / ส่งออก (server/backup.js, server/export.js) — กู้คืนผ่าน CLI เท่านั้น (ต้องปิดเซิร์ฟเวอร์)
// ---------------------------------------------------------------------------
const fmtBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
async function loadBackups() {
  try {
    const d = await api("/api/backups");
    const list = d.backups || [];
    $("#backupsBody").innerHTML = list.length
      ? `<table class="ttable"><thead><tr><th scope="col">ชุดสำรอง</th><th scope="col">เมื่อ</th><th scope="col">ขนาด</th><th scope="col">โจทย์</th></tr></thead><tbody>${list.slice(0, 8).map((b) => `<tr><td><code>${esc(b.name)}</code>${b.all ? ` <span class="chip src">รวมผลงาน</span>` : ""}${b.name.startsWith("pre-restore") ? ` <span class="chip warn">ก่อนกู้คืน</span>` : ""}</td><td>${esc(new Date(b.createdAt).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }))}</td><td>${fmtBytes(b.bytes)} · ${b.files} ไฟล์</td><td>${b.counts ? b.counts.jobs : "—"}</td></tr>`).join("")}</tbody></table><p class="muted r-sub" style="margin:8px 12px">เก็บที่ <code>${esc(d.root)}</code>${d.stateDb ? "" : " · ⚠️ ไม่ได้เปิด state.db (STATE_DB=0) — สำรองได้เฉพาะไฟล์ JSON"}</p>`
      : `<div class="empty small">${icon("database")}<span>ยังไม่มีชุดสำรอง — กด “สำรองตอนนี้” (เก็บที่ <code>${esc(d.root)}</code>)</span></div>`;
  } catch (e) { $("#backupsBody").innerHTML = `<div class="empty small">${icon("circle-x")}<span>โหลดรายการสำรองไม่สำเร็จ: ${esc(e.message)}</span></div>`; }
}
async function backupNow(btn) {
  btn.disabled = true;
  try { const d = await api("/api/backup", { method: "POST", body: {} }); toast(`สำรองแล้ว: ${d.name} (${d.files} ไฟล์${d.counts ? `, ${d.counts.jobs} โจทย์` : ""})`, "ok", 7000); await loadBackups(); }
  catch (e) { toast(e.message, "bad"); }
  btn.disabled = false;
}
document.addEventListener("click", (e) => { const b = e.target instanceof Element ? e.target.closest("#backupBtn") : null; if (b && !b.disabled) backupNow(b); });
$("#auditDays")?.addEventListener("change", (e) => { $("#auditLink").href = `/api/audit.csv?days=${encodeURIComponent(e.target.value)}`; });

// ---------------------------------------------------------------------------
// เริ่มต้น: ปุ่มออกจากระบบตามโหมด auth แล้วโหลดข้อมูล
// ---------------------------------------------------------------------------
api("/api/state").then((d) => { S.auth = d.online?.auth || "none"; $("#logoutBtn").classList.toggle("hidden", S.auth !== "token"); }).catch(() => {});
load();
loadBackups();
window.__settings = { S, load }; // สำหรับดีบักจาก console
