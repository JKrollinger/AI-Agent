// test-plan-review.mjs — unit: ตรวจการ์ดแผนที่ผู้ใช้แก้ (server/plan-review.js) — docs/19-plan-review.md
//   ร่างจากแผนกัปตัน, กำหนดส่ง (วันที่จริงเท่านั้น), งานทำซ้ำออกจากโจทย์ + เลื่อนดัชนีการพึ่งพา, ตำแหน่งที่โปรเจกต์อนุญาต,
//   ห้ามมอบให้กัปตัน, เหลือแต่ QA ไม่ได้, โจทย์ของงานประจำ ≤ 2000 ตัวอักษร
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-plan-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
const P = await import("../../server/plan-review.js");
const { rosterFor } = await import("../../server/executor.js");

try {
  const roster = rosterFor();
  // ร่าง
  const draft = P.draftView([{ title: "วิจัย", description: "หา", role: "researcher", assignee: "res-1", dependsOn: [], reviewOf: null }, { title: "ตรวจ", description: "QA", role: "reviewer", assignee: "qa-1", dependsOn: [0], reviewOf: 0 }]);
  assert.deepEqual(draft[1], { title: "ตรวจ", description: "QA", role: "reviewer", assignee: "qa-1", dependsOn: [0], due: "", repeat: null });

  // กำหนดส่ง
  assert.equal(P.normalizeDue("2026-11-05"), "2026-11-05");
  assert.equal(P.normalizeDue(""), "");
  assert.throws(() => P.normalizeDue("2026-02-30"), /YYYY-MM-DD/);
  assert.throws(() => P.normalizeDue("5/11/2026"), /YYYY-MM-DD/);

  // งานทำซ้ำออก + เลื่อนดัชนี
  const r = P.validateReviewedPlan([
    { title: "A", description: "a", assignee: "res-1" },
    { title: "B ทุกเช้า", description: "b", role: "marketer", repeat: { kind: "daily", time: "08:00" } },
    { title: "C", description: "c", role: "finance", dependsOn: [0, 1], due: "2026-12-01" },
    { title: "D", description: "d", role: "reviewer", dependsOn: [2] },
  ], { roster });
  assert.deepEqual(r.oneTime.map((t) => [t.title, t.depends_on]), [["A", []], ["C", [0]], ["D", [1]]]);
  assert.equal(r.oneTime[1].due, "2026-12-01");
  assert.equal(r.recurring.length, 1); assert.equal(r.recurring[0].cron, "0 8 * * *"); assert.equal(r.recurring[0].scheduleText, "ทุกวัน 08:00");

  // ข้อผิด
  assert.throws(() => P.validateReviewedPlan([{ title: "A", description: "a", assignee: "captain" }], { roster }), /ไม่มีในทีม|กัปตัน/);
  assert.throws(() => P.validateReviewedPlan([{ title: "A", description: "a", role: "coder" }], { roster, allowedRoles: ["marketer", "researcher"] }), /อนุญาตเฉพาะตำแหน่ง/);
  assert.doesNotThrow(() => P.validateReviewedPlan([{ title: "A", description: "a", role: "marketer" }, { title: "Q", description: "q", role: "reviewer", dependsOn: [0] }], { roster, allowedRoles: ["marketer"] }), "QA ใช้ได้เสมอ");
  assert.throws(() => P.validateReviewedPlan([{ title: "A", description: "a", role: "marketer", repeat: { kind: "daily", time: "08:00" } }, { title: "Q", description: "q", role: "reviewer", dependsOn: [0] }], { roster }), /เหลือแต่งานตรวจคุณภาพ/);
  assert.throws(() => P.validateReviewedPlan([{ title: "A", description: "a", role: "marketer", repeat: { kind: "weekly", time: "08:00", days: [] } }], { roster }), /ทำซ้ำ: เลือกวัน/);
  assert.throws(() => P.validateReviewedPlan(Array.from({ length: 13 }, (_, i) => ({ title: `T${i}`, description: "x", role: "researcher" })), { roster }), /ไม่เกิน 12/);
  assert.throws(() => P.validateReviewedPlan([null], { roster }), /งานที่ 1/);

  // โจทย์ของงานประจำ
  const g = P.routineGoalOf({ title: "สรุปยอดขาย", description: "ยอดสัปดาห์ก่อน", role: "finance" }, { finance: "การเงิน/กลยุทธ์" });
  assert.match(g, /^สรุปยอดขาย\n\nรายละเอียด: ยอดสัปดาห์ก่อน\n\(งานนี้ควรให้การเงิน\/กลยุทธ์เป็นผู้รับผิดชอบหลัก\)$/);
  assert.ok(P.routineGoalOf({ title: "x", description: "y".repeat(5000), role: "finance" }).length <= 2000);
  console.log("✅ plan-review: ร่าง · กำหนดส่ง · งานทำซ้ำออกจากโจทย์ + เลื่อนดัชนี · ตำแหน่งที่อนุญาต · ห้ามกัปตัน · เหลือแต่ QA ไม่ได้ · โจทย์งานประจำ");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (plan review)");
