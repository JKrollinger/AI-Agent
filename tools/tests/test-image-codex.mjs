// test-image-codex.mjs — unit: เครื่องมือสร้างภาพผ่าน Codex (IMAGE_PROVIDER=codex, ล็อกอิน ChatGPT ไม่ใช้คีย์) ด้วย codex จำลอง — docs/25-brain.md §8
//   config ไม่ต้องมีคีย์ · prompt บอกสัดส่วน · หาไฟล์ใหม่ใน $CODEX_HOME/generated_images (ไม่หยิบภาพเก่า) · ไม่ส่ง OPENAI_API_KEY · ไม่มีภาพ/โควตาหมด = error · ทีละภาพ
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-image-codex-"));
const LOG = path.join(TMP, "calls.jsonl");
const CTL = path.join(TMP, "ctl.txt");
process.env.CODEX_BIN = path.join(HERE, "fake-brain-codex.mjs");
process.env.CODEX_HOME = path.join(TMP, "codex-home");
process.env.FAKE_BRAIN_LOG = LOG;
process.env.FAKE_BRAIN_CTL = CTL;
process.env.OPENAI_API_KEY = "sk-test-must-not-reach-codex";
fs.writeFileSync(CTL, "ok ok\n");
const I = await import("../../server/adapters/image.js");
const calls = () => fs.readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l));

try {
  const cfg = I.imageConfig({ IMAGE_PROVIDER: "codex" });
  assert.equal(cfg.provider, "codex"); assert.equal(cfg.live, true, "ไม่ต้องมีคีย์"); assert.deepEqual(cfg.errors, []);
  assert.equal(cfg.attempts, 1, "ไม่ลองซ้ำเอง (กินโควตาภาพ)"); assert.ok(cfg.timeoutMs >= 360_000, "เผื่อเวลาสร้างภาพนานกว่า API");
  const p = I.codexImagePrompt("A poster for land sale-and-buyback service, text: รับขายฝาก", "flat illustration", I.normalizeSize("portrait"));
  assert.match(p, /^ใช้เครื่องมือเจนรูป/); assert.match(p, /สัดส่วนภาพ: แนวตั้ง \(\d+x\d+\)/); assert.match(p, /รับขายฝาก\n\nStyle: flat illustration$/);
  console.log("✅ IMAGE_PROVIDER=codex: ใช้ได้โดยไม่มีคีย์ · ไม่ลองซ้ำ · timeout ยาว · prompt บอกให้ใช้เครื่องมือเจนรูป + สัดส่วน + สไตล์");

  // ภาพเก่าใน generated_images ต้องไม่ถูกหยิบ
  const oldDir = path.join(process.env.CODEX_HOME, "generated_images", "old-thread");
  fs.mkdirSync(oldDir, { recursive: true });
  fs.writeFileSync(path.join(oldDir, "old.png"), I.encodePng(9, 9, Buffer.alloc(243, 1)));
  const past = (Date.now() - 60_000) / 1000; fs.utimesSync(path.join(oldDir, "old.png"), past, past);
  let r = await I.generateImage({ prompt: "โปสเตอร์รับขายฝากที่ดิน", size: "portrait", cfg });
  assert.equal(r.ok, true); assert.equal(r.placeholder, false); assert.equal(r.provider, "codex"); assert.equal(r.costUsd, 0, "โควตาแพ็กเกจ ไม่คิดเงิน");
  assert.equal(r.mime, "image/png"); assert.deepEqual([r.width, r.height], [4, 6], "ได้ภาพใหม่ (แนวตั้ง) ไม่ใช่ภาพเก่า 9x9");
  let c = calls().at(-1);
  assert.equal(c.cli, "codex-image"); assert.equal(c.hasApiKey, false, "ไม่ส่ง OPENAI_API_KEY (ใช้การล็อกอิน ChatGPT)");
  for (const a of ["--ignore-user-config", "--sandbox", "read-only", "--skip-git-repo-check"]) assert.ok(c.argv.includes(a), a);
  console.log("✅ สร้างภาพจริงผ่าน codex: ไฟล์ใหม่จาก generated_images (ไม่หยิบภาพเก่า) · PNG + ขนาดจริง · ต้นทุน 0 · ไม่ส่งคีย์ · sandbox read-only");

  // ทีละภาพ (คิว)
  const [a, b] = await Promise.all([I.generateImage({ prompt: "ภาพ A", size: "landscape", cfg }), I.generateImage({ prompt: "ภาพ B", size: "square", cfg })]);
  assert.ok(a.ok && b.ok); assert.notEqual(a.meta.thread, b.meta.thread, "แต่ละคำขอได้ภาพของตัวเอง");
  console.log("✅ เรียกพร้อมกัน 2 ภาพ → เข้าคิวทีละภาพ ได้ภาพของใครของมัน");

  // ไม่มีภาพ / โควตาหมด
  fs.writeFileSync(CTL, "ok noimage\n");
  await assert.rejects(I.generateImage({ prompt: "x", cfg }), (e) => e.code === "no_image" && /สร้างภาพนี้ไม่ได้/.test(e.message));
  fs.writeFileSync(CTL, "ok quota\n");
  await assert.rejects(I.generateImage({ prompt: "x", cfg }), (e) => e.code === "quota" && /โควตาสร้างภาพของ ChatGPT หมด/.test(e.message));
  const ac = new AbortController(); ac.abort();
  await assert.rejects(I.generateImage({ prompt: "x", cfg, signal: ac.signal }), (e) => e.name === "AbortError");
  console.log("✅ codex ไม่ได้สร้างภาพ → error พร้อมข้อความของ codex · โควตาหมด → error ชัด · ยกเลิกได้");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (image codex)");
