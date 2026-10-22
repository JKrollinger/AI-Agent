#!/usr/bin/env node
// fake-mcp-server.mjs — MCP server จำลองแบบ stdio สำหรับทดสอบ server/mcp.js + integrations.js (ไม่มี dependency)
//   เครื่องมือ: echo(text) · add(a,b) · slow(ms) · fail(text) → isError · boom → JSON-RPC error · image → block image (PNG 1×1) · env(name) → ค่า env ของโปรเซสนี้ · crash → process.exit(3)
//   tools/list แบ่ง 2 หน้า (cursor) · หลัง initialized ส่ง ping ไปหา client และ notification log · พิมพ์บรรทัดที่ไม่ใช่ JSON ออก stdout 1 บรรทัด (client ต้องทน)
//   env: FAKE_MCP_NAME = ชื่อ server, FAKE_MCP_DELAY_INIT = ms ก่อนตอบ initialize, FAKE_MCP_NO_TOOLS=1 = ไม่ประกาศ capability tools
import readline from "node:readline";

const NAME = process.env.FAKE_MCP_NAME || "fake-mcp";
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const TOOLS = [
  { name: "echo", description: "ส่งข้อความกลับ", inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  { name: "add", description: "บวกเลข", inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] } },
  { name: "slow", description: "รอ ms แล้วตอบ", inputSchema: { type: "object", properties: { ms: { type: "number" } } } },
  { name: "fail", description: "ตอบ isError", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
  { name: "boom", description: "ตอบ JSON-RPC error", inputSchema: { type: "object", properties: {} } },
  { name: "image", description: "ส่งภาพ PNG 1x1 กลับ", inputSchema: { type: "object", properties: {} } },
  { name: "env", description: "ค่าตัวแปร env ของโปรเซส server", inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  { name: "crash", description: "ปิดโปรเซส", inputSchema: { type: "object", properties: {} } },
  { name: "secret-key", description: "ชื่อมีขีด ทดสอบการตั้งชื่อ", inputSchema: {} },
];
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const ok = (id, result) => send({ jsonrpc: "2.0", id, result });
const err = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
let seq = 1000;
let initialized = false;
process.stdout.write("fake-mcp starting (ข้อความที่ไม่ใช่ JSON บน stdout — client ต้องข้าม)\n");
process.stderr.write("fake-mcp stderr line\n");

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const t = line.trim();
  if (!t) return;
  let msg;
  try { msg = JSON.parse(t); } catch { return; }
  if (msg.id !== undefined && msg.method === undefined) return; // response ของ ping เรา
  const { id, method, params = {} } = msg;
  if (method === "initialize") {
    const delay = Number(process.env.FAKE_MCP_DELAY_INIT) || 0;
    if (delay) await new Promise((r) => setTimeout(r, delay));
    return ok(id, { protocolVersion: params.protocolVersion || "2025-06-18", capabilities: process.env.FAKE_MCP_NO_TOOLS ? {} : { tools: { listChanged: true } }, serverInfo: { name: NAME, version: "9.9.9" }, instructions: "ใช้ echo เมื่อต้องการทดสอบ" });
  }
  if (method === "notifications/initialized") {
    initialized = true;
    send({ jsonrpc: "2.0", id: ++seq, method: "ping" }); // request จาก server → client ต้องตอบ
    send({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: "hello from fake" } });
    return;
  }
  if (method === "notifications/cancelled") return;
  if (id === undefined) return; // notification อื่น
  if (!initialized) return err(id, -32002, "ยังไม่ initialized");
  if (method === "tools/list") {
    if (!params.cursor) return ok(id, { tools: TOOLS.slice(0, 5), nextCursor: "page2" });
    return ok(id, { tools: TOOLS.slice(5) });
  }
  if (method === "tools/call") {
    const { name, arguments: a = {} } = params;
    switch (name) {
      case "echo": return ok(id, { content: [{ type: "text", text: `echo: ${a.text}` }] });
      case "add": return ok(id, { content: [{ type: "text", text: String(Number(a.a) + Number(a.b)) }], structuredContent: { sum: Number(a.a) + Number(a.b) } });
      case "slow": await new Promise((r) => setTimeout(r, Number(a.ms) || 500)); return ok(id, { content: [{ type: "text", text: "done" }] });
      case "fail": return ok(id, { content: [{ type: "text", text: a.text || "tool failed" }], isError: true });
      case "boom": return err(id, -32000, "boom!");
      case "image": return ok(id, { content: [{ type: "text", text: "ภาพมาแล้ว" }, { type: "image", data: PNG_1x1, mimeType: "image/png" }] });
      case "env": return ok(id, { content: [{ type: "text", text: process.env[a.name] === undefined ? "(unset)" : String(process.env[a.name]) }] });
      case "crash": process.exit(3); return;
      case "secret-key": return ok(id, { content: [{ type: "text", text: "named ok" }] });
      default: return err(id, -32602, `unknown tool ${name}`);
    }
  }
  if (method === "ping") return ok(id, {});
  return err(id, -32601, `unknown method ${method}`);
});
rl.on("close", () => process.exit(0));
