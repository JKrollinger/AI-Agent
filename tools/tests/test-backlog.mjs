// test-backlog.mjs — unit: งานค้าง (server/backlog.js, docs/13-backlog.md)
//   ตรวจค่า/CRUD/เรียงลำดับ/counts/apiView, runItem (ผูกโจทย์), attachBacklog (job.completed → review, job.failed → open, task.review รับพร้อมหมายเหตุ → รายการ qa ไม่ซ้ำ),
//   extractFollowUps จาก markdown, itemsFromJob (409 เมื่อยังไม่เสร็จ, ข้ามชื่อซ้ำ), บันทึกลงไฟล์
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-backlog-unit-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.LOG_EVENTS = "0";
const P = await import("../../server/projects.js");
const ST = await import("../../server/state.js");
const { bus } = await import("../../server/bus.js");
const B = await import("../../server/backlog.js");
const events = [];
bus.on("event", (e) => { if (e.type === "backlog.updated") events.push(e.data); });
const last = () => events[events.length - 1];

try {
  // โปรเจกต์สำหรับทดสอบ
  const root = path.join(TMP, "Shop");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "README.md"), "# Shop\n", "utf8");
  P.initPack(root, { id: "shop", name: "ร้านค้า", register: true });

  // ---------- 1) เพิ่ม + ตรวจค่า + เรียง + counts ----------
  {
    assert.throws(() => B.addItem({ title: "   " }), (e) => e.status === 400 && /ชื่อ/.test(e.message));
    assert.throws(() => B.addItem({ title: "x", project: "nope" }), (e) => e.status === 400 && /ไม่พบโปรเจกต์/.test(e.message));
    const a = B.addItem({ title: " งานแรก\u0007 ", detail: "d".repeat(3000), role: "bogus", priority: "weird" });
    assert.equal(a.title, "งานแรก"); assert.equal(a.detail.length, 2000); assert.equal(a.role, ""); assert.equal(a.priority, "normal"); assert.equal(a.status, "open"); assert.deepEqual(a.source, { type: "manual" }); assert.equal(a.project, null);
    assert.equal(last().action, "created"); assert.equal(last().item.id, a.id); assert.equal(last().item.projectName, "ไม่ระบุโปรเจกต์");
    const b = B.addItem({ title: "งานโปรเจกต์", project: "shop", role: "coder" });
    assert.equal(b.project, "shop"); assert.equal(b.role, "coder");
    const c = B.addItem({ title: "งานสำคัญ", priority: "high" });
    assert.deepEqual(B.listItems().map((x) => x.id), [c.id, b.id, a.id], "สำคัญก่อน → ใหม่ก่อน");
    assert.deepEqual(B.listItems({ project: "shop" }).map((x) => x.id), [b.id]);
    assert.deepEqual(B.listItems({ project: "" }).map((x) => x.id), [c.id, a.id]);
    const v = B.apiView();
    assert.deepEqual(v.counts, { open: 3, doing: 0, review: 0, done: 0 });
    assert.equal(v.projects[0].id, ""); assert.equal(v.projects[0].name, "ไม่ระบุโปรเจกต์"); assert.deepEqual(v.projects[0].counts, { open: 2, doing: 0, review: 0, done: 0 });
    const sp = v.projects.find((p) => p.id === "shop"); assert.equal(sp.name, "ร้านค้า"); assert.equal(sp.counts.open, 1);
    assert.equal(v.items.find((x) => x.id === b.id).projectName, "ร้านค้า"); assert.equal(v.items.find((x) => x.id === b.id).roleLabel, "นักพัฒนา"); assert.equal(v.items[0].job, null);
    const json = JSON.parse(fs.readFileSync(B.BACKLOG_FILE, "utf8"));
    assert.equal(Object.keys(json.items).length, 3, "บันทึกลงไฟล์");
    console.log("✅ addItem: ตรวจค่า/ตัดอักขระควบคุม/โปรเจกต์ต้องมีจริง, เรียงสำคัญก่อน-ใหม่ก่อน, counts/apiView/projects, event created, ไฟล์");
  }

  // ---------- 2) แก้ / ติ๊ก ----------
  {
    const [c, b, a] = B.listItems();
    assert.throws(() => B.updateItem("nope", {}), (e) => e.status === 404);
    assert.throws(() => B.updateItem(a.id, { title: "" }), (e) => e.status === 400);
    assert.throws(() => B.updateItem(a.id, { status: "review" }), (e) => e.status === 400 && /open|done/.test(e.message));
    let u = B.updateItem(a.id, { title: "งานแรก (แก้)", detail: "ใหม่", role: "marketer", priority: "high", project: "shop" });
    assert.equal(u.title, "งานแรก (แก้)"); assert.equal(u.role, "marketer"); assert.equal(u.priority, "high"); assert.equal(u.project, "shop"); assert.equal(last().action, "updated");
    u = B.updateItem(a.id, { status: "done" }); assert.equal(u.status, "done"); assert.ok(u.doneAt > 0);
    u = B.updateItem(a.id, { status: "open" }); assert.equal(u.status, "open"); assert.equal(u.doneAt, null);
    u = B.updateItem(a.id, { project: "" }); assert.equal(u.project, null);
    assert.deepEqual(B.apiView().counts, { open: 3, doing: 0, review: 0, done: 0 });
    void b; void c;
    console.log("✅ updateItem: 404/400, แก้ฟิลด์, ติ๊ก done/open (doneAt), ย้ายโปรเจกต์");
  }

  // ---------- 3) ส่งให้ทีม AI + ผูกโจทย์ + attachBacklog ----------
  {
    B.attachBacklog(bus);
    const it = B.addItem({ title: "ทำโปสเตอร์", detail: "ขนาด A4", role: "marketer", project: "shop" });
    assert.throws(() => B.runItem("nope", { submitJob: () => ({}) }), (e) => e.status === 404);
    assert.throws(() => B.runItem(it.id, {}), (e) => e.status === 500);
    let got = null;
    const submitJob = (goal, opts) => { got = { goal, opts }; return ST.createJob(goal, { project: opts.projectId, requestedBy: opts.requestedBy }); };
    const r = B.runItem(it.id, { submitJob });
    assert.ok(r.job.id.startsWith("job-")); assert.equal(r.item.status, "doing"); assert.equal(r.item.jobId, r.job.id); assert.equal(r.item.job.status, "planning"); assert.ok(r.item.job.progress > 0);
    assert.equal(got.opts.projectId, "shop"); assert.match(got.opts.requestedBy, /^งานค้าง: ทำโปสเตอร์/);
    assert.match(got.goal, /^ทำโปสเตอร์\n/); assert.match(got.goal, /รายละเอียด: ขนาด A4/); assert.match(got.goal, /นักการตลาด/);
    assert.equal(last().action, "run");
    assert.throws(() => B.runItem(it.id, { submitJob }), (e) => e.status === 409);
    assert.throws(() => B.updateItem(it.id, { status: "done" }), (e) => e.status === 409, "ติ๊กระหว่างกำลังทำไม่ได้");
    assert.throws(() => B.updateItem(it.id, { role: "coder" }), (e) => e.status === 409);
    assert.equal(B.updateItem(it.id, { title: "ทำโปสเตอร์ A4", priority: "high" }).title, "ทำโปสเตอร์ A4", "แก้ชื่อ/ความสำคัญระหว่างทำได้");
    // โจทย์เสร็จ → รอตรวจ
    const job = ST.getJob(r.job.id);
    job.status = "done"; job.result = "ผลงาน"; job.finishedAt = Date.now();
    bus.publish("job.completed", { job });
    assert.equal(B.getItem(it.id).status, "review"); assert.equal(last().action, "review"); assert.equal(last().item.job.resultReady, true); assert.equal(last().item.job.progress, 1);
    assert.equal(B.updateItem(it.id, { status: "done" }).status, "done");
    // โจทย์ล้มเหลว → กลับมาค้าง + เหตุผล
    const it2 = B.addItem({ title: "งานล้ม" });
    const r2 = B.runItem(it2.id, { submitJob });
    const job2 = ST.getJob(r2.job.id); job2.status = "failed"; job2.error = "งบหมด";
    bus.publish("job.failed", { job: job2 });
    assert.equal(B.getItem(it2.id).status, "open"); assert.equal(B.getItem(it2.id).lastError, "งบหมด"); assert.equal(last().action, "failed");
    assert.equal(B.runItem(it2.id, { submitJob }).item.lastError, "", "ส่งใหม่ได้และล้างเหตุผล");
    bus.publish("job.completed", { job: { id: "job-unrelated" } }); // โจทย์ที่ไม่ผูก → ไม่เปลี่ยนอะไร
    assert.equal(B.getItem(it2.id).status, "doing");
    console.log("✅ runItem: โจทย์ถูกสร้างด้วย goal/โปรเจกต์/requestedBy, doing+jobId, 409 ซ้ำ/ติ๊กระหว่างทำ, job.completed → review, job.failed → open+lastError");
  }

  // ---------- 4) QA รับพร้อมหมายเหตุ → รายการ qa ไม่ซ้ำ ----------
  {
    const job = ST.createJob("โจทย์ QA", { project: "shop" });
    const task = ST.createTask({ jobId: job.id, seq: 1, title: "ร่างแผนการตลาด", description: "x", role: "marketer" });
    task.review = { approved: false, score: 55, summary: "ยังขาด", feedback: "- เพิ่มตัวเลข\n- อ้างอิงแหล่งที่มา", acceptedWithNotes: true };
    const before = B.listItems().length;
    bus.publish("task.review", { task, approved: false, score: 55, accepted: true });
    const qa = B.listItems().find((x) => x.source.type === "qa");
    assert.ok(qa, "ต้องมีรายการจาก QA");
    assert.equal(qa.title, "แก้ตาม QA: ร่างแผนการตลาด"); assert.equal(qa.project, "shop"); assert.equal(qa.role, "marketer"); assert.match(qa.detail, /55\/100/); assert.match(qa.detail, /เพิ่มตัวเลข/);
    assert.deepEqual(qa.source, { type: "qa", jobId: job.id, taskId: task.id, label: "ร่างแผนการตลาด" });
    bus.publish("task.review", { task, approved: false, score: 55, accepted: true });
    bus.publish("task.review", { task, approved: true, score: 90 }); // ผ่าน → ไม่สร้าง
    assert.equal(B.listItems().length, before + 1, "ไม่ซ้ำ และ QA ผ่านไม่สร้าง");
    console.log("✅ task.review รับพร้อมหมายเหตุ → รายการ qa (ชื่อ/รายละเอียด/โปรเจกต์/ตำแหน่ง) ไม่ซ้ำ");
  }

  // ---------- 5) extractFollowUps + itemsFromJob ----------
  {
    const md = `# ผลลัพธ์\n\n## บทสรุปผู้บริหาร\n- ไม่เกี่ยว\n\n## ข้อเสนอแนะเรียงตามความสำคัญ\n1. **เริ่มจากแคมเปญเล็ก** — วัดผล 2 สัปดาห์\n2. ตั้งงบ 5,000 บาท\n\n## ขั้นตอนถัดไป\n- ทดสอบ A/B หัวข้อโฆษณา 2 แบบ\n- ตั้งงบ 5,000 บาท\n* ok\n- ${"ยาว".repeat(150)}\n\nย่อหน้าปิดท้าย\n- หลังย่อหน้า ไม่เอา\n\n## อื่น ๆ\n- ไม่เอาเช่นกัน\n\n**Next steps:**\n- Ship the landing page\n`;
    const f = B.extractFollowUps(md);
    assert.deepEqual(f.slice(0, 3), ["เริ่มจากแคมเปญเล็ก — วัดผล 2 สัปดาห์", "ตั้งงบ 5,000 บาท", "ทดสอบ A/B หัวข้อโฆษณา 2 แบบ"]);
    assert.ok(f.includes("Ship the landing page") && !f.includes("ไม่เกี่ยว") && !f.includes("ไม่เอาเช่นกัน") && !f.includes("หลังย่อหน้า ไม่เอา") && !f.includes("ok"), JSON.stringify(f));
    assert.ok(f.every((t) => t.length <= 200));
    assert.deepEqual(B.extractFollowUps(""), []); assert.deepEqual(B.extractFollowUps("## ขั้นตอนถัดไป\nไม่มีรายการ"), []);
    assert.throws(() => B.itemsFromJob("nope"), (e) => e.status === 404);
    const job = ST.createJob("โจทย์ผลลัพธ์", { project: "shop" });
    assert.throws(() => B.itemsFromJob(job.id), (e) => e.status === 409);
    job.status = "done"; job.result = md;
    const r = B.itemsFromJob(job.id);
    assert.equal(r.found, 5); assert.equal(r.items.length, 5); assert.equal(r.skipped, 0);
    assert.ok(r.items.every((x) => x.project === "shop" && x.source.type === "job" && x.source.jobId === job.id && x.projectName === "ร้านค้า"));
    const r2 = B.itemsFromJob(job.id);
    assert.equal(r2.items.length, 0); assert.equal(r2.skipped, 5, "ชื่อซ้ำที่ยังไม่เสร็จถูกข้าม");
    B.updateItem(r.items[0].id, { status: "done" });
    assert.equal(B.itemsFromJob(job.id).items.length, 1, "ที่เสร็จแล้วสร้างใหม่ได้");
    console.log("✅ extractFollowUps (หัวข้อไทย/อังกฤษ, ตัวเลข/จุด, ตัดสั้น/ยาว, จบที่ย่อหน้า/หัวข้ออื่น) + itemsFromJob (404/409, ข้ามซ้ำ)");
  }

  // ---------- 6) ลบ + โหลดจากไฟล์ใหม่ ----------
  {
    const n = B.listItems().length;
    const it = B.listItems()[0];
    assert.equal(B.deleteItem(it.id), true); assert.equal(B.deleteItem(it.id), false); assert.equal(last().action, "deleted");
    assert.equal(B.listItems().length, n - 1);
    const json = JSON.parse(fs.readFileSync(B.BACKLOG_FILE, "utf8"));
    assert.equal(Object.keys(json.items).length, n - 1);
    fs.writeFileSync(B.BACKLOG_FILE, JSON.stringify({ items: { "bl-x": { title: "จากไฟล์", status: "weird", priority: "high", createdAt: 5 }, "bl-bad": { title: "" } } }), "utf8");
    const t0 = Date.now(); while (Date.now() - t0 < 20) { /* ให้ mtime ต่าง */ }
    fs.utimesSync(B.BACKLOG_FILE, new Date(), new Date(Date.now() + 5000));
    const loaded = B.listItems();
    assert.equal(loaded.length, 1); assert.equal(loaded[0].id, "bl-x"); assert.equal(loaded[0].status, "open", "status แปลก → open"); assert.equal(loaded[0].priority, "high");
    console.log("✅ deleteItem + โหลดไฟล์ใหม่เมื่อ mtime เปลี่ยน (ข้ามรายการเสีย)");
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("BACKLOG UNIT ALL PASSED");
process.exit(0);
