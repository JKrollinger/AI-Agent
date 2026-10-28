// e2e-approvals.mjs — เซิร์ฟเวอร์จริงโหมด LIVE กับ Messages API จำลอง (fake-anthropic) + MCP จำลอง (fake-mcp-server stdio)
//   กฎ mcp:fake = ask → งานหยุดรอ (task.waiting) → เรื่องโผล่ใน /api/inbox + webhook "inbox.waiting" (Telegram ผ่าน Hermes)
//   ปฏิเสธ = เครื่องมือไม่ถูกเรียกจริง · อนุญาตเสมอ = ตั้งกฎ allow ของเครื่องมือนั้น งานถัดไปไม่ถาม
//   ask_human: AI ถามพร้อมตัวเลือก → ตอบ → คำตอบกลับไปที่โมเดล · ยกเลิกงานระหว่างรอ = เรื่องหายจากกล่อง
//   โทเคน jobs ดู/ตอบกล่องไม่ได้ (403) · ตอบเรื่องที่ไม่มี 404 · decision ผิด 400
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { createFakeAnthropic } from "./fake-anthropic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..", "..");
const FAKE_MCP = path.join(here, "fake-mcp-server.mjs");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3891);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-approvals-"));
const DATA = path.join(TMP, "data");
const TOKEN = "bot-token-e2e-approvals-0123456789";

// webhook ปลายทาง (แทน Hermes)
const hooks = [];
const hookSrv = http.createServer(async (req, res) => { let raw = ""; for await (const c of req) raw += c; try { hooks.push(JSON.parse(raw)); } catch {} res.writeHead(200); res.end("ok"); });
await new Promise((ok) => hookSrv.listen(0, "127.0.0.1", ok));
const HOOK = `http://127.0.0.1:${hookSrv.address().port}/webhooks/grock`;

// Messages API จำลอง: QA ผ่าน · โจทย์ "ถามฉัน" → ask_human · งานที่มีเครื่องมือ MCP → fake__echo · ได้ tool_result → สรุปผลจาก tool_result
const promptText = (body) => { const c = body.messages?.[0]?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b.text || "").join(" ") : ""; };
const fakeApi = await createFakeAnthropic({ script: (body) => {
  if (body.output_config?.format?.schema?.properties?.approved) return { text: JSON.stringify({ approved: true, score: 90, summary: "ผ่าน", feedback: "" }), stopReason: "end_turn" };
  const last = body.messages[body.messages.length - 1];
  const tr = Array.isArray(last.content) ? last.content.find((c) => c.type === "tool_result") : null;
  if (tr) return { text: `สรุปจากเครื่องมือ: ${typeof tr.content === "string" ? tr.content : JSON.stringify(tr.content)}`, stopReason: "end_turn" };
  const names = (body.tools || []).map((t) => t.name);
  if (/ถามฉัน/.test(promptText(body)) && names.includes("ask_human")) return { text: "ขอถามก่อน ", toolUses: [{ id: "tu_ask", name: "ask_human", input: { question: "งบโฆษณาเดือนนี้เท่าไร", choices: ["5,000 บาท", "10,000 บาท"] } }], stopReason: "tool_use" };
  if (names.includes("fake__echo")) return { text: "เรียกเครื่องมือ ", toolUses: [{ id: "tu_echo", name: "fake__echo", input: { text: "ping-approval" } }], stopReason: "tool_use" };
  return { text: "สรุปผลงาน", stopReason: "end_turn" };
} });

const env = { ...process.env, PORT: String(PORT), MODE: "live", ANTHROPIC_API_KEY: "sk-ant-e2e-fake", ANTHROPIC_BASE_URL: fakeApi.url, LOG_EVENTS: "0", GROCK_DATA_DIR: DATA, STATE_DB: "0", IMAGE_PROVIDER: "none",
  API_TOKENS: `bot:${TOKEN}:jobs`, MCP_CONNECT_TIMEOUT_MS: "15000", JOB_WEBHOOK_URL: HOOK, WEBHOOK_SECRET: "e2e-secret", INBOX_NOTIFY_DELAY_MS: "500" };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "TOOLS_ENABLED", "INTEGRATIONS", "STORAGE_PROVIDER", "WEBHOOK_ALLOWED_HOSTS", "MAX_USD_PER_JOB", "ASK_HUMAN", "INBOX_NOTIFY", "DASHBOARD_URL"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const post = (p, body, h) => send("POST", p, body ?? {}, h);
const put = (p, body, h) => send("PUT", p, body, h);
const asBot = { authorization: `Bearer ${TOKEN}` };
const waitInbox = async (pred = (r) => r.length > 0, ms = 60_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const r = (await json("/api/inbox")).body.requests || []; if (pred(r)) return r; await sleep(150); } return null; };
const waitJob = async (id, ms = 90_000) => { const t0 = Date.now(); let d = null; while (Date.now() - t0 < ms) { d = (await json(`/api/jobs/${id}`)).body; if (["done", "failed"].includes(d.job?.status)) return d; await sleep(200); } return d; };
const job = async (goal) => (await post("/api/jobs", { goal, plan: [{ role: "researcher", title: goal, description: goal }] })).body.job.id;

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  let r = await post("/api/integrations", { id: "fake", name: "Fake MCP", transport: "stdio", command: "node", args: [FAKE_MCP], roles: ["researcher"], maxCallsPerTask: 5, timeoutMs: 8000, enabled: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));

  // ---------- สิทธิ์ + กฎ ----------
  assert.equal((await json("/api/inbox", { headers: asBot })).status, 403, "โทเคน jobs ดูกล่องไม่ได้");
  assert.equal((await json("/api/approval-rules", { headers: asBot })).status, 403);
  assert.equal((await put("/api/approval-rules", { key: "bad key!", effect: "ask" })).status, 400);
  assert.equal((await put("/api/approval-rules", { key: "mcp:fake", effect: "maybe" })).status, 400);
  r = await put("/api/approval-rules", { key: "mcp:fake", effect: "ask" });
  assert.deepEqual(r.body.rules, { "mcp:fake": "ask" });
  const cat = (await json("/api/approval-rules")).body.tools;
  assert.ok(cat.some((t) => t.key === "mcp:fake") && cat.some((t) => t.key === "generate_image"));
  assert.ok(JSON.parse(fs.readFileSync(path.join(DATA, "approval-rules.json"), "utf8")).rules["mcp:fake"] === "ask", "กฎบันทึกลงไฟล์");
  console.log("✅ กฎอนุมัติ: ตั้ง/บันทึก/ตรวจค่า, รายการเครื่องมือ, โทเคน jobs → 403");

  // ---------- 1) ask → ปฏิเสธ: เครื่องมือไม่ถูกเรียกจริง ----------
  const j1 = await job("ใช้ echo ของ Fake MCP รอบที่หนึ่ง");
  let reqs = await waitInbox();
  assert.ok(reqs, "ต้องมีเรื่องรออนุญาต: " + stderr.slice(-400));
  assert.equal(reqs.length, 1); const q1 = reqs[0];
  assert.equal(q1.kind, "approval"); assert.equal(q1.tool, "fake__echo"); assert.match(q1.toolLabel, /Fake MCP/); assert.match(q1.summary, /ping-approval/); assert.equal(q1.jobId, j1);
  let d = (await json(`/api/jobs/${j1}`)).body;
  assert.equal(d.tasks[0].status, "running"); assert.equal(d.tasks[0].waiting.kind, "approval");
  assert.equal((await post(`/api/inbox/${q1.id}/answer`, { decision: "yes" })).status, 400);
  assert.equal((await post(`/api/inbox/${q1.id}/answer`, { decision: "once" }, asBot)).status, 403, "โทเคน jobs ตอบแทนไม่ได้");
  for (let i = 0; i < 40 && !hooks.length; i++) await sleep(100);
  assert.equal(hooks[0]?.event, "inbox.waiting"); assert.equal(hooks[0].count, 1); assert.match(hooks[0].summary, /ขออนุญาตใช้ Fake MCP/);
  r = await post(`/api/inbox/${q1.id}/answer`, { decision: "deny" });
  assert.equal(r.status, 200); assert.equal(r.body.request.decision, "deny");
  d = await waitJob(j1);
  assert.equal(d.job.status, "done");
  assert.match(d.tasks[0].output, /ไม่อนุญาต/); assert.ok(!/echo: ping/.test(d.tasks[0].output), "ปฏิเสธแล้วต้องไม่ได้ผลจาก MCP");
  assert.equal(d.tasks[0].waiting, null);
  assert.equal(((await json("/api/integrations/fake/calls")).body.calls || []).length, 0, "ไม่มีการเรียก MCP จริง");
  assert.equal((await post(`/api/inbox/${q1.id}/answer`, { decision: "once" })).status, 404, "ตอบซ้ำ → 404");
  console.log("✅ กฎ ask: งานหยุดรอ (waiting), เรื่องเข้ากล่อง + webhook inbox.waiting, ปฏิเสธ → เครื่องมือไม่ถูกเรียก งานจบได้");

  // ---------- 2) อนุญาตเสมอ → ตั้งกฎ allow ของเครื่องมือ งานถัดไปไม่ถาม ----------
  const j2 = await job("ใช้ echo ของ Fake MCP รอบที่สอง");
  reqs = await waitInbox();
  r = await post(`/api/inbox/${reqs[0].id}/answer`, { decision: "always" });
  assert.equal(r.status, 200);
  d = await waitJob(j2);
  assert.match(d.tasks[0].output, /echo: ping-approval/);
  assert.deepEqual((await json("/api/approval-rules")).body.rules, { "fake__echo": "allow", "mcp:fake": "ask" });
  const j3 = await job("ใช้ echo ของ Fake MCP รอบที่สาม");
  d = await waitJob(j3);
  assert.equal(d.job.status, "done"); assert.match(d.tasks[0].output, /echo: ping-approval/);
  assert.ok(!d.tasks[0].history.some((h) => h.type === "waiting"), "มีกฎ allow แล้วต้องไม่ถาม");
  console.log("✅ อนุญาตเสมอ → กฎ allow ของ fake__echo (ทับ mcp:fake) งานถัดไปเรียกได้ทันที");

  // ---------- 3) ask_human: AI ถาม → ตอบด้วยตัวเลือก ----------
  const j4 = await job("ถามฉันก่อนว่างบเท่าไร แล้ววางแผนโฆษณา");
  reqs = await waitInbox();
  const q4 = reqs[0];
  assert.equal(q4.kind, "question"); assert.match(q4.question, /งบโฆษณา/); assert.deepEqual(q4.choices, ["5,000 บาท", "10,000 บาท"]);
  assert.equal((await json(`/api/jobs/${j4}`)).body.tasks[0].waiting.kind, "question");
  assert.equal((await post(`/api/inbox/${q4.id}/answer`, {})).status, 400, "ไม่มีคำตอบ → 400");
  r = await post(`/api/inbox/${q4.id}/answer`, { choice: 1 });
  assert.equal(r.status, 200); assert.equal(r.body.request.answer, "10,000 บาท");
  d = await waitJob(j4);
  assert.match(d.tasks[0].output, /คำตอบจากผู้ใช้.*10,000 บาท/);
  console.log("✅ ask_human: คำถาม + ตัวเลือกเข้ากล่อง, ตอบแล้วคำตอบกลับไปที่โมเดล");

  // ---------- 4) ยกเลิกงานระหว่างรอ → เรื่องหายจากกล่อง ----------
  const j5 = await job("ถามฉันก่อนเรื่องงบรอบสอง");
  reqs = await waitInbox();
  const taskId = reqs[0].taskId;
  assert.equal((await post(`/api/tasks/${taskId}/cancel`, {})).status, 200);
  assert.ok(await waitInbox((x) => x.length === 0, 10_000), "ยกเลิกแล้วเรื่องต้องหายจากกล่อง");
  d = (await json(`/api/jobs/${j5}`)).body;
  assert.equal(d.tasks[0].status, "cancelled"); assert.equal(d.tasks[0].waiting, null);
  assert.equal(exitCodeOrNull(), null, "เซิร์ฟเวอร์ต้องไม่ล่ม");
  console.log("✅ ยกเลิกงานระหว่างรอ → เรื่องหายจากกล่อง สถานะรอถูกล้าง");
  console.log("\nผ่านทั้งหมด");
} finally {
  child.kill();
  hookSrv.close();
  await fakeApi.close?.();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
function exitCodeOrNull() { return child.exitCode; }
