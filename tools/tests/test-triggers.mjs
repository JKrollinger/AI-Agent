// test-triggers.mjs — unit: ทริกเกอร์โหมดเฝ้าดู (server/triggers.js) + คำติ → เสนอกฎ (server/rule-suggest.js) — docs/21-triggers.md
//   ตรวจค่า, ไม่ยิงย้อน, ไฟล์ต้องนิ่ง 1 รอบ, ≤ 4 ไฟล์ต่อครั้ง (ที่เหลือรอบถัดไป), ชนิด/ขนาด/ไฟล์ชั่วคราว/โฟลเดอร์ย่อย, โควตาต่อชั่วโมง,
//   ลายเซ็น (ผิด/เวลาเก่า/ใช้ซ้ำ/ผิดบ่อย → 429), คำติ (ไทย/อังกฤษ) และผู้สมัครกฎจากเครื่องมือที่ใช้จริง
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-triggers-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.TRIGGER_INBOX_DIR = path.join(TMP, "inbox");
delete process.env.TRIGGERS;
const TR = await import("../../server/triggers.js");
const RS = await import("../../server/rule-suggest.js");
const { state, createJob, createTask } = await import("../../server/state.js");
const approvals = await import("../../server/approvals.js");

try {
  const submitted = [];
  TR.setDeps({ submit: (goal, opts) => { const j = { id: `job-${submitted.length + 1}` }; submitted.push({ goal, opts }); return j; } });

  // ---------- ตรวจค่า ----------
  assert.throws(() => TR.createTrigger({ type: "folder", name: "x", goal: "y", agentId: "dev-1", folder: "a" }), /โหมดเฝ้าดูไม่ใช้นักพัฒนา/);
  assert.throws(() => TR.createTrigger({ type: "folder", name: "x", goal: "y", agentId: "res-1", folder: "a/b" }), /ไม่มีพาธ/);
  assert.throws(() => TR.createTrigger({ type: "folder", name: "", goal: "y", agentId: "res-1", folder: "a" }), /ตั้งชื่อ/);
  assert.throws(() => TR.createTrigger({ type: "folder", name: "x", goal: "", agentId: "res-1", folder: "a" }), /ทำอะไร/);

  // ---------- โฟลเดอร์ ----------
  const dir = path.join(TMP, "inbox", "docs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "old.txt"), "มีก่อนเปิด");
  const { trigger: t } = TR.createTrigger({ type: "folder", name: "เอกสาร", goal: "สรุปเอกสาร", agentId: "res-1", folder: "docs", maxPerHour: 2 });
  assert.equal(t.seenCount, 1);
  assert.throws(() => TR.createTrigger({ type: "folder", name: "ซ้ำ", goal: "y", agentId: "res-1", folder: "DOCS" }), /ถูกทริกเกอร์อื่นใช้แล้ว/);
  assert.equal(TR.pollAll().length, 0, "ไฟล์เดิมไม่ยิงย้อน");
  for (let i = 1; i <= 6; i++) fs.writeFileSync(path.join(dir, `ไฟล์${i}.md`), `# เอกสาร ${i}`);
  fs.writeFileSync(path.join(dir, "evil.exe"), "MZ");
  fs.writeFileSync(path.join(dir, "~$lock.docx"), "x");
  fs.writeFileSync(path.join(dir, "กำลังโหลด.part"), "x");
  fs.mkdirSync(path.join(dir, "sub"));
  fs.writeFileSync(path.join(dir, "sub", "ซ่อน.txt"), "x");
  assert.equal(TR.pollAll().length, 0, "รอบแรก: รอไฟล์นิ่ง");
  let fired = TR.pollAll();
  assert.equal(fired.length, 1); assert.equal(fired[0].status, "submitted");
  assert.equal(submitted.at(-1).opts.attachments.length, 4, "≤ 4 ไฟล์ต่อครั้ง");
  assert.deepEqual(submitted.at(-1).opts.watch, { triggerId: t.id, name: "เอกสาร", via: "folder" });
  assert.equal(submitted.at(-1).opts.plan[0].agentId, "res-1");
  assert.ok(!submitted.at(-1).opts.attachments.some((a) => /exe|lock|part|ซ่อน/.test(a.name)));
  assert.match(fired[0].detail, /evil\.exe \(ชนิดไม่รองรับ\)/);
  fired = TR.pollAll();
  assert.equal(fired.length, 1, "ไฟล์ที่เหลือยิงรอบถัดไป");
  assert.equal(submitted.at(-1).opts.attachments.length, 2);
  fs.writeFileSync(path.join(dir, "ไฟล์7.md"), "# 7");
  TR.pollAll();
  assert.equal(TR.pollAll().length, 0, "เกินโควตา 2 ครั้งต่อชั่วโมง → รอ");
  assert.ok(TR.apiView().log.some((e) => e.status === "skipped" && /โควตา/.test(e.error)));
  console.log("✅ โฟลเดอร์: ไม่ยิงย้อน · ไฟล์ต้องนิ่ง · ≤ 4 ไฟล์ต่อครั้ง ที่เหลือรอบหน้า · ข้าม .exe/~$/.part/โฟลเดอร์ย่อย · โควตาต่อชั่วโมง");

  // ---------- webhook ----------
  const { trigger: w, secret } = TR.createTrigger({ type: "webhook", name: "ออเดอร์", goal: "ตรวจออเดอร์", agentId: "mkt-1" });
  const now = Date.now(), ts = Math.floor(now / 1000), body = JSON.stringify({ a: 1 });
  assert.equal(TR.receiveWebhook(w.id, { raw: body, timestamp: ts, signature: TR.signBody(secret, ts, body), ip: "1.1.1.1", now }).status, 202);
  assert.equal(TR.receiveWebhook(w.id, { raw: body, timestamp: ts, signature: TR.signBody(secret, ts, body), ip: "1.1.1.1", now }).status, 409, "replay");
  assert.equal(TR.receiveWebhook(w.id, { raw: body, timestamp: ts, signature: TR.signBody(secret, ts, `${body} `), ip: "1.1.1.1", now }).status, 401, "body ถูกแก้");
  assert.equal(TR.receiveWebhook(w.id, { raw: body, timestamp: ts - 400, signature: TR.signBody(secret, ts - 400, body), ip: "1.1.1.1", now }).status, 401, "เวลาเก่า");
  assert.equal(TR.receiveWebhook(t.id, { raw: body, timestamp: ts, signature: TR.signBody(secret, ts, body), ip: "1.1.1.1", now }).status, 401, "ทริกเกอร์โฟลเดอร์รับ webhook ไม่ได้");
  for (let i = 0; i < TR.HOOK_MAX_FAILS; i++) TR.receiveWebhook("tr-00000000", { raw: body, timestamp: ts, signature: "sha256=" + "0".repeat(64), ip: "6.6.6.6", now });
  assert.equal(TR.receiveWebhook(w.id, { raw: body, timestamp: ts + 1, signature: TR.signBody(secret, ts + 1, body), ip: "6.6.6.6", now }).status, 429, "IP ที่เดาผิดบ่อยถูกพัก");
  assert.equal(TR.receiveWebhook(w.id, { raw: JSON.stringify({ b: 2 }), timestamp: ts + 2, signature: TR.signBody(secret, ts + 2, JSON.stringify({ b: 2 })), ip: "2.2.2.2", now }).status, 202, "IP อื่นไม่โดน");
  assert.equal(TR.receiveWebhook(w.id, { raw: "ไม่ใช่ JSON", timestamp: ts + 3, signature: TR.signBody(secret, ts + 3, "ไม่ใช่ JSON"), ip: "2.2.2.2", now }).status, 400);
  assert.ok(!JSON.stringify(TR.apiView()).includes(secret), "apiView ไม่มีรหัสลับ");
  console.log("✅ webhook: ลายเซ็นถูก 202 · replay 409 · body ถูกแก้/เวลาเก่า/ชนิดผิด 401 · ผิดบ่อย 429 ต่อ IP · payload ไม่ใช่ JSON 400 · ไม่เผยรหัสลับ");

  // ---------- คำติ → เสนอกฎ ----------
  for (const s of ["ต่อไปให้ถามก่อนส่งอีเมล", "อย่าโพสต์เอง", "ห้ามแก้ไฟล์เอง", "ขออนุญาตก่อนทุกครั้ง", "please ask me first", "don't send emails on your own"]) assert.equal(RS.detectComplaint(s).matched, true, s);
  for (const s of ["สรุปยอดขายเดือนนี้", "วางแผนการตลาดก่อนเปิดร้าน", "เขียนบทความเรื่องการถามคำถาม"]) assert.equal(RS.detectComplaint(s).matched, false, s);
  const job = createJob("งานทดสอบกฎ");
  const task = createTask({ jobId: job.id, seq: 1, title: "จดลูกค้า", description: "", role: "researcher" });
  task.toolsUsed = ["web_search", "remember", "generate_image"]; task.preferredAgentId = "res-1";
  job.taskIds = [task.id];
  approvals.setRule("generate_image", "ask");
  const c = RS.suggestRules({ text: "ต่อไปถามก่อนนะ", jobId: job.id });
  assert.deepEqual(c.candidates.map((x) => [x.key, x.current]), [["remember", "default"], ["generate_image", "ask"]], "web_search ตั้งกฎไม่ได้จึงไม่เสนอ");
  assert.equal(c.candidates[0].usedIn.taskTitle, "จดลูกค้า");
  assert.deepEqual(RS.suggestRules({ text: "สรุปข่าว" }).candidates, []);
  console.log("✅ คำติ: ตรวจจับไทย/อังกฤษ ไม่จับข้อความทั่วไป · เสนอเฉพาะเครื่องมือที่ตั้งกฎได้และใช้จริง พร้อมกฎปัจจุบัน");
} finally {
  TR._resetForTests();
  state.jobs.clear(); state.tasks.clear();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (triggers)");
