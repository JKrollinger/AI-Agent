// test-search.mjs — unit: ค้นหาทั้งระบบ (server/search.js) — docs/16-data.md §5
//   ดัชนี FTS5 trigram: ไทย/อังกฤษไม่สนตัวพิมพ์, คำ 2 ตัวอักษร (instr), แยกชนิด + จำกัดต่อชนิด, ชนิดตามสิทธิ์,
//   ตามทันด้วย event (โจทย์เสร็จ, งานค้างลบ, งานประจำ), ไฟล์ผลงาน, snippet รอบคำที่พบ, อักขระพิเศษ/เครื่องหมายคำพูดในคำค้น
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-search-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.LOG_EVENTS = "0";
const S = await import("../../server/search.js");
const { state, createJob, createTask } = await import("../../server/state.js");
const { bus } = await import("../../server/bus.js");
const backlog = await import("../../server/backlog.js");
const routines = await import("../../server/routines.js");

try {
  assert.equal(await S.openSearch(), true);
  const j1 = createJob("สรุปยอดขายเดือนตุลาคม 2026 ของร้าน Grock Coffee");
  Object.assign(j1, { status: "done", finishedAt: Date.now(), result: "ยอดขายรวม 1,250,000 บาท เพิ่มขึ้น 12% จาก Q3 — สินค้าขายดีคือ Cold Brew", deliverables: [{ path: "images/sales-chart.png", kind: "image", prompt: "กราฟยอดขายรายสัปดาห์" }] });
  const t1 = createTask({ jobId: j1.id, seq: 1, title: "วิเคราะห์ช่องทางขาย", description: "แยกตามช่องทาง", role: "finance" });
  Object.assign(t1, { status: "done", output: "ช่องทาง LINE OA ทำยอดได้ 41% ส่วน Shopee 30%" });
  const j2 = createJob("วางแผนการตลาดเปิดตัวแอป");
  for (let i = 0; i < 12; i++) createJob(`โจทย์ทดสอบซ้ำ ${i} เรื่อง pricing`);
  backlog.addItem({ title: "ทำ **dashboard** ยอดขายรายวัน", detail: "ใช้ข้อมูลจาก POS" }, { source: { type: "manual" } });
  routines.createRoutine({ name: "สรุปยอดขายทุกเช้า", goal: "สรุปยอดขายเมื่อวาน", schedule: { kind: "daily", time: "08:00" } });
  const n = S.rebuild();
  assert.ok(n >= 17, `เอกสารในดัชนี ${n}`);

  // ---------- ไทย/อังกฤษ/ตัวพิมพ์ ----------
  let r = S.search("ยอดขาย");
  assert.deepEqual([...new Set(r.results.map((x) => x.kind))], ["job", "file", "backlog", "routine"]); // เรียงตามชนิด (งานย่อยไม่มีคำนี้)
  assert.deepEqual([...new Set(S.search("ช่องทาง").results.map((x) => x.kind))], ["task"]);
  assert.equal(r.results.find((x) => x.kind === "job").id, j1.id);
  assert.equal(r.results.find((x) => x.kind === "job").href, `/#result=${j1.id}`); // เสร็จแล้ว → แท็บผลงาน
  assert.equal(r.results.find((x) => x.kind === "file").href, `/api/jobs/${j1.id}/files/images/sales-chart.png`);
  assert.equal(r.results.find((x) => x.kind === "backlog").title, "ทำ dashboard ยอดขายรายวัน"); // ตัด ** ออก
  assert.equal(S.search("cold brew").results[0].id, j1.id); // ไม่สนตัวพิมพ์
  assert.match(S.search("cold brew").results[0].snippet, /Cold Brew/);
  assert.equal(S.search("LINE OA").results[0].kind, "task");
  assert.match(S.search("LINE OA").results[0].snippet, /LINE OA ทำยอดได้ 41%/);
  assert.equal(S.search("แอป").results[0].id, j2.id);
  console.log("✅ ค้นไทย/อังกฤษไม่สนตัวพิมพ์, แยกชนิด (โจทย์ · งานย่อย · ไฟล์ · งานค้าง · งานประจำ), ลิงก์ไปที่ถูก, snippet");

  // ---------- 2 ตัวอักษร / สั้นเกิน / อักขระพิเศษ ----------
  assert.ok(S.search("OA").results.some((x) => x.kind === "task")); // trigram ไม่รองรับ 2 ตัว → instr
  assert.equal(S.search("ก").results.length, 0);
  assert.equal(S.search("   ").results.length, 0);
  assert.doesNotThrow(() => S.search('ยอด"ขาย OR *'));
  assert.equal(S.search('"; DROP TABLE docs; --').results.length, 0);
  assert.ok(S.search("ยอดขาย").results.length > 0); // ดัชนียังอยู่
  console.log("✅ คำ 2 ตัวอักษรค้นได้, 1 ตัว/ว่าง = ไม่มีผล, เครื่องหมายคำพูด/คำสั่ง FTS/SQL ในคำค้นไม่ทำให้พัง");

  // ---------- จำกัดต่อชนิด + ชนิดตามสิทธิ์ ----------
  r = S.search("pricing", { perKind: 5 });
  assert.equal(r.results.length, 5); assert.equal(r.counts.job, 12); assert.equal(r.total, 12);
  r = S.search("ยอดขาย", { kinds: ["job", "task", "file"] });
  assert.ok(r.results.every((x) => ["job", "task", "file"].includes(x.kind))); assert.equal(r.counts.backlog, undefined);
  console.log("✅ จำกัดผลต่อชนิด (นับทั้งหมดใน counts), ชนิดที่ไม่มีสิทธิ์ไม่ถูกส่งกลับ");

  // ---------- ตามทันด้วย event ----------
  S.attachSearch(bus);
  const j3 = createJob("วิจัยคู่แข่งร้านกาแฟย่านอารีย์");
  bus.publish("job.created", { job: j3 });
  assert.equal(S.search("อารีย์").results[0].id, j3.id);
  assert.equal(S.search("อารีย์").results[0].href, `/#job=${j3.id}`);
  Object.assign(j3, { status: "done", result: "คู่แข่งหลัก 5 ร้าน ราคาเฉลี่ย 75 บาท" });
  bus.publish("job.completed", { job: j3 });
  assert.equal(S.search("ราคาเฉลี่ย").results[0].id, j3.id);
  const item = backlog.listItems()[0];
  backlog.deleteItem(item.id);
  assert.equal(S.search("POS").results.filter((x) => x.kind === "backlog").length, 0);
  const rt = routines.listRoutines()[0];
  routines.updateRoutine(rt.id, { name: "รายงานเช้าวันทำงาน" });
  assert.equal(S.search("รายงานเช้า").results[0].kind, "routine");
  assert.equal(S.search("สรุปยอดขายทุกเช้า").results.filter((x) => x.kind === "routine").length, 0); // ชื่อเก่าหายจากดัชนี
  console.log("✅ ตามทัน: โจทย์ใหม่/เสร็จ (ลิงก์เปลี่ยนเป็นผลงาน), งานค้างที่ลบหายจากผล, งานประจำที่เปลี่ยนชื่อ");

  assert.equal(S.snippetOf("ก".repeat(300) + "เป้าหมาย" + "ข".repeat(300), "เป้าหมาย").includes("เป้าหมาย"), true);
  assert.ok(S.snippetOf("x".repeat(500), "zz").length <= 140);
} finally {
  routines._resetForTests();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (search)");
