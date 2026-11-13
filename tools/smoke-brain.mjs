// smoke-brain.mjs — ลองสมองที่ตั้งไว้ใน BRAIN ด้วยคำขอเล็กมาก 1 ครั้ง (ใช้โควตาแพ็กเกจนิดเดียว / ไม่กี่เซนต์ถ้าเป็น API) — docs/25-brain.md
// ใช้: node --env-file-if-exists=.env tools/smoke-brain.mjs            (ตามลำดับใน BRAIN)
//      node --env-file-if-exists=.env tools/smoke-brain.mjs codex-cli  (ลองตัวเดียว)
import * as brain from "../server/brain.js";
import { streamText } from "../server/llm.js";
import { estimateCost } from "../server/agents.js";

if (process.argv[2]) process.env.BRAIN = process.argv[2];
await brain.refresh({ force: true });
const v = brain.view();
for (const p of v.providers) console.log(`${p.available ? "✓" : "✗"} ${p.label}${p.detail ? ` — ${p.detail}` : ""}${p.reason ? ` — ${p.reason}` : ""}`);
if (!v.active) { console.error("✖ ไม่มีสมองที่ใช้ได้ในลำดับนี้"); process.exit(1); }
const t0 = Date.now();
const schema = { type: "object", additionalProperties: false, required: ["reply", "sum"], properties: { reply: { type: "string" }, sum: { type: "integer" } } };
const r = await streamText({ model: process.env.SMOKE_MODEL || "claude-haiku-5-5", system: "ตอบสั้นที่สุด", prompt: "ตอบคำว่า พร้อม และบวกเลข 2+3", effort: "low", outputSchema: schema });
const j = JSON.parse(r.text);
console.log(`✅ ${brain.LABELS[r.provider]} ตอบใน ${((Date.now() - t0) / 1000).toFixed(1)} วินาที — reply: ${j.reply} · sum: ${j.sum} · โมเดล ${r.model} · โทเคน ${r.usage.input_tokens + (r.usage.cache_read_input_tokens || 0)}/${r.usage.output_tokens} · ค่าใช้จ่าย $${Number(r.usage.total_cost_usd ?? estimateCost(r.model, r.usage)).toFixed(4)}`);
if (j.sum !== 5) { console.error("✖ คำตอบไม่ถูก"); process.exit(1); }
