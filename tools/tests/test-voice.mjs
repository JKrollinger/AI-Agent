// test-voice.mjs — unit: ตัวแปลงเสียง (server/stt.js) — docs/22-voice.md
//   ชนิดเสียงจากไบต์ต้นไฟล์, คำสั่ง worker (ค่าเริ่มต้น / STT_WORKER ที่มี "…" ครอบช่องว่าง), แปลงผ่าน worker จำลอง + ไฟล์ชั่วคราวถูกลบ
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";

process.env.STT_WORKER = "node tools/tests/fake-stt-worker.mjs";
process.env.FAKE_STT_DELAY_MS = "20";
delete process.env.STT;
const stt = await import("../../server/stt.js");
const head = (bytes, n = 200) => { const b = Buffer.alloc(n); b.set(bytes); return b; };

try {
  assert.equal(stt.sniffAudio(head([0x1a, 0x45, 0xdf, 0xa3])), "webm");
  assert.equal(stt.sniffAudio(Buffer.concat([Buffer.from("OggS"), Buffer.alloc(50)])), "ogg");
  assert.equal(stt.sniffAudio(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE"), Buffer.alloc(20)])), "wav");
  assert.equal(stt.sniffAudio(Buffer.concat([Buffer.from("ID3"), Buffer.alloc(20)])), "mp3");
  assert.equal(stt.sniffAudio(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypM4A "), Buffer.alloc(20)])), "m4a");
  assert.equal(stt.sniffAudio(Buffer.from("<html><script>alert(1)</script></html>")), null);
  assert.equal(stt.sniffAudio(Buffer.concat([Buffer.from("%PDF-1.7"), Buffer.alloc(20)])), null);

  assert.deepEqual(stt.workerCommand('python "C:/Program Files/x/worker.py" --model small'), ["python", "C:/Program Files/x/worker.py", "--model", "small"]);
  const def = stt.workerCommand("");
  assert.match(def[0], /^python/); assert.match(def[1], /tools[\\/]stt_worker\.py$/);

  const st = await stt.status();
  assert.equal(st.available, true); assert.equal(st.engine, "custom");
  const before = new Set(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("grock-stt-")));
  const r = await stt.transcribe({ data: head([0x1a, 0x45, 0xdf, 0xa3], 3000).toString("base64") });
  assert.match(r.text, /สรุปยอดขายเมื่อวาน/); assert.equal(r.durationSec, 2.5); assert.ok(r.ms >= 0);
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("grock-stt-") && !before.has(f)), [], "ลบไฟล์ชั่วคราวแล้ว");
  await assert.rejects(stt.transcribe({ data: Buffer.from("x".repeat(200)) }), (e) => e.status === 400);
  await assert.rejects(stt.transcribe({ data: head([0x1a, 0x45, 0xdf, 0xa3], 30) }), (e) => e.status === 400);
  console.log("✅ stt: ชนิดเสียงจากไบต์ต้นไฟล์ · คำสั่ง worker (มีช่องว่างในพาธได้) · แปลงผ่าน worker + ลบไฟล์ชั่วคราว · ไม่ใช่เสียง/สั้น 400");
} finally {
  stt._resetForTests();
}
console.log("\nผ่านทั้งหมด (voice)");
