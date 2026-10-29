// fake-stt-worker.mjs — worker แปลงเสียงจำลองสำหรับเทสต์ server/stt.js (โปรโตคอลเดียวกับ tools/stt_worker.py — ไม่ต้องมี faster-whisper)
//   warm → ok · transcribe → ข้อความตามขนาดไฟล์ (+ " [คำใบ้: …]" เมื่อมี prompt) (ไฟล์ที่ขึ้นต้นด้วยไบต์ "FAIL" ในตำแหน่ง 40 → ok:false) · หน่วงตาม FAKE_STT_DELAY_MS
import fs from "node:fs";
import readline from "node:readline";

const delay = Number(process.env.FAKE_STT_DELAY_MS) || 50;
let warmed = false;
readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  let req; try { req = JSON.parse(line); } catch { return; }
  await new Promise((r) => setTimeout(r, delay));
  if (req.cmd === "warm") { warmed = true; return out({ id: req.id, ok: true, ms: delay, model: "fake-model", device: "cpu" }); }
  if (req.cmd === "transcribe") {
    const buf = fs.readFileSync(req.path);
    if (buf.toString("latin1", 40, 44) === "FAIL") return out({ id: req.id, ok: false, error: "เสียงเสีย" });
    return out({ id: req.id, ok: true, text: ` สรุปยอดขายเมื่อวาน ให้ทีมการตลาดดู (${buf.length} ไบต์${warmed ? ", อุ่นแล้ว" : ""})${req.prompt ? ` [คำใบ้: ${req.prompt}]` : ""} `, duration: 2.5, ms: delay, model: "fake-model", device: "cpu" });
  }
  out({ id: req.id, ok: false, error: "unknown cmd" });
});
function out(o) { process.stdout.write(`${JSON.stringify(o)}\n`); }
