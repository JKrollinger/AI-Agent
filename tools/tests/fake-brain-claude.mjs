#!/usr/bin/env node
// fake-brain-claude.mjs — claude CLI จำลองสำหรับเทสต์สมองแบบ CLI (server/brain.js) — ไม่เรียกโมเดลจริง
//   --version · auth status (JSON) · -p --input-format stream-json --output-format stream-json (อ่าน user message 1 บรรทัดทาง stdin)
//   โหมดจากไฟล์ควบคุม FAKE_BRAIN_CTL (บรรทัดเดียว) หรือ FAKE_CLAUDE_MODE: ok | quota | logout | oldmodel (CLI รุ่นเก่าไม่รู้จักโมเดล) | tool (เรียกเครื่องมือผ่าน --mcp-config ก่อนตอบ) | search
//   --json-schema → structured_output สร้างจาก schema · FAKE_BRAIN_LOG = ไฟล์ที่บันทึก args/env ที่ได้รับ (บรรทัดละ JSON)
import fs from "node:fs";
import readline from "node:readline";

const argv = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const mode = () => { try { if (process.env.FAKE_BRAIN_CTL) return fs.readFileSync(process.env.FAKE_BRAIN_CTL, "utf8").trim().split(/\s+/)[0] || "ok"; } catch {} return process.env.FAKE_CLAUDE_MODE || "ok"; };

if (argv.includes("--version")) { console.log("9.9.9 (Claude Code)"); process.exit(0); }
if (argv[0] === "auth" && argv[1] === "status") {
  console.log(JSON.stringify({ loggedIn: process.env.FAKE_CLAUDE_LOGGED_OUT !== "1", authMethod: "claude.ai", apiProvider: "firstParty", subscriptionType: "max" }, null, 2));
  process.exit(0);
}

/** ค่าตัวอย่างที่ผ่าน schema (ใช้กับแผนของกัปตัน/ผลตรวจ QA/การซักประวัติ) */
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

const lines = readline.createInterface({ input: process.stdin });
let msg = null;
for await (const l of lines) { if (l.trim()) { msg = JSON.parse(l); break; } }
const m = mode();
const schemaRaw = opt("--json-schema");
const sysFile = opt("--system-prompt-file");
const system = sysFile ? fs.readFileSync(sysFile, "utf8") : "";
const content = msg?.message?.content || [];
const promptText = content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
if (process.env.FAKE_BRAIN_LOG) fs.appendFileSync(process.env.FAKE_BRAIN_LOG, `${JSON.stringify({ cli: "claude", argv, mode: m, hasApiKey: Boolean(process.env.ANTHROPIC_API_KEY), mcpToolTimeout: process.env.MCP_TOOL_TIMEOUT || null, blocks: content.map((b) => b.type), system: system.slice(0, 80), prompt: promptText.slice(0, 120) })}\n`);
const model = opt("--model") || "claude-sonnet-5-5";
out({ type: "system", subtype: "init", model, tools: (opt("--tools") || "").split(",").filter(Boolean), apiKeySource: "none" });

if (m === "quota") {
  out({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1900000000, rateLimitType: "five_hour" } });
  out({ type: "result", subtype: "success", is_error: true, result: "Claude AI usage limit reached|1900000000", usage: {}, total_cost_usd: 0 });
  process.exit(1);
}
if (m === "oldmodel") {
  out({ type: "result", subtype: "success", is_error: true, result: `API Error: 400 Claude Code 2.1.157 does not support this model; version 2.1.280 or newer is required.`, usage: {}, total_cost_usd: 0 });
  process.exit(1);
}
if (m === "logout") {
  out({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login", usage: {}, total_cost_usd: 0 });
  process.exit(1);
}

let toolNote = "";
if (m === "tool") { // เรียกเครื่องมือฝั่งศูนย์ควบคุมผ่าน MCP (HTTP JSON-RPC) แบบ claude จริง
  const cfg = JSON.parse(fs.readFileSync(opt("--mcp-config"), "utf8"));
  const url = cfg.mcpServers.grock.url;
  const rpc = async (method, params, id) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", ...(id ? { id } : {}), method, params }) }); return r.status === 202 ? null : r.json(); };
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-claude", version: "1" } }, 1);
  await rpc("notifications/initialized", {});
  const list = await rpc("tools/list", {}, 2);
  const tool = list.result.tools[0];
  const res = await rpc("tools/call", { name: tool.name, arguments: { prompt: "ภาพทดสอบ", text: "จำไว้" } }, 3);
  toolNote = ` [เครื่องมือ ${tool.name}: ${res.result.content[0].text}${res.result.isError ? " (error)" : ""}]`;
}
if (m === "search") {
  out({ type: "stream_event", event: { type: "message_start" } });
  out({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_s1", name: "WebSearch" } } });
  out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"query\":\"ราคาที่ดิน 2569\"}" } } });
  out({ type: "stream_event", event: { type: "content_block_stop", index: 0 } });
  out({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_s1", name: "WebSearch", input: { query: "ราคาที่ดิน 2569" } }] } });
  out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_s1", content: "ผลค้นหา" }] } });
}

const answer = schemaRaw ? null : `ผลงานจาก fake claude (${model}): ${promptText.replace(/\s+/g, " ").slice(0, 60)}${toolNote}`;
out({ type: "stream_event", event: { type: "message_start" } });
const shown = answer || "ส่งผลแบบมีโครงแล้ว";
for (const part of [shown.slice(0, 10), shown.slice(10)]) out({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: part } } });
out({ type: "rate_limit_event", rate_limit_info: { status: "allowed", resetsAt: 1900000000, rateLimitType: "seven_day" } });
out({
  type: "result", subtype: "success", is_error: false, result: shown, stop_reason: "end_turn", num_turns: 1,
  total_cost_usd: 0.0123, usage: { input_tokens: 120, output_tokens: 45, cache_read_input_tokens: 10, cache_creation_input_tokens: 5, server_tool_use: { web_search_requests: m === "search" ? 1 : 0, web_fetch_requests: 0 } },
  modelUsage: { [model]: { inputTokens: 120, outputTokens: 45 } },
  ...(schemaRaw ? { structured_output: sample(JSON.parse(schemaRaw)) } : {}),
});
