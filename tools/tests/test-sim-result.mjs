// test-sim-result.mjs — unit: ผลลัพธ์โหมดจำลองมีป้ายบอกว่าเป็นตัวอย่าง (server/executor.js simNotice) + markdown แสดง > เป็น blockquote
//   ป้ายอยู่ใต้หัวเรื่อง · บอกชื่อไฟล์แนบที่ไม่ได้เปิดดู · บอกวิธีเปิด LIVE · blockquote ยัง escape เนื้อหา
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-sim-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
const { state } = await import("../../server/state.js");
const { synthesizeJob, simNotice } = await import("../../server/executor.js");
const { mdToHtml } = await import("../../public/markdown.js");

try {
  state.mode = "sim";
  state.settings.speed = 1000; // ข้ามการหน่วงเวลาจำลอง
  const tasks = [{ title: "ค้นข้อมูล", role: "researcher", status: "done", output: "เนื้อหาตัวอย่าง", review: { score: 86 } }];

  // มีไฟล์แนบ
  const job = { goal: "นี่คือที่ไหน", attachments: [{ id: "up-1", name: "S__1.jpg", mime: "image/jpeg", kind: "image", bytes: 10 }] };
  const { text } = await synthesizeJob(job, tasks);
  const lines = text.split("\n");
  assert.equal(lines[0], "# ผลลัพธ์สุดท้าย: นี่คือที่ไหน", "หัวเรื่องยังเป็นบรรทัดแรก");
  assert.equal(lines[2], simNotice(job));
  assert.match(lines[2], /^> ⚠️ \*\*โหมดจำลอง \(SIM\)\*\*/);
  assert.match(lines[2], /ไม่ได้เปิดดูไฟล์แนบ \(S__1\.jpg\)/);
  assert.match(lines[2], /ANTHROPIC_API_KEY/);
  assert.match(text, /## บทสรุปจากกัปตัน/);

  // ไม่มีไฟล์แนบ
  assert.doesNotMatch(simNotice({ goal: "x", attachments: [] }), /ไฟล์แนบ/);
  assert.doesNotMatch(simNotice({ goal: "x" }), /ไฟล์แนบ/);
  console.log("✅ sim: ป้ายโหมดจำลองใต้หัวเรื่อง · ชื่อไฟล์แนบที่ไม่ได้เปิดดู · วิธีเปิด LIVE");

  // markdown: > เป็น blockquote (เดิมไม่ทำงานเพราะ escape ก่อนตรวจ) และยัง escape เนื้อหา
  const html = mdToHtml(text, "job-1");
  assert.match(html, /<blockquote>⚠️ <b>โหมดจำลอง \(SIM\)<\/b>/);
  assert.equal(mdToHtml("> <img src=x onerror=alert(1)>", "j"), "<blockquote>&lt;img src=x onerror=alert(1)&gt;</blockquote>");
  assert.equal(mdToHtml("a > b", "j"), "<p>a &gt; b</p>", "> กลางบรรทัดไม่ใช่ blockquote");
  console.log("✅ markdown: > เป็น blockquote · เนื้อหายัง escape · > กลางบรรทัดเป็นข้อความธรรมดา");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (sim result)");
