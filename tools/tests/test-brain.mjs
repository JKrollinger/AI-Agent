// test-brain.mjs — unit: สมองของโหมด LIVE (server/brain.js + brain-bridge.js) ด้วย claude/codex CLI จำลอง — docs/25-brain.md
//   ลำดับ BRAIN · อาร์กิวเมนต์ของ CLI · ตรวจล็อกอิน · claude: ข้อความ/โครง JSON/ค้นเว็บ/เครื่องมือผ่าน MCP · ไม่ส่งคีย์ API ให้โปรเซสลูก
//   โควตาหมด → พักถึงเวลารีเซ็ตแล้วใช้ codex · codex: ภาพ/โครง JSON/ค้นเว็บ/เครื่องมือ · ทุกตัวหมด → 503 · ล็อกอินหลุด → ข้าม · ยกเลิก
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-brain-test-"));
const LOG = path.join(TMP, "calls.jsonl");
const CTL = path.join(TMP, "ctl.txt");
const ctl = (claude, codex = "ok") => fs.writeFileSync(CTL, `${claude} ${codex}\n`);
const calls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
process.env.CLAUDE_BIN = path.join(HERE, "fake-brain-claude.mjs");
process.env.CODEX_BIN = path.join(HERE, "fake-brain-codex.mjs");
process.env.FAKE_BRAIN_LOG = LOG;
process.env.FAKE_BRAIN_CTL = CTL;
process.env.ANTHROPIC_API_KEY = "sk-ant-test-must-not-reach-cli";
process.env.BRAIN = "claude-cli,codex-cli";
delete process.env.CODEX_MODEL; delete process.env.BRAIN_CLAUDE_MODEL;
ctl("ok", "ok");

const brain = await import("../../server/brain.js");
const llm = await import("../../server/llm.js");
const bridge = await import("../../server/brain-bridge.js");
const SCHEMA = { type: "object", additionalProperties: false, required: ["answer", "n"], properties: { answer: { type: "string" }, n: { type: "integer" } } };
const PNG = { type: "image", source: { type: "base64", media_type: "image/png", data: Buffer.from("fake-png").toString("base64") } };

try {
  // ---------- ค่าตั้ง + อาร์กิวเมนต์ ----------
  assert.deepEqual(brain.parseOrder(""), ["api"]);
  assert.deepEqual(brain.parseOrder(" Claude-CLI , codex-cli "), ["claude-cli", "codex-cli"]);
  assert.deepEqual(brain.parseOrder("auto"), ["api", "claude-cli", "codex-cli"]);
  assert.deepEqual(brain.parseOrder("bogus,codex-cli,codex-cli"), ["codex-cli"]);
  const ca = brain.claudeArgs({ model: "claude-opus-5-5", effort: "high", outputSchema: SCHEMA, systemFile: "s.md", builtins: ["WebSearch"], mcpFile: "m.json" });
  assert.equal(ca[ca.indexOf("--setting-sources") + 1], "", "ไม่โหลด settings/hook ของผู้ใช้");
  assert.ok(ca.includes("--strict-mcp-config") && ca.includes("--disable-slash-commands"));
  assert.equal(ca[ca.indexOf("--system-prompt-file") + 1], "s.md");
  assert.equal(ca[ca.indexOf("--model") + 1], "claude-opus-5-5");
  assert.equal(ca[ca.indexOf("--effort") + 1], "high");
  assert.deepEqual(JSON.parse(ca[ca.indexOf("--json-schema") + 1]), SCHEMA);
  assert.deepEqual(ca.slice(ca.indexOf("--allowedTools") + 1), ["WebSearch", "mcp__grock"], "--allowedTools ท้ายสุด");
  assert.ok(!brain.claudeArgs({ systemFile: "s.md" }).includes("--allowedTools"));
  const xa = brain.codexArgs({ dir: "D", lastFile: "L", schemaFile: "S", effort: "max", images: ["a.png"], web: true, mcpUrl: "http://127.0.0.1:1/mcp/x" });
  for (const a of ["--ignore-user-config", "--ephemeral", "--skip-git-repo-check", "--json", "--image=a.png", 'web_search="live"', 'model_reasoning_effort="high"', 'mcp_servers.grock.url="http://127.0.0.1:1/mcp/x"', 'mcp_servers.grock.default_tools_approval_mode="approve"']) assert.ok(xa.includes(a), a);
  assert.equal(xa[xa.indexOf("--sandbox") + 1], "read-only");
  assert.equal(xa.at(-1), "-", "prompt ทาง stdin ท้ายสุด");
  console.log("✅ BRAIN (auto/ตัดซ้ำ/ไม่รู้จัก) · claude -p: ไม่โหลด settings/MCP/skill ของผู้ใช้, system prompt ทางไฟล์, โครง JSON, สิทธิ์เครื่องมือท้ายสุด · codex: read-only, ไม่โหลด config ผู้ใช้, ภาพ, ค้นเว็บ, MCP");

  // ---------- ข้อความผิดพลาด → พัก/ข้าม ----------
  assert.equal(brain.resetFromText("Claude AI usage limit reached|1900000000"), 1_900_000_000_000);
  const now = Date.UTC(2026, 10, 13, 9, 0);
  assert.equal(brain.resetFromText("You've hit your usage limit. Try again in 2 hours 5 minutes.", now), now + 125 * 60_000);
  assert.equal(brain.resetFromText("try again in 45 minutes", now), now + 45 * 60_000);
  assert.equal(brain.resetFromText("ไม่มีเวลา"), null);
  assert.ok(brain.classifyCliError("5-hour limit reached ∙ resets 3pm").quota);
  assert.ok(brain.classifyCliError("Not logged in · Please run /login").unavailable);
  const old = brain.classifyCliError("API Error: 400 Claude Code 2.1.157 does not support this model; version 2.1.280 or newer is required.");
  assert.ok(old.skip && !old.quota && !old.unavailable, "CLI รุ่นเก่าไม่รู้จักโมเดล = ข้ามไปตัวถัดไปเฉพาะคำขอนี้"); assert.match(old.message, /claude update/);
  const other = brain.classifyCliError("invalid schema");
  assert.ok(!other.quota && !other.unavailable);
  assert.equal(brain.jsonIn('```json\n{"a":1}\n```'), '{"a":1}');
  assert.equal(brain.jsonIn('ผลคือ {"a":2} ครับ'), '{"a":2}');
  assert.equal(brain.jsonIn("ไม่ใช่ json"), null);
  assert.equal(brain.systemText([{ type: "text", text: "ก" }, { type: "text", text: "ข", cache_control: {} }]), "ก\n\nข");
  assert.deepEqual(brain.promptBlocks([{ type: "text", text: "x", cache_control: { type: "ephemeral" } }]), [{ type: "text", text: "x" }]);
  console.log("✅ โควตาหมด (|epoch · try again in …) → พัก · ล็อกอินหลุด → ข้าม · อื่น ๆ ไม่สลับ · ดึง JSON จากข้อความ · system/prompt blocks");

  // ---------- ตรวจสถานะ ----------
  await brain.refresh({ force: true });
  let v = brain.view();
  assert.deepEqual(v.order, ["claude-cli", "codex-cli"]);
  assert.equal(v.active, "claude-cli");
  assert.ok(v.providers[0].available && /แพ็กเกจ max/.test(v.providers[0].detail), JSON.stringify(v.providers[0]));
  assert.ok(v.providers[1].available && /ChatGPT/.test(v.providers[1].detail));
  assert.equal(brain.available(), true);
  assert.equal(llm.liveAvailable(), true, "เปิด LIVE ได้โดยไม่ต้องใช้ API key ของสมอง");
  console.log("✅ ตรวจ CLI + ล็อกอิน (claude auth status · codex login status) → เปิด LIVE ได้");

  // ---------- claude: ข้อความ + ค้นเว็บ ----------
  ctl("search");
  const events = [];
  let streamed = "";
  let r = await llm.streamText({ model: "claude-opus-5-5", system: [{ type: "text", text: "คุณคือนักวิจัยของบริษัท" }], prompt: [{ type: "text", text: "หาข้อมูลตลาดที่ดิน" }, PNG], tools: [{ type: "web_search_20260209", name: "web_search" }, { type: "code_execution_20260521", name: "code_execution" }], effort: "medium", onText: (t) => (streamed = t), onTool: (e) => events.push(e) });
  assert.equal(r.provider, "claude-cli");
  assert.match(r.text, /^ผลงานจาก fake claude \(claude-opus-5-5\): หาข้อมูลตลาดที่ดิน/);
  assert.equal(streamed, r.text, "ส่งข้อความระหว่างทาง");
  assert.equal(r.usage.total_cost_usd, 0, "โควตาแพ็กเกจ ไม่คิดเงิน");
  assert.equal(r.usage.notional_usd, 0.0123);
  assert.equal(r.usage.input_tokens, 120);
  assert.equal(r.model, "claude-opus-5-5");
  assert.deepEqual(events.map((e) => `${e.name}:${e.phase}`), ["web_search:start", "web_search:input", "web_search:result"]);
  assert.equal(events[1].summary, "ราคาที่ดิน 2569");
  let c = calls().at(-1);
  assert.equal(c.hasApiKey, false, "ไม่ส่ง ANTHROPIC_API_KEY ให้ CLI (ใช้การล็อกอินแพ็กเกจ)");
  assert.ok(c.argv.includes("WebSearch") && !c.argv.join(" ").includes("code_execution"));
  assert.match(c.system, /^คุณคือนักวิจัยของบริษัท/);
  assert.deepEqual(c.blocks, ["text", "image"], "ภาพแนบส่งเป็น content block");
  assert.ok(Number(c.mcpToolTimeout) >= 60_000);
  console.log("✅ claude: ผ่าน llm.streamText · ข้อความระหว่างทาง · ค้นเว็บแสดงบนหน้าจอ · ต้นทุน 0 (มูลค่าเทียบ API แยก) · ไม่ส่งคีย์ API · ภาพแนบ · ไม่มี code_execution");

  // ---------- claude: โครง JSON ----------
  ctl("ok");
  r = await llm.streamText({ model: "claude-sonnet-5-5", system: "ตอบเป็น JSON", prompt: "ขอผล", outputSchema: SCHEMA });
  assert.deepEqual(JSON.parse(r.text), { answer: "ตัวอย่าง answer", n: 85 });
  console.log("✅ claude: --json-schema → structured_output เป็นข้อความ JSON");

  // ---------- claude: เครื่องมือฝั่งเราผ่าน MCP ----------
  ctl("tool");
  const tev = [];
  const seen = [];
  r = await llm.streamText({
    model: "claude-sonnet-5-5", system: "ทีม", prompt: "จดความจำ",
    clientTools: [{ name: "remember", description: "จดความจำ", input_schema: { type: "object", properties: { text: { type: "string" } } }, run: async (input, ctx) => { seen.push({ input, id: ctx.toolUseId }); return { content: `จำแล้ว: ${input.text}`, summary: "จดแล้ว" }; } }],
    onTool: (e) => tev.push(e),
  });
  assert.match(r.text, /\[เครื่องมือ remember: จำแล้ว: จำไว้\]$/);
  assert.equal(seen.length, 1); assert.equal(seen[0].input.text, "จำไว้"); assert.match(seen[0].id, /^brain-1$/);
  assert.deepEqual(tev.map((e) => `${e.name}:${e.phase}`), ["remember:start", "remember:input", "remember:result"]);
  assert.equal(tev[1].summary, "ภาพทดสอบ · จำไว้", "สรุป input ด้วยตัวเดียวกับโหมด API (llm.summarizeInput)");
  assert.equal(tev[2].summary, "จดแล้ว");
  assert.equal(r.toolRounds, 1);
  assert.equal(bridge._openSessions(), 0, "ปิดช่องเครื่องมือหลังจบคำขอ");
  c = calls().at(-1);
  assert.deepEqual(c.argv.slice(c.argv.indexOf("--allowedTools") + 1), ["mcp__grock"]);
  console.log("✅ claude: เครื่องมือฝั่งเรา (remember/สร้างภาพ/MCP) ผ่าน MCP ชั่วคราวบน 127.0.0.1 · หน้าจอเห็นเหมือนโหมด API · ปิดช่องหลังจบ");

  // ---------- โควตาหมด → codex ----------
  const changes = [];
  const off = brain.onChange((e) => changes.push(e));
  ctl("quota", "ok");
  const before = calls().length;
  r = await llm.streamText({ model: "claude-opus-5-5", system: "ระบบ", prompt: "สรุปยอด" });
  assert.equal(r.provider, "codex-cli");
  assert.match(r.text, /^ผลงานจาก fake codex: สรุปยอด/);
  assert.equal(r.usage.total_cost_usd, 0);
  assert.equal(r.usage.input_tokens, 200); assert.equal(r.usage.cache_read_input_tokens, 100); assert.equal(r.usage.output_tokens, 50);
  v = brain.view();
  assert.equal(v.providers[0].coolingUntil, 1_900_000_000_000, "พักถึงเวลารีเซ็ตที่ claude บอก");
  assert.equal(v.active, "codex-cli");
  assert.ok(changes.some((e) => e.type === "cooling" && e.id === "claude-cli"));
  assert.deepEqual(calls().slice(before).map((x) => x.cli), ["claude", "codex"]);
  ctl("ok", "ok");
  await llm.streamText({ model: "claude-opus-5-5", system: "ระบบ", prompt: "อีกงาน" });
  assert.deepEqual(calls().slice(before + 2).map((x) => x.cli), ["codex"], "ระหว่างพัก ไม่เรียก claude");
  console.log("✅ claude โควตาหมด (rate_limit_event) → พักถึงเวลารีเซ็ต แจ้งการเปลี่ยน แล้วใช้ codex · งานถัดไปไปที่ codex ตรง");

  // ---------- codex: ภาพ + โครง JSON + ค้นเว็บ + เครื่องมือ ----------
  r = await llm.streamText({ model: "claude-opus-5-5", system: "ผู้ตรวจ", prompt: [{ type: "text", text: "ตรวจภาพ" }, PNG, { type: "document", title: "a.pdf", source: { type: "base64", media_type: "application/pdf", data: "eA==" } }], outputSchema: SCHEMA, tools: [{ name: "web_search" }], effort: "low" });
  assert.deepEqual(JSON.parse(r.text), { answer: "ตัวอย่าง answer", n: 85 });
  c = calls().at(-1);
  assert.equal(c.cli, "codex"); assert.deepEqual(c.images, [true], "ภาพเขียนเป็นไฟล์ให้ --image");
  assert.ok(c.configs.includes('web_search="live"') && c.configs.includes('model_reasoning_effort="low"'));
  assert.equal(c.hasApiKey, false);
  assert.match(c.prompt, /^<instructions>\nผู้ตรวจ\n<\/instructions>/);
  assert.match(c.prompt, /สมองแบบ Codex อ่าน PDF ไม่ได้/);
  ctl("ok", "tool");
  r = await llm.streamText({ model: "x", system: "s", prompt: "ทำภาพ", clientTools: [{ name: "generate_image", description: "สร้างภาพ", input_schema: { type: "object", properties: { prompt: { type: "string" } } }, run: async (i) => ({ content: `สร้างแล้ว ${i.prompt}` }) }] });
  assert.match(r.text, /\[เครื่องมือ generate_image: สร้างแล้ว ภาพจาก codex\]$/);
  assert.equal(r.toolRounds, 1);
  console.log("✅ codex: ภาพแนบเป็นไฟล์ · โครง JSON (--output-schema) · ค้นเว็บ · ความลึก · PDF บอกว่าอ่านไม่ได้ · เครื่องมือฝั่งเราผ่าน MCP");

  // ---------- CLI รุ่นเก่าไม่รู้จักโมเดล → ข้ามเฉพาะคำขอนี้ ----------
  brain._resetForTests();
  await brain.refresh({ force: true });
  ctl("oldmodel", "ok");
  r = await llm.streamText({ model: "claude-opus-5-5", system: "s", prompt: "งานที่ต้องใช้ opus" });
  assert.equal(r.provider, "codex-cli");
  v = brain.view();
  assert.equal(v.providers[0].available, true); assert.equal(v.providers[0].coolingUntil, null, "ไม่พัก ไม่ปิด claude (โมเดลอื่นยังใช้ได้)");
  console.log("✅ CLI รุ่นเก่าไม่รู้จักโมเดล → ใช้ตัวถัดไปเฉพาะคำขอนั้น (ไม่พัก/ไม่ปิด) + บอกให้ claude update");

  // ---------- ทุกตัวหมด / ล็อกอินหลุด / ยกเลิก ----------
  ctl("quota", "quota");
  await assert.rejects(llm.streamText({ model: "x", system: "s", prompt: "p" }), (e) => /สมองทุกตัวใช้ไม่ได้ตอนนี้/.test(e.message) && /Claude \(แพ็กเกจ\): โควตาแพ็กเกจหมด/.test(e.message) && /Codex \(ChatGPT\): โควตาหมด/.test(e.message));
  await assert.rejects(llm.streamText({ model: "x", system: "s", prompt: "p" }), (e) => /Claude \(แพ็กเกจ\) พักถึง/.test(e.message) && /Codex \(ChatGPT\) พักถึง/.test(e.message), "ระหว่างพัก ไม่เรียก CLI ซ้ำ บอกเวลาพัก");
  v = brain.view();
  assert.ok(v.providers[1].coolingUntil > Date.now() + 100 * 60_000, "codex พักตาม 'try again in 2 hours 5 minutes'");
  assert.equal(v.active, null);
  assert.equal(brain.available(), true, "พักชั่วคราว ≠ ปิด LIVE");
  brain._resetForTests();
  await brain.refresh({ force: true });
  ctl("logout", "ok");
  r = await llm.streamText({ model: "x", system: "s", prompt: "หลังหลุด" });
  assert.equal(r.provider, "codex-cli");
  v = brain.view();
  assert.equal(v.providers[0].available, false); assert.match(v.providers[0].reason, /ล็อกอินใช้ไม่ได้/);
  const ac = new AbortController(); ac.abort();
  await assert.rejects(llm.streamText({ model: "x", system: "s", prompt: "p", signal: ac.signal }), (e) => e.name === "AbortError");
  off();
  console.log("✅ ทุกตัวหมด → บอกเวลาพักของแต่ละตัว · LIVE ยังเปิด · claude ล็อกอินหลุด → ข้ามไป codex · ยกเลิกงาน");

  // ---------- ไม่มีสมอง / ล็อกอินตอนตรวจ ----------
  brain._resetForTests();
  process.env.FAKE_CLAUDE_LOGGED_OUT = "1";
  await brain.refresh({ force: true });
  assert.match(brain.view().providers[0].reason, /ยังไม่ได้ล็อกอิน/);
  delete process.env.FAKE_CLAUDE_LOGGED_OUT;
  process.env.BRAIN = "api";
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(llm.liveAvailable(), false);
  await assert.rejects(llm.streamText({ model: "x", system: "s", prompt: "p" }), (e) => e.status === 503 && /ยังไม่มีสมองที่ใช้ได้/.test(e.message));
  console.log("✅ ตรวจพบว่ายังไม่ล็อกอิน · BRAIN=api ไม่มีคีย์ → ปิด LIVE + 503 บอกวิธีตั้ง");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (brain)");
