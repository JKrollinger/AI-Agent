// fake-anthropic.mjs — เซิร์ฟเวอร์จำลอง Messages API ของ Anthropic แบบ streaming (SSE) สำหรับทดสอบ server/llm.js โดยไม่เรียก API จริง
// ใช้ผ่าน ANTHROPIC_BASE_URL=<url> + ANTHROPIC_API_KEY=<อะไรก็ได้> (SDK อ่าน env ตอนสร้าง client)
// script(body, n) → คำตอบของคำขอที่ n: { text?, thinking?, toolUses?: [{ id, name, input }], serverTool?: { name, input, result }, stopReason?, usage?, status?, error?, delayMs? }
//   ลำดับ event เหมือนของจริง: message_start → content_block_start/delta/stop (thinking, text, server_tool_use + *_tool_result, tool_use) → message_delta (stop_reason + usage) → message_stop
import http from "node:http";

export async function createFakeAnthropic({ script }) {
  const requests = []; // { n, url, headers, body }
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    let body = {};
    try { body = JSON.parse(raw || "{}"); } catch {}
    const n = requests.length + 1;
    requests.push({ n, url: req.url, headers: req.headers, body });
    let r;
    try { r = await script(body, n); } catch (err) { r = { status: 500, error: err.message }; }
    if (r.delayMs) await new Promise((ok) => setTimeout(ok, r.delayMs));
    if (r.status && r.status !== 200) {
      res.writeHead(r.status, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: r.status === 429 ? "rate_limit_error" : "api_error", message: r.error || "fake error" } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
    const send = (ev) => res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
    const model = r.model || body.model || "claude-fake-1";
    const usageIn = r.usage?.input_tokens ?? 100;
    send({ type: "message_start", message: { id: `msg_fake_${n}`, type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: usageIn, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...(r.usage?.server_tool_use ? { server_tool_use: r.usage.server_tool_use } : {}) } } });
    let idx = 0;
    const chunks = (s, size) => { const out = []; for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size)); return out.length ? out : [""]; };
    if (r.thinking) {
      send({ type: "content_block_start", index: idx, content_block: { type: "thinking", thinking: "", signature: "" } });
      for (const c of chunks(r.thinking, 24)) send({ type: "content_block_delta", index: idx, delta: { type: "thinking_delta", thinking: c } });
      send({ type: "content_block_delta", index: idx, delta: { type: "signature_delta", signature: "fake-sig" } });
      send({ type: "content_block_stop", index: idx }); idx++;
    }
    if (r.serverTool) { // server_tool_use + ผลลัพธ์ (เช่น web_search) — ฝั่ง API ทำให้เองทั้งคู่
      const st = r.serverTool;
      send({ type: "content_block_start", index: idx, content_block: { type: "server_tool_use", id: st.id || `srvtoolu_${n}`, name: st.name, input: {} } });
      for (const c of chunks(JSON.stringify(st.input || {}), 12)) send({ type: "content_block_delta", index: idx, delta: { type: "input_json_delta", partial_json: c } });
      send({ type: "content_block_stop", index: idx }); idx++;
      const resultType = `${st.name}_tool_result`;
      send({ type: "content_block_start", index: idx, content_block: { type: resultType, tool_use_id: st.id || `srvtoolu_${n}`, content: st.result ?? [] } });
      send({ type: "content_block_stop", index: idx }); idx++;
    }
    if (r.text) {
      send({ type: "content_block_start", index: idx, content_block: { type: "text", text: "" } });
      for (const c of chunks(r.text, 20)) send({ type: "content_block_delta", index: idx, delta: { type: "text_delta", text: c } });
      send({ type: "content_block_stop", index: idx }); idx++;
    }
    for (const u of r.toolUses || []) { // client tool ของเรา: input มาเป็น input_json_delta หลายก้อน
      send({ type: "content_block_start", index: idx, content_block: { type: "tool_use", id: u.id || `toolu_${n}_${idx}`, name: u.name, input: {} } });
      for (const c of chunks(JSON.stringify(u.input || {}), 15)) send({ type: "content_block_delta", index: idx, delta: { type: "input_json_delta", partial_json: c } });
      send({ type: "content_block_stop", index: idx }); idx++;
    }
    send({ type: "message_delta", delta: { stop_reason: r.stopReason || "end_turn", stop_sequence: null }, usage: { output_tokens: r.usage?.output_tokens ?? 50, ...(r.usage?.server_tool_use ? { server_tool_use: r.usage.server_tool_use } : {}) } });
    send({ type: "message_stop" });
    res.end();
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((ok) => server.close(ok)) };
}
