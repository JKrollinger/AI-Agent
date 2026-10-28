// test-routines.mjs — unit: งานประจำ (server/routines.js) + สรุปตอนเช้า (server/brief.js) — docs/15-routines.md
//   cron 5 ช่อง (ช่วง/ขั้น/รายการ, วันที่ OR วันในสัปดาห์), รอบถัดไป/ก่อนหน้าตามเวลาไทย, ตรวจตาราง, CRUD + ไฟล์,
//   ยิงครั้งเดียวต่อนาที, ข้ามเมื่อรอบก่อนยังไม่เสร็จ, รันย้อนหลังเครื่องปิด, nonce กันกดซ้ำ, สรุป ≤ 12 บรรทัดจากตัวเลขจริง + webhook
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-routines-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.ROUTINES_TZ = "Asia/Bangkok";
delete process.env.ROUTINES;
const R = await import("../../server/routines.js");
const B = await import("../../server/brief.js");
const { state, createJob, createTask } = await import("../../server/state.js");
const { bus } = await import("../../server/bus.js");
const BKK = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h - 7, mi); // เวลาไทย → epoch

try {
  // ---------- cron ----------
  const wd = R.parseCron("0 8 * * 1-5");
  assert.equal(R.nextRun(wd, BKK(2026, 10, 28, 7, 59)), BKK(2026, 10, 28, 8, 0)); // พุธ
  assert.equal(R.nextRun(wd, BKK(2026, 10, 28, 8, 0)), BKK(2026, 10, 29, 8, 0)); // ไม่รวม from
  assert.equal(R.nextRun(wd, BKK(2026, 10, 30, 9, 0)), BKK(2026, 11, 2, 8, 0)); // ศุกร์หลัง 8 โมง → จันทร์
  assert.equal(R.prevRun(wd, BKK(2026, 10, 28, 9, 30), 120), BKK(2026, 10, 28, 8, 0));
  assert.equal(R.prevRun(wd, BKK(2026, 10, 28, 9, 30), 60), null); // อยู่นอกหน้าต่าง
  const step = R.parseCron("*/15 9-17 * * *");
  assert.deepEqual([...step.sets[0]], [0, 15, 30, 45]); assert.equal(step.sets[1].size, 9);
  const sun = R.parseCron("0 0 * * 7"); assert.ok(sun.sets[4].has(0)); // 7 = อาทิตย์
  const orRule = R.parseCron("0 9 1 * 1"); // วันที่ 1 หรือ วันจันทร์
  assert.equal(R.cronMatches(orRule, R.zonedParts(BKK(2026, 11, 2, 9, 0))), true); // จันทร์ที่ 2
  assert.equal(R.cronMatches(orRule, R.zonedParts(BKK(2026, 11, 1, 9, 0))), true); // อาทิตย์ที่ 1
  assert.equal(R.cronMatches(orRule, R.zonedParts(BKK(2026, 11, 3, 9, 0))), false);
  assert.equal(R.nextRun(R.parseCron("0 0 29 2 *"), BKK(2026, 10, 28, 0, 0)), null); // 29 ก.พ. ถัดไปเกิน 1 ปี
  for (const bad of ["", "* * * *", "61 * * * *", "0 24 * * *", "0 8 * * 8", "a b c d e", "5-1 * * * *"]) assert.throws(() => R.parseCron(bad), /cron/);
  assert.equal(R.startOfZonedDay(BKK(2026, 10, 28, 15, 42)), BKK(2026, 10, 28, 0, 0));
  console.log("✅ cron: ช่วง/ขั้น/7=อาทิตย์/วันที่ OR วัน, รอบถัดไป/ก่อนหน้าตามเวลาไทย, ค่าผิดรูป → error");

  // ---------- ตาราง ----------
  assert.deepEqual(R.normalizeSchedule({ kind: "daily", time: "8:05" }), { schedule: { kind: "daily", time: "08:05" }, cron: "5 8 * * *" });
  assert.equal(R.normalizeSchedule({ kind: "weekdays", time: "07:30" }).cron, "30 7 * * 1-5");
  assert.equal(R.normalizeSchedule({ kind: "weekly", time: "09:00", days: [5, 1, 1, 9] }).cron, "0 9 * * 1,5");
  assert.equal(R.normalizeSchedule({ kind: "hourly", minute: 15 }).cron, "15 * * * *");
  assert.equal(R.normalizeSchedule({ kind: "cron", expr: " 0   8 * * 1 " }).cron, "0 8 * * 1");
  assert.throws(() => R.normalizeSchedule({ kind: "daily", time: "25:00" }), /HH:MM/);
  assert.throws(() => R.normalizeSchedule({ kind: "weekly", time: "09:00", days: [] }), /อย่างน้อย 1 วัน/);
  assert.throws(() => R.normalizeSchedule({ kind: "cron", expr: "* * * * *" }), /ถี่เกินไป/);
  assert.throws(() => R.normalizeSchedule({ kind: "yearly" }), /รูปแบบเวลา/);
  assert.equal(R.describeSchedule({ kind: "weekly", time: "09:00", days: [1, 5] }), "ทุก จ, ศ 09:00");
  console.log("✅ ตาราง: daily/weekdays/weekly/hourly/cron → cron 5 ช่อง, ตรวจค่า, ข้อความไทย");

  // ---------- CRUD + ไฟล์ ----------
  const events = [];
  bus.on("event", (e) => { if (e.type === "routines.updated") events.push(e.data); });
  assert.throws(() => R.createRoutine({ type: "job", goal: "", schedule: { kind: "daily", time: "08:00" } }), /ต้องระบุโจทย์/);
  assert.throws(() => R.createRoutine({ goal: "x", project: "nope", schedule: { kind: "daily", time: "08:00" } }), /ไม่พบโปรเจกต์/);
  const r1 = R.createRoutine({ goal: "สรุปข่าวคู่แข่งเมื่อวาน", schedule: { kind: "daily", time: "08:00" } });
  assert.equal(r1.name, "สรุปข่าวคู่แข่งเมื่อวาน"); assert.equal(r1.enabled, true); assert.equal(r1.cron, "0 8 * * *"); assert.ok(r1.lastSlot > 0);
  assert.equal(events.at(-1).action, "created");
  const saved = JSON.parse(fs.readFileSync(R.ROUTINES_FILE(), "utf8"));
  assert.equal(saved.routines.length, 1); assert.equal(saved.tz, "Asia/Bangkok");
  const r1b = R.updateRoutine(r1.id, { enabled: false });
  assert.equal(r1b.enabled, false); assert.equal(r1b.goal, r1.goal); // แก้บางช่อง ค่าอื่นคงเดิม
  assert.equal(R.apiView().routines[0].nextRunAt, null); // ปิดอยู่ = ไม่มีรอบถัดไป
  assert.throws(() => R.updateRoutine("nope", {}), /ไม่พบ/);
  R._resetForTests(); // โหลดจากไฟล์ใหม่
  assert.equal(R.getRoutine(r1.id).enabled, false);
  assert.equal(R.deleteRoutine(r1.id), true); assert.equal(R.deleteRoutine(r1.id), false);
  console.log("✅ CRUD: ตรวจค่า, บันทึก data/routines.json, แก้บางช่อง, โหลดใหม่, ลบ + event");

  // ---------- ยิงตามเวลา ----------
  const submitted = [];
  let nextStatus = "planning";
  R.setDeps({
    submitJob: (goal, opts) => { const job = createJob(goal, { source: opts.source, sourceKind: opts.sourceKind, requestedBy: opts.requestedBy, routine: opts.routine }); job.status = nextStatus; submitted.push({ goal, opts, job }); return job; },
    runBrief: ({ routine }) => B.createBrief({ by: `routine:${routine.id}`, notify: false }),
  });
  const r2 = R.createRoutine({ name: "ทุกเช้า", goal: "งานเช้า", schedule: { kind: "daily", time: "08:00" } });
  Object.assign(R.getRoutine(r2.id), { lastSlot: 0, createdAt: BKK(2026, 10, 1, 0, 0) }); // เหมือนสร้างไว้นานแล้ว
  assert.equal(R.tickRoutines(BKK(2026, 10, 28, 7, 59, 0)), 0);
  assert.equal(R.tickRoutines(BKK(2026, 10, 28, 8, 0) + 5_000), 1);
  assert.equal(R.tickRoutines(BKK(2026, 10, 28, 8, 0) + 45_000), 0); // นาทีเดียวกัน ไม่ซ้ำ
  assert.equal(submitted.length, 1);
  assert.deepEqual(submitted[0].opts.routine, { id: r2.id, name: "ทุกเช้า" }); assert.equal(submitted[0].opts.source, "routine");
  assert.equal(submitted[0].job.routine.name, "ทุกเช้า");
  assert.equal(R.getRoutine(r2.id).lastStatus, "submitted"); assert.equal(R.getRoutine(r2.id).runs, 1);
  // รอบถัดไป: โจทย์ก่อนยังวิ่งอยู่ → ข้าม
  assert.equal(R.tickRoutines(BKK(2026, 10, 29, 8, 0)), 1);
  assert.equal(submitted.length, 1); assert.equal(R.getRoutine(r2.id).lastStatus, "skipped");
  submitted[0].job.status = "done";
  assert.equal(R.tickRoutines(BKK(2026, 10, 30, 8, 0)), 1);
  assert.equal(submitted.length, 2);
  console.log("✅ ตัวจับเวลา: ยิงเมื่อถึงนาที 1 ครั้ง, โจทย์มีป้าย routine, รอบก่อนยังไม่เสร็จ → ข้าม");

  // ---------- รันย้อน (เครื่องปิดตอน 08:00 เปิด 08:40) ----------
  const r3 = R.createRoutine({ name: "ย้อน", goal: "งานย้อน", schedule: { kind: "daily", time: "08:00" }, catchUpMin: 60 });
  Object.assign(R.getRoutine(r3.id), { lastSlot: BKK(2026, 11, 1, 8, 0), createdAt: BKK(2026, 10, 1, 0, 0) });
  assert.equal(R.catchUp(BKK(2026, 11, 2, 8, 40)), 2); // r2 (รอบ 08:00 ของวันนั้นเลยเวลาแล้ว — catchUpMin 120) + r3
  assert.equal(R.getRoutine(r3.id).lastSlot, BKK(2026, 11, 2, 8, 0));
  assert.equal(R.catchUp(BKK(2026, 11, 2, 8, 41)), 0); // รันย้อนแล้ว ไม่ซ้ำ
  Object.assign(R.getRoutine(r3.id), { lastSlot: BKK(2026, 11, 2, 8, 0) });
  assert.equal(R.catchUp(BKK(2026, 11, 3, 9, 30)), 1); // r2 (120 นาที) ยังทัน แต่ r3 (60 นาที) เลยหน้าต่างแล้ว
  console.log("✅ รันย้อน: รอบที่พลาดภายใน catchUpMin รัน 1 ครั้ง, ไม่ซ้ำ, เลยหน้าต่าง = ไม่รัน");

  // ---------- รันเลย + nonce ----------
  submitted.forEach((s) => (s.job.status = "done"));
  const n1 = R.runNow(r3.id, { nonce: "nonce-abc-123" });
  const n2 = R.runNow(r3.id, { nonce: "nonce-abc-123" });
  assert.ok(n1.job); assert.equal(n2.duplicate, true); assert.equal(n2.job.id, n1.job.id);
  const n3 = R.runNow(r3.id, { nonce: "nonce-xyz-456" });
  assert.notEqual(n3.job.id, n1.job.id); // manual ไม่ข้ามแม้รอบก่อนยังวิ่ง
  assert.throws(() => R.runNow("nope"), /ไม่พบ/);
  console.log("✅ รันเลย: nonce เดิม = ผลเดิม ไม่สร้างโจทย์ซ้ำ");

  // ---------- สรุปตอนเช้า ----------
  const now = BKK(2026, 11, 3, 7, 30);
  const y = BKK(2026, 11, 2, 15, 0);
  const jd = createJob("โจทย์ที่เสร็จเมื่อวาน"); Object.assign(jd, { status: "done", finishedAt: y, costUsd: 0.42 });
  const jf = createJob("โจทย์ที่ล้มเมื่อวาน ยาวมาก ".repeat(5)); Object.assign(jf, { status: "failed", finishedAt: y + 60_000, costUsd: 0.08, error: "ใช้เงินเกินงบ" });
  const jo = createJob("โจทย์เก่ากว่านั้น"); Object.assign(jo, { status: "done", finishedAt: BKK(2026, 10, 30, 12, 0), costUsd: 9 });
  const tp = createTask({ jobId: jd.id, seq: 1, title: "t", description: "d", role: "coder" }); tp.status = "done"; tp.patch = { status: "pending" };
  const rb = R.createRoutine({ type: "brief", schedule: { kind: "weekdays", time: "07:30" } });
  assert.equal(rb.name, "สรุปตอนเช้า"); assert.equal(rb.goal, "");
  const data = B.collectBriefData(now);
  assert.equal(data.yesterday.done, 1); assert.equal(data.yesterday.failed, 1); assert.ok(Math.abs(data.yesterday.costUsd - 0.5) < 1e-9);
  assert.equal(data.waiting.patches, 1);
  const f = B.formatBrief(data, now);
  assert.match(f.title, /สรุปเช้าวันอังคาร 3 พ\.ย\./);
  assert.ok(f.lines.length <= B.MAX_LINES);
  assert.match(f.lines[0], /เสร็จ 1 · ล้ม 1 · ใช้ไป \$0\.50/);
  assert.ok(f.lines.some((l) => /patch 1/.test(l)));
  assert.ok(f.lines.some((l) => /ดูสาเหตุโจทย์ที่ล้ม/.test(l)));
  assert.ok(f.lines.some((l) => /โหมดจำลอง/.test(l)));
  // ข้อมูลล้น → ยังไม่เกิน 12 บรรทัด และคง 4 บรรทัดหลัก
  const big = { ...data, backlog: { open: 9, doing: 1, high: [{ title: "a" }, { title: "b" }, { title: "c" }] }, routines: { today: [{ name: "x", at: now + 60_000 }] }, yesterday: { ...data.yesterday, failedJobs: [{ goal: "1" }, { goal: "2" }] }, waiting: { approvals: 1, questions: 1, patches: 1, pushes: 1, reviews: 1 } };
  const fb = B.formatBrief(big, now);
  assert.ok(fb.lines.length <= 12); assert.match(fb.lines[0], /^เมื่อวาน/); assert.match(fb.lines[1], /รอคุณตัดสินใจ 5 เรื่อง/);
  console.log("✅ สรุปตอนเช้า: ตัวเลขเมื่อวานตามเวลาไทย, เรื่องที่รอคุณ, คำแนะนำ, ≤ 12 บรรทัด");

  // รันผ่านงานประจำ → บันทึก + event + ไม่ส่ง webhook เมื่อไม่มี URL
  const briefEvents = [];
  bus.on("event", (e) => { if (e.type === "brief.created") briefEvents.push(e.data); });
  const out = R.runNow(rb.id);
  assert.ok(out.brief); assert.equal(out.brief.by, `routine:${rb.id}`); assert.equal(out.brief.notified, null);
  assert.equal(B.latestBrief().id, out.brief.id); assert.equal(briefEvents.length, 1);
  assert.equal(R.getRoutine(rb.id).lastStatus, "brief");
  // ส่ง webhook (Telegram ผ่าน Hermes)
  const sent = [];
  const b2 = B.createBrief({ notify: true, url: "http://hook.test/x", secret: "s", dashboardUrl: "https://ai.example.com", deliverImpl: async (url, payload, opts) => { sent.push({ url, payload, opts }); return { ok: true, status: 200 }; } });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.length, 1); assert.equal(sent[0].payload.event, "brief.daily"); assert.equal(sent[0].payload.goal, b2.title);
  assert.equal(sent[0].payload.summary, b2.lines.join("\n")); assert.equal(sent[0].payload.resultPath, "https://ai.example.com/routines#brief"); assert.equal(sent[0].opts.attempts, 2);
  assert.equal(B.latestBrief().notified.status, "sent");
  assert.equal(B.briefHistory().length, 2);
  console.log("✅ สรุปผ่านงานประจำ: บันทึก data/briefs.json + event, notify → payload brief.daily (goal/summary/resultPath) สถานะ sent");
} finally {
  R._resetForTests();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (routines)");
