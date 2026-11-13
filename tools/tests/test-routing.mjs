// test-routing.mjs — unit: กัปตันคัดแยกโจทย์เข้าโปรเจกต์ (server/routing.js) — docs/26-routing.md
//   รายชื่อโปรเจกต์ + สรุป brief + คำสำคัญ · จับคำ (SIM) · ถามโมเดล (LIVE จำลอง) · id ที่ไม่มีจริง = ไม่แน่ใจ · ตัวเลือกตอนถามคน · แปลงคำตอบเป็นโปรเจกต์
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-routing-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
delete process.env.AUTO_ROUTE;
const P = await import("../../server/projects.js");
const R = await import("../../server/routing.js");

function makeProject(id, name, brief, keywords) {
  const dir = path.join(TMP, id);
  fs.mkdirSync(dir, { recursive: true });
  P.initPack(dir, { id, name });
  const cfgFile = path.join(dir, ".grock", "project.json");
  const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
  fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, keywords }, null, 2));
  fs.writeFileSync(path.join(dir, ".grock", "brief.md"), brief);
}

try {
  assert.equal(R.shouldRoute(), false, "ยังไม่มีโปรเจกต์ = ไม่คัดแยก");
  makeProject("assetx", "AssetX Estate", "<!-- โครง -->\n# AssetX Estate\nธุรกิจอสังหาริมทรัพย์ รับขายฝาก จำนองที่ดิน ย่านนนทบุรี", ["ขายฝาก", "จำนอง", "อสังหา"]);
  makeProject("dvx", "DivisionX Card", "# DivisionX\nตู้การ์ดสะสม ขายการ์ดเกม", ["การ์ด", "ตู้การ์ด"]);
  assert.equal(R.shouldRoute(), true);
  const cands = R.candidates();
  assert.deepEqual(cands.map((c) => c.id).sort(), ["assetx", "dvx"]);
  const ax = cands.find((c) => c.id === "assetx");
  assert.equal(ax.name, "AssetX Estate");
  assert.match(ax.summary, /^AssetX Estate ธุรกิจอสังหาริมทรัพย์ รับขายฝาก/, "ตัดคอมเมนต์/หัวข้อ markdown");
  assert.deepEqual(ax.keywords, ["ขายฝาก", "จำนอง", "อสังหา"]);
  console.log("✅ รายชื่อโปรเจกต์: ชื่อ + สรุป brief (ตัดคอมเมนต์/markdown) + คำสำคัญจาก project.json · ไม่มีโปรเจกต์ = ไม่คัดแยก");

  // ---------- SIM: จับคำ ----------
  let d = R.matchRoute("ร่างโพสต์รับขายฝากที่ดิน ดอกเบี้ยต่ำ", cands);
  assert.equal(d.project, "assetx"); assert.ok(["high", "medium"].includes(d.confidence)); assert.match(d.reason, /ขายฝาก/);
  d = R.matchRoute("เขียนแคปชันขายตู้การ์ดของ DivisionX Card", cands);
  assert.equal(d.project, "dvx"); assert.equal(d.confidence, "high");
  d = R.matchRoute("สรุปข่าวเศรษฐกิจวันนี้", cands);
  assert.equal(d.project, ""); assert.equal(d.confidence, "high", "ไม่เอ่ยถึงโปรเจกต์ใด = งานทั่วไป");
  d = R.matchRoute("อัปเดตราคาของ ขายฝาก และ การ์ด", cands);
  assert.equal(d.project, ""); assert.equal(d.confidence, "low"); assert.deepEqual(d.alternatives.sort(), ["assetx", "dvx"]);
  console.log("✅ จับคำ (SIM): ตรงโปรเจกต์เดียว = ผูก · ไม่เอ่ยถึง = งานทั่วไป · เสมอกันหลายโปรเจกต์ = ไม่แน่ใจ (ถามคน)");

  // ---------- LIVE: ถามโมเดล ----------
  const p = R.routePrompt("ทำโปรโมชันเดือนนี้", cands);
  assert.match(p, /<goal>\nทำโปรโมชันเดือนนี้\n<\/goal>/); assert.match(p, /id: assetx \| ชื่อ: AssetX Estate \| คำสำคัญ: ขายฝาก, จำนอง, อสังหา/); assert.match(p, /สรุป: AssetX Estate/);
  let seen = null;
  const fake = (answer) => async (o) => { seen = o; return { text: JSON.stringify(answer), usage: { input_tokens: 50, output_tokens: 10 }, model: "claude-opus-5-5" }; };
  d = await R.decide({ goal: "ทำโปรโมชันเดือนนี้ของร้านการ์ด", live: true, model: "claude-opus-5-5", call: fake({ project: "dvx", confidence: "high", reason: "ร้านการ์ด = DivisionX", alternatives: ["assetx", "nope"] }) });
  assert.deepEqual({ project: d.project, confidence: d.confidence, by: d.by, alternatives: d.alternatives }, { project: "dvx", confidence: "high", by: "model", alternatives: ["assetx"] });
  assert.equal(seen.effort, "low"); assert.deepEqual(seen.outputSchema, R.ROUTE_SCHEMA); assert.equal(seen.model, "claude-opus-5-5");
  assert.equal(d.usage.input_tokens, 50, "คืน usage ให้คิดต้นทุนของกัปตัน");
  d = await R.decide({ goal: "x", live: true, model: "m", call: fake({ project: "ghost", confidence: "high", reason: "?", alternatives: [] }) });
  assert.equal(d.project, ""); assert.equal(d.confidence, "low", "id ที่ไม่มีจริง = ไม่แน่ใจ");
  d = await R.decide({ goal: "ขายฝากที่ดิน", live: true, model: "m", call: async () => ({ text: "ไม่ใช่ JSON", usage: {} }) });
  assert.equal(d.project, "assetx"); assert.equal(d.by, "rules", "โมเดลตอบผิดรูป = ใช้การจับคำ");
  d = await R.decide({ goal: "ขายฝากที่ดิน", live: false, model: "m", call: () => { throw new Error("ไม่ควรเรียกโมเดลใน SIM"); } });
  assert.equal(d.project, "assetx"); assert.equal(d.by, "rules");
  console.log("✅ LIVE: ถามโมเดลด้วย schema (effort low) · id ที่ไม่มีจริง = ไม่แน่ใจ · ตอบผิดรูป = จับคำแทน · SIM ไม่เรียกโมเดล");

  // ---------- ถามคน ----------
  const ch = R.askChoices({ project: "", alternatives: ["dvx", "assetx"] }, cands);
  assert.deepEqual(ch.ids, ["dvx", "assetx"]);
  assert.deepEqual(ch.labels, ["DivisionX Card (dvx)", "AssetX Estate (assetx)", R.NO_PROJECT]);
  assert.equal(R.answerToProject("DivisionX Card (dvx)", cands), "dvx");
  assert.equal(R.answerToProject(R.NO_PROJECT, cands), "");
  assert.equal(R.answerToProject("งานทั่วไปนะ", cands), "");
  assert.equal(R.answerToProject("assetx", cands), "assetx");
  assert.equal(R.answerToProject("ของ AssetX Estate ครับ", cands), "assetx");
  assert.equal(R.answerToProject("ไม่รู้", cands), null);
  console.log("✅ ถามคน: ตัวเลือก = ตัวที่เดา + ทางเลือก + ไม่ผูกโปรเจกต์ (≤ 6) · แปลงคำตอบ (เลือก/พิมพ์ id/ชื่อ) เป็นโปรเจกต์");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (routing)");
