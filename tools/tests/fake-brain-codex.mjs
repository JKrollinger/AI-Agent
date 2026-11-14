#!/usr/bin/env node
// fake-brain-codex.mjs — codex CLI จำลองสำหรับเทสต์สมองแบบ CLI (server/brain.js) — ไม่เรียกโมเดลจริง
//   --version · login status · exec --json ... -o <ไฟล์> [--output-schema <ไฟล์>] [--image=<ไฟล์>] [-c mcp_servers.grock.url="…"] -  (prompt ทาง stdin)
//   โหมดจากไฟล์ควบคุม FAKE_BRAIN_CTL (คำที่สอง) หรือ FAKE_CODEX_MODE: ok | quota | tool (เรียกเครื่องมือผ่าน MCP ก่อนตอบ) | noimage
//   prompt สร้างภาพ (ขึ้นต้น "ใช้เครื่องมือเจนรูป") → เขียน PNG ลง $CODEX_HOME/generated_images/<thread>/ (noimage = ไม่เขียน · quota = turn.failed)
//   FAKE_BRAIN_LOG = ไฟล์ที่บันทึก args/env ที่ได้รับ
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const mode = () => { try { if (process.env.FAKE_BRAIN_CTL) return fs.readFileSync(process.env.FAKE_BRAIN_CTL, "utf8").trim().split(/\s+/)[1] || "ok"; } catch {} return process.env.FAKE_CODEX_MODE || "ok"; };

if (argv.includes("--version")) { console.log("codex-cli 9.9.9"); process.exit(0); }
if (argv[0] === "login" && argv[1] === "status") {
  if (process.env.FAKE_CODEX_LOGGED_OUT === "1") { console.error("Not logged in"); process.exit(1); }
  console.error("Logged in using ChatGPT");
  process.exit(0);
}
if (argv[0] !== "exec") { console.error("unknown"); process.exit(2); }

function sample(schema, key = "") {
  if (!schema || typeof schema !== "object") return null;
  if (schema.enum) return schema.enum[0];
  switch (schema.type) {
    case "object": return Object.fromEntries(Object.entries(schema.properties || {}).map(([k, v]) => [k, sample(v, k)]));
    case "array": return schema.items?.type === "object" ? [sample(schema.items, key)] : [];
    case "integer": case "number": return Math.min(schema.maximum ?? 85, Math.max(schema.minimum ?? 0, 85));
    case "boolean": return key === "approved" || key === "ask";
    case "string": return key === "assignee" ? "" : `ตัวอย่าง ${key || "ข้อความ"}`;
    default: return null;
  }
}

let stdin = "";
for await (const c of process.stdin) stdin += c;
const m = mode();
if (stdin.startsWith("ใช้เครื่องมือเจนรูป")) { // สร้างภาพ (adapters/image.js provider codex): เขียน PNG ลง $CODEX_HOME/generated_images/<thread>/ แบบ codex จริง
  const { encodePng } = await import("../../server/adapters/image.js");
  const thread = `fake-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  if (process.env.FAKE_BRAIN_LOG) fs.appendFileSync(process.env.FAKE_BRAIN_LOG, `${JSON.stringify({ cli: "codex-image", argv, mode: m, hasApiKey: Boolean(process.env.OPENAI_API_KEY), prompt: stdin.slice(0, 400) })}\n`);
  out({ type: "thread.started", thread_id: thread });
  if (m === "quota") { out({ type: "turn.failed", error: { message: "You've hit your usage limit for image generation." } }); process.exit(1); }
  if (m !== "noimage") {
    const dir = path.join(process.env.CODEX_HOME, "generated_images", thread);
    fs.mkdirSync(dir, { recursive: true });
    const portrait = /แนวตั้ง/.test(stdin);
    const w = portrait ? 4 : 6, h = portrait ? 6 : 4;
    fs.writeFileSync(path.join(dir, "ig_0001.png"), encodePng(w, h, Buffer.alloc(w * h * 3, 200)));
  }
  out({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: m === "noimage" ? "ขออภัย สร้างภาพนี้ไม่ได้" : "DONE" } });
  const last = opt("-o");
  if (last) fs.writeFileSync(last, m === "noimage" ? "ขออภัย สร้างภาพนี้ไม่ได้" : "DONE", "utf8");
  out({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 1 } });
  process.exit(0);
}
const configs = argv.flatMap((a, i) => (a === "-c" ? [argv[i + 1]] : []));
const images = argv.filter((a) => a.startsWith("--image=")).map((a) => a.slice(8));
if (process.env.FAKE_BRAIN_LOG) fs.appendFileSync(process.env.FAKE_BRAIN_LOG, `${JSON.stringify({ cli: "codex", argv, mode: m, hasApiKey: Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY), configs, images: images.map((f) => fs.existsSync(f)), prompt: stdin.slice(0, 200) })}\n`);
out({ type: "thread.started", thread_id: "fake-thread" });
out({ type: "turn.started" });

if (m === "quota") {
  out({ type: "error", message: "You've hit your usage limit. Try again in 2 hours 5 minutes." });
  out({ type: "turn.failed", error: { message: "You've hit your usage limit. Try again in 2 hours 5 minutes." } });
  process.exit(1);
}
let toolNote = "";
if (m === "tool") {
  const url = (configs.find((c) => c.startsWith("mcp_servers.grock.url=")) || "").replace(/^mcp_servers\.grock\.url="?|"$/g, "");
  const rpc = async (method, params, id) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", ...(id ? { id } : {}), method, params }) }); return r.status === 202 ? null : r.json(); };
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-codex", version: "1" } }, 1);
  const list = await rpc("tools/list", {}, 2);
  const tool = list.result.tools[0];
  const res = await rpc("tools/call", { name: tool.name, arguments: { prompt: "ภาพจาก codex" } }, 3);
  toolNote = ` [เครื่องมือ ${tool.name}: ${res.result.content[0].text}]`;
  out({ type: "item.completed", item: { id: "item_t", type: "mcp_tool_call", server: "grock", tool: tool.name, status: "completed" } });
}
const schemaFile = opt("--output-schema");
const text = schemaFile ? JSON.stringify(sample(JSON.parse(fs.readFileSync(schemaFile, "utf8")))) : `ผลงานจาก fake codex: ${stdin.replace(/<instructions>[\s\S]*?<\/instructions>/, "").replace(/\s+/g, " ").trim().slice(0, 60)}${toolNote}`;
out({ type: "item.completed", item: { id: "item_r", type: "reasoning", text: "กำลังคิดแบบจำลอง" } });
out({ type: "item.completed", item: { id: "item_0", type: "agent_message", text } });
out({ type: "turn.completed", usage: { input_tokens: 300, cached_input_tokens: 100, output_tokens: 40, reasoning_output_tokens: 10 } });
const last = opt("-o");
if (last) fs.writeFileSync(last, text, "utf8");
