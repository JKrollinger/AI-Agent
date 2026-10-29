// test-businesses.mjs — unit: ชุดธุรกิจ (server/business.js) + ตรวจไฟล์แม่แบบ (server/patterns.js) — docs/23-businesses.md
//   เลือกธุรกิจตอนเริ่มโปรเซส (ทะเบียน / BUSINESS / ทะเบียนชี้ธุรกิจที่หายไป) · id จากชื่อ · สร้าง/แก้ชื่อ/เลือก
//   ทีม/งานผลงานบนคลาวด์แยกตามธุรกิจ คลังคีย์ใช้ร่วม · แม่แบบผิดรูปถูกปฏิเสธ ค่าที่ไม่รู้จักถูกตัดทิ้ง
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-biz-"));
const BASE = path.join(TMP, "data"), BDIR = path.join(TMP, "businesses");
const BIZ_URL = pathToFileURL(path.join(ROOT, "server", "business.js")).href;
/** ACTIVE ของโปรเซสใหม่ (ค่าคงที่ตอน import) ตาม env ที่ให้ */
const activeWith = (extra = {}) => {
  const env = { ...process.env, GROCK_DATA_DIR: BASE, ...extra };
  if (!("BUSINESS" in extra)) delete env.BUSINESS;
  delete env.BUSINESS_DIR;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", `import(${JSON.stringify(BIZ_URL)}).then((m) => console.log(JSON.stringify({ ...m.ACTIVE, logs: m.EVENTS_LOG_DIR })))`], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out.trim().split("\n").pop());
};
const writeReg = (reg) => { fs.mkdirSync(BDIR, { recursive: true }); fs.writeFileSync(path.join(BDIR, "registry.json"), JSON.stringify(reg)); };

try {
  // ---------- เลือกธุรกิจตอนเริ่ม ----------
  let a = activeWith();
  assert.deepEqual([a.id, a.dataDir, a.forced], ["main", BASE, false], "ไม่มีทะเบียน = ธุรกิจหลักที่โฟลเดอร์ data เดิม");
  assert.equal(a.logs, path.join(ROOT, "logs"), "ธุรกิจหลักใช้ logs/ เดิม");
  writeReg({ active: "shop", mainName: "ร้านแม่", list: [{ id: "shop", name: "ร้านลูก" }] });
  a = activeWith();
  assert.deepEqual([a.id, a.name, a.dataDir], ["shop", "ร้านลูก", path.join(BDIR, "shop", "data")]);
  assert.equal(a.logs, path.join(BDIR, "shop", "logs"), "ธุรกิจอื่นมี logs/ ของตัวเอง");
  assert.deepEqual([activeWith({ BUSINESS: "main" }).id, activeWith({ BUSINESS: "main" }).forced], ["main", true], "BUSINESS ชนะทะเบียน");
  writeReg({ active: "gone", list: [{ id: "shop", name: "ร้านลูก" }] });
  assert.equal(activeWith().id, "main", "ทะเบียนชี้ธุรกิจที่ไม่มี = ธุรกิจหลัก");
  assert.equal(activeWith({ BUSINESS: "nope" }).id, "main", "BUSINESS ที่ไม่มี = ธุรกิจหลัก");
  writeReg({ active: "pattern", list: [{ id: "pattern", name: "ชนเส้นทาง" }, { id: "Bad ID", name: "x" }, { id: "shop", name: "ร้านลูก" }, { id: "shop", name: "ซ้ำ" }] });
  assert.equal(activeWith().id, "main", "id สงวน/ผิดรูปในทะเบียนถูกทิ้ง");
  console.log("✅ เลือกธุรกิจตอนเริ่ม: ทะเบียน · BUSINESS ใน env · ทะเบียนชี้ธุรกิจที่หาย/ผิดรูป = ธุรกิจหลัก · logs แยก");

  // ---------- ทะเบียนในโปรเซสนี้ (ธุรกิจหลัก) ----------
  fs.rmSync(BDIR, { recursive: true, force: true });
  process.env.GROCK_DATA_DIR = BASE;
  delete process.env.BUSINESS; delete process.env.BUSINESS_DIR;
  const B = await import("../../server/business.js");
  assert.equal(B.ACTIVE.id, "main");
  assert.equal(B.idFromName("Shop Two!"), "shop-two");
  assert.match(B.idFromName("ร้านสาม"), /^b-[0-9a-f]{6}$/);
  assert.match(B.idFromName("Main"), /^b-/, "main สงวนไว้");
  assert.match(B.idFromName("pattern"), /^b-/, "pattern สงวนไว้");
  assert.equal(B.idFromName("shop", new Set(["shop", "shop-2"])), "shop-3");
  let s = B.createBusiness({ name: "  Shop   Two ", note: "สาขา\nสอง", pattern: { kind: "grock-pattern", version: 1, name: "t" } });
  assert.deepEqual([s.id, s.name, s.note, s.active, s.pendingPattern], ["shop-two", "Shop Two", "สาขา สอง", false, true]);
  assert.ok(fs.existsSync(path.join(BDIR, "shop-two", "data", B.PENDING_PATTERN)));
  assert.throws(() => B.createBusiness({ name: "Shop Two" }), (e) => e.status === 409);
  assert.throws(() => B.createBusiness({ name: "ธุรกิจหลัก" }), (e) => e.status === 409, "ชนชื่อธุรกิจหลัก");
  assert.throws(() => B.createBusiness({ name: " " }), (e) => e.status === 400);
  fs.mkdirSync(path.join(BDIR, "leftover", "data"), { recursive: true }); fs.writeFileSync(path.join(BDIR, "leftover", "data", "x.json"), "{}");
  assert.throws(() => B.createBusiness({ name: "leftover" }), (e) => e.status === 409, "ไม่ทับโฟลเดอร์ที่มีข้อมูล");
  assert.equal(B.updateBusiness("main", { name: "ร้านแม่", note: "สำนักงานใหญ่" }).name, "ร้านแม่");
  assert.throws(() => B.updateBusiness("shop-two", { name: "ร้านแม่" }), (e) => e.status === 409);
  assert.throws(() => B.updateBusiness("nope", { name: "x" }), (e) => e.status === 404);
  assert.equal(B.selectBusiness("shop-two").selected, true);
  let v = B.listBusinesses();
  assert.deepEqual([v.active.id, v.selected, v.businesses.map((b) => b.id).join(",")], ["main", "shop-two", "main,shop-two"], "เลือกแล้วแต่ยังเปิดธุรกิจเดิมจนรีสตาร์ต");
  assert.ok(v.businesses.find((b) => b.id === "shop-two").lastUsedAt);
  assert.throws(() => B.selectBusiness("nope"), (e) => e.status === 404);
  console.log("✅ ทะเบียน: id จากชื่อ (ไทย = b-xxxxxx, main/pattern สงวน, ซ้ำ = -n) · สร้าง/แก้ชื่อ/เลือก · ชื่อซ้ำ 409 · ไม่ทับโฟลเดอร์ที่มีข้อมูล");

  // ---------- อะไรแยก อะไรใช้ร่วม ----------
  const { TEAM_FILE } = await import("../../server/team-store.js");
  const { SECRETS_FILE } = await import("../../server/secrets.js");
  const { jobKeyPrefix } = await import("../../server/storage.js");
  assert.equal(TEAM_FILE, path.join(BASE, "team.json"), "ทีมอยู่ในโฟลเดอร์ของธุรกิจ (เดิมชี้ <ราก>/data เสมอ)");
  assert.equal(SECRETS_FILE, path.join(BASE, "secrets.json"));
  const cfg = { prefix: "grock" };
  assert.equal(jobKeyPrefix(cfg, { id: "job-1", project: null }), "grock/workspace/job-1", "ธุรกิจหลัก (null) บนคลาวด์ที่อยู่เดิม");
  assert.equal(jobKeyPrefix(cfg, { id: "job-1", project: "shop" }, "shop-two"), "grock/shop-two/shop/job-1");
  console.log("✅ ทีมแยกตามธุรกิจ · คลังคีย์ใช้ร่วม · ผลงานบนคลาวด์ของธุรกิจอื่นอยู่ใต้ <prefix>/<ธุรกิจ>/");

  // ---------- ตรวจไฟล์แม่แบบ ----------
  const P = await import("../../server/patterns.js");
  for (const bad of [null, [], { kind: "x", version: 1 }, { kind: "grock-pattern" }, { kind: "grock-pattern", version: 99 }]) {
    assert.throws(() => P.validatePattern(bad), (e) => e.status === 400, JSON.stringify(bad));
  }
  const p = P.validatePattern({
    kind: "grock-pattern", version: 1, name: "แม่แบบ\u0000ร้าน", extra: "ทิ้ง",
    knowledge: [{ title: "ธุรกิจ", hint: "ทำอะไร", body: "เนื้อหาไม่ควรติดมา" }, { title: "" }, "x"],
    routines: [{ type: "brief", name: "สรุปเช้า", schedule: { kind: "daily", time: "07:30" }, lastJobId: "job-x" }, { name: "งาน", goal: "ทำ", schedule: [1], catchUpMin: "abc" }],
    triggers: [{ type: "webhook", name: "ฮุก", agentId: "res-1", goal: "อ่าน", folder: "ไม่ควรมี" }, { type: "evil", name: "บิล", agentId: "fin-1", goal: "สรุป", folder: "bills", maxPerHour: 5 }],
    approvalRules: { generate_image: "ask", remember: "allow", "mcp:x": "deny", bad: 1 },
    team: [{ id: "mkt-1", name: "ริน", model: 5, toolsEnabled: "yes", duties: "โพสต์" }, { name: "ไม่มี id" }],
    quick: [{ name: "แคปชัน", goal: "เขียนแคปชัน 3 แบบ" }, { name: "ว่าง", goal: "  " }, "x"],
  });
  assert.equal(p.name, "แม่แบบร้าน"); assert.equal(p.extra, undefined);
  assert.deepEqual(p.knowledge, [{ title: "ธุรกิจ", hint: "ทำอะไร" }], "หัวข้อเท่านั้น ไม่มีเนื้อหา");
  assert.deepEqual(p.routines[0], { type: "brief", name: "สรุปเช้า", goal: "", schedule: { kind: "daily", time: "07:30" } });
  assert.equal(p.routines[1].schedule, null); assert.equal("catchUpMin" in p.routines[1], false);
  assert.equal("folder" in p.triggers[0], false, "webhook ไม่มีโฟลเดอร์");
  assert.deepEqual([p.triggers[1].type, p.triggers[1].folder, p.triggers[1].maxPerHour], ["folder", "bills", 5]);
  assert.deepEqual(p.approvalRules, { generate_image: "ask", remember: "allow" }, "deny/ค่าแปลกถูกตัด");
  assert.deepEqual(p.team, [{ id: "mkt-1", name: "ริน", duties: "โพสต์" }], "ชนิดผิดถูกตัด ไม่มี id ถูกทิ้ง");
  assert.deepEqual(p.quick, [{ name: "แคปชัน", goal: "เขียนแคปชัน 3 แบบ" }], "งานสั่งบ่อยที่ไม่มีโจทย์ถูกทิ้ง");
  assert.deepEqual(P.summarize(p), { name: "แม่แบบร้าน", from: "", exportedAt: "", knowledge: 1, routines: 2, triggers: 2, rules: 2, quick: 1, team: 1 });
  const big = P.validatePattern({ kind: "grock-pattern", version: 1, knowledge: Array.from({ length: 100 }, (_, i) => ({ title: `h${i}` })), triggers: Array.from({ length: 80 }, () => ({ name: "t" })) });
  assert.equal(big.knowledge.length, 40); assert.equal(big.triggers.length, 50);
  console.log("✅ แม่แบบ: kind/version ผิด 400 · หัวข้อไม่มีเนื้อหา · ฟิลด์ที่ไม่รู้จัก/ชนิดผิดถูกตัด · กฎรับเฉพาะ ask/allow · จำกัดจำนวน");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (businesses)");
