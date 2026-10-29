// interview.js — หน้า /interview: ซักประวัติ (docs/24-interview.md)
// บน = กัปตันถามทีละข้อ (พิมพ์/พูด · ข้ามได้ · LIVE อาจถามต่อ) · กลาง = ร่างรูปแบบการทำงาน ติ๊กเลือกแล้วใช้ · ล่าง = งานสั่งบ่อย (ปุ่มบนแดชบอร์ด)
// ไมค์ใช้ตัวแปลงเสียงในเครื่องของเซิร์ฟเวอร์ (/api/stt) เท่านั้น — ข้อความไปอยู่ในช่องให้ตรวจก่อนส่งเสมอ · คำเฉพาะ (/api/stt/words) = คำใบ้ให้ตัวแปลงสะกดถูก
// helper รูปแบบเดียวกับ knowledge.js / businesses.js (esc / icon / toast / confirmDialog)
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
const icon = (name, cls = "") => `<svg class="i${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const fmtDT = (ts) => (ts ? new Date(ts).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : "");
const DOW_TH = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const ROLE_TH = { marketer: "การตลาด", researcher: "วิจัย", finance: "การเงิน", engineer: "วิศวกร AI", coder: "นักพัฒนา", reviewer: "QA" };

const S = { v: null, busy: false, auth: "none", rec: null, words: null };

async function api(p, { method = "GET", body } = {}) {
  const init = { method, cache: "no-store", headers: { accept: "application/json" } };
  if (body !== undefined || method === "POST") { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body ?? {}); }
  const res = await fetch(p, init);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { location.href = `/login?next=${encodeURIComponent("/interview")}`; throw new Error("เซสชันหมดอายุ — เข้าสู่ระบบใหม่"); }
  if (!res.ok) { const e = new Error(data.error || `คำขอไม่สำเร็จ (HTTP ${res.status})`); e.status = res.status; throw e; }
  return data;
}
/** ข้อความรอบเวลาของงานประจำ (เหมือน describeSchedule ฝั่งเซิร์ฟเวอร์ + cron วันที่ของเดือน) */
function scheduleText(s) {
  if (!s) return "";
  if (s.kind === "daily") return `ทุกวัน ${s.time}`;
  if (s.kind === "weekdays") return `วันธรรมดา (จ–ศ) ${s.time}`;
  if (s.kind === "weekly") return `ทุก ${s.days.map((d) => DOW_TH[d]).join(", ")} ${s.time}`;
  const m = /^(\d+) (\d+) (\d+) \* \*$/.exec(s.expr || "");
  return m ? `ทุกวันที่ ${m[3]} ของเดือน ${m[2].padStart(2, "0")}:${m[1].padStart(2, "0")}` : `cron ${s.expr}`;
}

async function load() {
  try {
    let v = await api("/api/interview");
    if (!v.session) v = await api("/api/interview/start", { method: "POST" });
    S.v = v;
  } catch (e) { $("#ivChat").innerHTML = `<div class="empty small">${icon("circle-x")}<span>โหลดไม่สำเร็จ: ${esc(e.message)}</span></div>`; return; }
  render();
}

// ---------------------------------------------------------------------------
// แสดงผล
// ---------------------------------------------------------------------------
function render() {
  const v = S.v; if (!v) return;
  const s = v.session || { turns: [] };
  const answered = new Set(s.turns.filter((t) => !t.followup).map((t) => t.qid));
  const topicOf = (qid) => v.questions.find((q) => q.id === qid)?.topic;
  $("#ivIntro").textContent = v.live
    ? "ตอบทีละข้อด้วยการพิมพ์หรือพูด — กัปตันอาจถามต่อเมื่อคำตอบกว้างไป แล้วสรุปเป็นรูปแบบการทำงานด้วยโมเดล (มีค่าใช้จ่ายเล็กน้อย) · คุณตรวจทุกข้อก่อนใช้"
    : "ตอบทีละข้อด้วยการพิมพ์หรือพูด — โหมดจำลอง: กัปตันไม่ถามต่อ และสรุปด้วยกฎ (ไม่ใช้โมเดล ไม่มีค่าใช้จ่าย) · คุณตรวจทุกข้อก่อนใช้";
  $("#ivTopics").innerHTML = v.topics.map((t) => {
    const qs = v.questions.filter((q) => q.topic === t.id);
    const done = qs.every((q) => answered.has(q.id));
    const cur = v.current && v.current.topic === t.id;
    return `<li class="${done ? "done" : ""}${cur ? " cur" : ""}">${done ? icon("check", "sm") : ""}${esc(t.title)} <span class="r-sub">${qs.filter((q) => answered.has(q.id)).length}/${qs.length}</span></li>`;
  }).join("");
  const bubbles = s.turns.map((t) => `<div class="iv-msg cap">${t.followup ? `<span class="iv-tag">ถามต่อ</span>` : ""}${esc(t.q)}</div>
    <div class="iv-msg me${t.skipped ? " skipped" : ""}">${t.skipped ? "(ข้าม)" : esc(t.a)}</div>`).join("");
  const cur = v.current;
  $("#ivChat").innerHTML = bubbles + (cur
    ? `<div class="iv-msg cap now">${cur.followup ? `<span class="iv-tag">กัปตันถามต่อ</span>` : `<span class="iv-tag">ข้อ ${answered.size + 1}/${v.progress.total}</span>`}${esc(cur.text)}${cur.hint ? `<small>${esc(cur.hint)}</small>` : ""}</div>`
    : `<div class="iv-msg cap now"><span class="iv-tag">ครบแล้ว</span>ขอบคุณครับ — กดสรุปเป็นรูปแบบการทำงานด้านล่าง แล้วติ๊กเลือกสิ่งที่จะใช้</div>`);
  $("#ivChat").scrollTop = $("#ivChat").scrollHeight;
  $("#ivForm").classList.toggle("hidden", !cur);
  for (const el of ["#sendBtn", "#skipBtn", "#micBtn", "#ivAnswer"]) $(el).disabled = S.busy || !cur;
  const nAns = s.turns.filter((t) => !t.skipped && t.a).length;
  $("#ivSumRow").innerHTML = nAns >= v.minAnswers
    ? `<div class="rt-foot"><span class="r-sub">${cur ? `ตอบแล้ว ${nAns} ข้อ — สรุปตอนนี้ได้ หรือตอบให้ครบก่อนเพื่อผลที่ดีกว่า` : "ตอบครบทุกข้อแล้ว"}</span><span class="spacer"></span><button type="button" class="btn${cur ? "" : " primary"}" id="sumBtn"${S.busy ? " disabled" : ""}>${icon("sparkles", "sm")}<span>${v.profile ? "สรุปใหม่" : "สรุปเป็นรูปแบบการทำงาน"}</span></button></div>`
    : `<p class="r-sub">ตอบอย่างน้อย ${v.minAnswers} ข้อแล้วจะสรุปเป็นรูปแบบการทำงานได้</p>`;
  renderProfile();
  renderQuick();
}

function renderProfile() {
  const p = S.v.profile, card = $("#profileCard");
  card.classList.toggle("hidden", !p);
  if (!p) return;
  $("#profileNote").textContent = `${p.by === "live" ? "สรุปโดยกัปตัน (โมเดล)" : "สรุปด้วยกฎ (จำลอง ไม่ใช้โมเดล)"} · ${fmtDT(p.at)}${S.v.appliedAt ? ` · ใช้ล่าสุด ${fmtDT(S.v.appliedAt)}` : ""} — ติ๊กเฉพาะที่ต้องการ`;
  const group = (key, title, ico, items, row, note = "") => items.length ? `<fieldset class="iv-group"><legend>${icon(ico, "sm")} ${title} <span class="r-sub">${items.length} รายการ${note ? ` · ${note}` : ""}</span></legend>${items.map((x, i) => `<label class="iv-item"><input type="checkbox" data-pick="${key}" value="${i}" checked />${row(x)}</label>`).join("")}</fieldset>` : "";
  $("#profileBody").innerHTML = [
    group("knowledge", "ความรู้บริษัท", "book", p.knowledge, (k) => `<div><b>${esc(k.title)}</b><div class="iv-body">${esc(trunc(k.body, 400))}</div></div>`, "หัวข้อเดิมที่มีเนื้อหาแล้วจะต่อท้าย ไม่เขียนทับ"),
    group("routines", "งานประจำ", "clock", p.routines, (r) => `<div><b>${esc(r.name)}</b> <span class="chip src">${esc(scheduleText(r.schedule))}</span>${r.role ? ` <span class="chip">${esc(ROLE_TH[r.role] || r.role)}</span>` : ""}<div class="iv-body">${esc(trunc(r.goal, 260))}</div>${r.why ? `<div class="r-sub">${esc(r.why)}</div>` : ""}</div>`),
    group("quick", "งานสั่งบ่อย", "send", p.quick, (q) => `<div><b>${esc(q.name)}</b><div class="iv-body">${esc(trunc(q.goal, 260))}</div></div>`, "เป็นปุ่มใต้ช่องสั่งงาน"),
    group("rules", "กฎขออนุมัติ", "alert", p.rules, (r) => `<div><b>${esc(r.key)}</b> → ${r.effect === "ask" ? "ถามก่อนทุกครั้ง" : "อนุญาตได้เลย"}${r.why ? `<div class="r-sub">${esc(r.why)}</div>` : ""}</div>`),
    p.problems.length ? `<div class="iv-group iv-problems"><div class="lbl">${icon("info", "sm")} ปัญหาที่ทีม AI ช่วยได้</div><ul>${p.problems.map((x) => `<li><b>${esc(x.problem)}</b>${x.help ? ` — ${esc(x.help)}` : ""}${x.role ? ` <span class="chip">${esc(ROLE_TH[x.role] || x.role)}</span>` : ""}</li>`).join("")}</ul></div>` : "",
  ].join("") || `<div class="empty small">${icon("info")}<span>ยังสรุปอะไรไม่ได้จากคำตอบนี้ — ลองเล่างานประจำพร้อมเวลา เช่น “9:00 ตอบแชตลูกค้า”</span></div>`;
  $("#applyBtn").disabled = S.busy;
}

function renderQuick() {
  const q = S.v.quick || [];
  $("#quickList").innerHTML = q.length ? q.map((x) => `<li class="rt-item"><span class="biz-ico">${icon("send")}</span><div class="rt-main"><div class="rt-title"><b>${esc(x.name)}</b></div><div class="rt-goal">${esc(trunc(x.goal, 220))}</div></div><div class="rt-actions"><button type="button" class="btn small ghost icon-only danger" data-qdel="${esc(x.id)}" aria-label="ลบ ${esc(x.name)}" title="ลบ">${icon("trash", "sm")}</button></div></li>`).join("")
    : `<li class="empty">${icon("send")}<span>ยังไม่มี — ได้จากการซักประวัติ หรือเพิ่มเองด้านบน</span></li>`;
}

// ---------------------------------------------------------------------------
// การกระทำ
// ---------------------------------------------------------------------------
async function send(skip = false) {
  const cur = S.v?.current; if (!cur || S.busy) return;
  const text = $("#ivAnswer").value.trim();
  if (!skip && !text) { toast("พิมพ์หรือพูดคำตอบก่อน (หรือกดข้าม)", "warn"); $("#ivAnswer").focus(); return; }
  S.busy = true; render();
  try {
    S.v = await api("/api/interview/answer", { method: "POST", body: { qid: cur.qid, text, skip } });
    $("#ivAnswer").value = "";
  } catch (e) { toast(e.message, "bad"); if (e.status === 409) await load(); }
  finally { S.busy = false; render(); $("#ivAnswer").focus(); }
}
async function summarize() {
  if (S.busy) return;
  S.busy = true; render();
  const btn = $("#sumBtn"); if (btn) btn.querySelector("span").textContent = S.v.live ? "กัปตันกำลังสรุป…" : "กำลังสรุป…";
  try {
    S.v = await api("/api/interview/summarize", { method: "POST" });
    toast("สรุปแล้ว — ตรวจแล้วติ๊กเลือกสิ่งที่จะใช้", "ok");
    setTimeout(() => $("#profileCard").scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  } catch (e) { toast(e.message, "bad", 12_000); }
  finally { S.busy = false; render(); }
}
async function applyProfile() {
  if (S.busy) return;
  const sel = { knowledge: [], routines: [], quick: [], rules: [] };
  for (const el of $$("[data-pick]:checked")) sel[el.dataset.pick].push(Number(el.value));
  const total = Object.values(sel).reduce((n, a) => n + a.length, 0);
  if (!total) { toast("ยังไม่ได้ติ๊กอะไร", "warn"); return; }
  sel.enableRoutines = $("#enableRoutines").checked;
  S.busy = true; render();
  try {
    const r = await api("/api/interview/apply", { method: "POST", body: sel });
    S.v = r;
    const x = r.result;
    toast(`ใช้แล้ว: ความรู้ ${x.knowledge} หัวข้อ · งานประจำ ${x.routines}${x.routines && !sel.enableRoutines ? " (ปิดไว้)" : ""} · งานสั่งบ่อย ${x.quick} · กฎ ${x.rules}${x.errors.length ? ` · ข้าม ${x.errors.length}: ${x.errors.slice(0, 2).join("; ")}` : ""}`, x.errors.length ? "warn" : "ok", 12_000);
  } catch (e) { toast(`ใช้ไม่สำเร็จ: ${e.message}`, "bad"); }
  finally { S.busy = false; render(); }
}
async function restart() {
  const ok = await confirmDialog({ title: "เริ่มซักประวัติใหม่?", body: "<p>คำตอบและร่างรูปแบบเดิมจะถูกล้าง — สิ่งที่ใช้ไปแล้ว (ความรู้บริษัท งานประจำ งานสั่งบ่อย กฎ) ยังอยู่</p>", okLabel: "เริ่มใหม่" });
  if (ok !== "ok") return;
  try { S.v = await api("/api/interview/start", { method: "POST", body: { restart: true } }); render(); $("#ivAnswer").focus(); }
  catch (e) { toast(e.message, "bad"); }
}

// ---------- ไมค์ (ตัวแปลงเสียงในเครื่องเท่านั้น) ----------
async function toggleMic() {
  if (S.rec) { S.rec.stop(); return; }
  if (!window.isSecureContext) { toast("เบราว์เซอร์ให้ใช้ไมค์เฉพาะหน้าที่เปิดผ่าน https (ลิงก์ออนไลน์) หรือบนเครื่องนี้ (localhost) — มือถือให้เปิดผ่านลิงก์ https", "warn", 10_000); return; }
  let st;
  try { st = await api("/api/stt"); } catch (e) { toast(e.message, "bad"); return; }
  if (!st.available) { toast(st.reason || "เครื่องนี้ยังไม่มีตัวแปลงเสียงในเครื่อง", "warn", 10_000); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { toast("เปิดไมค์ไม่ได้ — อนุญาตไมค์ในเบราว์เซอร์ก่อน", "bad"); return; }
  void fetch("/api/stt/warm", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  const chunks = [];
  const rec = new MediaRecorder(stream);
  S.rec = rec;
  const btn = $("#micBtn");
  btn.classList.add("recording"); btn.setAttribute("aria-pressed", "true"); btn.querySelector("span").textContent = "หยุด";
  const limit = setTimeout(() => rec.state === "recording" && rec.stop(), 60_000);
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    clearTimeout(limit); stream.getTracks().forEach((t) => t.stop()); S.rec = null;
    btn.classList.remove("recording"); btn.setAttribute("aria-pressed", "false"); btn.querySelector("span").textContent = "กำลังแปลง…"; btn.disabled = true;
    try {
      const buf = new Uint8Array(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer());
      let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const r = await api("/api/stt", { method: "POST", body: { data: btoa(bin) } });
      if (r.text) { const box = $("#ivAnswer"); box.value = box.value.trim() ? `${box.value.trim()} ${r.text}` : r.text; box.focus(); toast(S.words?.length ? "ตรวจข้อความก่อนกดส่ง" : "ตรวจข้อความก่อนกดส่ง — คำเฉพาะผิด? ใส่คำที่ใช้บ่อยไว้ใต้ช่องตอบ", "ok", S.words?.length ? 3000 : 6000); }
      else toast("ไม่ได้ยินคำพูด — ลองใหม่ใกล้ไมค์อีกนิด", "warn");
    } catch (e) { toast(`แปลงเสียงไม่สำเร็จ: ${e.message}`, "bad"); }
    finally { btn.querySelector("span").textContent = "พูด"; btn.disabled = false; }
  };
  rec.start();
}

// ---------- คำเฉพาะของธุรกิจ (คำใบ้ของตัวแปลงเสียง) ----------
function renderWords() {
  const w = S.words || [];
  $("#wordsCount").textContent = w.length ? `· ${w.length} คำ` : "";
  if (document.activeElement !== $("#wordsInput")) $("#wordsInput").value = w.join(", ");
}
async function loadWords() {
  try { S.words = (await api("/api/stt/words")).words; renderWords(); } catch { $("#wordsBox").classList.add("hidden"); }
}
async function saveWords() {
  const btn = $("#wordsSave"); btn.disabled = true;
  try {
    const r = await api("/api/stt/words", { method: "PUT", body: { words: $("#wordsInput").value } });
    S.words = r.words; $("#wordsInput").blur(); renderWords();
    const sent = r.words.filter((w) => r.prompt.includes(w)).length;
    toast(r.words.length ? `บันทึก ${r.words.length} คำแล้ว — ไมค์จะสะกดคำเหล่านี้ถูกขึ้น${sent < r.words.length ? ` (ส่งเป็นคำใบ้ได้ราว ${sent} คำแรก — ใส่คำสำคัญไว้ก่อน)` : ""}` : "ล้างคำเฉพาะแล้ว", "ok", 6000);
  } catch (e) { toast(e.message, "bad"); }
  finally { btn.disabled = false; }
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
function resolveConfirm(v) { const r = confirmResolver; confirmResolver = null; const dlg = $("#confirm"); if (dlg.open) dlg.close(); if (r) r(v); }
{
  const dlg = $("#confirm");
  dlg.addEventListener("close", () => { const rf = dlg._returnFocus; dlg._returnFocus = null; if (rf && rf.isConnected) rf.focus(); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) resolveConfirm("cancel"); const b = e.target.closest?.("[data-confirm]"); if (b) resolveConfirm(b.dataset.confirm); });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); resolveConfirm("cancel"); });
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
document.addEventListener("click", async (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("#logoutBtn")) { fetch("/logout", { method: "POST", headers: { accept: "application/json" } }).finally(() => { location.href = "/login"; }); return; }
  if (el.closest("#skipBtn")) return void send(true);
  if (el.closest("#micBtn")) return void toggleMic();
  if (el.closest("#sumBtn")) return void summarize();
  if (el.closest("#applyBtn")) return void applyProfile();
  if (el.closest("#restartBtn")) return void restart();
  const qd = el.closest("[data-qdel]");
  if (qd) { try { await api(`/api/interview/quick/${encodeURIComponent(qd.dataset.qdel)}`, { method: "DELETE" }); S.v = await api("/api/interview"); render(); } catch (err) { toast(err.message, "bad"); } }
});
document.addEventListener("submit", async (e) => {
  const f = e.target;
  if (f.id === "ivForm") { e.preventDefault(); void send(false); }
  if (f.id === "wordsForm") { e.preventDefault(); void saveWords(); }
  if (f.id === "quickForm") {
    e.preventDefault();
    try { await api("/api/interview/quick", { method: "POST", body: { name: $("#qName").value, goal: $("#qGoal").value } }); f.reset(); S.v = await api("/api/interview"); render(); toast("เพิ่มงานสั่งบ่อยแล้ว", "ok", 2500); }
    catch (err) { toast(err.message, "bad"); }
  }
});
$("#ivAnswer").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(false); } });

// เริ่มต้น
api("/api/state").then((d) => {
  S.auth = d.online?.auth || "none";
  $("#logoutBtn").classList.toggle("hidden", S.auth !== "token");
  if (d.online?.business?.name) $("#bizSub").textContent = `ธุรกิจ: ${d.online.business.name}`;
}).catch(() => {});
load();
loadWords();
window.__interview = { S, load };
