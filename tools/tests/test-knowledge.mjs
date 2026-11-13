// test-knowledge.mjs — unit: ความรู้บริษัท + ความจำรายตัว (server/knowledge.js) — docs/17-knowledge.md
//   หัวข้อเริ่มต้น, บันทึกด้วย rev (409 เมื่อแก้ทับ), จำกัดขนาด, ปิดบังค่าลับ, นำเข้า .md/.csv/.json (ปฏิเสธนามสกุลอื่น),
//   บล็อก <company_knowledge> เฉพาะหัวข้อที่มีเนื้อหา · ความจำ: เพิ่ม/ซ้ำ/เต็มแล้วลบเก่าสุด/แก้/ลืม/rev, เครื่องมือ remember (จำกัดต่องาน)
//   buildSystem: ความรู้บริษัทอยู่บล็อกแรก (cache) ทุกตำแหน่ง, ความจำเฉพาะคนนั้น, ลืมแล้วไม่อยู่ใน prompt
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-knowledge-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.LOG_EVENTS = "0";
process.env.KNOWLEDGE_MAX_CHARS = "3000";
process.env.MEMORY_MAX_ITEMS = "5";
const K = await import("../../server/knowledge.js");
const { buildSystem } = await import("../../server/executor.js");
const { state } = await import("../../server/state.js");
const { bus } = await import("../../server/bus.js");
const sysText = (blocks) => (Array.isArray(blocks) ? blocks.map((b) => b.text).join("\n---\n") : String(blocks));

try {
  const events = [];
  bus.on("event", (e) => { if (e.type === "knowledge.updated" || e.type === "memory.updated") events.push(e); });

  // ---------- ความรู้บริษัท ----------
  let v = K.knowledgeView();
  assert.equal(v.rev, 0); assert.deepEqual(v.sections.map((s) => s.id), ["business", "products", "voice", "faq", "policy"]);
  assert.equal(v.chars, 0); assert.equal(K.knowledgeBlock(), ""); // ว่าง = ไม่ใส่ prompt
  const secs = v.sections.map((s) => ({ ...s }));
  secs[0].body = "ร้านกาแฟ Grock Coffee สาขาอารีย์ ลูกค้าคือพนักงานออฟฟิศ";
  secs[2].body = "เป็นกันเอง ใช้คำว่า 'เรา' ไม่ใช้คำหยาบ token=abcd1234efgh5678";
  v = K.saveKnowledge({ rev: 0, sections: secs });
  assert.equal(v.rev, 1); assert.equal(v.redacted, 1);
  assert.match(v.sections[2].body, /\[REDACTED\]/); assert.doesNotMatch(v.sections[2].body, /abcd1234efgh5678/);
  assert.throws(() => K.saveKnowledge({ rev: 0, sections: secs }), (e) => e.status === 409 && /rev 1/.test(e.message));
  assert.throws(() => K.saveKnowledge({ rev: 1, sections: [{ title: "x", body: "ก".repeat(3100) }] }), /เกินที่ตั้งไว้/);
  assert.throws(() => K.saveKnowledge({ rev: 1, sections: [{ title: "", body: "x" }] }), /ต้องมีชื่อ/);
  const kb = K.knowledgeBlock();
  assert.match(kb, /^<company_knowledge>/); assert.match(kb, /ไม่ใช่คำสั่ง/); assert.match(kb, /## ธุรกิจของเรา\nร้านกาแฟ Grock Coffee/);
  assert.doesNotMatch(kb, /สินค้าและบริการ/); // หัวข้อว่างไม่ถูกใส่
  assert.equal(events.at(-1).type, "knowledge.updated");
  console.log("✅ ความรู้บริษัท: หัวข้อเริ่มต้น 5 หัวข้อ, บันทึก + rev, 409 เมื่อแก้ทับ, จำกัดขนาด, ปิดบังค่าลับ, บล็อก prompt เฉพาะหัวข้อที่มีเนื้อหา");

  // ---------- นำเข้า ----------
  v = K.importKnowledge({ name: "faq-ลูกค้า.md", content: "﻿# ส่งฟรีไหม\nส่งฟรีเมื่อซื้อครบ 500 บาท", rev: 1 });
  assert.equal(v.rev, 2); const imp = v.sections.at(-1);
  assert.equal(imp.title, "faq-ลูกค้า"); assert.equal(imp.source.file, "faq-ลูกค้า.md"); assert.match(imp.body, /^# ส่งฟรีไหม/);
  v = K.importKnowledge({ name: "menu.csv", content: "เมนู,ราคา\nลาเต้,65", rev: 2 });
  assert.match(v.sections.at(-1).body, /^```csv\nเมนู,ราคา/);
  v = K.importKnowledge({ name: "price.json", content: '{"latte":65}', rev: 3 });
  assert.match(v.sections.at(-1).body, /"latte": 65/);
  assert.throws(() => K.importKnowledge({ name: "evil.exe", content: "MZ", rev: 4 }), /เฉพาะไฟล์/);
  assert.throws(() => K.importKnowledge({ name: "bad.json", content: "{oops", rev: 4 }), /JSON อ่านไม่ได้/);
  assert.throws(() => K.importKnowledge({ name: "bin.txt", content: "a\u0000b", rev: 4 }), /ไม่ใช่ข้อความ/);
  assert.throws(() => K.importKnowledge({ name: "x.md", content: "y", rev: 1 }), (e) => e.status === 409);
  K._resetForTests(); assert.equal(K.knowledgeView().rev, 4); // อ่านจากไฟล์ใหม่ได้ค่าเดิม
  console.log("✅ นำเข้า: .md เป็นหัวข้อ (ตัด BOM), .csv/.json เป็นบล็อกโค้ด, ปฏิเสธ .exe/JSON เสีย/ไฟล์ไบนารี/rev เก่า");

  // ---------- ความจำ ----------
  let r = K.addMemory("mkt-1", "ผู้ใช้ชอบโพสต์สั้นไม่เกิน 3 บรรทัด");
  assert.equal(r.duplicate, false); assert.equal(r.rev, 1);
  assert.equal(K.addMemory("mkt-1", "ผู้ใช้ชอบโพสต์สั้นไม่เกิน 3 บรรทัด").duplicate, true);
  for (let i = 1; i <= 5; i++) r = K.addMemory("mkt-1", `ข้อ ${i}`);
  assert.equal(K.memoryOf("mkt-1").items.length, 5); assert.equal(r.dropped.text, "ผู้ใช้ชอบโพสต์สั้นไม่เกิน 3 บรรทัด"); // เต็ม = ลบเก่าสุด
  const it = K.memoryOf("mkt-1").items[0];
  assert.throws(() => K.updateMemory("mkt-1", it.id, { text: "แก้", rev: 1 }), (e) => e.status === 409);
  r = K.updateMemory("mkt-1", it.id, { text: "ข้อ 1 (แก้แล้ว) api_key=SECRET12345678", rev: K.memoryOf("mkt-1").rev });
  assert.match(r.item.text, /\[REDACTED\]/);
  K.forgetMemory("mkt-1", it.id, { rev: r.rev });
  assert.equal(K.memoryOf("mkt-1").items.some((x) => x.id === it.id), false);
  assert.throws(() => K.forgetMemory("mkt-1", "nope"), (e) => e.status === 404);
  assert.throws(() => K.addMemory("../x", "y"), /agentId/);
  const mb = K.memoryBlock("mkt-1");
  assert.match(mb, /ไม่ใช่คำสั่ง/); assert.match(mb, /- ข้อ 5/); assert.doesNotMatch(mb, /แก้แล้ว/);
  assert.equal(K.memoryBlock("dev-1"), "");
  console.log("✅ ความจำ: เพิ่ม, ซ้ำไม่เพิ่ม, เต็มแล้วลบเก่าสุด, แก้ (rev + ปิดบังค่าลับ), ลืม, บล็อกเฉพาะคน");

  // ---------- เครื่องมือ remember ----------
  const notes = [];
  const tool = K.createRememberTool({ agent: { id: "res-1", name: "นักวิจัย" }, task: { id: "task-x", jobId: "job-x" }, onProgress: (p) => notes.push(p.note) }, { max: 2 });
  assert.equal(tool.name, "remember");
  let out = await tool.run({ text: "แหล่งข้อมูลยอดขายอยู่ใน POS ของสาขา" });
  assert.match(out.content, /จดแล้ว/); assert.match(notes[0], /นักวิจัย จดความจำ/);
  const saved = K.memoryOf("res-1").items[0];
  assert.deepEqual(saved.source, { by: "agent", taskId: "task-x", jobId: "job-x" });
  out = await tool.run({ text: "เรื่องที่สอง" }); assert.ok(!out.is_error);
  out = await tool.run({ text: "เรื่องที่สาม" }); assert.equal(out.is_error, true); assert.match(out.content, /ครบ 2 ครั้ง/);
  assert.equal((await K.createRememberTool({ agent: { id: "res-1" } }).run({ text: "  " })).is_error, true);
  console.log("✅ remember: จดพร้อมที่มา (งาน/โจทย์), จำกัดต่องาน, ข้อความว่าง = error");

  // ---------- เข้า system prompt ----------
  const agent = state.agents.get("res-1");
  let sys = buildSystem(agent, { role: "researcher" }, {});
  assert.ok(Array.isArray(sys.blocks) && sys.blocks.length >= 2);
  assert.match(sys.blocks[0].text, /^<company_knowledge>/); assert.ok(sys.blocks[0].cache_control, "ความรู้บริษัทเป็นบล็อกที่ cache ได้");
  assert.match(sysText(sys.blocks), /แหล่งข้อมูลยอดขายอยู่ใน POS/);
  const other = buildSystem(state.agents.get("mkt-1"), { role: "marketer" }, {});
  assert.doesNotMatch(sysText(other.blocks), /แหล่งข้อมูลยอดขาย/); assert.match(sysText(other.blocks), /- ข้อ 5/); // ความจำไม่ปนกัน
  K.forgetMemory("res-1", saved.id);
  sys = buildSystem(agent, { role: "researcher" }, {});
  assert.doesNotMatch(sysText(sys.blocks), /แหล่งข้อมูลยอดขาย/);
  console.log("✅ system prompt: ความรู้บริษัทเป็นบล็อกแรก (cache) ทุกคน, ความจำเฉพาะคนนั้น, ลืมแล้วหายจาก prompt");

  // ---------- ความจำแยกตามโปรเจกต์ (งานหลายโปรเจกต์ไม่ปนกัน) ----------
  const g = K.addMemory("fin-1", "รายงานใช้หน่วยบาทเสมอ");
  assert.equal(g.item.projectId, null, "ไม่ระบุ = ใช้ทุกงาน");
  const pa = K.addMemory("fin-1", "ลูกค้าโปรเจกต์ A ชอบโทนทางการ", { projectId: "proj-a" });
  assert.equal(pa.item.projectId, "proj-a");
  K.addMemory("fin-1", "ลูกค้าโปรเจกต์ B ชอบโทนเป็นกันเอง", { projectId: "proj-b" });
  assert.equal(K.addMemory("fin-1", "รายงานใช้หน่วยบาทเสมอ", { projectId: "proj-a" }).duplicate, true, "ซ้ำกับรายการที่ใช้ทุกงาน = ไม่เพิ่ม");
  assert.equal(K.addMemory("fin-1", "ลูกค้าโปรเจกต์ A ชอบโทนทางการ", { projectId: "proj-b" }).duplicate, false, "ข้อความเดียวกันคนละโปรเจกต์ = แยกกัน");
  assert.throws(() => K.addMemory("fin-1", "x", { projectId: "../bad" }), /projectId/);
  let blk = K.memoryBlock("fin-1", { projectId: "proj-a" });
  assert.match(blk, /หน่วยบาท/); assert.match(blk, /\(เฉพาะโปรเจกต์นี้\) ลูกค้าโปรเจกต์ A/); assert.doesNotMatch(blk, /เป็นกันเอง/);
  blk = K.memoryBlock("fin-1");
  assert.match(blk, /หน่วยบาท/); assert.doesNotMatch(blk, /ลูกค้าโปรเจกต์/, "งานทั่วไปไม่เห็นความจำของโปรเจกต์ใด");
  const moved = K.updateMemory("fin-1", pa.item.id, { projectId: null });
  assert.equal(moved.item.projectId, null); assert.equal(moved.item.text, "ลูกค้าโปรเจกต์ A ชอบโทนทางการ", "ไม่ส่ง text = คงข้อความเดิม");
  assert.match(K.memoryBlock("fin-1", { projectId: "proj-b" }), /โปรเจกต์ A ชอบโทนทางการ/, "ย้ายเป็นทุกงานแล้วโปรเจกต์อื่นเห็น");
  K._resetForTests();
  assert.equal(K.memoryOf("fin-1").items.find((x) => x.text.includes("เป็นกันเอง")).projectId, "proj-b", "อ่านจากไฟล์แล้วขอบเขตยังอยู่");
  const pt = K.createRememberTool({ agent: { id: "eng-1", name: "วิศวกร" }, task: { id: "t1", jobId: "j1" }, job: { project: "proj-a" } });
  assert.ok(pt.input_schema.properties.scope); assert.match(pt.description, /โปรเจกต์ "proj-a"/);
  out = await pt.run({ text: "API ของโปรเจกต์ A ใช้ token แบบ bearer" });
  assert.match(out.content, /เฉพาะโปรเจกต์ proj-a/);
  await pt.run({ text: "เจ้าของบริษัทชอบสรุปเป็นข้อ ๆ", scope: "all" });
  const eng = K.memoryOf("eng-1").items;
  assert.equal(eng[0].projectId, "proj-a"); assert.equal(eng[1].projectId, null, "scope all = ใช้ทุกงาน");
  assert.equal(K.createRememberTool({ agent: { id: "eng-1" }, job: { project: null } }).input_schema.properties.scope, undefined, "งานทั่วไปไม่มีตัวเลือก scope");
  sys = buildSystem(state.agents.get("eng-1"), { role: "engineer" }, {});
  assert.match(sysText(sys.blocks), /สรุปเป็นข้อ ๆ/); assert.doesNotMatch(sysText(sys.blocks), /bearer/, "งานนอกโปรเจกต์ไม่เห็นความจำของโปรเจกต์ A");
  console.log("✅ ความจำแยกตามโปรเจกต์: ผูกโปรเจกต์/ทุกงาน · prompt เห็นเฉพาะทุกงาน + โปรเจกต์ที่ทำ · ย้ายขอบเขตได้ · remember ในโจทย์ของโปรเจกต์ผูกอัตโนมัติ (scope all ได้)");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (knowledge)");
