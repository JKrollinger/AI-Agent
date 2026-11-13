// bridge.js — connects the 3D office to the Grock Agent server.
// Listens to the same SSE stream as the dashboard (/api/events) and turns every event into Office3D calls.
// Rule: every walk, pose, bubble and screen below comes from a real server event or the real agent/task status —
// nothing is invented client-side. The full table "event → movement" is in docs/09-office3d.md §2.
// Also keeps a small per-person work history (text stream, tool uses, QA) that feeds the desk monitors and the
// work-screen popup (workscreen.js standalone / app.js when embedded in the dashboard).
// Open with ?demo=1 to skip the server, or ?events=<url> to use another stream. Tests: ?afterhours=1&idle=0.2 turns the after-hours rule on (see §10).
(function () {
  const O = window.Office3D, CFG = window.OFFICE3D_CONFIG || {}, RX = CFG.reactions || {};
  if (!O) return console.error("office3d.js must load before bridge.js");
  const qs = new URLSearchParams(location.search);
  const EMBED = document.documentElement.dataset.embed === "1";

  const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
  const lastAgentOf = (t) => t.assignedTo || [...(t.history || [])].reverse().find((h) => h.agentId)?.agentId || null;
  const TOOL_UI = Object.assign({
    web_search: { icon: "🔎", label: "ค้นเว็บ" }, web_fetch: { icon: "🌐", label: "อ่านหน้าเว็บ" },
    code_execution: { icon: "⚙️", label: "รันโค้ด" }, bash_code_execution: { icon: "⚙️", label: "รันโค้ด" },
    text_editor_code_execution: { icon: "📝", label: "แก้ไฟล์" }, claude_code: { icon: "🛠️", label: "Claude Code" },
    generate_image: { icon: "🎨", label: "สร้างภาพ" }, // client tool: ไฟล์ภาพใน files/ ของโจทย์ (task.progress พก toolFile)
  }, CFG.toolUi || {});
  const toolUi = (n) => (n ? TOOL_UI[n] || { icon: "🔧", label: n } : null);

  // ---------- store: what the monitors and the work-screen popup read ----------
  const KEEP = 6, TEXT_MAX = 8000, TOOLS_MAX = 60;
  const store = {
    mode: "sim", speed: 1, connected: false,
    agents: new Map(), // agentId -> agent view from the server
    tasks: new Map(),  // taskId -> task
    jobs: new Map(),   // jobId -> job
    work: new Map(),   // agentId -> [entry, …] newest first; entry = one attempt of one task by this person
    trace: [],         // last events and what the scene did about them (debug / test evidence) — see Office3DBridge.trace
  };
  const listeners = new Set();
  const dirtyAgents = new Set();
  let flushTimer = 0;
  function touch(agentId) { // throttle UI updates (monitors + popup) to ≤10/s per batch
    if (agentId) dirtyAgents.add(agentId);
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = 0;
      const ids = [...dirtyAgents]; dirtyAgents.clear();
      if (RX.screens !== false) ids.forEach(drawScreen);
      listeners.forEach((fn) => { try { fn(ids); } catch (e) { console.error(e); } });
    }, 100);
  }
  function entries(agentId) { let l = store.work.get(agentId); if (!l) { l = []; store.work.set(agentId, l); } return l; }
  /** the running entry of this task for this person (created on task.started / task.assigned) */
  function entryOf(agentId, taskId, create = false) {
    const l = entries(agentId);
    let e = l.find((x) => x.taskId === taskId && x.status === "running");
    if (!e && create) {
      const t = store.tasks.get(taskId) || {};
      e = { taskId, title: t.title || "", attempts: t.attempts || 1, phase: t.phase || "", progress: t.progress || 0, status: "running",
        text: "", tools: [], files: [...(t.deliverables || [])], review: null, output: "", error: "", startedAt: Date.now(), finishedAt: null, from: null };
      l.unshift(e); if (l.length > KEEP) l.length = KEEP;
    }
    return e || null;
  }
  function closeEntry(agentId, taskId, status, extra = {}) {
    const e = entryOf(agentId, taskId); if (!e) return null;
    Object.assign(e, extra, { status, finishedAt: Date.now() }); touch(agentId); return e;
  }
  function trace(type, actions) { store.trace.push({ ts: Date.now(), type, actions }); if (store.trace.length > 300) store.trace.shift(); }
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString("th-TH", { hour12: false });
  /** the captain's own work (planning / synthesizing a job) is not a task: keep an entry from the real label + phases the server sends */
  function captainLog(a) {
    const l = entries(a.id);
    let e = l.find((x) => x.status === "running");
    if (a.status === "working") {
      if (!e) {
        e = { taskId: "captain:" + Date.now(), title: a.currentTaskTitle || "งานของกัปตัน", attempts: 1, phase: a.phase || "", progress: null, status: "running",
          text: "", tools: [], review: null, output: "", error: "", startedAt: Date.now(), finishedAt: null, from: null, captain: true };
        l.unshift(e); if (l.length > KEEP) l.length = KEEP;
      }
      if (a.currentTaskTitle && e.title !== a.currentTaskTitle) e.title = a.currentTaskTitle;
      if (a.phase && a.phase !== e.phase) { e.phase = a.phase; e.text += `[${fmtTime(Date.now())}] ${a.phase}\n`; }
    } else if (e) { e.status = "done"; e.finishedAt = Date.now(); e.progress = 1; }
    touch(a.id);
  }
  const captainEntry = () => entries("captain").find((x) => x.status === "running") || entries("captain")[0] || null;
  let signText = "";
  function roomSign(a) { const t = `${a.name} · ${a.roleLabel || ""}`.replace(/ · $/, ""); if (t !== signText && O.setManagerLabel) { signText = t; O.setManagerLabel(t); } }

  // ---------- agent view → scene ----------
  function agentPatch(a) {
    const t = a.currentTaskId && store.tasks.get(a.currentTaskId);
    return {
      status: a.status,                                   // idle | working | paused (the only source of "what pose")
      name: a.name, nick: a.nick && a.nick !== a.name ? a.nick : "", role: a.roleLabel, // ชื่อเล่น (ถ้าตั้ง) ขึ้นตัวหนาบนป้ายเหนือหัว
      task: a.currentTaskTitle || (t && t.title) || "",
      phase: a.phase || (t && t.phase) || "",
      progress: t ? t.progress || 0 : a.status === "working" ? 0 : undefined,
      tool: a.activeTool || null,
      attempts: t ? t.attempts || 0 : 0,
      toolCalls: t ? t.toolCalls || 0 : 0,
      stats: a.metrics ? { done: a.metrics.tasksDone, cost: a.metrics.costUsd } : undefined,
    };
  }
  const jobsActive = () => [...store.jobs.values()].some((j) => ["planning", "running", "synthesizing"].includes(j.status));
  const applyActivity = () => O.setActivity(jobsActive());
  // the scene clock follows the dashboard's simulation speed (sim only): walks and talks get shorter when tasks finish faster
  const sceneSpeed = () => (store.mode === "sim" ? Math.max(1, Math.min(4, Math.round(store.speed))) : 1);
  const talkSecs = () => (store.mode === "sim" ? Math.max(0.8, Math.min(3, 3 / Math.max(0.25, store.speed))) : 3);
  const pinSecs = () => (store.mode === "sim" ? Math.max(0.5, Math.min(1.2, 1.2 / Math.max(0.25, store.speed))) : 1.2); // pinning a paper is quick
  const paperOf = (t, from) => ({ id: t.id, title: t.title, attempts: t.attempts || 1, from: from && from !== "captain" ? name(from) : "captain" });
  const pins = new Map(); // taskId -> agentId whose board holds the paper
  function dropPaper(t) { const owner = pins.get(t.id); if (owner) { O.unpin(owner, t.id); pins.delete(t.id); } }
  function applySpeed() { O.setSpeed(sceneSpeed()); }
  function connLabel() { return store.mode === "live" ? "เชื่อมต่อแล้ว · Claude จริง" : "เชื่อมต่อแล้ว · โหมดจำลอง"; }
  const name = (id) => store.agents.get(id)?.name || (id === "captain" ? "กัปตัน" : id);
  const kicked = new Set(); // jobs whose plan was handed out in a kick-off meeting (no desk-to-desk hand-out walk for them)

  // ---------- meeting room + lift (docs/09-office3d.md §10) ----------
  // Real meetings (kick-off / wrap-up / 1:1 rework), where the captain stands, the person who sent a job, couriers, the owner's
  // interview and going home after hours. Same rule as everything else here: each one starts from a real server event or real state.
  const MIN_TASKS = Math.max(1, +CFG.kickoffMinTasks || 3);
  const ACTIVE_JOB = ["planning", "plan_review", "running", "synthesizing"];
  const nowMs = () => Date.now();
  const waitMs = (secs) => (secs * 1000) / sceneSpeed(); // sim speed shortens waits the same way it shortens walks
  const jobTasks = (j) => (j?.taskIds || []).map((id) => store.tasks.get(id)).filter(Boolean);
  const agentOfTask = (t) => lastAgentOf(t) || t.preferredAgentId || [...store.agents.values()].find((a) => a.role === t.role)?.id || null;
  const roleName = (role) => [...store.agents.values()].find((a) => a.role === role)?.roleLabel || role || "";
  const cap1 = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
  /** who sent this job → the visitor's name tag (real fields of the job: watch / routine / source / requestedBy / voice) */
  function sourceLabel(j) {
    if (j.watch) return { name: "ตัวกระตุ้นอัตโนมัติ", role: "เฝ้าดู: " + trunc(j.watch.name || "", 18) };
    if (j.routine) return { name: "งานประจำ", role: trunc(j.routine.name || "", 22) };
    if (j.sourceKind === "trigger" || j.source === "trigger") return { name: "ตัวกระตุ้นอัตโนมัติ", role: "ส่งโจทย์อัตโนมัติ" };
    if (/^telegram/i.test(j.requestedBy || "") || /telegram/i.test(j.source || "")) return { name: "Telegram", role: trunc(j.requestedBy || "ส่งโจทย์ทางแชต", 22) };
    if (j.sourceKind === "token") return { name: cap1(String(j.source || "ระบบภายนอก")), role: trunc(j.requestedBy || "ระบบภายนอก", 22) };
    return { name: "เจ้าของ", role: j.voice ? "สั่งด้วยเสียง" : "ผู้ส่งโจทย์" };
  }

  // --- one real meeting at a time: people are held in the room until everyone has sat down (or a deadline), talk, then leave together ---
  let meet = null; // {kind:'kickoff'|'wrapup'|'rework', jobId, taskId, ids, presenter, talkMs, deadline, allAt, onAll, onEnd}
  function startMeet(kind, ids, opts = {}) {
    const here = new Set(O.agents().map((a) => a.id));
    ids = [...new Set(ids)].filter((id) => here.has(id));
    if (meet) { if (meet.kind === "wrapup" && kind !== "wrapup") endMeet("superseded"); else return false; } // new work beats a celebration; otherwise first come first served
    if (ids.length < 2) return false;
    const m = (meet = { kind, jobId: opts.jobId || null, taskId: opts.taskId || null, ids, presenter: opts.presenter || null,
      talkMs: waitMs(opts.talk ?? 4.5), deadline: nowMs() + waitMs(opts.maxWait ?? 28), allAt: 0, onAll: opts.onAll, onEnd: opts.onEnd });
    ids.forEach((id, i) => setTimeout(() => { if (meet === m && m.ids.includes(id)) O.hold(id, id === m.presenter ? "present" : "meeting", null); }, i * 300)); // leave the desks one after another
    trace("meeting." + kind, [`${ids.join(", ")} → meeting room${m.presenter ? ` (${m.presenter} presents at the TV)` : ""}`]);
    drawTv(); return true;
  }
  function leaveMeet(id) { // real work arrived for someone in a wrap-up: they go
    if (!meet || !meet.ids.includes(id)) return;
    meet.ids = meet.ids.filter((x) => x !== id); O.release(id);
    if (meet.ids.length < 2) endMeet("people left");
  }
  function endMeet(why) {
    const m = meet; if (!m) return; meet = null;
    m.ids.forEach((id) => { if (id !== "captain") O.release(id); });
    captainPlace();
    if (m.onEnd) try { m.onEnd(why); } catch (e) { console.error(e); }
    trace("meeting." + m.kind, [`over (${why}) → everyone back to their desks`]); drawTv();
  }
  function tickMeet() {
    const m = meet; if (!m) return;
    const st = new Map(O.agents().map((a) => [a.id, a.state]));
    const seated = m.ids.every((id) => st.get(id) === (id === m.presenter ? "present" : "meet"));
    if (!m.allAt && (seated || nowMs() > m.deadline)) {
      m.allAt = nowMs();
      if (m.onAll) try { m.onAll(seated); } catch (e) { console.error(e); }
      trace("meeting." + m.kind, [seated ? "everyone is in the room" : "started without the latecomers"]);
    }
    if (m.allAt && nowMs() - m.allAt >= m.talkMs) endMeet("done");
  }

  // --- the captain's place when no meeting holds them: planning → a seat in the meeting room · plan waiting for the owner → standing at the TV ---
  const interview = { active: false, npc: null, progress: null, at: 0 };
  let deliver = null; // captain walking to the sofa to hand the result to the sender: {at, until}
  function captainPlace() {
    if (meet && meet.ids.includes("captain")) return;
    const js = [...store.jobs.values()];
    if (js.some((j) => j.status === "planning")) { if (deliver) { deliver = null; guestMaybeLeave(true); } if (RX.planningMeeting !== false) return void O.hold("captain", "meeting", null); return void O.release("captain"); }
    if (deliver) return;
    if (js.some((j) => j.status === "synthesizing")) return void O.release("captain"); // writing the summary at the desk
    if (RX.planReviewStand !== false && js.some((j) => j.status === "plan_review")) return void O.hold("captain", "present", null);
    if (interview.active) return void O.hold("captain", "meeting", null);
    O.release("captain");
  }

  // --- the sender of a job: comes up in the lift, waits on the sofa, leaves with the result (one visitor for all the jobs in flight) ---
  let guest = null; // {id (errand), jobs:Set}
  function guestFor(job) {
    if (RX.jobGuest === false || !O.npcCall || !job) return;
    if (guest) { if (guest.jobs.has(job.id)) return; guest.jobs.add(job.id); O.npcSay("มีโจทย์เพิ่ม: " + trunc(job.goal, 20), 3); O.npcSet({ role: `รอ ${guest.jobs.size} โจทย์` }); return; }
    const L = sourceLabel(job), id = O.npcCall({ kind: "guest", name: L.name, role: L.role, say: "📋 " + trunc(job.goal, 26) });
    if (id) { guest = { id, jobs: new Set([job.id]) }; trace("guest", [`${L.name} (${L.role}) comes up in the lift with the job → reception → sofa`]); }
  }
  function guestMaybeLeave(carry, say) {
    if (!guest) return;
    if (guest.jobs.size) { O.npcSet({ role: `รออีก ${guest.jobs.size} โจทย์` }); return; }
    O.npcDismiss(guest.id, { say: say ?? (carry ? "ได้รับผลงานแล้ว 👍" : ""), carry: !!carry });
    trace("guest", [carry ? "leaves by the lift with the result" : "leaves by the lift"]); guest = null;
  }
  function handOver(job) { // job done: the captain walks over to the sender on the sofa and hands the result over
    if (!guest || !guest.jobs.has(job.id)) return;
    guest.jobs.delete(job.id);
    const st = O.npcState();
    if (!st || st.id !== guest.id) return void guestMaybeLeave(true);
    deliver = { at: 0, until: nowMs() + waitMs(40) }; O.hold("captain", "lounge", null);
    trace("guest", ["captain walks to the sofa to hand the result over"]);
  }
  function tickDeliver() {
    if (!deliver) return;
    const cap = O.agents().find((a) => a.id === "captain");
    if (!deliver.at && ((cap && cap.state === "lounge") || nowMs() > deliver.until)) { deliver.at = nowMs(); O.say("captain", "ส่งมอบผลงาน ✓", 3); O.npcSay("ขอบคุณครับ 🙏", 3); }
    if (deliver.at && nowMs() - deliver.at > waitMs(3)) { deliver = null; captainPlace(); guestMaybeLeave(true); }
  }
  function guestJobGone(job, say) { // failed / cancelled: nothing to hand over
    if (!guest || !guest.jobs.has(job.id)) return;
    guest.jobs.delete(job.id); guestMaybeLeave(false, say);
  }

  // --- couriers: a pushed branch / an uploaded result leaves the office in somebody's hands ---
  const couriers = new Set();
  function courier(key, role, say) {
    if (RX.courier === false || !O.npcCall || couriers.has(key)) return false;
    couriers.add(key); if (couriers.size > 200) couriers.clear();
    return !!O.npcCall({ kind: "courier", name: "พนักงานส่งเอกสาร", role, say });
  }

  // --- the owner's interview (interview.updated): the owner sits with the captain in the meeting room until it is finished or goes quiet ---
  function endInterview(say) {
    if (!interview.active) return;
    interview.active = false; if (interview.npc) O.npcDismiss(interview.npc, { say }); interview.npc = null;
    captainPlace(); drawTv(); trace("interview", ["over → the owner leaves by the lift, the captain goes back to the desk"]);
  }

  // --- after hours: nothing to do at night → the team goes home by the lift; work arrives or morning comes → they come back up ---
  const AH = Object.assign({ enabled: false, from: 20, to: 6, idleMinutes: 10 }, CFG.afterHours || {});
  if (qs.get("afterhours") === "1") { AH.enabled = true; if (qs.get("idle") != null && !isNaN(+qs.get("idle"))) AH.idleMinutes = +qs.get("idle"); } // tests / screenshots only
  let teamHome = false, lastBusyAt = nowMs();
  const nightNow = () => { const h = O.hour ? O.hour() : new Date().getHours(); return AH.from > AH.to ? h >= AH.from || h < AH.to : h >= AH.from && h < AH.to; };
  const teamBusy = () => [...store.jobs.values()].some((j) => ACTIVE_JOB.includes(j.status)) || [...store.agents.values()].some((a) => a.status === "working") ||
    !!meet || !!guest || !!deliver || interview.active || !!(O.npcState && O.npcState());
  function wake(why) { // real work arrived (or it is morning): everybody back up in the lift, one after another
    lastBusyAt = nowMs(); if (!teamHome) return; teamHome = false;
    ["captain", ...[...store.agents.keys()].filter((id) => id !== "captain")].forEach((id, i) => setTimeout(() => O.callBack(id), i * 900));
    trace("afterhours", [`team comes back up in the lift (${why})`]); drawTv();
  }
  function tickAfterHours() {
    if (!AH.enabled || !O.goHome || O.getMode() !== "live" || !store.agents.size) return;
    if (teamBusy()) lastBusyAt = nowMs();
    const should = nightNow() && nowMs() - lastBusyAt >= AH.idleMinutes * 60000;
    if (should && !teamHome) {
      teamHome = true;
      const near = O.agents().map((a) => [a.id, Math.hypot(12.4 - a.x, 1.35 - a.z)]).sort((a, b) => a[1] - b[1]); // nearest to the lift leaves first → nobody queues at the door
      near.forEach(([id], i) => setTimeout(() => { if (teamHome) O.goHome(id); }, (i * 3200) / sceneSpeed()));
      trace("afterhours", [`night and nothing to do for ${AH.idleMinutes} min → the team goes home by the lift`]); drawTv();
    } else if (!should && teamHome) wake(nightNow() ? "busy again" : "morning");
  }
  setInterval(() => { tickMeet(); tickDeliver(); }, 300);
  setInterval(() => { tickAfterHours(); if (interview.active && nowMs() - interview.at > 180000) endInterview("ไว้คุยต่อครั้งหน้า"); }, 5000);

  // ---------- meeting-room TV: the real job board (redrawn only when something changed) ----------
  let tvTimer = 0, tvLast = 0, lastDone = null; // lastDone = the job that just finished (stays on the board for 5 minutes)
  function drawTv(minGap = 250) {
    if (RX.tvBoard === false || !O.tvCanvas || tvTimer) return;
    tvTimer = setTimeout(() => { tvTimer = 0; tvLast = nowMs(); try { paintTv(); } catch (e) { console.warn("office3d tv:", e); } }, Math.max(60, minGap - (nowMs() - tvLast)));
  }
  const TV = { bg: "#0e1420", band: "#161d2b", fg: "#e9eef6", dim: "#93a1b8", gold: "#ffd46b", ok: "#3fd1a8", warn: "#f5b942", bad: "#ff5f6d", info: "#4fa3ff", line: "#243049" };
  const JOB_ST = { planning: ["กำลังวางแผน", TV.warn], plan_review: ["รอเจ้าของตรวจแผน", TV.warn], running: ["กำลังทำงาน", TV.ok], synthesizing: ["กำลังสรุปผล", TV.info], done: ["เสร็จสมบูรณ์", TV.ok], failed: ["ไม่สำเร็จ", TV.bad], cancelled: ["ยกเลิก", TV.bad] };
  const TASK_ST = { queued: ["รอคิว", TV.dim], assigned: ["รับงานแล้ว", TV.info], running: ["กำลังทำ", TV.ok], done: ["เสร็จ ✓", TV.ok], failed: ["ล้มเหลว", TV.bad], cancelled: ["ยกเลิก", TV.dim], superseded: ["แทนที่แล้ว", TV.dim], asking: ["รอคำตอบ", TV.warn], pending: ["รออนุมัติ", TV.warn] };
  const fmtDur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)} ชม. ${Math.floor((s % 3600) / 60)} นาที` : s >= 60 ? `${Math.floor(s / 60)} นาที ${s % 60} วิ` : `${s} วิ`; };
  const jobCost = (j) => j.costUsd ?? jobTasks(j).reduce((s, t) => s + (t.usage?.costUsd || 0), 0) + (j.planCostUsd || 0);
  const isMark = (ch) => /[ัิ-ฺ็-๎]/.test(ch || ""); // Thai vowels / tone marks sit on the previous letter: never start a line with one, never cut before one
  function fit(g, text, maxW) { // one line, ellipsis when too long
    const s = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    if (g.measureText(s).width <= maxW) return s;
    let k = s.length; while (k > 1 && g.measureText(s.slice(0, k) + "…").width > maxW) k--;
    while (k > 1 && isMark(s[k])) k--;
    return s.slice(0, k) + "…";
  }
  function wrap(g, text, maxW, maxLines) { // Thai has no spaces between words: wrap by measured width, the last line gets the ellipsis
    const s = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 600), out = []; let line = "";
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (line && !isMark(ch) && g.measureText(line + ch).width > maxW) {
        if (out.length === maxLines - 1) { out.push(fit(g, s.slice(i - line.length), maxW)); return out; }
        out.push(line); line = ch === " " ? "" : ch;
      } else line += ch;
    }
    if (line) out.push(line);
    return out;
  }
  function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function tvHead(g, W, chip, col, mid, right) {
    g.fillStyle = TV.band; g.fillRect(0, 0, W, 100); g.fillStyle = col; g.fillRect(0, 0, W, 8);
    g.font = "600 34px " + FONT; const cw = Math.min(g.measureText(chip).width + 48, W * 0.5);
    g.fillStyle = col; rr(g, 36, 30, cw, 52, 26); g.fill(); g.fillStyle = TV.bg; g.fillText(fit(g, chip, cw - 40), 60, 68);
    g.font = "500 30px " + FONT; g.textAlign = "right"; g.fillStyle = TV.fg; g.fillText(right || "", W - 36, 67);
    const rw = g.measureText(right || "").width; g.textAlign = "left"; g.fillStyle = TV.dim; g.fillText(fit(g, mid || "", W - 36 - rw - 30 - (36 + cw + 24)), 36 + cw + 24, 67);
  }
  function tvFoot(g, W, H, text, col = TV.dim) { g.fillStyle = TV.band; g.fillRect(0, H - 66, W, 66); g.font = "500 28px " + FONT; g.fillStyle = col; g.fillText(fit(g, text, W - 72), 36, H - 23); }
  function focusJob() {
    if (meet?.jobId && store.jobs.get(meet.jobId)) return store.jobs.get(meet.jobId);
    const live = [...store.jobs.values()].filter((j) => ACTIVE_JOB.includes(j.status)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (live.length) return live[0];
    if (lastDone && nowMs() - lastDone.at < 300000) return store.jobs.get(lastDone.id) || null;
    return null;
  }
  function tvJob(g, W, H, j) {
    const [stText, stCol] = JOB_ST[j.status] || [j.status, TV.dim];
    const ts = jobTasks(j), done = ts.filter((t) => t.status === "done").length;
    const banner = meet && meet.jobId === j.id ? (meet.kind === "kickoff" ? "ประชุมเปิดงาน · " : meet.kind === "wrapup" ? "สรุปปิดงาน · " : "") : "";
    const end = j.finishedAt || nowMs(), cost = jobCost(j);
    tvHead(g, W, banner + stText + (j.status === "running" && ts.length ? ` ${done}/${ts.length}` : ""), stCol, "จาก " + sourceLabel(j).name,
      fmtDur(end - (j.createdAt || end)) + (cost ? " · $" + cost.toFixed(cost < 1 ? 4 : 2) : ""));
    g.font = "600 44px " + FONT; g.fillStyle = TV.fg; let y = 162;
    for (const line of wrap(g, j.goal, W - 72, 2)) { g.fillText(line, 36, y); y += 56; }
    y -= 24;
    const rows = j.status === "plan_review"
      ? (j.draftPlan?.tasks || []).map((t, i) => ({ seq: i + 1, title: t.title, who: t.assignee ? name(t.assignee) : roleName(t.role), st: ["ร่าง", TV.warn], p: null }))
      : ts.map((t, i) => { const who = agentOfTask(t); return { seq: t.seq || i + 1, title: t.title, who: who ? name(who) : roleName(t.role), st: TASK_ST[t.status] || [t.status, TV.dim],
          p: t.status === "running" ? t.progress || 0 : t.status === "done" ? 1 : null, score: typeof t.review?.score === "number" ? t.review.score : null }; });
    if (!rows.length) { g.font = "500 36px " + FONT; g.fillStyle = TV.dim; g.fillText(j.status === "planning" ? "กัปตันกำลังแตกโจทย์เป็นงานย่อย…" : "ยังไม่มีงานย่อย", 36, y + 70); }
    const rowH = 64, room = Math.max(1, Math.floor((H - 74 - y) / rowH)), show = rows.length > room ? room - 1 : rows.length;
    rows.slice(0, show).forEach((r) => {
      g.fillStyle = TV.line; g.fillRect(36, y, W - 72, 2);
      g.font = "600 28px " + FONT; g.fillStyle = TV.dim; g.textAlign = "right"; g.fillText(String(r.seq), 76, y + 43); g.textAlign = "left";
      g.font = "500 32px " + FONT; g.fillStyle = TV.fg; g.fillText(fit(g, r.title, 560), 96, y + 44);
      g.font = "500 28px " + FONT; g.fillStyle = TV.gold; g.fillText(fit(g, r.who, 250), 680, y + 43);
      g.fillStyle = r.st[1]; g.fillText(fit(g, r.st[0] + (r.p != null && r.p < 1 ? ` ${Math.round(r.p * 100)}%` : "") + (r.score != null ? ` · QA ${r.score}` : ""), W - 36 - 950), 950, y + 43);
      if (r.p != null && r.p < 1) { g.fillStyle = TV.line; g.fillRect(96, y + 55, 560, 4); g.fillStyle = TV.ok; g.fillRect(96, y + 55, 560 * Math.min(1, r.p), 4); }
      y += rowH;
    });
    if (rows.length > show) { g.font = "500 28px " + FONT; g.fillStyle = TV.dim; g.fillText(`+ อีก ${rows.length - show} งาน`, 96, y + 43); }
    const scores = ts.map((t) => t.review?.score).filter((s) => typeof s === "number");
    const foot = j.status === "done" ? `งานย่อย ${ts.length} งาน${scores.length ? ` · QA เฉลี่ย ${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)}` : ""} · ใช้เวลา ${fmtDur(end - (j.createdAt || end))}`
      : j.status === "failed" ? j.error || "โจทย์ไม่สำเร็จ" : j.status === "plan_review" ? "เปิดการ์ดแผนบนแดชบอร์ดเพื่อตรวจ แก้ และอนุมัติ"
      : ts.length ? `เสร็จแล้ว ${done} จาก ${ts.length} งาน` : "";
    tvFoot(g, W, H, foot, j.status === "failed" ? TV.bad : TV.dim);
    if (ts.length && j.status !== "plan_review") { g.fillStyle = TV.line; g.fillRect(0, H - 70, W, 4); g.fillStyle = stCol; g.fillRect(0, H - 70, (W * done) / ts.length, 4); }
  }
  function tvIdle(g, W, H) {
    const as = [...store.agents.values()], busy = as.filter((a) => a.status === "working").length;
    tvHead(g, W, teamHome ? "ปิดทำการ" : "พร้อมรับโจทย์", teamHome ? TV.dim : TV.ok, store.mode === "live" ? "โหมดจริง" : "โหมดจำลอง", `ทีม ${as.length} คน`);
    g.textAlign = "center"; g.font = "600 60px " + FONT; g.fillStyle = TV.fg; g.fillText(teamHome ? "ทีมกลับบ้านแล้ว" : "ไม่มีโจทย์ที่กำลังทำ", W / 2, H / 2 + 10);
    g.font = "500 34px " + FONT; g.fillStyle = TV.dim;
    g.fillText(teamHome ? "มีโจทย์ใหม่เมื่อไร ทีมจะขึ้นลิฟต์กลับมาทันที" : busy ? `กำลังทำงาน ${busy} คน` : "มอบหมายโจทย์จากแดชบอร์ดเพื่อเริ่มงาน", W / 2, H / 2 + 76); g.textAlign = "left";
  }
  function tvInterview(g, W, H) {
    const p = interview.progress || {}, a = p.answered || 0, n = p.total || 0;
    tvHead(g, W, "สัมภาษณ์เจ้าของ", TV.info, "ก่อนเริ่มนำร่อง", `${a}/${n} ข้อ`);
    g.textAlign = "center"; g.font = "600 54px " + FONT; g.fillStyle = TV.fg; g.fillText("กัปตันกำลังสัมภาษณ์เจ้าของกิจการ", W / 2, H / 2 - 20);
    g.font = "500 34px " + FONT; g.fillStyle = TV.dim; g.fillText(`ตอบแล้ว ${a} จาก ${n} ข้อ${p.skipped ? ` · ข้าม ${p.skipped} ข้อ` : ""}`, W / 2, H / 2 + 44); g.textAlign = "left";
    g.fillStyle = TV.line; g.fillRect(140, H / 2 + 90, W - 280, 12); g.fillStyle = TV.info; g.fillRect(140, H / 2 + 90, n ? ((W - 280) * a) / n : 0, 12);
    tvFoot(g, W, H, "คำตอบจะกลายเป็นโปรไฟล์ธุรกิจที่ทีมใช้ทำงานจริง");
  }
  function tvRework(g, W, H) {
    const t = store.tasks.get(meet.taskId) || {}, rv = t.review || {};
    tvHead(g, W, "คุยแก้งาน 1:1", TV.warn, meet.ids.map(name).join(" × "), rv.score != null ? `QA ${rv.score}` : "");
    g.font = "600 44px " + FONT; g.fillStyle = TV.fg; let y = 162;
    for (const line of wrap(g, t.title || "", W - 72, 2)) { g.fillText(line, 36, y); y += 56; }
    g.font = "600 28px " + FONT; g.fillStyle = TV.warn; g.fillText("สิ่งที่ต้องแก้", 36, y + 14); y += 62;
    g.font = "500 32px " + FONT; g.fillStyle = TV.dim;
    for (const line of wrap(g, rv.feedback || "ผู้ตรวจขอให้แก้ไขตามหมายเหตุ", W - 72, Math.max(1, Math.floor((H - 84 - y) / 46)))) { g.fillText(line, 36, y); y += 46; }
    tvFoot(g, W, H, `รอบถัดไป: รอบที่ ${(t.attempts || 1) + 1}`);
  }
  function paintTv() {
    const c = O.tvCanvas(), g = c.getContext("2d"), W = c.width, H = c.height;
    g.setTransform(1, 0, 0, 1, 0, 0); g.textBaseline = "alphabetic"; g.textAlign = "left";
    g.fillStyle = TV.bg; g.fillRect(0, 0, W, H);
    const j = focusJob();
    if (meet && meet.kind === "rework") tvRework(g, W, H);
    else if (interview.active && !(j && ACTIVE_JOB.includes(j.status))) tvInterview(g, W, H);
    else if (j) tvJob(g, W, H, j);
    else tvIdle(g, W, H);
    O.tvDirty(true);
  }

  // ---------- events → movement (1:1 with docs/09-office3d.md §2) ----------
  function handle(ev) {
    const d = ev.data || {}, did = [];
    const act = (what) => did.push(what);
    switch (ev.type) {
      case "snapshot": { // open the page later → draw everybody's current state at once
        store.mode = d.mode; store.speed = d.settings?.speed || 1;
        (d.tasks || []).forEach((t) => store.tasks.set(t.id, t));
        (d.jobs || []).forEach((j) => store.jobs.set(j.id, j));
        (d.agents || []).forEach((a) => {
          store.agents.set(a.id, a);
          O.setAgent(a.id, agentPatch(a));
          if (O.setDeskLabel) O.setDeskLabel(a.id, a.name, a.roleLabel);
          if (a.role === "captain") roomSign(a);
          if (a.status === "working" && a.currentTaskId) { const e = entryOf(a.id, a.currentTaskId, true); e.text = a.lastOutput || "";
            const t = store.tasks.get(a.currentTaskId); if (t && a.role !== "captain") { O.pin(a.id, paperOf(t, null)); pins.set(t.id, a.id); } } // board shows the running task
          else if (a.lastOutput && !entries(a.id).length) entries(a.id).push({ taskId: null, title: "ผลงานล่าสุด", attempts: 0, phase: "", progress: 1, status: "done", text: "", tools: [], review: null, output: a.lastOutput, error: "", startedAt: null, finishedAt: null, from: null });
          touch(a.id);
        });
        // the captain's place from the real job states (planning → meeting room · plan waiting for the owner → at the TV) + the sender waiting on the sofa for jobs in flight
        captainPlace(); act("captain placed from the job states");
        { const flying = [...store.jobs.values()].filter((j) => ACTIVE_JOB.includes(j.status)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
          if (guest) { for (const id of [...guest.jobs]) if (!flying.some((j) => j.id === id)) guest.jobs.delete(id); if (!guest.jobs.size) guestMaybeLeave(false); } // reconnected after a job ended: the sender does not wait forever
          if (flying.length) { wake("snapshot: jobs in flight"); flying.forEach(guestFor); } }
        applyActivity(); applySpeed(); O.setConnection("live", connLabel());
        act(`setAgent ×${(d.agents || []).length} from snapshot`);
        break;
      }
      case "agent.updated": // idle → desk (rest) · working → desk (work) · paused → sofa ; also the captain's planning/synthesizing phases
        store.agents.set(d.agent.id, d.agent);
        O.setAgent(d.agent.id, agentPatch(d.agent));
        if (O.setDeskLabel) O.setDeskLabel(d.agent.id, d.agent.name, d.agent.roleLabel); // desk name plate follows renames
        if (d.agent.role === "captain") { captainLog(d.agent); roomSign(d.agent); }
        act(`setAgent ${d.agent.id} status=${d.agent.status}${d.agent.phase ? " phase=" + d.agent.phase : ""}`);
        touch(d.agent.id);
        break;
      case "task.created": case "task.patch":
        store.tasks.set(d.task.id, d.task); break;
      case "task.updated": { // cancelled by the operator → the person who had it stops (agent.updated makes them idle); requeued → paper leaves the board
        const prev = store.tasks.get(d.task.id); store.tasks.set(d.task.id, d.task);
        if (!["assigned", "running"].includes(d.task.status) || d.task.assignedTo !== pins.get(d.task.id)) dropPaper(d.task);
        if (d.task.status === "cancelled" && prev?.status !== "cancelled") {
          const who = lastAgentOf(d.task);
          if (who) { closeEntry(who, d.task.id, "cancelled"); O.say(who, "ยกเลิกงาน: " + trunc(d.task.title, 22), 4); if (RX.failAlert !== false) O.alert(who, 3); act(`${who}: bubble ยกเลิกงาน + alert`); }
        }
        break;
      }
      case "task.assigned": { // the giver walks to the receiver's desk: captain hands out work, a sender hands it over, QA brings it back — the receiver stays and starts
        store.tasks.set(d.task.id, d.task);
        const from = d.from || "captain", title = trunc(d.task.title, 22);
        O.setAgent(d.to, { status: "working", task: d.task.title, progress: d.task.progress || 0, attempts: d.task.attempts, toolCalls: d.task.toolCalls || 0 });
        O.say(d.to, (from === "captain" ? "รับงาน: " : `รับต่อจาก ${name(from)}: `) + title, 3);
        const paper = paperOf(d.task, from); dropPaper(d.task); pins.set(d.task.id, d.to);
        wake("task.assigned"); if (meet && meet.kind === "wrapup") leaveMeet(d.to); // real work beats a celebration
        const isQa = store.agents.get(from)?.role === "reviewer";
        if (from === "captain" && kicked.has(d.task.jobId)) { O.pin(d.to, paper); act(`${d.to} took "${title}" from the kick-off meeting (paper on the board, no hand-out walk)`); }
        else if (isQa && from !== d.to && RX.reworkMeeting !== false && (d.task.attempts || 1) >= 2 &&
            startMeet("rework", [from, d.to], { jobId: d.task.jobId, taskId: d.task.id, talk: 4.5, onAll: () => O.say(from, "แก้ตรงนี้: " + trunc(d.task.review?.feedback || title, 24), 4) })) {
          O.pin(d.to, paper); act(`QA sent "${title}" back a 2nd+ time → ${from} and ${d.to} sit down 1:1 in the meeting room`);
        } else if (RX.assignWalk !== false && from !== d.to) { // walk over, pin the paper on their board, walk straight back (no queueing)
          const words = from === "captain" ? "มอบหมาย: " + title : isQa ? `ส่งกลับแก้: ${title}` : `ส่งต่อ: ${title}`;
          O.visit(from, d.to, pinSecs(), words, paper); act(`${from} walks to ${d.to}'s desk, pins "${title}"`);
        } else O.pin(d.to, paper);
        break;
      }
      case "task.started": { // attempt N begins → sit down and work; a repeat attempt says so
        store.tasks.set(d.task.id, d.task);
        const who = d.task.assignedTo; if (!who) break;
        const e = entryOf(who, d.task.id, true); e.attempts = d.task.attempts; e.title = d.task.title; e.phase = d.task.phase;
        O.setAgent(who, { status: "working", task: d.task.title, phase: d.task.phase, progress: 0, attempts: d.task.attempts, toolCalls: d.task.toolCalls || 0 });
        if (d.task.attempts > 1) { // "แก้" only when QA sent it back (real review on the task); a retry / manual handoff / requeue is just another round
          const msg = d.task.review && !d.task.review.approved ? `แก้รอบที่ ${d.task.attempts}` : `รอบที่ ${d.task.attempts}`;
          O.say(who, msg, 4); act(`${who}: bubble ${msg}`);
        }
        act(`${who} → desk (work), attempt ${d.task.attempts}`);
        touch(who);
        break;
      }
      case "task.progress": { // real phase / % / tool → name tag, pose variant and desk monitor
        const t = store.tasks.get(d.taskId); if (t) { t.progress = d.progress; t.phase = d.phase; if ("tool" in d) t.activeTool = d.tool; if (d.toolCalls != null) t.toolCalls = d.toolCalls; }
        const e = entryOf(d.agentId, d.taskId, true);
        e.phase = d.phase; e.progress = d.progress; if (typeof d.text === "string") e.text = d.text.slice(-TEXT_MAX); e.tool = d.tool || null; if (d.toolCalls != null) e.toolCalls = d.toolCalls;
        if (d.toolStep) { // start → input (query / URL / command) → result
          if (d.toolStep === "start") e.tools.push({ t: ev.ts, tool: d.tool, input: "", result: "", ok: null, file: null });
          else { const last = [...e.tools].reverse().find((x) => x.tool === d.tool && (d.toolStep === "input" ? !x.input : !x.result));
            if (last) { if (d.toolStep === "input") last.input = d.toolInput || ""; else { last.result = d.toolResult || ""; last.ok = d.toolOk !== false; if (d.toolFile) last.file = d.toolFile; } }
            else e.tools.push({ t: ev.ts, tool: d.tool, input: d.toolInput || "", result: d.toolResult || "", ok: d.toolOk ?? null, file: d.toolFile || null }); }
          if (e.tools.length > TOOLS_MAX) e.tools.splice(0, e.tools.length - TOOLS_MAX);
        }
        if (d.toolFile) e.files = [...(e.files || []).filter((f) => f.path !== d.toolFile.path), d.toolFile]; // ภาพที่เพิ่งสร้าง → หน้าจอการทำงาน
        O.setAgent(d.agentId, { progress: d.progress, phase: d.phase, tool: "tool" in d ? d.tool : undefined, toolCalls: d.toolCalls });
        touch(d.agentId); drawTv(1000);
        return; // too frequent for the trace
      }
      case "task.completed": { // the worker walks into the captain's room to hand the work in (says "ส่งผลงาน ✓" there); agent.updated then makes them idle
        store.tasks.set(d.task.id, d.task);
        closeEntry(d.from, d.task.id, "done", { output: d.task.output || "", progress: 1, phase: d.task.phase, ...(d.task.deliverables?.length ? { files: d.task.deliverables } : {}) });
        dropPaper(d.task); // the worker takes the paper off the board and brings it along
        if (RX.handInWalk !== false && d.from && d.from !== (d.to || "captain")) { O.visit(d.from, d.to || "captain", talkSecs(), "ส่งผลงาน ✓"); act(`${d.from} walks to ${d.to || "captain"}'s desk to hand in`); }
        else O.say(d.from, "ส่งผลงาน ✓", 3);
        break;
      }
      case "task.review": { // QA verdict on the producer's work (approved, or accepted with notes after the last round) — a reject comes as task.handoff {manual:false}
        store.tasks.set(d.task.id, d.task);
        const who = d.task.assignedTo || lastAgentOf(d.task);
        for (const e of (who ? entries(who) : [])) if (e.taskId === d.task.id) e.review = d.task.review;
        if (who) {
          const msg = d.approved ? `QA ผ่าน ${d.score ?? ""}` : d.accepted ? `QA รับพร้อมหมายเหตุ ${d.score ?? ""}` : `QA ให้แก้ ${d.score ?? ""}`;
          O.say(who, msg, 4); act(`${who}: bubble ${msg}`); touch(who);
        }
        break;
      }
      case "task.handoff": { // manual: the sender stops (agent.updated → idle) · QA reject (manual:false, from = reviewer): the producer sees the score; the walk comes with task.assigned
        store.tasks.set(d.task.id, d.task);
        dropPaper(d.task); // the paper travels with the hand-over (pinned on the receiver's board at task.assigned)
        if (d.manual) {
          if (d.from && d.from !== "captain") { closeEntry(d.from, d.task.id, "handoff", { phase: d.task.phase }); O.say(d.from, `ส่งต่อให้ ${name(d.to)}`, 3); act(`${d.from}: bubble ส่งต่อให้ ${d.to}`); }
        } else if (d.to) { // QA sent it back: the real review (score + feedback) is on the task
          for (const e of entries(d.to)) if (e.taskId === d.task.id && !e.review) e.review = d.task.review || { approved: false, score: d.score, feedback: d.reason };
          O.say(d.to, `QA ให้แก้ ${d.score ?? ""}`, 4); act(`${d.to}: bubble QA ให้แก้ ${d.score}`); touch(d.to);
        }
        break;
      }
      case "task.failed": { // the person stops (agent.updated → idle); red ring + the real reason
        store.tasks.set(d.task.id, d.task);
        const who = lastAgentOf(d.task); dropPaper(d.task);
        if (who) {
          closeEntry(who, d.task.id, "failed", { error: d.error || "" });
          O.say(who, d.retry ? "ล้มเหลว จะลองใหม่" : "งานล้มเหลว", 4);
          if (RX.failAlert !== false) O.alert(who, 4);
          act(`${who}: bubble ${d.retry ? "ล้มเหลว จะลองใหม่" : "งานล้มเหลว"} + alert`);
        }
        break;
      }
      case "job.created": // captain plans in the meeting room until job.planned / job.failed (captain status = working with label "วางแผน: …") · the sender comes up in the lift
        store.jobs.set(d.job.id, d.job); applyActivity(); wake("job.created");
        if (meet && meet.kind === "wrapup") endMeet("new job");
        captainPlace(); if (RX.planningMeeting !== false) act("captain → meeting room (planning)");
        O.say("captain", "วางแผน: " + trunc(d.job.goal, 24), 4);
        guestFor(d.job);
        break;
      case "plan.review": { // the plan is drafted and waits for the owner (plan card on the dashboard): the captain stands at the meeting-room TV showing the draft
        if (d.job) store.jobs.set(d.job.id, d.job);
        if (d.action === "waiting") { wake("plan.review"); captainPlace(); O.say("captain", "แผนพร้อม · รอเจ้าของตรวจ", 6); act("captain stands at the meeting-room TV with the draft plan (waiting for the owner)"); }
        break;
      }
      case "job.planned": {
        store.jobs.set(d.job.id, d.job); applyActivity();
        const ts = jobTasks(d.job);
        const ce = captainEntry(); // the real plan: the sub-tasks the captain created
        if (ce && ce.status === "running") { ce.output = `แตกโจทย์เป็น ${ts.length} งานย่อย:\n` + ts.map((t, i) => `${i + 1}. ${t.title} — ${t.role}`).join("\n"); touch("captain"); }
        // kick-off: enough work to brief the crew together → they sit down while the captain presents the plan on the TV (replaces the desk-to-desk hand-out for this job)
        const crew = [...new Set(ts.map(agentOfTask).filter((id) => id && id !== "captain"))];
        if (RX.kickoffMeeting !== false && ts.length >= MIN_TASKS && crew.length >= 2 &&
            startMeet("kickoff", ["captain", ...crew], { jobId: d.job.id, presenter: "captain", talk: 4.5, onAll: () => O.say("captain", `แจกแผน ${ts.length} งาน`, 4) })) {
          kicked.add(d.job.id); act(`kick-off meeting: captain presents the plan (${ts.length} tasks) to ${crew.join(", ")}`);
        } else { captainPlace(); act("captain leaves the meeting room → desk"); }
        break;
      }
      case "job.updated": // running ↔ synthesizing (captain writes the summary at the desk: agent.updated carries status=working + phase) · plan_review → see plan.review
        store.jobs.set(d.job.id, d.job); applyActivity();
        if (d.job.status === "synthesizing") { O.say("captain", "รวบรวมผลงาน", 3); act("captain → desk (synthesizing)"); }
        captainPlace();
        break;
      case "job.completed": {
        store.jobs.set(d.job.id, d.job); applyActivity(); kicked.delete(d.job.id); lastDone = { id: d.job.id, at: nowMs() };
        const ce = captainEntry(); if (ce) { ce.output = d.job.result || ""; ce.progress = 1; touch("captain"); } // the synthesized result, verbatim
        const cheer = () => { O.say("captain", "🎉 งานเสร็จสมบูรณ์", 5); if (RX.cheerOnJobDone !== false) { const ids = [...store.agents.keys()]; O.cheer(ids, 2.5); } };
        // wrap-up: the people who did the job gather at the TV (the real result is on it), cheer there, then the captain hands the result to the sender
        const ts = jobTasks(d.job), crew = [...new Set(ts.map(lastAgentOf).filter((id) => id && id !== "captain"))];
        if (RX.wrapUpMeeting !== false && ts.length >= MIN_TASKS && crew.length >= 2 &&
            startMeet("wrapup", ["captain", ...crew], { jobId: d.job.id, presenter: "captain", talk: 6, maxWait: 34, onAll: cheer, onEnd: () => handOver(d.job) })) act(`wrap-up meeting: captain + ${crew.length} people at the TV, then cheer`);
        else { captainPlace(); cheer(); act("cheer at the desks"); handOver(d.job); }
        break;
      }
      case "job.failed": { // e.g. budget exceeded, a task failed for good, or the plan was cancelled → the server already stopped its tasks; show it on the captain
        store.jobs.set(d.job.id, d.job); applyActivity(); kicked.delete(d.job.id);
        if (meet && meet.jobId === d.job.id) endMeet("job failed");
        captainPlace(); O.say("captain", "❌ โจทย์ล้มเหลว", 5);
        if (RX.failAlert !== false) O.alert("captain", 4);
        guestJobGone(d.job, "😞 โจทย์ไม่สำเร็จ");
        act("captain leaves meeting/desk flow, alert");
        break;
      }
      case "job.git": { // branch pushed to the remote (after the owner approved the push) → a courier comes up for it
        if (d.job) store.jobs.set(d.job.id, d.job);
        if (d.job && d.action === "pushed" && courier("git:" + d.job.id, "รับผลงานขึ้น Git", "⬆ push " + trunc(d.job.git?.branch || "branch", 20))) act("courier comes up in the lift for the pushed branch");
        break;
      }
      case "job.storage": { // result uploaded to cloud storage → a courier comes up for it
        if (d.job) store.jobs.set(d.job.id, d.job);
        if (d.job && d.ok === true && courier("storage:" + d.job.id, "รับผลงานขึ้นคลาวด์", "☁ อัปโหลดผลงานแล้ว")) act("courier comes up in the lift for the uploaded result");
        break;
      }
      case "interview.updated": { // the owner's interview before the pilot (/interview): the owner comes up and sits with the captain in the meeting room
        const p = d.progress || {}, on = !d.profile && (p.answered || 0) < (p.total || 0);
        interview.progress = p; interview.at = nowMs();
        if (on && !interview.active && RX.interviewVisit !== false && O.npcCall) {
          wake("interview"); interview.active = true;
          interview.npc = O.npcCall({ kind: "meeting", name: "เจ้าของ", role: "สัมภาษณ์ก่อนนำร่อง", say: "นัดสัมภาษณ์กับผู้จัดการ" });
          O.say("captain", "สัมภาษณ์เจ้าของ", 4); captainPlace(); act("the owner comes up in the lift → meeting room with the captain (interview)");
        } else if (!on && interview.active) { endInterview("ครบแล้ว ขอบคุณครับ"); act("interview finished"); }
        else if (on && interview.active) O.npcSay(`ตอบแล้ว ${p.answered || 0}/${p.total || 0}`, 2.5);
        break;
      }
      case "settings.updated":
        store.speed = d.settings?.speed || 1; applySpeed(); act(`scene speed ${sceneSpeed()}× (sim speed ${store.speed})`);
        break;
      case "mode.updated":
        store.mode = d.mode; applySpeed(); O.setConnection("live", connLabel());
        break;
      default: return;
    }
    drawTv();
    trace(ev.type, did);
  }

  // ---------- desk monitors: canvas texture per person, redrawn ≤10/s only when their data changed ----------
  const FONT = '"IBM Plex Sans Thai","Noto Sans Thai",system-ui,sans-serif';
  const screens = new Map(); // agentId -> {canvas, ctx, charW}
  function screenFor(id) {
    let s = screens.get(id); if (s) return s;
    const canvas = O.screenCanvas(id); if (!canvas) return null;
    s = { canvas, ctx: canvas.getContext("2d"), charW: 0 }; screens.set(id, s); return s;
  }
  function lastLines(text, maxChars, maxLines) { // wrap the tail of a stream into fixed-width lines (cheap: by character count, Thai has no spaces)
    const out = [];
    for (const raw of String(text || "").slice(-maxChars * maxLines * 2).split("\n")) {
      const line = raw.replace(/\s+$/, "");
      if (!line) { out.push(""); continue; }
      for (let i = 0; i < line.length; i += maxChars) out.push(line.slice(i, i + maxChars));
    }
    return out.slice(-maxLines);
  }
  function drawScreen(id) {
    const s = screenFor(id); if (!s) return;
    const { canvas: c, ctx } = s, W = 512, H = 300; ctx.setTransform(c.width / W, 0, 0, c.height / H, 0, 0); // logical 512×300 on a 2× canvas
    const a = store.agents.get(id), e = entries(id)[0];
    const working = a?.status === "working", paused = a?.status === "paused";
    const col = working ? "#3fd1a8" : paused ? "#8b94a3" : "#5b6880";
    ctx.fillStyle = "#0f1522"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#161c2a"; ctx.fillRect(0, 0, W, 40); ctx.fillStyle = col; ctx.fillRect(0, 0, 6, 40);
    ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
    ctx.font = "600 21px " + FONT; ctx.fillStyle = "#e6ecf5"; ctx.fillText(trunc(a?.name || id, 18), 16, 27);
    ctx.font = "500 17px " + FONT; ctx.fillStyle = col; ctx.textAlign = "right";
    ctx.fillText(working ? (e?.progress == null ? "กำลังทำ" : `${Math.round(e.progress * 100)}%`) : paused ? "หยุดพัก" : "ว่าง", W - 14, 27); ctx.textAlign = "left";
    let y = 68;
    if (working && e) {
      ctx.font = "600 18px " + FONT; ctx.fillStyle = "#ffd46b"; ctx.fillText(trunc(e.title + (e.attempts > 1 ? ` (รอบ ${e.attempts})` : ""), 36), 14, y); y += 24;
      ctx.font = "16px " + FONT; ctx.fillStyle = "#9fb0c8"; ctx.fillText(trunc(e.phase || "", 42), 14, y); y += 24;
      const tu = toolUi(e.tool), lastTool = e.tools[e.tools.length - 1];
      if (tu) { ctx.fillStyle = "#4fa3ff"; ctx.fillText(trunc(`${tu.icon} ${tu.label}${lastTool?.input ? ": " + lastTool.input : ""}`, 42), 14, y); y += 24; }
    } else {
      ctx.font = "600 18px " + FONT; ctx.fillStyle = paused ? "#8b94a3" : "#9fb0c8";
      ctx.fillText(paused ? "หยุดชั่วคราวโดยผู้ควบคุม" : e ? "ว่าง · ผลงานล่าสุด: " + trunc(e.title, 22) : "ว่าง · ยังไม่มีงาน", 14, y); y += 26;
    }
    // stream tail (running) or the final output (idle) in monospace-ish rows
    const body = working ? e?.text : e?.output || e?.text;
    ctx.font = "15px " + FONT; ctx.fillStyle = working ? "#cfe6ff" : "#6f7d93";
    const rows = Math.max(1, Math.floor((H - 22 - y) / 19));
    for (const line of lastLines(body, 48, rows)) { ctx.fillText(line, 14, y); y += 19; }
    if (working && e?.progress != null) { const pw = Math.round((W - 28) * Math.min(1, e.progress)); ctx.fillStyle = "#243049"; ctx.fillRect(14, H - 12, W - 28, 4); ctx.fillStyle = "#3fd1a8"; ctx.fillRect(14, H - 12, pw, 4); }
    O.screenDirty(id);
  }
  if (document.fonts?.ready) document.fonts.ready.then(() => store.agents.forEach((_, id) => touch(id))); // redraw with the real font once loaded

  // ---------- public surface for workscreen.js / debugging ----------
  window.Office3DBridge = {
    store, embed: EMBED, toolUi, _handle: handle, // _handle: feed a synthetic event (tests)
    entries, agent: (id) => store.agents.get(id) || null,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get trace() { return store.trace; },
    rooms: () => ({ meet: meet && { kind: meet.kind, ids: [...meet.ids], jobId: meet.jobId, allAt: meet.allAt }, guest: guest && { id: guest.id, jobs: [...guest.jobs] }, interview: { ...interview }, deliver, teamHome, afterHours: { ...AH } }), // tests: what the meeting room / lift logic is doing
    _tv: () => paintTv(),
  };

  if (qs.get("demo") === "1" || typeof EventSource === "undefined") { O.setMode("demo"); return; }

  let opened = false;
  const SAFE = window.Office3DSafe || { eventsPath: () => null };
  if (qs.get("events") && !SAFE.eventsPath(qs.get("events"))) console.warn("office3d: ignored ?events= (only a path on this site is allowed)");
  const es = new EventSource(SAFE.eventsPath(qs.get("events")) || CFG.eventsUrl || "/api/events");
  const fallback = setTimeout(() => { if (!opened) { es.close(); O.setMode("demo"); O.setConnection("demo", "ไม่พบเซิร์ฟเวอร์ · โหมดสาธิต"); } }, 4000);
  es.onopen = () => { opened = true; store.connected = true; clearTimeout(fallback); O.setMode("live"); };
  es.onerror = () => { store.connected = false; if (opened) O.setConnection("reconnecting", "หลุดการเชื่อมต่อ กำลังต่อใหม่…"); };
  es.onmessage = (e) => { try { handle(JSON.parse(e.data)); } catch (err) { console.warn("office3d bridge:", err); } };
})();
