// test-llm.mjs — unit: llm.streamText กับ API จำลอง (fake-anthropic.mjs, SSE): tool-use loop ของ client tools (generate_image)
// → รับ tool_use → รัน handler → ส่ง tool_result กลับ → วนจน end_turn, อยู่ร่วมกับ server tools + pause_turn, เครื่องมือที่ไม่รู้จัก/handler โยน error,
// จำกัดรอบ (TOOL_MAX_ROUNDS), เส้นทาง beta (โมเดลที่มี server-side fallback), ยกเลิกกลางคัน, usage รวมทุกรอบ (รวม image_generation)
import assert from "node:assert/strict";
import { createFakeAnthropic } from "./fake-anthropic.mjs";

process.env.LOG_EVENTS = "0";
process.env.TOOL_MAX_ROUNDS = "3";
let scenario = null; // ฟังก์ชัน (body, n) → คำตอบ (เปลี่ยนต่อเคส)
const fake = await createFakeAnthropic({ script: (body, n) => scenario(body, n) });
process.env.ANTHROPIC_BASE_URL = fake.url;
process.env.ANTHROPIC_API_KEY = "sk-ant-fake-key-for-tests";
const L = await import(new URL("../../server/llm.js", import.meta.url).href);
const { IMAGE_TOOL_DEF } = await import(new URL("../../server/adapters/image.js", import.meta.url).href);
const reqs = fake.requests;
const since = (k) => reqs.slice(k);

const imageTool = (run) => ({ ...IMAGE_TOOL_DEF, run });
const serverTools = [{ type: "web_search_20260209", name: "web_search", max_uses: 2 }];

try {
  // ---------- 1) tool-use loop พื้นฐาน: text + tool_use → tool_result → end_turn ----------
  {
    const k = reqs.length;
    scenario = (body, n) => {
      if (n === k + 1) return { text: "ขอสร้างโปสเตอร์ก่อน ", toolUses: [{ id: "toolu_1", name: "generate_image", input: { prompt: "Poster for Pokemon TCG card sale, bold headline", size: "portrait", filename: "poster-main" } }], stopReason: "tool_use", usage: { input_tokens: 100, output_tokens: 40 } };
      return { text: "เสร็จแล้ว ![โปสเตอร์](files/poster-main.png)", stopReason: "end_turn", usage: { input_tokens: 250, output_tokens: 60 } };
    };
    const events = [];
    let received = null;
    const r = await L.streamText({
      model: "claude-test-1", system: "sys", prompt: "ทำโปสเตอร์", tools: serverTools,
      clientTools: [imageTool(async (input, ctx) => { received = { input, ctx }; return { content: "บันทึกภาพแล้ว: files/poster-main.png (1024×1536)", summary: "บันทึก files/poster-main.png", data: { file: { path: "files/poster-main.png", url: "/api/jobs/j/files/files/poster-main.png" } } }; })],
      onTool: (e) => events.push(e),
    });
    assert.equal(since(k).length, 2, "ต้องเรียก API 2 ครั้ง (ก่อนและหลังส่ง tool_result)");
    const b1 = since(k)[0].body, b2 = since(k)[1].body;
    assert.ok(b1.tools.some((t) => t.name === "web_search") && b1.tools.some((t) => t.name === "generate_image" && t.input_schema && !("run" in t)), "ส่งทั้ง server tool และนิยาม client tool (ไม่มี run) ไปกับคำขอ: " + JSON.stringify(b1.tools.map((t) => t.name)));
    assert.equal(b2.messages.length, 3);
    assert.equal(b2.messages[1].role, "assistant");
    assert.ok(b2.messages[1].content.some((c) => c.type === "tool_use" && c.id === "toolu_1" && c.input.prompt.startsWith("Poster")), "content ของ assistant ถูกส่งกลับทั้งก้อนรวม tool_use พร้อม input ที่ประกอบจาก input_json_delta");
    const tr = b2.messages[2];
    assert.equal(tr.role, "user");
    assert.deepEqual(tr.content, [{ type: "tool_result", tool_use_id: "toolu_1", content: "บันทึกภาพแล้ว: files/poster-main.png (1024×1536)" }]);
    assert.deepEqual(received.input, { prompt: "Poster for Pokemon TCG card sale, bold headline", size: "portrait", filename: "poster-main" });
    assert.equal(received.ctx.toolUseId, "toolu_1");
    assert.equal(r.text, "ขอสร้างโปสเตอร์ก่อน เสร็จแล้ว ![โปสเตอร์](files/poster-main.png)");
    assert.equal(r.toolCalls, 1); assert.equal(r.toolRounds, 1); assert.equal(r.stopReason, "end_turn");
    assert.equal(r.usage.input_tokens, 350); assert.equal(r.usage.output_tokens, 100);
    assert.deepEqual(events.map((e) => `${e.name}:${e.phase}`), ["generate_image:start", "generate_image:input", "generate_image:result", "tool_use:continue"]);
    assert.equal(events[1].summary, "[portrait] Poster for Pokemon TCG card sale, bold headline");
    assert.equal(events[2].ok, true); assert.equal(events[2].summary, "บันทึก files/poster-main.png"); assert.equal(events[2].data.file.path, "files/poster-main.png");
    console.log("✅ tool-use loop: tool_use → handler → tool_result → end_turn, นิยามเครื่องมือ, input ประกอบครบ, usage รวม, onTool ครบ 4 ขั้น");
  }

  // ---------- 2) เครื่องมือที่ไม่รู้จัก + handler โยน error → tool_result is_error (ไม่ล้มทั้งงาน) ----------
  {
    const k = reqs.length;
    scenario = (body, n) => (n === k + 1
      ? { toolUses: [{ id: "tu_a", name: "nonexistent_tool", input: { x: 1 } }, { id: "tu_b", name: "generate_image", input: { prompt: "p" } }], stopReason: "tool_use" }
      : { text: "ok", stopReason: "end_turn" });
    const events = [];
    const r = await L.streamText({ model: "claude-test-1", system: "s", prompt: "p", clientTools: [imageTool(async () => { throw new Error("ดิสก์เต็ม"); })], onTool: (e) => events.push(e) });
    const tr = since(k)[1].body.messages[2].content;
    assert.equal(tr.length, 2);
    assert.equal(tr[0].tool_use_id, "tu_a"); assert.equal(tr[0].is_error, true); assert.match(tr[0].content, /ไม่รู้จักเครื่องมือ "nonexistent_tool"/);
    assert.equal(tr[1].tool_use_id, "tu_b"); assert.equal(tr[1].is_error, true); assert.match(tr[1].content, /ดิสก์เต็ม/);
    assert.equal(r.text, "ok"); assert.equal(r.toolCalls, 2);
    assert.ok(events.filter((e) => e.phase === "result").every((e) => e.ok === false));
    console.log("✅ เครื่องมือไม่รู้จัก / handler โยน error → tool_result is_error แล้วโมเดลทำต่อได้");
  }

  // ---------- 3) จำกัดรอบ TOOL_MAX_ROUNDS=3: โมเดลขอเครื่องมือไม่หยุด → หยุดเองพร้อมข้อความ ----------
  {
    const k = reqs.length;
    scenario = () => ({ text: "x", toolUses: [{ name: "generate_image", input: { prompt: "again" } }], stopReason: "tool_use" });
    let calls = 0;
    const r = await L.streamText({ model: "claude-test-1", system: "s", prompt: "p", clientTools: [imageTool(async () => { calls++; return { content: "ok" }; })] });
    assert.equal(since(k).length, 4, "3 รอบ tool_result + คำขอที่ 4 หยุด");
    assert.equal(calls, 3); assert.equal(r.toolRounds, 3);
    assert.match(r.text, /หยุดเพราะเรียกเครื่องมือเกิน 3 รอบ/);
    console.log("✅ จำกัดรอบ client tools (TOOL_MAX_ROUNDS)");
  }

  // ---------- 4) ร่วมกับ server tools + pause_turn: web_search → pause_turn (ต่อ turn ไม่เพิ่ม user) → tool_use → end_turn ----------
  {
    const k = reqs.length;
    scenario = (body, n) => {
      if (n === k + 1) return { serverTool: { name: "web_search", input: { query: "pokemon tcg ราคา" }, result: [{ type: "web_search_result", url: "https://a.example", title: "A" }] }, stopReason: "pause_turn", usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 1 } } };
      if (n === k + 2) return { text: "ได้ข้อมูลแล้ว ", toolUses: [{ id: "tu_img", name: "generate_image", input: { prompt: "poster" } }], stopReason: "tool_use", usage: { input_tokens: 20, output_tokens: 5 } };
      return { text: "จบ", stopReason: "end_turn", usage: { input_tokens: 30, output_tokens: 5 } };
    };
    const events = [];
    const r = await L.streamText({ model: "claude-test-1", system: "s", prompt: "p", tools: serverTools, clientTools: [imageTool(async () => ({ content: "saved" }))], onTool: (e) => events.push(e) });
    const b2 = since(k)[1].body, b3 = since(k)[2].body;
    assert.equal(b2.messages.length, 2, "pause_turn: ต่อ turn ด้วย assistant content เท่านั้น ไม่เพิ่ม user message");
    assert.equal(b2.messages[1].role, "assistant");
    assert.ok(b2.messages[1].content.some((c) => c.type === "server_tool_use") && b2.messages[1].content.some((c) => c.type === "web_search_tool_result"));
    assert.equal(b3.messages.length, 4, "หลัง tool_use: user, assistant(pause), assistant(tool_use), user(tool_result)");
    assert.equal(b3.messages[3].content[0].tool_use_id, "tu_img");
    assert.deepEqual(events.map((e) => `${e.name}:${e.phase}`), ["web_search:start", "web_search:input", "web_search:result", "pause_turn:continue", "generate_image:start", "generate_image:input", "generate_image:result", "tool_use:continue"]);
    assert.equal(events[1].summary, "pokemon tcg ราคา"); assert.equal(events[2].summary, "พบผลค้นหา 1 รายการ");
    assert.equal(r.text, "ได้ข้อมูลแล้ว จบ"); assert.equal(r.toolCalls, 2); assert.equal(r.usage.input_tokens, 60); assert.equal(r.usage.server_tool_use.web_search_requests, 1);
    console.log("✅ server tool + pause_turn + client tool ในลูปเดียวกัน (ลำดับ messages/event ถูกต้อง)");
  }

  // ---------- 5) เส้นทาง beta (โมเดลที่มี server-side fallback): URL มี beta=true และ loop ทำงานเหมือนกัน ----------
  {
    const k = reqs.length;
    scenario = (body, n) => (n === k + 1 ? { toolUses: [{ id: "tb", name: "generate_image", input: { prompt: "p" } }], stopReason: "tool_use" } : { text: "done", stopReason: "end_turn" });
    const r = await L.streamText({ model: "claude-sonnet-5-5", system: "s", prompt: "p", clientTools: [imageTool(async () => ({ content: "ok" }))] });
    assert.ok(since(k).every((q) => q.url.includes("beta=true")), "ต้องเรียกผ่าน beta endpoint: " + since(k).map((q) => q.url).join(","));
    assert.equal(since(k)[0].body.fallbacks, "default");
    assert.equal(since(k)[1].body.messages[2].content[0].tool_use_id, "tb");
    assert.equal(r.text, "done"); assert.equal(r.toolRounds, 1);
    console.log("✅ เส้นทาง beta (server-side fallback) ใช้ tool loop ได้เหมือนกัน");
  }

  // ---------- 6) ยกเลิกระหว่าง handler ทำงาน → โยน AbortError ออกมา ไม่เรียก API ต่อ ----------
  {
    const k = reqs.length;
    scenario = () => ({ toolUses: [{ name: "generate_image", input: { prompt: "p" } }], stopReason: "tool_use" });
    const ac = new AbortController();
    const p = L.streamText({ model: "claude-test-1", system: "s", prompt: "p", signal: ac.signal, clientTools: [imageTool(async (_i, { signal }) => { ac.abort(); throw Object.assign(new Error("งานถูกยกเลิก"), { name: "AbortError" }); })] });
    await assert.rejects(p, (err) => err.name === "AbortError" || /ยกเลิก/.test(err.message));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(since(k).length, 1, "หลังยกเลิกต้องไม่ส่งคำขอถัดไป");
    console.log("✅ ยกเลิกกลางคันระหว่าง client tool ทำงาน");
  }

  // ---------- 7) mergeUsage รวม image_generation และ estimateCost คิดค่าภาพ ----------
  {
    const A = await import(new URL("../../server/agents.js", import.meta.url).href);
    const u = L.mergeUsage({ input_tokens: 1, image_generation: { requests: 1, imageUsd: 0.03 } }, { input_tokens: 2, image_generation: { requests: 2, imageUsd: 0.1 } });
    assert.deepEqual(u, { input_tokens: 3, image_generation: { requests: 3, imageUsd: 0.13 } });
    const base = A.estimateCost("claude-sonnet-5-5", { input_tokens: 1000, output_tokens: 100 });
    assert.ok(Math.abs(A.estimateCost("claude-sonnet-5-5", { input_tokens: 1000, output_tokens: 100, image_generation: { requests: 2, imageUsd: 0.0945 } }) - (base + 0.0945)) < 1e-9);
    console.log("✅ mergeUsage/estimateCost รวมค่าสร้างภาพ (imageUsd)");
  }
  console.log("\ntest-llm ผ่านทั้งหมด");
} finally {
  await fake.close();
}
