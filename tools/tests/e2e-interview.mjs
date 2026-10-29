// e2e-interview.mjs — เซิร์ฟเวอร์จริง: ซักประวัติ (docs/24-interview.md)
//   SIM: ถามทีละข้อ → สรุปด้วยกฎ → ใช้ (ความรู้ งานประจำปิดไว้ งานสั่งบ่อย กฎ) · หน้า /interview · โทเคน jobs 403
//   LIVE (Messages API จำลอง): กัปตันถามต่อ 1 ครั้ง (คำตอบส่งเป็นข้อมูลใน <answer>) · สรุปด้วยโมเดล · โมเดลล่ม = 503 ไม่พัง
//   งานสั่งบ่อยติดไปกับแม่แบบธุรกิจ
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-interview-"));
const TOKEN = "hermes-token-e2e-interview-0123";
const schemaOf = (body) => body.output_config?.format?.schema?.properties || {};
const promptText = (body) => JSON.stringify(body.messages);
let failSummary = false;
const fakeApi = await createFakeAnthropic({ script: (body) => {
  const sp = schemaOf(body);
  if (sp.ask && sp.question) return { text: JSON.stringify(/หมวด: ธุรกิจและลูกค้า/.test(promptText(body)) && /คำถาม: ธุรกิจของคุณ/.test(promptText(body)) ? { ask: true, question: "ขายผ่านช่องทางออนไลน์ด้วยไหมครับ" } : { ask: false, question: "" }), stopReason: "end_turn", usage: { input_tokens: 300, output_tokens: 30 } };
  if (sp.routines && sp.quick) {
    if (failSummary) return { status: 529, error: "overloaded" };
    return { text: JSON.stringify({
      knowledge: [{ title: "ธุรกิจของเรา", body: "ร้านการ์ดสะสม เชียงใหม่ ขายหน้าร้านและ Facebook" }, { title: "น้ำเสียงแบรนด์", body: "เป็นกันเอง ใช้ครับ" }],
      routines: [{ name: "เตรียมไลฟ์ขาย", goal: "เตรียมสคริปต์ไลฟ์ขายการ์ดคืนนี้ 5 ชุด", kind: "daily", time: "19:00", days: [], role: "marketer", why: "ไลฟ์ทุกคืน 20:00" }, { name: "ผิด", goal: "x", kind: "weekly", time: "17:00", days: [], role: "finance", why: "" }],
      quick: [{ name: "แคปชันการ์ดใหม่", goal: "เขียนแคปชันขายการ์ดชุดใหม่ 3 แบบ", role: "marketer" }],
      rules: [{ key: "generate_image", effect: "ask", why: "ถามก่อนสร้างรูปโปรโมต" }, { key: "mcp:ไม่มีจริง", effect: "allow", why: "" }],
      problems: [{ problem: "คิดแคปชันทุกวัน", help: "ร่างแคปชันให้ทุกเช้า", role: "marketer" }],
    }), stopReason: "end_turn", usage: { input_tokens: 2000, output_tokens: 600 } };
  }
  return { text: "ok", stopReason: "end_turn" };
} });

async function startServer(env) {
  const PORT = await freePort(env.PORT_START);
  const e = { ...process.env, PORT: String(PORT), LOG_EVENTS: "0", STATE_DB: "0", IMAGE_PROVIDER: "none", INTEGRATIONS: "0", API_TOKENS: `hermes:${TOKEN}:jobs`, ...env };
  delete e.PORT_START;
  for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "STORAGE_PROVIDER", "ROUTINES", "WEBHOOK_SECRET", "JOB_WEBHOOK_URL", "BUSINESS", "BUSINESS_DIR"]) delete e[k];
  if (!env.ANTHROPIC_API_KEY) delete e.ANTHROPIC_API_KEY;
  const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env: e, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", (c) => (out += c)); child.stderr.on("data", (c) => (out += c));
  const BASE = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})), text: r.headers.get("content-type")?.includes("html") ? "html" : "" }));
  const post = (p, body, headers = {}) => json(p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body ?? {}) });
  return { child, BASE, json, post, out: () => out };
}
const ANSWERS = {
  q1: "ร้านขายการ์ดสะสมที่เชียงใหม่", q2: "นักสะสมวัยทำงาน ซื้อผ่าน Facebook Live", q3: "กล่องสุ่ม 1,200 บาท", q4: "เป็นกันเอง ใช้ครับ",
  q5: "9:00 ตอบแชตลูกค้า 20:00 ไลฟ์ขายการ์ด", q6: "ทุกศุกร์ 17:00 สรุปยอดขาย", q7: "คิดแคปชันทุกวัน", q8: "ตั้งราคาการ์ดใหม่", q9: "ถามก่อนสร้างรูปโปรโมต ห้ามสัญญาวันส่ง",
};
const servers = [];
try {
  // ---------- SIM ----------
  const sim = await startServer({ PORT_START: 3946, MODE: "sim", GROCK_DATA_DIR: path.join(TMP, "sim", "data") });
  servers.push(sim);
  let r = await sim.json("/api/interview");
  assert.equal(r.status, 200); assert.equal(r.body.session, null); assert.equal(r.body.live, false);
  r = await sim.post("/api/interview/start", {});
  assert.equal(r.body.current.qid, "q1");
  assert.equal((await sim.json("/api/interview", { headers: { authorization: `Bearer ${TOKEN}` } })).status, 403, "โทเคน jobs");
  assert.equal((await fetch(`${sim.BASE}/interview`)).headers.get("content-type")?.includes("text/html"), true, "หน้า /interview");
  assert.equal((await sim.post("/api/interview/summarize")).status, 400, "ยังตอบไม่พอ");
  for (const q of ["q1", "q2", "q3", "q4", "q5", "q6", "q7", "q8", "q9"]) {
    r = await sim.post("/api/interview/answer", q === "q8" ? { qid: q, skip: true } : { qid: q, text: ANSWERS[q] });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.session.followup, null, "SIM ไม่ถามต่อ");
  }
  assert.equal(r.body.current, null);
  r = await sim.post("/api/interview/summarize");
  assert.equal(r.status, 200); const p = r.body.profile;
  assert.equal(p.by, "sim");
  assert.deepEqual(p.routines.map((x) => x.schedule.time), ["09:00", "20:00", "17:00"]);
  assert.deepEqual(p.rules.map((x) => x.key), ["generate_image"]);
  r = await sim.post("/api/interview/apply", { knowledge: p.knowledge.map((_, i) => i), routines: [1, 2], quick: [0], rules: [0] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.result.routines, r.body.result.quick, r.body.result.rules, r.body.result.errors], [2, 1, 1, []]);
  const kb = (await sim.json("/api/knowledge")).body.sections;
  assert.match(kb.find((s) => s.id === "business").body, /ร้านขายการ์ดสะสม/); assert.match(kb.find((s) => s.id === "policy").body, /ห้ามสัญญาวันส่ง/);
  const rts = (await sim.json("/api/routines")).body.routines;
  assert.deepEqual(rts.map((x) => [x.scheduleText, x.enabled]), [["ทุกวัน 20:00", false], ["ทุก ศ 17:00", false]]);
  assert.equal((await sim.json("/api/approval-rules")).body.rules.generate_image, "ask");
  assert.deepEqual((await sim.json("/api/interview/quick")).body.quick.map((q) => q.name), ["คิดแคปชันทุกวัน"]);
  r = await sim.post("/api/interview/quick", { name: "สรุปออเดอร์", goal: "สรุปออเดอร์วันนี้ เรียงตามเวลาส่ง" });
  assert.equal(r.status, 201);
  assert.equal((await sim.json(`/api/interview/quick/${r.body.quick.id}`, { method: "DELETE" })).status, 200);
  assert.equal((await sim.json("/api/interview/quick/qk-nope", { method: "DELETE" })).status, 404);
  // งานสั่งบ่อยติดไปกับแม่แบบธุรกิจ
  const pat = (await sim.json("/api/businesses/pattern")).body;
  assert.deepEqual(pat.quick.map((q) => q.name), ["คิดแคปชันทุกวัน"]);
  assert.equal((await sim.post("/api/businesses/pattern/check", { pattern: pat })).body.summary.quick, 1);
  console.log("✅ SIM: ถามทีละข้อ (ไม่ถามต่อ) · ข้ามได้ · สรุปด้วยกฎ · ใช้: ความรู้ งานประจำ (ปิดไว้) งานสั่งบ่อย กฎ · เพิ่ม/ลบงานสั่งบ่อย · ติดไปกับแม่แบบธุรกิจ · /interview · โทเคน jobs 403");

  // ---------- LIVE (Messages API จำลอง) ----------
  const live = await startServer({ PORT_START: 3956, MODE: "live", ANTHROPIC_API_KEY: "sk-ant-e2e-fake", ANTHROPIC_BASE_URL: fakeApi.url, GROCK_DATA_DIR: path.join(TMP, "live", "data") });
  servers.push(live);
  await live.post("/api/interview/start", {});
  r = await live.post("/api/interview/answer", { qid: "q1", text: ANSWERS.q1 });
  assert.equal(r.body.session.followup.q, "ขายผ่านช่องทางออนไลน์ด้วยไหมครับ");
  assert.deepEqual([r.body.current.qid, r.body.current.followup], ["q1", true]);
  const fq = fakeApi.requests.at(-1).body;
  assert.match(promptText(fq), /<answer>\\n?ร้านขายการ์ดสะสมที่เชียงใหม่/, "คำตอบส่งเป็นข้อมูลใน <answer>");
  const nBefore = fakeApi.requests.length;
  r = await live.post("/api/interview/answer", { qid: "q1", text: "ขายใน Facebook ด้วย" });
  assert.equal(fakeApi.requests.length, nBefore, "คำตอบของคำถามต่อไม่เรียกโมเดล"); assert.equal(r.body.current.qid, "q2");
  r = await live.post("/api/interview/answer", { qid: "q2", text: ANSWERS.q2 });
  assert.equal(r.body.session.followup, null, "โมเดลบอกพอแล้ว");
  await live.post("/api/interview/answer", { qid: "q3", text: ANSWERS.q3 });
  failSummary = true;
  r = await live.post("/api/interview/summarize");
  assert.equal(r.status, 503); assert.match(r.body.error, /AI สรุปไม่ได้ตอนนี้/);
  failSummary = false;
  r = await live.post("/api/interview/summarize");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const lp = r.body.profile;
  assert.equal(lp.by, "live");
  assert.deepEqual(lp.routines.map((x) => x.name), ["เตรียมไลฟ์ขาย"], "รอบเวลาผิดถูกทิ้ง");
  assert.deepEqual(lp.rules.map((x) => x.key), ["generate_image"], "กฎที่ไม่มีจริงถูกทิ้ง");
  const sq = fakeApi.requests.at(-1).body;
  assert.match(promptText(sq), /<interview>[\s\S]*ร้านขายการ์ดสะสม[\s\S]*ถามต่อ: ขายผ่านช่องทางออนไลน์[\s\S]*<\/interview>/);
  assert.match(promptText(sq), /generate_image/, "ส่งรายชื่อเครื่องมือที่ตั้งกฎได้");
  r = await live.post("/api/interview/apply", { knowledge: [0, 1], routines: [0], quick: [0], rules: [0], enableRoutines: true });
  assert.deepEqual([r.body.result.knowledge, r.body.result.routines, r.body.result.quick, r.body.result.rules], [2, 1, 1, 1]);
  assert.equal((await live.json("/api/routines")).body.routines[0].enabled, true, "ติ๊กเปิดทันที");
  console.log("✅ LIVE: กัปตันถามต่อข้อละครั้ง (คำตอบอยู่ใน <answer>) · สรุปด้วยโมเดลจากบทสัมภาษณ์ · โมเดลล่ม 503 · รอบเวลา/กฎผิดถูกตัด · ใช้แล้วเปิดงานประจำทันทีได้");
} catch (err) {
  for (const s of servers) console.error(s.out().slice(-1500));
  throw err;
} finally {
  for (const s of servers) s.child.kill();
  await fakeApi.close?.();
  await sleep(400);
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log("\nผ่านทั้งหมด (e2e interview)");
