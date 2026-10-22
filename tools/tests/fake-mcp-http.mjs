// fake-mcp-http.mjs — MCP server จำลองแบบ Streamable HTTP สำหรับทดสอบ transport http ของ server/mcp.js
//   createFakeMcpHttp({ sse, requireAuth }) → { url, requests, close, sessions }
//   - initialize → ตั้ง Mcp-Session-Id; คำขอถัดไปต้องส่งหัวนี้ (ไม่งั้น 404) · notification → 202
//   - sse=true: ตอบเป็น text/event-stream โดยส่ง ping (request จาก server) ก่อน แล้วค่อยส่ง response จริง
//   - requireAuth="Bearer xyz": หัว Authorization ต้องตรง ไม่งั้น 401
import http from "node:http";

export async function createFakeMcpHttp({ sse = false, requireAuth = "", name = "fake-http" } = {}) {
  const requests = [];
  const sessions = new Set();
  let seq = 5000;
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    let body = {};
    try { body = JSON.parse(raw || "{}"); } catch {}
    requests.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (requireAuth && req.headers.authorization !== requireAuth) { res.writeHead(401, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: "unauthorized" })); }
    if (req.method === "DELETE") { sessions.delete(req.headers["mcp-session-id"]); res.writeHead(204); return res.end(); }
    if (req.method !== "POST") { res.writeHead(405); return res.end(); }
    const sid = req.headers["mcp-session-id"];
    const isInit = body.method === "initialize";
    if (!isInit && (!sid || !sessions.has(sid))) { res.writeHead(404, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: "no session" })); }
    if (body.id === undefined) { res.writeHead(202); return res.end(); } // notification / response ของ ping
    let reply;
    const { id, method, params = {} } = body;
    if (isInit) {
      const newSid = `sess-${Math.random().toString(36).slice(2, 10)}`;
      sessions.add(newSid);
      res.setHeader("mcp-session-id", newSid);
      reply = { jsonrpc: "2.0", id, result: { protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name, version: "1.0.0" } } };
    } else if (method === "tools/list") {
      reply = { jsonrpc: "2.0", id, result: { tools: [
        { name: "echo", description: "ส่งข้อความกลับ", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
        { name: "fail", description: "isError", inputSchema: { type: "object", properties: {} } },
        { name: "slow", description: "รอ", inputSchema: { type: "object", properties: { ms: { type: "number" } } } },
      ] } };
    } else if (method === "tools/call") {
      const { name: tool, arguments: a = {} } = params;
      if (tool === "echo") reply = { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `http echo: ${a.text}` }] } };
      else if (tool === "fail") reply = { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "failed" }], isError: true } };
      else if (tool === "slow") { await new Promise((r) => setTimeout(r, Number(a.ms) || 500)); reply = { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "done" }] } }; }
      else reply = { jsonrpc: "2.0", id, error: { code: -32602, message: `unknown tool ${tool}` } };
    } else if (method === "ping") reply = { jsonrpc: "2.0", id, result: {} };
    else reply = { jsonrpc: "2.0", id, error: { code: -32601, message: `unknown method ${method}` } };
    if (sse && !isInit) {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: ++seq, method: "ping" })}\n\n`); // request จาก server ระหว่าง stream
      res.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
      return res.end();
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  return { url, requests, sessions, close: () => new Promise((r) => server.close(() => r())) };
}
