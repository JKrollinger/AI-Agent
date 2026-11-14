// test-image-kit.mjs — unit: ชุดภาพประจำโปรเจกต์ (server/image-kit.js · projects.js image · adapters/image.js codex · executor createImageTool) — docs/07 ข้อ 9.1
//   project.json image (size/references/post) ตรวจค่าและ path · .grock/image.md เข้า pack · PASS-THROUGH + ภาพอ้างอิง + บรีฟใน prompt ของ codex
//   ภาพอ้างอิงแนบเป็น --image · ขั้นหลังเจนรันเฉพาะโปรเจกต์ใน IMAGE_POST_PROJECTS · สคริปต์ล้ม = เก็บภาพดิบ + เตือน · คำแนะนำของคนเจนภาพมีชุดภาพ
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-image-kit-"));
const LOG = path.join(TMP, "calls.jsonl");
process.env.LOG_EVENTS = "0";
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.CODEX_BIN = path.join(HERE, "fake-brain-codex.mjs");
process.env.CODEX_HOME = path.join(TMP, "codex-home");
process.env.FAKE_BRAIN_LOG = LOG;
process.env.FAKE_CODEX_MODE = "ok";
delete process.env.IMAGE_POST_PROJECTS; delete process.env.IMAGE_TOOL_ROLES; delete process.env.IMAGE_TOOL; delete process.env.TOOLS_ENABLED;
const I = await import("../../server/adapters/image.js");
const K = await import("../../server/image-kit.js");
const P = await import("../../server/projects.js");
const A = await import("../../server/agents.js");
const E = await import("../../server/executor.js");
const calls = () => fs.readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l));

// ---------- โปรเจกต์ทดสอบที่มีชุดภาพ ----------
const root = path.join(TMP, "KitShop");
fs.mkdirSync(path.join(root, "brand"), { recursive: true });
fs.mkdirSync(path.join(root, "tools"), { recursive: true });
fs.writeFileSync(path.join(root, "README.md"), "# KitShop\n", "utf8");
P.initPack(root, { id: "kitshop", register: true });
const refPng = I.encodePng(8, 8, Buffer.alloc(192, 200));
fs.writeFileSync(path.join(root, "brand", "style-ref.png"), refPng);
fs.writeFileSync(path.join(root, "brand", "notes.txt"), "not an image", "utf8");
// สคริปต์หลังเจน: คัดลอกภาพ + พิมพ์สรุป · ภาพชื่อมี "fail" = ล้ม
fs.writeFileSync(path.join(root, "tools", "post.mjs"), [
  "import fs from 'node:fs';",
  "const [src, dst, rootArg] = process.argv.slice(2);",
  "if (process.env.POST_FAIL === '1') { console.error('footer broke'); process.exit(3); }",
  "if (process.env.SECRET_TOKEN) { console.error('secret leaked'); process.exit(4); }",
  "fs.writeFileSync(dst, fs.readFileSync(src));",
  "console.log('footer F=10 root=' + (rootArg ? 'yes' : 'no') + ' cwd=' + process.cwd());",
].join("\n"), "utf8");
const BRIEF = "Premium photoreal real-estate look. Deep navy #08213f with cyan accents. Never draw any logo, phone number or LINE id; leave the bottom edge calm for the brand strip.";
fs.writeFileSync(path.join(root, ".grock", "image.md"), BRIEF + "\n", "utf8");
const pj = JSON.parse(fs.readFileSync(path.join(root, ".grock", "project.json"), "utf8"));
pj.image = {
  size: "1080x1172",
  references: [{ file: "brand/style-ref.png", note: "approved poster — style only" }, "brand/missing.png", "../outside.png", "brand/notes.txt"],
  post: { run: "node", script: "tools/post.mjs", args: ["{src}", "{dst}", "{root}"], ext: "png", note: "วางแถบโลโก้และเบอร์จริงใต้ภาพ", timeoutSec: 20 },
  bogus: 1,
};
fs.writeFileSync(path.join(root, ".grock", "project.json"), JSON.stringify(pj, null, 2), "utf8");

try {
  // ---------- 1) loadPack: ตรวจค่า + path ----------
  const pack = P.loadPack("kitshop", { force: true });
  assert.equal(pack.image.brief, BRIEF);
  assert.equal(pack.image.size, "1080x1172");
  assert.equal(pack.image.refs.length, 1, "เหลือเฉพาะภาพอ้างอิงที่มีจริงในโปรเจกต์");
  assert.equal(pack.image.refs[0].rel, "brand/style-ref.png"); assert.equal(pack.image.refs[0].note, "approved poster — style only");
  assert.equal(pack.image.post.rel, "tools/post.mjs"); assert.ok(path.isAbsolute(pack.image.post.script));
  for (const re of [/image: ไม่รู้จักคีย์ "bogus"/, /brand\/missing\.png.*ไม่มีไฟล์/, /\.\.\/outside\.png.*นอกโปรเจกต์/, /notes\.txt.*\.png \.jpg/]) assert.ok(pack.warnings.some((w) => re.test(w)), `ต้องเตือน ${re}`);
  // ค่าผิดรูปแบบ
  const pj2 ={ ...pj, image: { size: "huge", references: "x", post: { run: "bash", script: "a.sh" } } };
  fs.writeFileSync(path.join(root, ".grock", "project.json"), JSON.stringify(pj2), "utf8");
  const p2 = P.loadPack("kitshop", { force: true });
  assert.equal(p2.image.size, ""); assert.equal(p2.image.refs.length, 0); assert.equal(p2.image.post, null);
  for (const re of [/image\.size "huge"/, /image\.references ต้องเป็นอาร์เรย์/, /image\.post\.run ต้องเป็น powershell \| node \| python/]) assert.ok(p2.warnings.some((w) => re.test(w)), `ต้องเตือน ${re}`);
  fs.writeFileSync(path.join(root, ".grock", "project.json"), JSON.stringify(pj, null, 2), "utf8");
  console.log("✅ project.json image + .grock/image.md: ขนาด ภาพอ้างอิง (ในโปรเจกต์ เป็นภาพ มีจริง) ขั้นหลังเจน · ค่าผิด = เตือนแล้วข้าม");

  // ---------- 2) เปิดขั้นหลังเจนต่อโปรเจกต์ + คำสั่งไม่ผ่าน shell ----------
  const pk = P.loadPack("kitshop", { force: true });
  assert.equal(K.imageKitOf(pk).postEnabled, false, "ไม่อยู่ใน IMAGE_POST_PROJECTS = ไม่รัน");
  assert.equal(K.imageKitOf(pk, { IMAGE_POST_PROJECTS: "other, KitShop" }).postEnabled, true, "ไม่สนตัวพิมพ์เล็กใหญ่");
  assert.equal(K.imageKitOf(pk, { IMAGE_POST_PROJECTS: "*" }).postEnabled, true);
  assert.equal(K.imageKitOf(null).brief, ""); assert.equal(K.hasKit(K.imageKitOf(null)), false);
  const cmd = K.postCommand(pk.image.post, { src: "C:/t/a b.png", dst: "C:/t/out.png", root: "C:/r", width: 5, height: 6 });
  assert.equal(cmd.cmd, process.execPath); assert.deepEqual(cmd.args, [pk.image.post.script, "C:/t/a b.png", "C:/t/out.png", "C:/r"], "แทนค่าเป็นอาร์กิวเมนต์ทั้งก้อน");
  const ps = K.postCommand({ run: "powershell", script: "C:/r/f.ps1", args: ["-Src", "{src}", "-W", "{width}"] }, { src: "s", dst: "d", root: "r", width: 7 });
  assert.deepEqual(ps.args, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", "C:/r/f.ps1", "-Src", "s", "-W", "7"]);
  console.log("✅ IMAGE_POST_PROJECTS เปิดขั้นหลังเจนรายโปรเจกต์ · postCommand แทน {src} {dst} {root} {width} {height} ไม่ผ่าน shell");

  // ---------- 3) prompt ของ codex: PASS-THROUGH + ภาพอ้างอิง + บรีฟ ----------
  const p = I.codexImagePrompt("Poster headline: รับขายฝาก", "photographic", I.normalizeSize("1080x1172"), { brief: BRIEF, refs: pk.image.refs });
  const lines = p.split("\n");
  assert.match(lines[0], /^ใช้เครื่องมือเจนรูป/); assert.equal(lines[1], I.PASS_THROUGH_RULE);
  assert.match(p, /canvas 1080x1172/); assert.match(p, /Image 1 \(attached reference\): approved poster — style only/);
  assert.ok(p.trimEnd().endsWith(BRIEF), "บรีฟของโปรเจกต์ปิดท้าย"); assert.match(p, /PROJECT IMAGE BRIEF \(fixed brand rules/);
  assert.ok(p.indexOf("รับขายฝาก") < p.indexOf("PROJECT IMAGE BRIEF"));
  assert.doesNotMatch(I.codexImagePrompt("x", "", I.normalizeSize("square")), /PROJECT IMAGE BRIEF|Image 1/, "ไม่มีชุดภาพ = ไม่มีบล็อก");
  assert.equal(I.withBrief("A", ""), "A"); assert.match(I.withBrief("A", "B"), /^A\n\nBrand image rules \(follow exactly\):\nB$/);
  assert.equal(I.withBrief("A".repeat(9000), "B").length, 8000, "ผู้ให้บริการ API: ตัดไม่เกิน 8000");
  console.log("✅ codexImagePrompt: PASS-THROUGH บรรทัดที่สอง · Image n ตามภาพอ้างอิง · บรีฟโปรเจกต์ปิดท้าย · withBrief สำหรับ API");

  // ---------- 4) createImageTool (codex จำลอง): ขนาดเริ่มต้น + --image + ขั้นหลังเจน ----------
  const cfg = I.imageConfig({ IMAGE_PROVIDER: "codex" });
  const agent = { id: "mkt-1", name: "ริน", role: "marketer", model: "claude-sonnet-5-5", toolsEnabled: true, duties: "d" };
  const progress = [];
  const mk = (jobId) => E.createImageTool({ agent, task: { id: `t-${jobId}`, jobId, title: "สร้างภาพโปสเตอร์", role: "marketer" }, context: { goal: "g", project: { pack: pk } }, onProgress: (x) => progress.push(x), cfg });

  // 4a ยังไม่เปิด IMAGE_POST_PROJECTS → ได้ภาพดิบ + เตือนว่ายังไม่ได้ทำขั้นหลังเจน
  let r = await mk("job-kit-1").def.run({ prompt: "poster", filename: "a" }, {});
  assert.ok(!r.is_error, r.content); assert.match(r.content, /ยังไม่ได้ทำขั้นหลังเจน.*IMAGE_POST_PROJECTS/);
  let c = calls().at(-1);
  assert.equal(c.cli, "codex-image"); assert.ok(c.argv.includes(`--image=${pk.image.refs[0].abs}`), "แนบภาพอ้างอิงเป็น --image");
  assert.ok(c.argv.indexOf(`--image=${pk.image.refs[0].abs}`) < c.argv.indexOf("-"), "--image อยู่ก่อน - (stdin)");
  assert.match(c.prompt, /PASS-THROUGH RULE/);
  assert.equal(r.data.file.size, "1080x1172", "ไม่ระบุ size = ขนาดเริ่มต้นของโปรเจกต์");
  assert.ok(progress.some((x) => x.level === "warn" && /ยังไม่ได้ทำขั้นหลังเจน/.test(x.note)));

  // 4b เปิดแล้ว → รันสคริปต์ (cwd = รากโปรเจกต์ ไม่มีค่าลับใน env) ได้ภาพที่ตกแต่งแล้ว
  process.env.IMAGE_POST_PROJECTS = "kitshop";
  process.env.SECRET_TOKEN = "must-not-reach-post";
  r = await mk("job-kit-2").def.run({ prompt: "poster", filename: "b" }, {});
  assert.ok(!r.is_error, r.content); assert.match(r.content, /ตกแต่งหลังเจนแล้ว: วางแถบโลโก้และเบอร์จริงใต้ภาพ/); assert.doesNotMatch(r.content, /⚠/);
  const saved = path.join(root, ".grock", "out", "job-kit-2", "files", "b.png");
  assert.ok(fs.existsSync(saved), "บันทึกภาพที่ตกแต่งแล้วในโฟลเดอร์ผลงานของโจทย์");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, ".grock", "out", "job-kit-2", "manifest.json"), "utf8"));
  const meta = (manifest.files || manifest).find?.((f) => f.path === "files/b.png")?.meta || {};
  assert.match(String(meta.post || ""), /footer F=10 root=yes cwd=.*KitShop/i, "meta.post เก็บผลสรุปของสคริปต์ (cwd = รากโปรเจกต์)");
  assert.deepEqual(meta.references, ["brand/style-ref.png"]);

  // 4c สคริปต์ล้ม → เก็บภาพดิบ + เตือน (งานไม่ล้ม)
  process.env.POST_FAIL = "1";
  r = await mk("job-kit-3").def.run({ prompt: "poster", filename: "c" }, {});
  assert.ok(!r.is_error); assert.match(r.content, /⚠ ขั้นหลังเจนของโปรเจกต์ไม่สำเร็จ \(สคริปต์หลังเจนไม่สำเร็จ \(exit 3\) footer broke\) — เก็บภาพก่อนตกแต่งไว้แทน/);
  assert.ok(fs.existsSync(path.join(root, ".grock", "out", "job-kit-3", "files", "c.png")));
  delete process.env.POST_FAIL;

  // 4d sim/placeholder → ไม่รันสคริปต์ของโปรเจกต์
  const before = calls().length;
  const simTool = E.createImageTool({ agent, task: { id: "t-sim", jobId: "job-kit-4", title: "สร้างภาพ", role: "marketer" }, context: { goal: "g", project: { pack: pk } }, sim: true, cfg });
  r = await simTool.def.run({ prompt: "poster" }, {});
  assert.ok(!r.is_error); assert.doesNotMatch(r.content, /ตกแต่งหลังเจน|ขั้นหลังเจน/); assert.equal(calls().length, before, "sim ไม่เรียก codex");
  console.log("✅ createImageTool: ขนาดเริ่มต้นของโปรเจกต์ · --image ก่อน stdin · ขั้นหลังเจนรันเมื่อเปิด (cwd โปรเจกต์ ไม่มีค่าลับ) · ล้ม = ภาพดิบ + ⚠ · sim ไม่รันสคริปต์");

  // ---------- 5) runImagePost: เกินเวลา ----------
  fs.writeFileSync(path.join(root, "tools", "slow.mjs"), "setTimeout(() => {}, 60000);\n", "utf8");
  const slowKit = { post: { run: "node", script: path.join(root, "tools", "slow.mjs"), args: [], timeoutSec: 1, rel: "tools/slow.mjs" }, postEnabled: true };
  await assert.rejects(K.runImagePost(slowKit, { buffer: refPng, ext: "png", root }), /เกิน 1 วินาที/);
  await assert.rejects(K.runImagePost({ post: slowKit.post, postEnabled: false }, { buffer: refPng, root }), /IMAGE_POST_PROJECTS/);
  console.log("✅ runImagePost: เกินเวลา = ยกเลิกโปรเซส · ไม่ได้เปิด = ไม่รัน");

  // ---------- 6) คำแนะนำของคนเจนภาพ + doctor ----------
  const kitOn = K.imageKitOf(pk);
  const hint = A.imageToolHint(4, cfg, kitOn);
  assert.match(hint, /\[ชุดภาพของโปรเจกต์นี้\]/); assert.match(hint, /ขนาดเริ่มต้นของโปรเจกต์: 1080x1172/); assert.match(hint, /Image 1 = approved poster/);
  assert.match(hint, /หลังเจน ระบบจะ วางแถบโลโก้และเบอร์จริงใต้ภาพ ให้อัตโนมัติ — ห้ามวาดสิ่งที่ขั้นนี้ใส่ให้/); assert.ok(hint.includes(BRIEF));
  assert.doesNotMatch(A.imageToolHint(4, cfg, null), /ชุดภาพของโปรเจกต์/);
  process.env.IMAGE_POST_PROJECTS = ""; // ว่างแต่ตั้งไว้ = doctor ไม่ไปอ่าน .env จริงของ Grock
  assert.match(A.imageToolHint(4, cfg, K.imageKitOf(pk)), /ยังไม่ได้เปิดใน Grock/);
  const doc = P.doctorPack("kitshop");
  assert.ok(doc.findings.some((f) => /ชุดภาพ: image\.md \d+ ตัวอักษร · ขนาดเริ่มต้น 1080x1172 · ภาพอ้างอิง 1 · ขั้นหลังเจน tools\/post\.mjs/.test(f.message)), JSON.stringify(doc.findings));
  assert.ok(doc.findings.some((f) => f.level === "warn" && /IMAGE_POST_PROJECTS/.test(f.message) && /IMAGE_POST_PROJECTS=kitshop/.test(f.hint)));
  console.log("✅ imageToolHint มีชุดภาพ (ขนาด ภาพอ้างอิง ขั้นหลังเจน บรีฟ) · doctor บอกสถานะชุดภาพ");
  console.log("\nผ่านทั้งหมด (image kit)");
} finally {
  delete process.env.SECRET_TOKEN;
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}
