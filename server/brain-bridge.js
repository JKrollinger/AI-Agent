// brain-bridge.js — ส่งเครื่องมือฝั่งเรา (สร้างภาพ ask_human remember เครื่องมือระบบภายนอก) ให้สมองแบบ CLI เรียกผ่าน MCP — docs/25-brain.md
//   HTTP server ตัวเดียวบน 127.0.0.1 พอร์ตสุ่ม (ไม่ใช่พอร์ตแดชบอร์ด — tunnel จากอินเทอร์เน็ตเข้าไม่ถึง) · แต่ละคำขอได้ URL /mcp/<โทเคนสุ่ม 128 บิต> ที่ใช้ได้เฉพาะระหว่างคำขอนั้น
//   พูด MCP Streamable HTTP แบบตอบ JSON ก้อนเดียว (initialize · tools/list · tools/call · ping) — ไม่มี SSE
//   tools/call → run() ของเครื่องมือเดิม (ผ่านด่านอนุมัติ gateTool เหมือนโหมด API) แล้วรายงาน onTool start/input/result ให้หน้าจอ
import http from "node:http";
import crypto from "node:crypto";

const MAX_BODY = 1024 * 1024;
const sessions = new Map(); // token → { defs, handlers, signal, onTool, summarize, calls, busy }
let serverPromise = null;

function startServer() {
  if (serverPromise) return serverPromise;
  serverPromise = new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => { handle(req, res).catch(() => { try { reply(res, 500, { jsonrpc: "2.0", id: null, error: { code: -32603, message: "internal error" } }); } catch {} }); });
    srv.on("error", (err) => { serverPromise = null; reject(err); });
    srv.listen(0, "127.0.0.1", () => { srv.unref(); resolve(srv); });
  });
  return serverPromise;
}

function reply(res, status, body) {
  if (body === undefined) { res.writeHead(status); return res.end(); }
  const s = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(s), "Cache-Control": "no-store" });
  res.end(s);
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error("too large"), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function handle(req, res) {
  const m = /^\/mcp\/([0-9a-f]{32})$/.exec(String(req.url || "").split("?")[0]);
  const s = m && sessions.get(m[1]);
  if (!s) return reply(res, 404, { error: "not found" });
  if (req.method === "DELETE") return reply(res, 200, {});
  if (req.method !== "POST") return reply(res, 405, { error: "POST only" }); // ไม่มีช่อง SSE ฝั่งเซิร์ฟเวอร์ — client ข้ามไปเอง
  let msg;
  try { msg = JSON.parse(await readBody(req)); } catch (err) { return reply(res, err.status || 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); }
  const batch = Array.isArray(msg) ? msg : [msg];
  const out = [];
  for (const one of batch) { const r = await rpc(s, one); if (r) out.push(r); }
  if (!out.length) return reply(res, 202);
  return reply(res, 200, Array.isArray(msg) ? out : out[0]);
}

async function rpc(s, msg) {
  if (!msg || typeof msg !== "object" || msg.id === undefined || msg.id === null) return null; // notification (เช่น notifications/initialized) → ไม่ตอบ
  const ok = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code, message) => ({ jsonrpc: "2.0", id: msg.id, error: { code, message } });
  switch (msg.method) {
    case "initialize":
      return ok({ protocolVersion: String(msg.params?.protocolVersion || "2025-06-18"), capabilities: { tools: { listChanged: false } }, serverInfo: { name: "grock-tools", title: "AI Workforce Control Center tools", version: "1.0.0" } });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: s.defs.map((d) => ({ name: d.name, description: d.description || "", inputSchema: d.input_schema || { type: "object", properties: {} } })) });
    case "tools/call": {
      const name = String(msg.params?.name || "");
      const run = s.handlers.get(name);
      if (!run) return fail(-32602, `ไม่รู้จักเครื่องมือ "${name}"`);
      const input = msg.params?.arguments && typeof msg.params.arguments === "object" ? msg.params.arguments : {};
      s.calls += 1;
      s.busy += 1;
      s.onTool?.({ name, phase: "start", summary: "", input: null });
      s.onTool?.({ name, phase: "input", summary: s.summarize ? s.summarize(name, input) : "", input });
      let r;
      try {
        r = await run(input, { signal: s.signal, toolUseId: `brain-${s.calls}` });
      } catch (err) {
        r = { content: `เครื่องมือ ${name} ผิดพลาด: ${err?.message || err}`, is_error: true };
      } finally { s.busy -= 1; s.lastActivity = Date.now(); }
      const content = typeof r?.content === "string" ? r.content : JSON.stringify(r?.content ?? "");
      s.onTool?.({ name, phase: "result", summary: r?.summary || content.replace(/\s+/g, " ").slice(0, 120), ok: !r?.is_error, data: r?.data });
      return ok({ content: [{ type: "text", text: content }], isError: Boolean(r?.is_error) });
    }
    default:
      return fail(-32601, `method not found: ${msg.method}`);
  }
}

/**
 * เปิดช่องเครื่องมือสำหรับคำขอหนึ่งครั้ง
 * @param {Array<{name, description, input_schema, run}>} clientTools  แบบเดียวกับ llm.streamText clientTools
 * @returns {Promise<{ url: string, calls: () => number, busy: () => boolean, lastActivity: () => number, close: () => void }>}
 */
export async function openBridge(clientTools, { signal, onTool, summarize } = {}) {
  const srv = await startServer();
  const usable = (clientTools || []).filter((t) => t && t.name && typeof t.run === "function");
  const token = crypto.randomBytes(16).toString("hex");
  const s = { defs: usable.map(({ run, ...def }) => def), handlers: new Map(usable.map((t) => [t.name, t.run])), signal, onTool, summarize, calls: 0, busy: 0, lastActivity: Date.now() };
  sessions.set(token, s);
  return {
    url: `http://127.0.0.1:${srv.address().port}/mcp/${token}`,
    calls: () => s.calls,
    busy: () => s.busy > 0,
    lastActivity: () => s.lastActivity,
    close: () => sessions.delete(token),
  };
}
export const _openSessions = () => sessions.size;
