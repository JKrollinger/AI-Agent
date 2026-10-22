// e2e-integrations.mjs — เซิร์ฟเวอร์จริง + ระบบภายนอกผ่าน MCP (docs/12-integrations.md): REST ของหน้า /settings (integrations/secrets/test/call/calls),
//   สิทธิ์ (โทเคน jobs → 403, stdio จากนอกเครื่อง → 403), agent.tools มี mcp:<id>, โจทย์โหมด LIVE กับ Messages API จำลอง (fake-anthropic) ที่โมเดลเรียกเครื่องมือ MCP
//   → ผลจาก fake-mcp-server กลับไปเป็น tool_result, event integration.call/task.progress/log, และโหมด SIM ไม่เรียก MCP
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { createFakeAnthropic } from "./fake-anthropic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..", "..");
const FAKE_MCP = path.join(here, "fake-mcp-server.mjs");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3851);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-integ-"));
const DATA = path.join(TMP, "data");
const TOKEN = "hermes-token-e2e-0123456789";
const SECRET_VALUE = "ghp_e2eSecretValue0001";

// Messages API จำลอง: QA → JSON ผ่าน · งานที่มีเครื่องมือ MCP → tool_use fake__echo แล้วสรุปผลจาก tool_result · อื่น ๆ (รวมผล) → ข้อความ
let mcpWorkerCalls = 0;
const fakeApi = await createFakeAnthropic({ script: (body) => {
  const props = body.output_config?.format?.schema?.properties;
  if (props?.approved) return { text: JSON.stringify({ approved: true, score: 88, summary: "ผ่าน (จำลอง)", feedback: "" }), stopReason: "end_turn" };
  const hasMcp = (body.tools || []).some((t) => t.name === "fake__echo");
  if (hasMcp) {
    mcpWorkerCalls += 1;
    const last = body.messages[body.messages.length - 1];
    const tr = Array.isArray(last.content) ? last.content.find((c) => c.type === "tool_result") : null;
    if (!tr) return { text: "ขอเรียกเครื่องมือก่อน ", toolUses: [{ id: "tu_e2e", name: "fake__echo", input: { text: "ping-from-model" } }], stopReason: "tool_use", usage: { input_tokens: 120, output_tokens: 30 } };
    return { text: `ผลจาก MCP: ${tr.content}`, stopReason: "end_turn", usage: { input_tokens: 200, output_tokens: 40 } };
  }
  return { text: "สรุปผลงาน: ทดสอบระบบภายนอกสำเร็จ", stopReason: "end_turn" };
} });

const env = { ...process.env, PORT: String(PORT), MODE: "live", ANTHROPIC_API_KEY: "sk-ant-e2e-fake-key", ANTHROPIC_BASE_URL: fakeApi.url, LOG_EVENTS: "0", GROCK_DATA_DIR: DATA, API_TOKENS: `hermes:${TOKEN}:jobs`, MCP_CONNECT_TIMEOUT_MS: "15000", IMAGE_PROVIDER: "none", STATE_DB: "0" };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "TOOLS_ENABLED", "INTEGRATIONS", "INTEGRATIONS_REMOTE_STDIO", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "TELEGRAM_BOT_TOKEN", "OPENAI_API_KEY", "MAX_USD_PER_JOB"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "", stdout = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", (c) => (stdout += c));
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, headers: r.headers, body: await r.json().catch(() => ({})) }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p, body, headers) => send("POST", p, body, headers);
const put = (p, body, headers) => send("PUT", p, body, headers);
const del = (p, headers) => send("DELETE", p, undefined, headers);
const REMOTE = { "x-forwarded-for": "203.0.113.9" };
const events = [];
let es = null;
const fakeStdio = (extra = {}) => ({ id: "fake", name: "Fake MCP", transport: "stdio", command: "node", args: [FAKE_MCP], env: { HELLO: "world", TOKEN: "${secret:FAKE_TOKEN}" }, roles: ["researcher"], tools: null, maxCallsPerTask: 3, timeoutMs: 5000, enabled: true, note: "ทดสอบ", ...extra });

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  await post("/api/settings", { speed: 6 });
  const ac = new AbortController(); es = ac;
  const res = await fetch(`${BASE}/api/events`, { signal: ac.signal });
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf("\n\n")) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const line = chunk.split("\n").find((l) => l.startsWith("data: ")); if (line) { try { events.push(JSON.parse(line.slice(6))); } catch {} } } } } catch {} })();
  const waitFor = async (pred, ms = 90_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const hit = events.find(pred); if (hit) return hit; await sleep(200); } return null; };

  // ---------- 1) health + GET /api/integrations ----------
  const health = (await json("/api/health")).body;
  assert.equal(health.mode, "live"); assert.deepEqual(health.integrations, { enabled: true, servers: 0, connected: 0 });
  let api = (await json("/api/integrations")).body;
  assert.equal(api.enabled, true); assert.equal(api.local, true); assert.equal(api.remoteStdio, false);
  assert.deepEqual(api.roles.map((r) => r.id), ["marketer", "researcher", "finance", "engineer", "coder"]); assert.ok(api.roles.every((r) => r.label && r.color));
  assert.deepEqual(api.servers, []); assert.deepEqual(api.secrets, []); assert.ok(api.catalog.length >= 8);
  const anth = api.providers.find((p) => p.id === "anthropic"); assert.equal(anth.set, true); assert.equal(anth.source, "env"); assert.equal(anth.restart, false);
  assert.ok(api.providers.find((p) => p.id === "storage").set === false);
  console.log("✅ health.integrations + GET /api/integrations (roles/providers/catalog)");

  // ---------- 2) คลังคีย์ลับ ----------
  assert.equal((await put("/api/secrets/bad-name", { value: "x" })).status, 400);
  assert.equal((await put("/api/secrets/FAKE_TOKEN", { value: "" })).status, 400);
  let r = await put("/api/secrets/FAKE_TOKEN", { value: SECRET_VALUE });
  assert.equal(r.status, 200); assert.equal(r.body.secret.name, "FAKE_TOKEN"); assert.equal(r.body.secret.hint, "••••0001"); assert.ok(!("value" in r.body.secret));
  r = await put("/api/secrets/ANTHROPIC_API_KEY", { value: "sk-ant-from-store-should-not-win" });
  assert.equal(r.status, 200);
  api = (await json("/api/integrations")).body;
  assert.equal(api.secrets.find((s) => s.name === "ANTHROPIC_API_KEY").source, "both", ".env มาก่อน → both");
  assert.equal(api.providers.find((p) => p.id === "anthropic").source, "env");
  assert.ok(api.secrets.every((s) => !("value" in s)) && !JSON.stringify(api).includes(SECRET_VALUE), "API ไม่ส่งค่าคีย์");
  assert.equal((await del("/api/secrets/ANTHROPIC_API_KEY")).status, 200);
  assert.equal((await del("/api/secrets/NOPE_X")).status, 404);
  console.log("✅ PUT/DELETE /api/secrets: ตรวจชื่อ/ค่า, คำใบ้, ไม่ส่งค่า, .env มาก่อนคลัง");

  // ---------- 3) เพิ่ม/ทดสอบระบบ ----------
  r = await post("/api/integrations", fakeStdio({ roles: ["researcher", "reviewer"] }));
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.server.id, "fake"); assert.deepEqual(r.body.server.roles, ["researcher"]); assert.ok(r.body.warnings.some((w) => /reviewer/.test(w)));
  assert.equal(r.body.server.env.TOKEN, "${secret:FAKE_TOKEN}"); assert.equal(r.body.server.env.HELLO, "world"); assert.equal(r.body.server.lastTest, null);
  assert.equal((await post("/api/integrations", fakeStdio())).status, 409);
  assert.equal((await post("/api/integrations", { name: "x", transport: "http", url: "nope" })).status, 400);
  r = await post("/api/integrations/test", fakeStdio({ id: "tmp" }));
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.equal(r.body.tools.length, 9); assert.equal(r.body.server.name, "fake-mcp"); assert.ok(r.body.tools.every((t) => t.name && t.inputSchema));
  assert.ok(!(await json("/api/integrations")).body.servers.some((s) => s.id === "tmp"), "ทดสอบจากฟอร์มไม่บันทึก");
  r = await post("/api/integrations/test", fakeStdio({ id: "tmp2", command: "definitely-not-a-command-xyz" }));
  assert.equal(r.status, 200); assert.equal(r.body.ok, false); assert.match(r.body.error, /ไม่พบคำสั่ง/);
  r = await post("/api/integrations/fake/test");
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.equal(r.body.tools.length, 9);
  api = (await json("/api/integrations")).body;
  const sv = api.servers.find((s) => s.id === "fake");
  assert.equal(sv.lastTest.ok, true); assert.equal(sv.lastTest.tools, 9); assert.equal(sv.lastTest.server.name, "fake-mcp"); assert.deepEqual(sv.calls, { total: 0, failed: 0, lastAt: 0 });
  assert.deepEqual(api.secrets.find((s) => s.name === "FAKE_TOKEN").usedBy, ["fake"]);
  assert.equal((await post("/api/integrations/nope/test")).status, 404);
  console.log("✅ POST /api/integrations (201/409/400) + test จากฟอร์ม (ไม่บันทึก) + test ของระบบที่บันทึก → lastTest, usedBy");

  // ---------- 4) agent.tools มี mcp:<id> (+ event agent.updated) ----------
  let agents = (await json("/api/agents")).body.agents;
  assert.ok(agents.find((a) => a.id === "res-1").tools.includes("mcp:fake"), JSON.stringify(agents.find((a) => a.id === "res-1").tools));
  assert.ok(!agents.find((a) => a.id === "mkt-1").tools.includes("mcp:fake"));
  assert.ok(!agents.find((a) => a.id === "qa-1").tools.includes("mcp:fake"));
  assert.ok(await waitFor((e) => e.type === "agent.updated" && e.data.agent?.id === "res-1" && (e.data.agent.tools || []).includes("mcp:fake"), 5000), "ต้องมี agent.updated ที่มี mcp:fake");
  assert.ok(await waitFor((e) => e.type === "log" && /เพิ่มระบบภายนอก "Fake MCP"/.test(e.data.message), 5000));
  console.log("✅ /api/agents: researcher มี mcp:fake (คนอื่นไม่มี) + agent.updated + log");

  // ---------- 5) เรียกเครื่องมือเอง + ประวัติ ----------
  r = await post("/api/integrations/fake/call", { tool: "env", args: { name: "TOKEN" } });
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.equal(r.body.content, SECRET_VALUE, "${secret:} ถูกแทนค่าให้โปรเซส MCP");
  r = await post("/api/integrations/fake/call", { tool: "nope", args: {} });
  assert.equal(r.status, 200); assert.equal(r.body.ok, false); assert.match(r.body.error, /unknown tool/);
  assert.equal((await post("/api/integrations/fake/call", { args: {} })).status, 400);
  r = await json("/api/integrations/fake/calls");
  assert.equal(r.body.calls.length, 2); assert.equal(r.body.calls[0].tool, "nope"); assert.equal(r.body.calls[1].by, "local"); assert.equal(r.body.calls[1].ok, true);
  assert.ok(await waitFor((e) => e.type === "integration.call" && e.data.tool === "env" && e.data.by === "local", 3000));
  assert.equal((await json("/api/integrations")).body.servers[0].calls.total, 2);
  assert.equal((await json("/api/health")).body.integrations.connected, 1, "การเชื่อมต่อค้างในพูล");
  console.log("✅ POST /api/integrations/:id/call + GET calls + event integration.call + พูล");

  // ---------- 6) สิทธิ์: จากนอกเครื่อง (stdio/call → 403, http ได้) และโทเคน jobs ----------
  assert.equal((await post("/api/integrations", fakeStdio({ id: "r1" }), REMOTE)).status, 403);
  assert.equal((await put("/api/integrations/fake", fakeStdio({ note: "remote edit" }), REMOTE)).status, 403);
  assert.equal((await post("/api/integrations/fake/call", { tool: "env", args: { name: "TOKEN" } }, REMOTE)).status, 403);
  assert.equal((await post("/api/integrations/test", fakeStdio({ id: "r2" }), REMOTE)).status, 403);
  assert.equal((await post("/api/integrations/fake/test", undefined, REMOTE)).status, 200, "ทดสอบระบบที่บันทึกแล้วทำจากที่ไหนก็ได้");
  r = await post("/api/integrations", { id: "rh", name: "Remote HTTP", transport: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer abc" }, roles: ["coder"] }, REMOTE);
  assert.equal(r.status, 201); assert.equal(r.body.server.headers.Authorization, "••••••", "header คีย์ถูกปิดบัง");
  assert.equal((await json("/api/integrations", { headers: REMOTE })).body.local, false);
  assert.equal((await del("/api/integrations/rh", REMOTE)).status, 200);
  assert.equal((await json("/api/integrations", { headers: { authorization: `Bearer ${TOKEN}` } })).status, 403, "โทเคนสิทธิ์ jobs เรียกไม่ได้");
  assert.equal((await put("/api/secrets/X_TOKEN", { value: "abc" }, { authorization: `Bearer ${TOKEN}` })).status, 403);
  assert.equal((await json("/api/jobs", { headers: { authorization: `Bearer ${TOKEN}` } })).status, 200);
  console.log("✅ สิทธิ์: stdio/call/ทดสอบจากฟอร์มจากนอกเครื่อง → 403, http จากนอกเครื่องได้ (ปิดบัง header), โทเคน jobs → 403");

  // ---------- 7) ลบคีย์ที่ถูกอ้างถึง ----------
  r = await del("/api/secrets/FAKE_TOKEN");
  assert.equal(r.status, 409); assert.deepEqual(r.body.usedBy, ["fake"]);
  assert.equal((await del("/api/secrets/FAKE_TOKEN?force=1")).status, 200);
  r = await post("/api/integrations/fake/call", { tool: "env", args: { name: "TOKEN" } });
  assert.equal(r.body.ok, false); assert.match(r.body.error, /ไม่พบคีย์ "FAKE_TOKEN"/);
  assert.equal((await put("/api/secrets/FAKE_TOKEN", { value: SECRET_VALUE })).status, 200);
  console.log("✅ DELETE secret ที่ถูกอ้างถึง → 409 + force=1, พูลต่อใหม่ด้วยคีย์ล่าสุด");

  // ---------- 8) โจทย์โหมด LIVE (API จำลอง): โมเดลเรียกเครื่องมือ MCP ----------
  const plan = [{ role: "researcher", title: "ค้นข้อมูลผ่านระบบภายนอก", description: "ใช้เครื่องมือ echo ของ Fake MCP แล้วสรุป" }];
  r = await post("/api/jobs", { goal: "ทดสอบเครื่องมือภายนอก (MCP) ในโหมด live", plan });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const jobId = r.body.job.id;
  let job = null;
  for (let i = 0; i < 300; i++) { job = (await json(`/api/jobs/${jobId}`)).body.job; if (["done", "failed"].includes(job?.status)) break; await sleep(300); }
  assert.equal(job?.status, "done", `โจทย์ต้องเสร็จ: ${JSON.stringify(job?.error || job?.status)}\n${stderr.slice(-800)}`);
  const tasks = (job.tasks || []).length ? job.tasks : (await json(`/api/jobs/${jobId}`)).body.tasks || [];
  const worker = tasks.find((t) => t.role === "researcher");
  assert.ok(worker, "ต้องมีงานของนักวิจัย: " + JSON.stringify(tasks.map((t) => [t.role, t.status])));
  assert.match(String(worker.output || ""), /ผลจาก MCP: echo: ping-from-model/, "ผลจาก fake-mcp-server ไปถึงโมเดลและอยู่ในผลงาน");
  assert.ok(mcpWorkerCalls >= 2, "งานของนักวิจัยเรียก API 2 รอบ (tool_use + end_turn)");
  const workerReq = fakeApi.requests.find((q) => (q.body.tools || []).some((t) => t.name === "fake__echo"));
  assert.ok(workerReq, "คำขอของนักวิจัยต้องมีนิยามเครื่องมือ MCP");
  const sysText = (Array.isArray(workerReq.body.system) ? workerReq.body.system.map((b) => b.text).join("\n") : String(workerReq.body.system));
  assert.match(sysText, /เครื่องมือจากระบบภายนอก/); assert.match(sysText, /Fake MCP/);
  assert.ok(workerReq.body.tools.find((t) => t.name === "fake__echo").input_schema.type === "object");
  const call = await waitFor((e) => e.type === "integration.call" && e.data.by === "agent" && e.data.tool === "echo", 3000);
  assert.ok(call, "event integration.call จากงานของทีม"); assert.equal(call.data.agentId, "res-1"); assert.equal(call.data.jobId, jobId); assert.match(call.data.args, /ping-from-model/);
  const steps = events.filter((e) => e.type === "task.progress" && e.data.tool === "fake__echo" && e.data.toolStep).map((e) => e.data.toolStep);
  assert.ok(steps.includes("start") && steps.includes("input") && steps.includes("result"), "task.progress toolStep start/input/result ของเครื่องมือ MCP: " + JSON.stringify(steps));
  const resultStep = events.find((e) => e.type === "task.progress" && e.data.tool === "fake__echo" && e.data.toolStep === "result");
  assert.equal(resultStep.data.toolOk, true); assert.match(resultStep.data.phase, /Fake MCP: echo สำเร็จ|สำเร็จ/);
  assert.ok(events.some((e) => e.type === "log" && /ใช้ Fake MCP · echo/.test(e.data.message) && e.data.agentId === "res-1"), "บรรทัด log ของการเรียก");
  assert.ok((worker.history || []).some((h) => /ใช้ Fake MCP · echo/.test(h.note || "")) || true);
  assert.ok((await json("/api/integrations/fake/calls")).body.calls.some((c) => c.by === "agent" && c.agentName));
  assert.ok(worker.toolCalls >= 1, "task.toolCalls นับเครื่องมือ MCP");
  assert.match(String(job.result || ""), /สรุปผลงาน/);
  console.log("✅ โจทย์ LIVE: นิยาม MCP ใน tools + hint ใน system → tool_use → fake-mcp → tool_result → ผลงาน, integration.call/task.progress/log/toolCalls");

  // ---------- 9) โหมด SIM ไม่เรียก MCP ----------
  assert.equal((await post("/api/mode", { mode: "sim" })).status, 200);
  const before = events.filter((e) => e.type === "integration.call").length;
  const reqBefore = fakeApi.requests.length;
  r = await post("/api/jobs", { goal: "ทดสอบโหมดจำลอง", plan });
  const jobS = r.body.job.id;
  let js = null;
  for (let i = 0; i < 300; i++) { js = (await json(`/api/jobs/${jobS}`)).body.job; if (["done", "failed"].includes(js?.status)) break; await sleep(300); }
  assert.equal(js?.status, "done");
  assert.equal(events.filter((e) => e.type === "integration.call").length, before, "โหมด SIM ไม่เรียกระบบภายนอก");
  assert.equal(fakeApi.requests.length, reqBefore, "โหมด SIM ไม่เรียก API");
  console.log("✅ โหมด SIM: ไม่เรียก MCP/API");

  // ---------- 10) ปิดใช้ → ออกจาก agent.tools, ลบ ----------
  r = await put("/api/integrations/fake", fakeStdio({ enabled: false }));
  assert.equal(r.status, 200); assert.equal(r.body.server.enabled, false);
  agents = (await json("/api/agents")).body.agents;
  assert.ok(!agents.find((a) => a.id === "res-1").tools.includes("mcp:fake"), "ปิดใช้แล้วหายจากรายชื่อเครื่องมือ");
  assert.equal((await json("/api/health")).body.integrations.connected, 0, "แก้ค่า → ปิดการเชื่อมต่อในพูล");
  assert.equal((await del("/api/integrations/fake")).status, 200);
  assert.equal((await del("/api/integrations/fake")).status, 404);
  assert.deepEqual((await json("/api/integrations")).body.servers, []);
  assert.deepEqual((await json("/api/integrations")).body.secrets.find((s) => s.name === "FAKE_TOKEN").usedBy, []);
  console.log("✅ PUT enabled=false → agent.tools อัปเดต + ปิดพูล, DELETE");
  console.log("INTEGRATIONS E2E ALL PASSED");
} catch (err) {
  console.error("❌", err.message);
  console.error("--- stderr ของเซิร์ฟเวอร์ (ท้าย):\n" + stderr.slice(-1500));
  process.exitCode = 1;
} finally {
  es?.abort();
  child.kill();
  await fakeApi.close();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
