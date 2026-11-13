// e2e-knowledge.mjs — เซิร์ฟเวอร์จริงโหมด LIVE กับ Messages API จำลอง (fake-anthropic): ความรู้บริษัท + ความจำรายตัว (docs/17-knowledge.md)
//   บันทึกความรู้บริษัท → system prompt ของทุกคำขอมี <company_knowledge> · โมเดลเรียก remember → ความจำถูกบันทึกพร้อมที่มา
//   → งานถัดไปของคนนั้นเห็นความจำใน system prompt · ลืม → งานถัดไปไม่เห็น · กฎ remember = ask → ปฏิเสธแล้วไม่จด
//   นำเข้าไฟล์ .md, หน้า /knowledge เสิร์ฟได้, โทเคน jobs → 403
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
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3905);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-knowledge-"));
const TOKEN = "bot-token-e2e-knowledge-0123456789";
const MEMO = "ลูกค้ารายนี้ชอบรายงานแบบตารางสรุปหนึ่งหน้า";

const promptText = (body) => { const c = body.messages?.[0]?.content; return typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b.text || "").join(" ") : ""; };
const systemText = (body) => (Array.isArray(body.system) ? body.system.map((b) => b.text).join("\n") : String(body.system || ""));
const fakeApi = await createFakeAnthropic({ script: (body) => {
  if (body.output_config?.format?.schema?.properties?.approved) return { text: JSON.stringify({ approved: true, score: 90, summary: "ผ่าน", feedback: "" }), stopReason: "end_turn" };
  const last = body.messages[body.messages.length - 1];
  const tr = Array.isArray(last.content) ? last.content.find((c) => c.type === "tool_result") : null;
  if (tr) return { text: `จบงาน (${typeof tr.content === "string" ? tr.content : JSON.stringify(tr.content)})`, stopReason: "end_turn" };
  if (/จำไว้ว่า/.test(promptText(body)) && (body.tools || []).some((t) => t.name === "remember")) return { text: "", toolUses: [{ id: "tu_mem", name: "remember", input: { text: MEMO } }], stopReason: "tool_use" };
  return { text: "ผลงานเรียบร้อย", stopReason: "end_turn" };
} });

const env = { ...process.env, PORT: String(PORT), MODE: "live", ANTHROPIC_API_KEY: "sk-ant-e2e-fake", ANTHROPIC_BASE_URL: fakeApi.url, LOG_EVENTS: "0", GROCK_DATA_DIR: path.join(TMP, "data"), STATE_DB: "0", IMAGE_PROVIDER: "none", API_TOKENS: `bot:${TOKEN}:jobs` };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "TOOLS_ENABLED", "INTEGRATIONS", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "MAX_USD_PER_JOB", "KNOWLEDGE", "MEMORY", "KNOWLEDGE_MAX_CHARS", "MEMORY_MAX_ITEMS"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const waitJob = async (id, ms = 90_000) => { const t0 = Date.now(); let d = null; while (Date.now() - t0 < ms) { d = (await json(`/api/jobs/${id}`)).body; if (["done", "failed"].includes(d.job?.status)) return d.job; await sleep(200); } return d?.job; };
const runJob = async (goal) => { const r = await send("POST", "/api/jobs", { goal, plan: [{ role: "researcher", title: goal, description: goal }] }); assert.equal(r.status, 202, JSON.stringify(r.body)); return waitJob(r.body.job.id); };

try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }

  // ---------- 1) ความรู้บริษัท → ทุกคำขอ ----------
  let r = await json("/api/knowledge");
  assert.equal(r.status, 200); assert.equal(r.body.rev, 0);
  const secs = r.body.sections; secs[0].body = "Grock Coffee ร้านกาแฟพิเศษย่านอารีย์ ขายเมล็ดคั่วเองและเครื่องดื่ม";
  r = await send("PUT", "/api/knowledge", { rev: 0, sections: secs });
  assert.equal(r.status, 200); assert.equal(r.body.rev, 1);
  assert.equal((await send("PUT", "/api/knowledge", { rev: 0, sections: secs })).status, 409);
  r = await send("POST", "/api/knowledge/import", { name: "นโยบายส่งของ.md", content: "ส่งฟรีเมื่อซื้อครบ 500 บาท", rev: 1 });
  assert.equal(r.status, 201); assert.equal(r.body.rev, 2);
  assert.equal((await send("POST", "/api/knowledge/import", { name: "x.exe", content: "MZ", rev: 2 })).status, 400);
  const from1 = fakeApi.requests.length;
  // ---------- 2) remember → บันทึกความจำ ----------
  let job = await runJob("จำไว้ว่าลูกค้าชอบรายงานแบบตาราง แล้วสรุปยอดขาย");
  assert.equal(job.status, "done");
  const calls1 = fakeApi.requests.slice(from1); // ทุกคำขอ: นักวิจัย (2 รอบ: remember → ผล), QA, กัปตันสรุป
  assert.ok(calls1.length >= 3, `คำขอ ${calls1.length}`);
  assert.ok(calls1.every((q) => /<company_knowledge>[\s\S]*Grock Coffee ร้านกาแฟพิเศษย่านอารีย์[\s\S]*ส่งฟรีเมื่อซื้อครบ 500 บาท/.test(systemText(q.body))), "กัปตัน + ทีมทุกคำขอเห็นความรู้บริษัท");
  r = await json("/api/memory");
  const res = r.body.agents.find((a) => a.id === "res-1");
  assert.equal(res.items.length, 1); assert.equal(res.items[0].text, MEMO); assert.equal(res.items[0].source.by, "agent"); assert.equal(res.items[0].source.jobId, job.id);
  console.log("✅ ความรู้บริษัทอยู่ใน system prompt ทุกคำขอ (กัปตัน + ทีม), remember → ความจำของนักวิจัยพร้อมที่มา, 409, นำเข้า .md");

  // ---------- 3) งานถัดไปเห็นความจำ → ลืม → ไม่เห็น ----------
  const from2 = fakeApi.requests.length;
  job = await runJob("สรุปเทรนด์ตลาดกาแฟ");
  assert.equal(job.status, "done");
  assert.ok(fakeApi.requests.slice(from2).some((q) => systemText(q.body).includes(MEMO)), "งานถัดไปของนักวิจัยเห็นความจำ");
  assert.ok(fakeApi.requests.slice(from2).filter((q) => /^.{0,40}คุณคือผู้จัดการโครงการ|วางแผน/.test(systemText(q.body))).every((q) => !systemText(q.body).includes(MEMO)), "ความจำไม่ไปที่กัปตัน");
  assert.equal((await send("DELETE", `/api/memory/res-1/${res.items[0].id}?rev=0`)).status, 409);
  assert.equal((await send("DELETE", `/api/memory/res-1/${res.items[0].id}?rev=${res.rev}`)).status, 200);
  const from3 = fakeApi.requests.length;
  job = await runJob("สรุปราคาเมล็ดกาแฟ");
  assert.ok(fakeApi.requests.slice(from3).every((q) => !systemText(q.body).includes(MEMO)), "ลืมแล้วไม่อยู่ใน prompt");
  r = await send("POST", "/api/memory/res-1", { text: "ใช้หน่วยบาทเสมอ" });
  assert.equal(r.status, 201); assert.equal(r.body.item.source.by, "user");
  assert.equal((await send("POST", "/api/memory/nobody", { text: "x" })).status, 404);
  r = await send("POST", "/api/memory/res-1", { text: "เฉพาะโปรเจกต์ที่ไม่มี", projectId: "no-such-project" });
  assert.equal(r.status, 400); assert.match(r.body.error, /ไม่พบโปรเจกต์/);
  assert.ok(Array.isArray((await json("/api/memory")).body.projects), "GET /api/memory บอกรายชื่อโปรเจกต์ให้เลือกขอบเขต");
  console.log("✅ งานถัดไปเห็นความจำ (เฉพาะคนนั้น), ลืม (rev ผิด 409) → งานถัดไปไม่เห็น, ผู้ใช้เพิ่มความจำเองได้");

  // ---------- 4) กฎ remember = ask → ปฏิเสธ = ไม่จด ----------
  assert.equal((await send("PUT", "/api/approval-rules", { key: "remember", effect: "ask" })).status, 200);
  const before = (await json("/api/memory")).body.agents.find((a) => a.id === "res-1").items.length;
  const p = send("POST", "/api/jobs", { goal: "จำไว้ว่าลูกค้าชอบรายงานแบบตาราง อีกครั้ง", plan: [{ role: "researcher", title: "จด", description: "จด" }] });
  const jid = (await p).body.job.id;
  let reqs = [];
  for (let i = 0; i < 300 && !reqs.length; i++) { reqs = (await json("/api/inbox")).body.requests || []; await sleep(100); }
  assert.equal(reqs[0]?.tool, "remember"); assert.match(reqs[0].summary, /ชอบรายงานแบบตาราง/);
  assert.equal((await send("POST", `/api/inbox/${reqs[0].id}/answer`, { decision: "deny" })).status, 200);
  job = await waitJob(jid);
  assert.equal(job.status, "done");
  assert.equal((await json("/api/memory")).body.agents.find((a) => a.id === "res-1").items.length, before);
  console.log("✅ กฎ “ต้องขออนุญาต” ใช้กับ remember ได้: ปฏิเสธแล้วไม่จด");

  // ---------- 5) หน้า + สิทธิ์ ----------
  const page = await fetch(`${BASE}/knowledge`);
  assert.equal(page.status, 200); assert.match(await page.text(), /knowledge\.js/);
  const H = { authorization: `Bearer ${TOKEN}` };
  assert.equal((await json("/api/knowledge", { headers: H })).status, 403);
  assert.equal((await json("/api/memory", { headers: H })).status, 403);
  assert.equal((await send("POST", "/api/memory/res-1", { text: "x" }, H)).status, 403);
  console.log("✅ หน้า /knowledge เสิร์ฟได้ · โทเคน jobs → 403");
} catch (err) {
  console.error(stderr.slice(-3000));
  throw err;
} finally {
  child.kill();
  await fakeApi.close();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e knowledge)");
