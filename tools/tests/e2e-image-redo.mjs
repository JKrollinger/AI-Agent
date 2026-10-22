// e2e-image-redo.mjs — เซิร์ฟเวอร์จริง: ทำใหม่หลัง QA กับงานภาพ (ไม่เสียค่าภาพซ้ำโดยไม่จำเป็น)
//   LIVE (Messages API จำลอง fake-anthropic, IMAGE_PROVIDER=none → ภาพ placeholder ไม่เรียกเครือข่าย):
//     L1 QA เห็นภาพจริง (image block base64) → ไม่ผ่านแต่ redoImage=false → รอบแก้ไม่มีเครื่องมือ generate_image + prompt บอกให้ใช้ภาพเดิม → ภาพเดียวทั้งงาน
//        คำขอภาพอย่างเดียว: QA ไม่ผ่านรอบสอง → กัปตันรับพร้อมหมายเหตุ (ทำใหม่ได้ไม่เกิน 1 รอบ) ไม่มีรอบที่ 3
//     L2 QA ขอวาดใหม่ (redoImage=true) → รอบแก้มีเครื่องมือ + บอกโควตาเหลือ → สร้างได้อีก 1 ภาพ ภาพที่ 2 ในรอบเดียวกันเกินเพดานรวม (IMAGE_MAX_PER_TASK=2)
//   SIM (SIM_QA_PASS=0): S1 SIM_QA_REDO_IMAGE=0 → ใช้ภาพเดิม 1 ภาพ, ทำ 2 รอบ, งานค้างจาก QA · S2 SIM_QA_REDO_IMAGE=1 + IMAGE_MAX_PER_TASK=1 → โควตาหมด ใช้ภาพเดิม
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-redo-"));
const CLEAN_ENV = ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "MAX_USD_PER_JOB", "IMAGE_TOOL_ROLES", "IMAGE_TOOL", "TOOLS_ENABLED", "SIM_QA_PASS", "SIM_QA_REDO_IMAGE", "IMAGE_JOB_MAX_ATTEMPTS", "IMAGE_MAX_PER_TASK", "INTEGRATIONS"];

async function startServer(name, extra) {
  const port = await freePort(3881 + Math.floor(Math.random() * 40));
  const env = { ...process.env };
  for (const k of CLEAN_ENV) delete env[k];
  Object.assign(env, { PORT: String(port), LOG_EVENTS: "0", STATE_DB: "0", IMAGE_PROVIDER: "none", GROCK_DATA_DIR: path.join(TMP, name), ...extra });
  const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (c) => (stderr += c));
  child.stdout.on("data", () => {});
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {} await sleep(250); }
  const json = (p, init = {}) => fetch(`${base}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
  const post = (p, body) => json(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  await post("/api/settings", { speed: 6 });
  const events = [];
  const ac = new AbortController();
  const res = await fetch(`${base}/api/events`, { signal: ac.signal });
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf("\n\n")) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const line = chunk.split("\n").find((l) => l.startsWith("data: ")); if (line) { try { events.push(JSON.parse(line.slice(6))); } catch {} } } } } catch {} })();
  const waitJob = async (id, ms = 180_000) => { const t0 = Date.now(); let d = null; while (Date.now() - t0 < ms) { d = (await json(`/api/jobs/${id}`)).body; if (["done", "failed"].includes(d.job?.status)) return d; await sleep(300); } return d; };
  const stop = async () => { ac.abort(); child.kill(); await sleep(300); };
  return { base, json, post, events, waitJob, stop, stderr: () => stderr };
}

// ---------- Messages API จำลอง ----------
const userText = (body) => { const m = body.messages?.[0]; if (!m) return ""; return typeof m.content === "string" ? m.content : m.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"); };
const imageBlocksOf = (body) => { const m = body.messages?.[0]; return Array.isArray(m?.content) ? m.content.filter((c) => c.type === "image") : []; };
const lastToolResults = (body) => { const l = body.messages[body.messages.length - 1]; return l?.role === "user" && Array.isArray(l.content) ? l.content.filter((c) => c.type === "tool_result") : []; };
const isQA = (body) => Boolean(body.output_config?.format?.schema?.properties?.approved);
const hasImageTool = (body) => (body.tools || []).some((t) => t.name === "generate_image");
const log = { qa: [], worker: [] };
let qaCount = { L1: 0, L2: 0 };
const fake = await createFakeAnthropic({ script: (body) => {
  const text = userText(body);
  const scen = /แมว/.test(text) ? "L1" : /หมา/.test(text) ? "L2" : "X";
  if (/ผลงานทั้งหมดจากทีม/.test(text)) return { text: "# ผลลัพธ์สุดท้าย\nสรุปจากกัปตัน", stopReason: "end_turn" };
  if (isQA(body)) {
    qaCount[scen] = (qaCount[scen] || 0) + 1;
    log.qa.push({ scen, n: qaCount[scen], images: imageBlocksOf(body), text });
    if (scen === "L1") return { text: JSON.stringify({ approved: false, score: 55, summary: "ภาพใช้ได้ แต่คำอธิบายสั้น", feedback: "1. เพิ่มแคปชันประกอบโพสต์ 2 แบบ", redoImage: false }), stopReason: "end_turn" };
    if (qaCount.L2 === 1) return { text: JSON.stringify({ approved: false, score: 50, summary: "โทนสีจืด", feedback: "1. ใช้สีสดขึ้นและพื้นหลังเรียบ", redoImage: true }), stopReason: "end_turn" };
    return { text: JSON.stringify({ approved: true, score: 88, summary: "ผ่าน", feedback: "", redoImage: false }), stopReason: "end_turn" };
  }
  // งานของนักการตลาด
  const results = lastToolResults(body);
  const redo = /ภาพที่งานนี้สร้างไว้แล้วในรอบก่อน/.test(text);
  if (!results.length) log.worker.push({ scen, redo, imageTool: hasImageTool(body), text });
  if (results.length) {
    const paths = results.map((r) => /files\/[\w.-]+\.png/.exec(String(r.content))?.[0]).filter(Boolean);
    return { text: `เสร็จแล้ว ![ภาพ](${paths.at(-1) || "files/none.png"})`, stopReason: "end_turn" };
  }
  if (!redo) return { text: "เริ่มวาด ", toolUses: [{ name: "generate_image", input: { prompt: `cute cartoon ${scen === "L1" ? "cat" : "dog"}, original character design`, size: "square", style: "cartoon", filename: scen === "L1" ? "cat" : "dog" } }], stopReason: "tool_use" };
  if (scen === "L1") { const old = /files\/[\w.-]+\.png/.exec(text)?.[0]; return { text: `ใช้ภาพเดิม ![แมว](${old}) พร้อมแคปชัน 2 แบบ`, stopReason: "end_turn" }; }
  // L2 ทำใหม่: ขอ 2 ภาพในรอบเดียว → ภาพแรกได้ ภาพที่สองเกินเพดานรวม
  return { text: "วาดใหม่ ", toolUses: [{ name: "generate_image", input: { prompt: "cute cartoon dog, vivid colors, plain background, original", size: "square", filename: "dog" } }, { name: "generate_image", input: { prompt: "cute cartoon dog alt", size: "square", filename: "dog" } }], stopReason: "tool_use" };
} });

const servers = [];
try {
  // ======================= LIVE =======================
  const L = await startServer("live", { MODE: "live", ANTHROPIC_API_KEY: "sk-ant-e2e-redo", ANTHROPIC_BASE_URL: fake.url, IMAGE_MAX_PER_TASK: "2" });
  servers.push(L);
  assert.equal((await L.json("/api/health")).body.mode, "live");
  const plan = (what) => [{ role: "marketer", title: `สร้างภาพการ์ตูน: ${what}`, brief: `สร้างภาพการ์ตูน${what} 1 ภาพด้วยเครื่องมือสร้างภาพ` }];

  // ---------- L1: QA ให้ใช้ภาพเดิม ----------
  let r = await L.post("/api/jobs", { goal: "สร้างภาพการ์ตูนแมวน่ารักหนึ่งภาพ", plan: plan("แมว") });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  let d = await L.waitJob(r.body.job.id);
  assert.equal(d.job.status, "done", `L1 ต้องเสร็จ: ${d.job.error || ""}\n${L.stderr().slice(-600)}`);
  const mk1 = d.tasks.find((t) => t.role === "marketer");
  assert.equal(mk1.attempts, 2, "คำขอภาพอย่างเดียว: รอบแรก + ทำใหม่ 1 รอบ แล้วหยุด");
  assert.equal(mk1.review.acceptedWithNotes, true, "QA ไม่ผ่านรอบสอง → กัปตันรับพร้อมหมายเหตุ");
  assert.equal(d.job.deliverables.length, 1, "ใช้ภาพเดิม → ทั้งงานมีภาพเดียว: " + d.job.deliverables.map((f) => f.path));
  const qa1 = log.qa.filter((q) => q.scen === "L1");
  assert.equal(qa1.length, 2, "QA ตรวจ 2 รอบ (ไม่มีรอบที่ 3)");
  for (const q of qa1) {
    assert.equal(q.images.length, 1, "QA ได้ภาพจริง 1 ภาพ");
    assert.equal(q.images[0].source.type, "base64"); assert.equal(q.images[0].source.media_type, "image/png");
    assert.ok(Buffer.from(q.images[0].source.data, "base64").subarray(1, 4).toString() === "PNG");
    assert.match(q.text, /ภาพที่แนบมาด้านบนคือไฟล์จริง/); assert.match(q.text, /redoImage/);
  }
  const w1 = log.worker.filter((w) => w.scen === "L1");
  assert.equal(w1.length, 2);
  assert.equal(w1[0].imageTool, true, "รอบแรกมีเครื่องมือสร้างภาพ"); assert.equal(w1[0].redo, false);
  assert.equal(w1[1].imageTool, false, "รอบแก้ (feedback ไม่เกี่ยวกับภาพ) ไม่มีเครื่องมือสร้างภาพ → ไม่เสียค่าภาพซ้ำ");
  assert.equal(w1[1].redo, true); assert.match(w1[1].text, /ใช้ภาพเดิม อ้างถึงด้วย !\[คำอธิบาย\]\(files\/cat/); assert.match(w1[1].text, /เพิ่มแคปชัน/);
  assert.ok(mk1.output.includes(d.job.deliverables[0].path), "ผลงานรอบแก้อ้างถึงภาพเดิม");
  assert.ok(mk1.history.some((h) => /QA ไม่ได้ขอให้เปลี่ยนตัวภาพ — รอบนี้ใช้ภาพเดิม/.test(h.note || "")), "audit การใช้ภาพเดิม");
  assert.ok(L.events.some((e) => e.type === "log" && /ใช้ภาพเดิม ไม่สร้างใหม่/.test(e.data.message)), "log ตอนส่งกลับแก้บอกว่าใช้ภาพเดิม");
  assert.ok(L.events.some((e) => e.type === "log" && /ทำใหม่ได้ไม่เกิน 1 รอบ/.test(e.data.message)), "log บอกเพดานคำขอภาพอย่างเดียว");
  assert.ok(L.events.some((e) => e.type === "log" && /QA ตรวจจากภาพจริง 1 ภาพ/.test(e.data.message)));
  console.log("✅ LIVE L1: QA เห็นภาพจริง (base64 PNG) → redoImage=false → รอบแก้ไม่มีเครื่องมือสร้างภาพ ใช้ภาพเดิม (ทั้งงาน 1 ภาพ), ทำใหม่ 1 รอบแล้วกัปตันรับพร้อมหมายเหตุ");

  // ---------- L2: QA ขอวาดใหม่ → สร้างได้ภายในเพดานรวม ----------
  r = await L.post("/api/jobs", { goal: "สร้างภาพการ์ตูนหมาหนึ่งภาพ", plan: plan("หมา") });
  d = await L.waitJob(r.body.job.id);
  assert.equal(d.job.status, "done", `L2 ต้องเสร็จ: ${d.job.error || ""}`);
  const mk2 = d.tasks.find((t) => t.role === "marketer");
  assert.equal(mk2.attempts, 2); assert.equal(mk2.review.approved, true);
  assert.equal(d.job.deliverables.length, 2, "รอบแรก 1 + รอบแก้ 1 (ภาพที่สองของรอบแก้เกินเพดานรวม 2)");
  const w2 = log.worker.filter((w) => w.scen === "L2");
  assert.equal(w2[1].imageTool, true, "QA ขอวาดใหม่ → รอบแก้มีเครื่องมือ"); assert.match(w2[1].text, /สร้างภาพใหม่ได้อีกไม่เกิน 1 ภาพ/);
  const over = fake.requests.map((q) => lastToolResults(q.body)).flat().find((t) => t.is_error && /นับรวมรอบก่อน/.test(String(t.content)));
  assert.ok(over, "ภาพเกินเพดานรวมได้ tool_result is_error ที่บอกว่านับรวมรอบก่อน");
  assert.ok(mk2.history.some((h) => /เกินจำนวน 2 ภาพต่องาน รวมทุกรอบ/.test(h.note || "")));
  assert.equal(log.qa.filter((q) => q.scen === "L2").at(-1).images.length, 2, "QA รอบสองเห็นทั้งภาพเดิมและภาพใหม่");
  assert.ok(L.events.some((e) => e.type === "log" && /QA ขอให้วาดภาพใหม่/.test(e.data.message)));
  console.log("✅ LIVE L2: QA ขอวาดใหม่ → รอบแก้มีเครื่องมือ + โควตาเหลือ 1, ภาพที่เกินในรอบเดียวกันถูกปฏิเสธ (เพดานรวมทุกรอบ), QA รอบสองเห็น 2 ภาพ");
  await L.stop();

  // ======================= SIM =======================
  const S1 = await startServer("sim1", { MODE: "sim", SIM_QA_PASS: "0", SIM_QA_REDO_IMAGE: "0" });
  servers.push(S1);
  r = await S1.post("/api/jobs", { goal: "สร้างภาพการ์ตูน โปรเกมอนหนึ่งภาพ" });
  d = await S1.waitJob(r.body.job.id);
  assert.equal(d.job.status, "done", `S1 ต้องเสร็จ: ${d.job.error || ""}`);
  assert.deepEqual(d.tasks.map((t) => t.role), ["marketer", "reviewer"]);
  const s1 = d.tasks[0];
  assert.equal(s1.attempts, 2); assert.equal(s1.review.acceptedWithNotes, true); assert.equal(s1.review.redoImage, false);
  assert.equal(d.job.deliverables.length, 1, "ใช้ภาพเดิม → 1 ภาพ");
  assert.match(s1.output, /## ภาพที่ใช้ \(ภาพเดิมจากรอบก่อน — ไม่สร้างใหม่\)/); assert.ok(s1.output.includes(d.job.deliverables[0].path));
  assert.ok(s1.history.some((h) => /รอบนี้ใช้ภาพเดิม/.test(h.note || "")));
  assert.ok(S1.events.some((e) => e.type === "log" && /QA ตรวจจากภาพจริง/.test(e.data.message)));
  const bl = (await S1.json("/api/backlog")).body.items;
  assert.ok(bl.some((i) => i.source.type === "qa" && /^แก้ตาม QA: สร้างภาพการ์ตูน/.test(i.title)), "QA ไม่ผ่านแต่รับพร้อมหมายเหตุ → งานค้าง");
  await S1.stop();
  console.log("✅ SIM S1 (QA ไม่ผ่าน, แก้แค่ข้อความ): 2 รอบ, ใช้ภาพเดิม 1 ภาพ, ผลงานบอกว่าใช้ภาพเดิม, งานค้างจาก QA");

  const S2 = await startServer("sim2", { MODE: "sim", SIM_QA_PASS: "0", SIM_QA_REDO_IMAGE: "1", IMAGE_MAX_PER_TASK: "1" });
  servers.push(S2);
  r = await S2.post("/api/jobs", { goal: "วาดภาพแมวนอนบนโซฟา" });
  d = await S2.waitJob(r.body.job.id);
  assert.equal(d.job.status, "done");
  const s2 = d.tasks[0];
  assert.equal(s2.attempts, 2); assert.equal(s2.review.redoImage, true);
  assert.equal(d.job.deliverables.length, 1, "QA ขอวาดใหม่แต่โควตารวม 1 ภาพหมด → ใช้ภาพเดิม");
  assert.ok(s2.history.some((h) => /สร้างภาพครบ 1 ภาพแล้ว \(รวมทุกรอบ\)/.test(h.note || "")));
  await S2.stop();
  console.log("✅ SIM S2 (QA ขอวาดใหม่ แต่ IMAGE_MAX_PER_TASK=1): โควตารวมหมด → ใช้ภาพเดิม ไม่สร้างภาพที่ 2");
  console.log("IMAGE REDO E2E ALL PASSED");
} catch (err) {
  console.error("❌", err.message);
  for (const s of servers) console.error("--- stderr:\n" + s.stderr().slice(-800));
  process.exitCode = 1;
} finally {
  for (const s of servers) await s.stop().catch(() => {});
  await fake.close();
  await sleep(200);
  fs.rmSync(TMP, { recursive: true, force: true });
}
