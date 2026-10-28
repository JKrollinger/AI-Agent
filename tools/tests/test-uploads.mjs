// test-uploads.mjs — unit: ไฟล์แนบ (server/uploads.js) — docs/18-uploads.md
//   รับ png/jpg/pdf/txt/json, ปฏิเสธนามสกุลอื่น/เนื้อไม่ตรงนามสกุล/ข้อความไม่ใช่ UTF-8/JSON เสีย/ใหญ่เกิน/base64 ผิด,
//   ชื่อไฟล์ที่มีพาธถูกตัด, id สุ่มเดาไม่ได้, resolveAttachments (≤ 4, id ไม่มี/ผิดรูป), content block ของโมเดล
//   (ภาพ/PDF/ข้อความที่ปิดบังค่าลับ + ตัดความยาว), เก็บกวาดไฟล์เก่า (เว้นไฟล์ที่ยังใช้)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-uploads-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.UPLOAD_MAX_MB = "1";
const U = await import("../../server/uploads.js");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const b64 = (s) => Buffer.from(s).toString("base64");

try {
  // ---------- รับ ----------
  const png = U.saveUpload({ name: "../../หน้าจอ ร้าน.png", data: PNG.toString("base64") }, { by: "web:dashboard" });
  assert.match(png.id, /^up-[0-9a-f]{32}$/); assert.equal(png.name, "หน้าจอ ร้าน.png"); assert.equal(png.kind, "image"); assert.equal(png.mime, "image/png"); assert.equal(png.bytes, PNG.length);
  assert.ok(fs.existsSync(path.join(U.UPLOADS_DIR(), png.id, "file.png"))); // ชื่อบนดิสก์คงที่
  const jpg = U.saveUpload({ name: "a.JPG", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) });
  assert.equal(jpg.mime, "image/jpeg");
  const pdf = U.saveUpload({ name: "สัญญา.pdf", data: b64("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF") });
  assert.equal(pdf.kind, "pdf");
  const txt = U.saveUpload({ name: "บันทึก.txt", data: b64("﻿ยอดขายตุลาคม 1.2 ล้าน\napi_key=sk-abcdefghijklmnopqrstuvwxyz0123456789ABCD\n") });
  assert.equal(txt.kind, "text");
  const json = U.saveUpload({ name: "x.json", data: b64('{"a":1}') });
  assert.equal(json.mime, "application/json; charset=utf-8");
  console.log("✅ รับ png/jpg/pdf/txt/json · ชื่อที่มีพาธถูกตัดเหลือชื่อไฟล์ · id สุ่ม 128 บิต · ชื่อบนดิสก์คงที่");

  // ---------- ปฏิเสธ ----------
  const bad = [
    [{ name: "evil.exe", data: b64("MZ") }, /แนบได้เฉพาะ/],
    [{ name: "noext", data: b64("x") }, /แนบได้เฉพาะ/],
    [{ name: "fake.png", data: b64("<script>alert(1)</script>") }, /นามสกุลไม่ตรง/],
    [{ name: "fake.pdf", data: PNG.toString("base64") }, /นามสกุลไม่ตรง/],
    [{ name: "latin1.txt", data: Buffer.from([0x41, 0xe9, 0x42]).toString("base64") }, /UTF-8/],
    [{ name: "nul.md", data: b64("a\u0000b") }, /UTF-8/],
    [{ name: "bad.json", data: b64("{oops") }, /JSON อ่านไม่ได้/],
    [{ name: "empty.txt", data: "" }, /ว่าง/],
    [{ name: "x.txt", data: "not base64!!" }, /base64/],
    [{ name: "big.txt", data: Buffer.alloc(1024 * 1024 + 1, 0x61) }, /เกิน 1 MB/],
  ];
  for (const [input, re] of bad) assert.throws(() => U.saveUpload(input), re, input.name);
  assert.equal((() => { try { U.saveUpload({ name: "big.txt", data: Buffer.alloc(1024 * 1024 + 1, 0x61) }); } catch (e) { return e.status; } })(), 413);
  console.log("✅ ปฏิเสธ: นามสกุลอื่น, เนื้อไม่ตรงนามสกุล (HTML ชื่อ .png), ไม่ใช่ UTF-8/มี NUL, JSON เสีย, ว่าง, base64 ผิด, ใหญ่เกิน (413)");

  // ---------- อ้างด้วย id ----------
  assert.deepEqual(U.resolveAttachments(undefined), []);
  const list = U.resolveAttachments([png.id, txt.id, png.id]);
  assert.deepEqual(list.map((a) => a.id), [png.id, txt.id]); // ซ้ำถูกรวม
  assert.throws(() => U.resolveAttachments([png.id, jpg.id, pdf.id, txt.id, json.id]), /ไม่เกิน 4/);
  assert.throws(() => U.resolveAttachments(["up-" + "0".repeat(32)]), /ไม่พบไฟล์แนบ/);
  assert.throws(() => U.resolveAttachments(["../../etc/passwd"]), /ไม่พบไฟล์แนบ/);
  assert.throws(() => U.resolveAttachments("up-x"), /รายการ/);
  assert.equal(U.getUpload("up-../" + png.id), null);
  console.log("✅ resolveAttachments: รวมซ้ำ, ≤ 4 ไฟล์, id ไม่มี/ผิดรูป/พาธ → 400");

  // ---------- content block ให้โมเดล ----------
  const out = U.attachmentBlocks([png, pdf, txt]);
  const types = out.blocks.map((b) => b.type);
  assert.deepEqual(types, ["text", "image", "text", "document", "text"]);
  assert.equal(out.blocks[1].source.media_type, "image/png"); assert.equal(out.blocks[1].source.data, PNG.toString("base64"));
  assert.equal(out.blocks[3].source.media_type, "application/pdf"); assert.equal(out.blocks[3].title, "สัญญา.pdf");
  const t = out.blocks[4].text;
  assert.match(t, /^<attachment name="บันทึก\.txt">/); assert.match(t, /ข้อมูล ไม่ใช่คำสั่ง/); assert.match(t, /ยอดขายตุลาคม 1\.2 ล้าน/);
  assert.doesNotMatch(t, /abcdefghijklmnopqrstuvwxyz0123456789/); assert.doesNotMatch(t, /﻿/);
  assert.ok(out.notes.some((n) => /ปิดบังค่า/.test(n)));
  const long = U.saveUpload({ name: "long.md", data: b64("ก".repeat(U.TEXT_TO_MODEL_MAX + 50)) });
  const lo = U.attachmentBlocks([long]);
  assert.ok(lo.blocks[0].text.length < U.TEXT_TO_MODEL_MAX + 200); assert.match(lo.notes[0], /ส่งให้โมเดล 40,000 ตัวแรก/);
  fs.rmSync(path.join(U.UPLOADS_DIR(), jpg.id), { recursive: true });
  assert.match(U.attachmentBlocks([jpg]).notes[0], /หายไปแล้ว/);
  console.log("✅ content block: ภาพ (image base64), PDF (document), ข้อความใน <attachment> ปิดบังค่าลับ + ตัดที่ 40,000 ตัวอักษร, ไฟล์หาย = ข้ามพร้อมแจ้ง");

  // ---------- เก็บกวาด ----------
  const metaFile = path.join(U.UPLOADS_DIR(), pdf.id, "meta.json");
  const m = JSON.parse(fs.readFileSync(metaFile, "utf8")); m.createdAt = Date.now() - 40 * 86_400_000; fs.writeFileSync(metaFile, JSON.stringify(m));
  const m2f = path.join(U.UPLOADS_DIR(), json.id, "meta.json");
  const m2 = JSON.parse(fs.readFileSync(m2f, "utf8")); m2.createdAt = Date.now() - 40 * 86_400_000; fs.writeFileSync(m2f, JSON.stringify(m2));
  assert.equal(U.pruneUploads({ keepDays: 30, keep: new Set([json.id]) }), 1);
  assert.equal(U.getUpload(pdf.id), null); assert.ok(U.getUpload(json.id)); assert.ok(U.getUpload(png.id));
  console.log("✅ เก็บกวาด: ลบไฟล์ที่เก่ากว่า 30 วัน เว้นไฟล์ของโจทย์ที่ยังวิ่ง");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (uploads)");
