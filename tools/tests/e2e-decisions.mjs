// e2e-decisions.mjs — เซิร์ฟเวอร์จริงโหมด LIVE กับ Messages API จำลอง: การ์ดตัดสินใจรวม + ตรวจข้อเท็จจริง (docs/20-decisions.md)
//   เรื่องรอ 3 แบบ (ขออนุญาต remember, คำถาม ask_human, การ์ดแผน) → POST /api/inbox/digest: คำแนะนำนอกปุ่มที่มีจริง ("always", ref มั่ว) ถูกทิ้ง
//   โมเดลล่ม → 503 · < 2 เรื่อง → 400 · ทำตามคำแนะนำ: ตรวจซ้ำ (การกระทำผิด/เรื่องหาย) แล้วเรียกฟังก์ชันเดิม (ปฏิเสธ = เครื่องมือไม่ถูกเรียก, ตอบด้วยตัวเลือก, อนุมัติแผน)
//   🔎 ตรวจข้อเท็จจริง: ใช้ web_fetch (ไม่มี web_search) + ความรู้บริษัท, ทำความสะอาดผล (verdict/ลิงก์), ค่าใช้จ่ายเข้าโจทย์, ซ้ำระหว่างตรวจ 409, โหมด SIM = ❓ จำลอง
//   โทเคน jobs → 403 ทุก endpoint ใหม่
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { createFakeAnthropic } from "./fake-anthropic.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3916);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-decisions-"));
const TOKEN = "bot-token-e2e-decisions-0123456789";
const RESULT = "ตลาดกาแฟไทยโต 12% ในปี 2025 ตามรายงาน https://example.com/coffee-report และร้านในสีลมมี 40 ร้าน";

const promptText = (body) => { const c = body.messages?.[0]?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b.text || "").join(" ") : ""; };
const schemaOf = (body) => body.output_config?.format?.schema?.properties || {};
let digestCalls = 0, failDigest = false;
const fakeApi = await createFakeAnthropic({ script: (body) => {
  const sp = schemaOf(body);
  if (sp.approved) return { text: JSON.stringify({ approved: true, score: 90, summary: "ผ่าน", feedback: "" }), stopReason: "end_turn" };
  if (sp.claims) return { delayMs: 700, text: JSON.stringify({ summary: "พบข้อผิด 1 ข้อ", claims: [
    { claim: "ตลาดกาแฟไทยโต 12% ในปี 2025", verdict: "refuted", evidence: "รายงานระบุ 8%", sources: ["https://example.com/coffee-report", "javascript:alert(1)"] },
    { claim: "ร้านในสีลมมี 40 ร้าน", verdict: "maybe", evidence: "ไม่มีแหล่ง", sources: [] },
  ] }), stopReason: "end_turn", usage: { input_tokens: 2000, output_tokens: 400 } };
  if (sp.items && sp.summary) {
    digestCalls += 1;
    if (failDigest) return { status: 529, error: "overloaded" };
    const refs = [...promptText(body).matchAll(/"ref": "([^"]+)"/g)].map((m) => m[1]);
    const items = refs.map((ref) => ref.startsWith("plan:") ? { ref, action: "approve", reason: "แผนครบ" }
      : /"kind": "question"/.test(promptText(body).split(`"ref": "${ref}"`)[1]?.split(/"ref":/)[0] || "") ? { ref, action: "answer", answer: "10,000 บาท", reason: "ตรงกับงบที่ตั้งไว้" }
      : { ref, action: digestCalls === 1 ? "always" : "deny", reason: "ข้อมูลลูกค้าไม่ควรจดอัตโนมัติ" });
    items.push({ ref: "req:ไม่มีจริง", action: "once", reason: "x" });
    return { text: JSON.stringify({ summary: "มี 3 เรื่อง", items }), stopReason: "end_turn" };
  }
  const last = body.messages[body.messages.length - 1];
  const tr = Array.isArray(last.content) ? last.content.find((c) => c.type === "tool_result") : null;
  if (tr) return { text: `ผลหลังเครื่องมือ: ${typeof tr.content === "string" ? tr.content : JSON.stringify(tr.content)}`, stopReason: "end_turn" };
  const names = (body.tools || []).map((t) => t.name);
  if (/ถามฉัน/.test(promptText(body)) && names.includes("ask_human")) return { toolUses: [{ id: "tu_ask", name: "ask_human", input: { question: "งบโฆษณาเดือนนี้เท่าไร", choices: ["5,000 บาท", "10,000 บาท"] } }], stopReason: "tool_use" };
  if (/จำไว้/.test(promptText(body)) && names.includes("remember")) return { toolUses: [{ id: "tu_mem", name: "remember", input: { text: "ลูกค้า VIP ชื่อคุณสมชาย เบอร์ 081" } }], stopReason: "tool_use" };
  return { text: RESULT, stopReason: "end_turn" };
} });

const env = { ...process.env, PORT: String(PORT), MODE: "live", ANTHROPIC_API_KEY: "sk-ant-e2e-fake", ANTHROPIC_BASE_URL: fakeApi.url, LOG_EVENTS: "0", GROCK_DATA_DIR: path.join(TMP, "data"), STATE_DB: "0", IMAGE_PROVIDER: "none", API_TOKENS: `bot:${TOKEN}:jobs` };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "TOOLS_ENABLED", "INTEGRATIONS", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "MAX_USD_PER_JOB", "ASK_HUMAN", "MEMORY", "KNOWLEDGE"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body ?? {}) });
const post = (p, body, h) => send("POST", p, body, h);
const asBot = { authorization: `Bearer ${TOKEN}` };
const extPlan = (goal) => [{ role: "researcher", title: goal.slice(0, 60), brief: goal }];
const waitFor = async (fn, ms = 30_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(150); } return null; };
const jobOf = async (id) => (await json(`/api/jobs/${id}`)).body;

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  assert.equal((await send("PUT", "/api/approval-rules", { key: "remember", effect: "ask" })).status, 200);
  const kb = (await json("/api/knowledge")).body;
  assert.equal((await send("PUT", "/api/knowledge", { rev: kb.rev, sections: [{ title: "ธุรกิจของเรา", body: "ร้านกาแฟ 3 สาขาในสีลม งบโฆษณาเดือนละ 10,000 บาท" }] })).status, 200);

  // ---------- 1) < 2 เรื่อง → 400 ----------
  assert.equal((await post("/api/inbox/digest", {})).status, 400);

  // ---------- 2) เรื่องรอ 3 แบบ ----------
  const jA = (await post("/api/jobs", { goal: "จำไว้ว่าลูกค้า VIP คือใคร", plan: [{ role: "marketer", title: "จำไว้ว่าลูกค้า VIP คือใคร", brief: "จำไว้ว่าลูกค้า VIP คือใคร" }] })).body.job.id;
  const jQ = (await post("/api/jobs", { goal: "ถามฉันเรื่องงบก่อนวางแผนโฆษณา", plan: extPlan("ถามฉันเรื่องงบก่อนวางแผนโฆษณา") })).body.job.id;
  const jP = (await post("/api/jobs", { goal: "สรุปตลาดกาแฟสีลม", plan: extPlan("สรุปตลาดกาแฟสีลม"), reviewPlan: true })).body.job.id;
  const reqs = await waitFor(async () => { const r = (await json("/api/inbox")).body.requests || []; return r.length >= 2 ? r : null; });
  assert.ok(reqs, "ต้องมีคำขออนุญาต + คำถาม: " + stderr.slice(-500));
  assert.ok(await waitFor(async () => (await jobOf(jP)).job.status === "plan_review"));
  assert.equal((await post("/api/inbox/digest", {}, asBot)).status, 403, "โทเคน jobs ขอสรุปไม่ได้");

  // ---------- 3) digest: คำแนะนำนอกปุ่มที่มีจริงถูกทิ้ง ----------
  let r = await post("/api/inbox/digest", {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let d = r.body.digest;
  assert.equal(d.items.length, 3); assert.equal(d.simulated, false); assert.ok(d.costUsd > 0);
  const byKind = (k) => d.items.find((x) => x.kind === k);
  assert.equal(byKind("approval").recommendation, null, '"always" ไม่อยู่ในปุ่มของการ์ดรวม → ตัดสินเอง');
  assert.deepEqual(byKind("approval").actions, ["once", "deny"]);
  assert.equal(byKind("question").recommendation.choice, 1); assert.equal(byKind("question").recommendation.answer, "10,000 บาท");
  assert.equal(byKind("plan").recommendation.action, "approve");
  const dReq = fakeApi.requests.at(-1).body;
  assert.match(JSON.stringify(dReq.system), /company_knowledge/); assert.match(promptText(dReq), /<pending_items>/);
  console.log('✅ digest: 3 เรื่อง (ขออนุญาต/คำถาม/แผน) · "always" และ ref มั่วถูกทิ้ง · คำตอบตรงตัวเลือก → choice · ส่งความรู้บริษัท');

  // ---------- 4) โมเดลล่ม → 503 ----------
  failDigest = true;
  r = await post("/api/inbox/digest", {});
  assert.equal(r.status, 503); assert.match(r.body.error, /ตอบทีละการ์ด/);
  failDigest = false;
  d = (await post("/api/inbox/digest", {})).body.digest;
  assert.equal(d.items.find((x) => x.kind === "approval").recommendation.action, "deny");
  console.log("✅ โมเดลล่ม → 503 (ตอบทีละการ์ดตามเดิม) · เรียกใหม่ได้คำแนะนำครบ");

  // ---------- 5) ทำตามคำแนะนำ: ตรวจซ้ำแล้วเรียกฟังก์ชันเดิม ----------
  const ap = d.items.find((x) => x.kind === "approval");
  assert.equal((await post("/api/inbox/digest/apply", { items: [{ ref: ap.ref, action: "always" }] })).body.results[0].ok, false, "การกระทำนอกปุ่ม → ไม่ทำ");
  assert.equal((await post("/api/inbox/digest/apply", { items: [] })).status, 400);
  assert.equal((await post("/api/inbox/digest/apply", { items: [{ ref: ap.ref, action: "deny" }] }, asBot)).status, 403);
  const items = d.items.filter((x) => x.recommendation).map((x) => ({ ref: x.ref, action: x.recommendation.action, answer: x.recommendation.answer, choice: x.recommendation.choice }));
  r = await post("/api/inbox/digest/apply", { items: [...items, { ref: "req:ไม่มีจริง", action: "once" }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.results.map((x) => x.ok), [true, true, true, false]);
  assert.match(r.body.results[3].error, /ไม่รออยู่แล้ว/);
  assert.equal((await json("/api/inbox")).body.requests.length, 0);
  const dA = await waitFor(async () => { const x = await jobOf(jA); return x.job.status === "done" ? x : null; });
  assert.match(dA.tasks[0].output, /ไม่อนุญาต/); assert.equal((await json("/api/memory")).body.agents.reduce((s, a) => s + a.items.length, 0), 0, "ปฏิเสธ = remember ไม่ถูกเรียก");
  const dQ = await waitFor(async () => { const x = await jobOf(jQ); return x.job.status === "done" ? x : null; });
  assert.match(dQ.tasks[0].output, /10,000 บาท/);
  const dP = await waitFor(async () => { const x = await jobOf(jP); return x.job.status === "done" ? x : null; }, 60_000);
  assert.equal(dP.job.planReview.edited, false);
  console.log("✅ ทำตามคำแนะนำ: ปฏิเสธ remember (ไม่จดจริง) · ตอบคำถามด้วยตัวเลือก · อนุมัติแผน · เรื่องที่ไม่รอแล้ว/การกระทำนอกปุ่ม → ไม่ทำ");

  // ---------- 6) 🔎 ตรวจข้อเท็จจริง (LIVE) ----------
  assert.equal((await post(`/api/jobs/${jP}/factcheck`, {}, asBot)).status, 403);
  const before = dP.job.costUsd;
  const from = fakeApi.requests.length;
  r = await post(`/api/jobs/${jP}/factcheck`, {});
  assert.equal(r.status, 202); assert.equal(r.body.job.factCheck.status, "running");
  assert.equal((await post(`/api/jobs/${jP}/factcheck`, {})).status, 409, "ซ้ำระหว่างตรวจ → 409");
  const fc = await waitFor(async () => { const x = (await jobOf(jP)).job; return x.factCheck?.status === "done" ? x : null; });
  assert.ok(fc, "ตรวจเสร็จ: " + stderr.slice(-400));
  assert.deepEqual(fc.factCheck.counts, { supported: 0, refuted: 1, unverifiable: 1 });
  assert.deepEqual(fc.factCheck.claims[0].sources, ["https://example.com/coffee-report"], "ลิงก์ javascript: ถูกตัด");
  assert.equal(fc.factCheck.claims[1].verdict, "unverifiable", "verdict นอกชุด → ตรวจไม่ได้");
  assert.ok(fc.factCheck.costUsd > 0 && fc.costUsd > before, "ค่าใช้จ่ายรวมเข้าโจทย์");
  assert.equal(fc.factCheck.agentId, "qa-1");
  const fq = fakeApi.requests.slice(from).map((q) => q.body).find((b) => schemaOf(b).claims);
  const tools = (fq.tools || []).map((t) => t.name);
  assert.ok(tools.includes("web_fetch") && !tools.includes("web_search"), `เครื่องมือ: ${tools}`);
  assert.match(JSON.stringify(fq.system), /company_knowledge/); assert.match(promptText(fq), /<document>[\s\S]*12%/);
  const notDone = (await post("/api/jobs", { goal: "งานใหม่", plan: extPlan("งานใหม่"), reviewPlan: true })).body.job.id;
  assert.equal((await post(`/api/jobs/${notDone}/factcheck`, {})).status, 409, "โจทย์ที่ยังไม่เสร็จ → 409");
  console.log("✅ ตรวจข้อเท็จจริง (LIVE): QA ใช้ web_fetch + ความรู้บริษัท · ไม่ถูก 1 / ตรวจไม่ได้ 1 · ลิงก์อันตรายถูกตัด · ค่าใช้จ่ายเข้าโจทย์ · ซ้ำ/ยังไม่เสร็จ 409");

  // ---------- 7) โหมด SIM ----------
  await post("/api/mode", { mode: "sim" });
  r = await post(`/api/jobs/${jP}/factcheck`, {});
  assert.equal(r.status, 202);
  const sim = await waitFor(async () => { const x = (await jobOf(jP)).job; return x.factCheck?.status === "done" && x.factCheck.simulated ? x : null; });
  assert.ok(sim.factCheck.claims.length >= 1 && sim.factCheck.claims.every((c) => c.verdict === "unverifiable"));
  assert.equal(sim.factCheck.costUsd, 0);
  console.log("✅ ตรวจข้อเท็จจริง (SIM): ทุกข้อ ❓ พร้อมบอกว่าจำลอง ไม่มีค่าใช้จ่าย");
} catch (err) {
  console.error(stderr.slice(-3000));
  throw err;
} finally {
  child.kill();
  await fakeApi.close();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e decisions)");
