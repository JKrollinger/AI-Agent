// test-interview.mjs — unit: ซักประวัติ (server/interview.js) — docs/24-interview.md
//   ตัดคำตอบงานประจำตามเวลา/วัน (เวลาก่อนงาน/งานก่อนเวลา/เลขข้อ) · ลำดับคำถาม + ข้าม + ถามต่อ (LIVE จำลอง) · สรุป SIM/LIVE
//   ตรวจร่างจากโมเดล (รอบเวลาผิด/กฎที่ไม่มีจริงถูกทิ้ง) · ใช้รูปแบบ: ความรู้ (เติมหัวข้อว่าง/ต่อท้าย) งานประจำปิดไว้ งานสั่งบ่อย กฎ
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-interview-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.LOG_EVENTS = "0";
const I = await import("../../server/interview.js");
const kb = await import("../../server/knowledge.js");
const routines = await import("../../server/routines.js");
const approvals = await import("../../server/approvals.js");

try {
  // ---------- ตัดงานประจำ ----------
  const seg = (t) => I.splitTasks(t).map((s) => [s, I.scheduleIn(s, { defaultDaily: true })]);
  assert.deepEqual(seg("9:00 ตอบแชตลูกค้า 13:00 แพ็กของส่ง").map(([s, c]) => [s, c.time]), [["9:00 ตอบแชตลูกค้า", "09:00"], ["13:00 แพ็กของส่ง", "13:00"]]);
  assert.deepEqual(seg("ทุกศุกร์ 17:00 สรุปยอดขาย ต้นเดือนเช็กสต็อก").map(([, c]) => c), [{ kind: "weekly", time: "17:00", days: [5] }, { kind: "cron", expr: "0 9 1 * *" }], "วัน+เวลาที่ติดกันเป็นงานเดียว");
  assert.deepEqual(seg("ตอบแชต 9 โมง แพ็กของบ่าย 2 ไลฟ์ 2 ทุ่ม").map(([s, c]) => [s, c.time]), [["ตอบแชต 9 โมง", "09:00"], ["แพ็กของบ่าย 2", "14:00"], ["ไลฟ์ 2 ทุ่ม", "20:00"]], "งานก่อนเวลา");
  assert.deepEqual(seg("1) 9.30 เปิดร้าน\n2) 6 โมงเย็น ปิดยอด").map(([, c]) => c.time), ["09:30", "18:00"], "เลขข้อไม่กินเวลา");
  assert.deepEqual(I.scheduleIn("ทุกวันธรรมดา 8:00 เช็กอีเมล"), { kind: "weekdays", time: "08:00" });
  assert.equal(I.scheduleIn("ตอบแชตลูกค้า"), null, "ไม่มีเวลา/วัน = ไม่ใช่งานตามเวลา");
  assert.equal(I.scheduleIn("ไม่มี", { defaultDaily: true }), null);
  for (const [, c] of [...seg("9:00 ก 13:00 ข"), ...seg("ทุกศุกร์ 17:00 ค สิ้นเดือน ง")]) assert.doesNotThrow(() => routines.normalizeSchedule(c), JSON.stringify(c));
  console.log("✅ ตัดงานประจำ: เวลาก่อน/หลังงาน · วัน+เวลาเป็นกลุ่มเดียว · บ่าย/ทุ่ม/โมงเย็น · ต้น/สิ้นเดือน · เลขข้อ · ผ่านตัวตรวจรอบเวลา");

  // ---------- สัมภาษณ์ ----------
  I.start();
  let v = I.view();
  assert.equal(v.current.qid, "q1"); assert.equal(v.progress.total, I.QUESTIONS.length);
  await assert.rejects(I.answer({ qid: "q1", text: "  " }), (e) => e.status === 400, "คำตอบว่าง");
  await assert.rejects(I.answer({ qid: "q2", text: "x" }), (e) => e.status === 409, "ตอบข้ามลำดับ");
  // LIVE จำลอง: q1 ได้คำถามต่อ 1 ครั้ง
  const calls = [];
  const fake = (reply) => async (opts) => { calls.push(opts); return { text: JSON.stringify(reply), usage: { input_tokens: 10, output_tokens: 5 } }; }; // ไม่บอกรุ่น = คิดราคาตามรุ่นของกัปตัน
  let r = await I.answer({ qid: "q1", text: "ร้านขายการ์ดสะสมที่เชียงใหม่" }, { live: true, call: fake({ ask: true, question: "ขายออนไลน์ด้วยไหมครับ" }) });
  assert.equal(r.followup.q, "ขายออนไลน์ด้วยไหมครับ");
  assert.match(calls[0].prompt, /<answer>\nร้านขายการ์ดสะสมที่เชียงใหม่\n<\/answer>/, "คำตอบส่งเป็นข้อมูล");
  assert.deepEqual([I.view().current.qid, I.view().current.followup], ["q1", true]);
  r = await I.answer({ qid: "q1", text: "ขายใน Facebook ด้วย" }, { live: true, call: fake({ ask: true, question: "ไม่ควรถามอีก" }) });
  assert.equal(r.followup, null, "ถามต่อได้ข้อละครั้ง"); assert.equal(calls.length, 1, "คำตอบของคำถามต่อไม่เรียกโมเดล");
  r = await I.answer({ qid: "q2", text: "นักสะสมวัยทำงาน" }, { live: true, call: async () => { throw new Error("overloaded"); } });
  assert.equal(r.followup, null, "โมเดลล่ม = ไปข้อถัดไป");
  await I.answer({ qid: "q3", text: "กล่องสุ่ม 1,200 บาท" });
  await I.answer({ qid: "q4", skip: true });
  await I.answer({ qid: "q5", text: "9:00 ตอบแชตลูกค้า 20:00 ไลฟ์ขายการ์ด" });
  await I.answer({ qid: "q6", text: "ทุกศุกร์ 17:00 สรุปยอดขาย" });
  await I.answer({ qid: "q7", text: "คิดแคปชันทุกวัน\nตอบคำถามเดิมซ้ำ" });
  await I.answer({ qid: "q8", skip: true });
  await I.answer({ qid: "q9", text: "ต้องถามก่อนลดราคา และก่อนสร้างรูปโปรโมต ห้ามสัญญาวันส่งของ" });
  v = I.view();
  assert.equal(v.current, null, "ครบทุกข้อ"); assert.deepEqual([v.progress.answered, v.progress.skipped], [9, 2]);
  await assert.rejects(I.answer({ qid: "q9", text: "x" }), (e) => e.status === 409);
  console.log("✅ สัมภาษณ์: ลำดับคำถาม · คำตอบว่าง 400 · ข้ามลำดับ 409 · ถามต่อข้อละครั้ง (LIVE) · โมเดลล่มไปต่อได้ · ข้ามได้");

  // ---------- สรุป SIM ----------
  const ruleKeys = ["generate_image", "remember", "mcp:playwright"];
  let { profile } = await I.summarize({ live: false, ruleKeys });
  assert.equal(profile.by, "sim");
  assert.match(profile.knowledge.find((k) => k.sectionId === "business").body, /ร้านขายการ์ดสะสม[\s\S]*Facebook[\s\S]*นักสะสม/);
  assert.ok(!profile.knowledge.some((k) => k.sectionId === "voice"), "ข้อที่ข้ามไม่มีหัวข้อ");
  assert.match(profile.knowledge.find((k) => k.sectionId === "policy").body, /ห้ามสัญญาวันส่งของ/);
  assert.deepEqual(profile.routines.map((x) => [x.schedule.kind, x.schedule.time]), [["daily", "09:00"], ["daily", "20:00"], ["weekly", "17:00"]]);
  assert.match(profile.routines[2].goal, /สรุปยอดขาย[\s\S]*นักวิเคราะห์การเงิน/, "งานยอดขาย → การเงิน");
  assert.match(profile.routines[1].goal, /นักการตลาด/, "ไลฟ์ → การตลาด");
  assert.deepEqual(profile.quick.map((q) => q.name), ["คิดแคปชันทุกวัน", "ตอบคำถามเดิมซ้ำ"]);
  assert.deepEqual(profile.rules, [{ key: "generate_image", effect: "ask", why: "คุณบอกว่าเรื่องภาพต้องถามก่อน" }]);
  console.log("✅ สรุป SIM: ความรู้จากคำตอบตรง ๆ (ข้อที่ข้ามไม่มี) · งานประจำตามเวลา + ตำแหน่งตามคำ · งานสั่งบ่อยจากปัญหา · กฎจากเรื่องที่ต้องถามก่อน");

  // ---------- ตรวจร่างจากโมเดล ----------
  const clean = I.cleanProfile({
    knowledge: [{ title: "ธุรกิจของเรา", body: "ร้านการ์ด" }, { title: "", body: "x" }],
    routines: [{ name: "สรุปยอด", goal: "สรุปยอดสัปดาห์", kind: "weekly", time: "17:00", days: [5], role: "finance", why: "" }, { name: "ผิด", goal: "x", kind: "weekly", time: "17:00", days: [], role: "x", why: "" }, { name: "เดือน", goal: "ปิดบัญชี", kind: "monthly", time: "8:30", days: [], role: "hacker", why: "" }],
    quick: [{ name: "แคปชัน", goal: "เขียนแคปชัน 3 แบบ", role: "marketer" }, { name: "ว่าง", goal: "", role: "" }],
    rules: [{ key: "generate_image", effect: "ask", why: "" }, { key: "mcp:evil", effect: "allow", why: "" }, { key: "remember", effect: "deny", why: "" }],
    problems: [{ problem: "แคปชัน", help: "ร่างให้", role: "marketer" }],
  }, { ruleKeys });
  assert.deepEqual(clean.routines.map((x) => [x.name, x.schedule, x.role]), [["สรุปยอด", { kind: "weekly", time: "17:00", days: [5] }, "finance"], ["เดือน", { kind: "cron", expr: "30 8 1 * *" }, null]], "รอบเวลาผิดถูกทิ้ง · ตำแหน่งที่ไม่รู้จัก = null");
  assert.deepEqual(clean.rules.map((x) => x.key), ["generate_image"], "กฎรับเฉพาะ key ที่มีจริงและ ask/allow");
  assert.equal(clean.knowledge.length, 1); assert.equal(clean.quick.length, 1);
  // LIVE summarize ผ่านตัวจำลอง
  ({ profile } = await I.summarize({ live: true, ruleKeys, call: fake({ knowledge: [{ title: "ธุรกิจของเรา", body: "ร้านการ์ดสะสม เชียงใหม่" }], routines: [], quick: [{ name: "แคปชัน", goal: "เขียนแคปชันโพสต์ขายการ์ด 3 แบบ", role: "marketer" }], rules: [], problems: [] }) }));
  assert.equal(profile.by, "live"); assert.match(calls.at(-1).prompt, /<interview>[\s\S]*ร้านขายการ์ดสะสม[\s\S]*<\/interview>/);
  await assert.rejects(I.summarize({ live: true, ruleKeys, call: async () => ({ text: "not json" }) }), (e) => e.status === 503);
  console.log("✅ ร่างจากโมเดล: รอบเวลาผิด/ตำแหน่งแปลก/กฎที่ไม่มีจริงถูกตัด · LIVE ส่งบทสัมภาษณ์เป็นข้อมูล · ตอบผิดรูป 503");

  // ---------- ใช้รูปแบบ ----------
  ({ profile } = await I.summarize({ live: false, ruleKeys }));
  const before = kb.knowledgeView();
  const kbSaved = kb.saveKnowledge({ rev: before.rev, sections: before.sections.map((s) => ({ id: s.id, title: s.title, body: s.id === "policy" ? "ห้ามขายของปลอม" : "" })) });
  assert.ok(kbSaved.rev > before.rev);
  const iBiz = profile.knowledge.findIndex((k) => k.sectionId === "business"), iPol = profile.knowledge.findIndex((k) => k.sectionId === "policy"), iWork = profile.knowledge.findIndex((k) => k.title === "งานประจำของเจ้าของธุรกิจ");
  const res = I.apply({ knowledge: [iBiz, iPol, iWork], routines: [0, 2, 99], quick: [0, 0, 1], rules: [0] }, { ruleKeys });
  assert.deepEqual([res.knowledge, res.routines, res.quick, res.rules, res.errors], [3, 2, 2, 1, []]);
  const k = kb.knowledgeView().sections;
  assert.match(k.find((s) => s.id === "business").body, /^ร้านขายการ์ดสะสม/, "หัวข้อว่าง = ใส่");
  assert.match(k.find((s) => s.id === "policy").body, /^ห้ามขายของปลอม\n\n\(จากการซักประวัติ [^)]+\)\nต้องถามก่อนลดราคา/, "มีเนื้อหาแล้ว = ต่อท้าย");
  assert.ok(k.some((s) => s.title === "งานประจำของเจ้าของธุรกิจ"), "หัวข้อใหม่");
  assert.ok(routines.listRoutines().every((x) => x.enabled === false), "งานประจำปิดไว้ตามค่าเริ่มต้น");
  assert.equal(approvals.rulesView().generate_image, "ask");
  assert.equal(I.quickList().length, 2);
  assert.equal(I.apply({ quick: [0] }, { ruleKeys }).quick, 0, "งานสั่งบ่อยซ้ำไม่เพิ่ม");
  assert.equal(I.apply({ routines: [1], enableRoutines: true }, { ruleKeys }).routines, 1);
  assert.equal(routines.listRoutines().filter((x) => x.enabled).length, 1, "ติ๊กเปิดทันที = เปิด");
  const q = I.addQuick({ name: "", goal: "สรุปออเดอร์วันนี้" });
  assert.equal(q.name, "สรุปออเดอร์วันนี้");
  assert.ok(I.removeQuick(q.id)); assert.throws(() => I.removeQuick(q.id), (e) => e.status === 404);
  console.log("✅ ใช้รูปแบบ: ความรู้ (หัวข้อว่างใส่ / มีแล้วต่อท้าย / หัวข้อใหม่) · งานประจำปิดไว้ (เลือกเปิดได้) · งานสั่งบ่อยไม่ซ้ำ · กฎ · เพิ่ม/ลบงานสั่งบ่อย");

  // ---------- เก็บถาวร + เริ่มใหม่ ----------
  I._resetForTests();
  v = I.view();
  assert.equal(v.progress.answered, 9); assert.ok(v.profile && v.appliedAt); assert.equal(v.quick.length, 2);
  I.start({ restart: true });
  v = I.view();
  assert.deepEqual([v.progress.answered, v.profile, v.current.qid, v.quick.length], [0, null, "q1", 2], "เริ่มใหม่ล้างคำตอบ/ร่าง เก็บงานสั่งบ่อย");
  await assert.rejects(I.summarize(), (e) => e.status === 400, "ตอบไม่พอ");
  console.log("✅ เก็บใน data/interview.json · เริ่มซักใหม่ล้างคำตอบและร่าง (งานสั่งบ่อยยังอยู่) · ตอบไม่ถึง 3 ข้อสรุปไม่ได้");
} finally {
  routines.stopScheduler?.();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (interview)");
