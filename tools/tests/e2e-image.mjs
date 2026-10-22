// e2e-image.mjs — รันเซิร์ฟเวอร์จริงในโหมด sim: โจทย์ "สร้างโปสเตอร์ขายการ์ด Pokemon" ต้องได้ไฟล์ .png (placeholder) ในโฟลเดอร์ผลงาน
// (workspace = data/out/<jobId>/files, โปรเจกต์ = .grock/out/<jobId>/files) + manifest.json + job.deliverables/task.deliverables + result.md อ้างถึงไฟล์,
// เสิร์ฟผ่าน GET /api/jobs/:id/files/<path> (กันพาธหลุด, ผ่านล็อกอิน), event task.progress toolFile สำหรับหน้าจอการทำงาน,
// โปรเจกต์ที่ปิด tools.image และโจทย์ที่ไม่ขอภาพ → ไม่มีไฟล์
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3821);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-image-"));
const DATA = path.join(TMP, "data");
process.env.GROCK_DATA_DIR = DATA;
const P = await import(new URL("../../server/projects.js", import.meta.url).href);

function makeProject(name, patch = {}) {
  const root = path.join(TMP, name);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "README.md"), `# ${name}\nร้านขายการ์ดสะสม\n`, "utf8");
  P.initPack(root, { id: name.toLowerCase(), register: true });
  const file = path.join(root, ".grock", "project.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), ...patch }, null, 2), "utf8");
  return root;
}
const rootA = makeProject("ImgA");
const rootB = makeProject("ImgB", { tools: { image: false } });

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GOAL = "ช่วยสร้างรูปโปสเตอร์สำหรับขายสินค้า Card Pokemon TCG";
const env = { ...process.env, PORT: String(PORT), MODE: "sim", LOG_EVENTS: "0", GROCK_DATA_DIR: DATA, IMAGE_PROVIDER: "none", IMAGE_MAX_PER_TASK: "2" };
delete env.IMAGE_TOOL_ROLES; delete env.IMAGE_TOOL; delete env.TOOLS_ENABLED; delete env.DASHBOARD_TOKEN; delete env.AUTH; delete env.ALLOWED_HOSTS; delete env.HOST;
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "", stdout = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", (c) => (stdout += c));
const json = (p, init) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, headers: r.headers, body: await r.json().catch(() => ({})) }));
const post = (p, body) => json(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const events = [];
let es = null;

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await sleep(250); }
  await post("/api/settings", { speed: 6 });
  // SSE: เก็บทุก event ไว้ตรวจ
  const ac = new AbortController(); es = ac;
  const res = await fetch(`${BASE}/api/events`, { signal: ac.signal });
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf("\n\n")) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const line = chunk.split("\n").find((l) => l.startsWith("data: ")); if (line) { try { events.push(JSON.parse(line.slice(6))); } catch {} } } } } catch {} })();
  const waitFor = async (pred, ms = 240_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const hit = events.find(pred); if (hit) return hit; await sleep(200); } return null; };

  // ---------- การตั้งค่า/ทีม ----------
  const health = (await json("/api/health")).body;
  assert.equal(health.image.provider, "none"); assert.equal(health.image.live, false); assert.equal(health.image.enabled, true); assert.ok(health.image.roles.includes("marketer")); assert.equal(health.image.maxPerTask, 2);
  const agents = (await json("/api/agents")).body.agents;
  assert.ok(agents.find((a) => a.id === "mkt-1").tools.includes("generate_image"), "นักการตลาดต้องมีเครื่องมือสร้างภาพ");
  assert.ok(agents.find((a) => a.id === "eng-1").tools.includes("generate_image"));
  assert.ok(!agents.find((a) => a.id === "res-1").tools.includes("generate_image"));
  console.log("✅ health.image + รายชื่อเครื่องมือต่อตำแหน่ง");

  // ---------- สั่งโจทย์: workspace, โปรเจกต์ A, โปรเจกต์ B (ปิดภาพ), โจทย์ไม่ขอภาพ ----------
  const jobW = (await post("/api/jobs", { goal: GOAL })).body.job;
  const jobA = (await post("/api/jobs", { goal: GOAL, project: "imga" })).body.job;
  const jobB = (await post("/api/jobs", { goal: GOAL, project: "imgb" })).body.job;
  const jobN = (await post("/api/jobs", { goal: "วางแผนนำ AI มาใช้ในฝ่ายบริการลูกค้าภายใน 90 วัน" })).body.job;
  const jobC = (await post("/api/jobs", { goal: "สร้างภาพการ์ตูน โปรเกมอนหนึ่งภาพ" })).body.job; // คำขอภาพอย่างเดียว → แผนสั้น + ภาพการ์ตูนจัตุรัส
  assert.ok(jobW?.id && jobA?.id && jobB?.id && jobN?.id && jobC?.id);
  const planned = await waitFor((e) => e.type === "job.planned" && e.data.job.id === jobW.id, 60_000);
  assert.ok(planned, "โจทย์ workspace ต้องถูกวางแผน");
  const planTitles = events.filter((e) => e.type === "task.created" && e.data.task.jobId === jobW.id).map((e) => e.data.task.title);
  assert.ok(planTitles.some((t) => /สร้างภาพโปสเตอร์/.test(t)), "แผนจำลองต้องมีงานสร้างภาพ: " + planTitles.join(" | "));
  for (const j of [jobW, jobA, jobB, jobN, jobC]) {
    const end = await waitFor((e) => ["job.completed", "job.failed"].includes(e.type) && e.data.job.id === j.id);
    assert.ok(end, `โจทย์ ${j.id} ต้องจบ`);
    assert.equal(end.type, "job.completed", `โจทย์ ${j.goal} ต้องสำเร็จ: ${end.data.job.error || ""}`);
  }
  console.log("✅ โจทย์ 5 รายการจบครบในโหมด sim");

  // ---------- คำขอภาพอย่างเดียว (การ์ตูน + ชื่อแฟรนไชส์) → นักการตลาด + QA, ภาพจัตุรัส cartoon-main, prompt ไม่มีป้ายราคา และขอตัวละครออกแบบใหม่ ----------
  {
    const dC = (await json(`/api/jobs/${jobC.id}`)).body;
    assert.deepEqual(dC.tasks.map((t) => t.role), ["marketer", "reviewer"], "แผนสั้น: " + dC.tasks.map((t) => t.title).join(" | "));
    assert.match(dC.tasks[0].title, /^สร้างภาพการ์ตูน:/);
    // QA ตรวจงานภาพโดยตรง → คะแนนจำลองต่ำจะสั่งทำใหม่และได้ไฟล์ -2 → ใช้ภาพล่าสุดของงาน (ที่ผลงานฉบับสุดท้ายอ้างถึง) และภาพเก่ายังอยู่ใน job.deliverables
    const fc = dC.tasks[0].deliverables?.at(-1);
    assert.ok(fc && dC.job.deliverables.some((x) => x.path === fc.path), "ภาพล่าสุดของงานต้องอยู่ใน job.deliverables");
    assert.ok(fc, "ต้องมีภาพ"); assert.match(fc.path, /^files\/cartoon-main(-\d+)?\.png$/); assert.equal(fc.width, 1024); assert.equal(fc.height, 1024); assert.equal(fc.style, "cartoon");
    assert.match(fc.prompt, /^cute cartoon illustration of:/); assert.ok(!/price tag/i.test(fc.prompt)); assert.match(fc.prompt, /ORIGINAL character design/);
    assert.match(dC.tasks[0].output, /^# ภาพการ์ตูน:/); assert.ok(dC.tasks[0].output.includes(fc.path)); assert.match(dC.tasks[0].output, /ออกแบบตัวละครใหม่/);
    assert.ok(dC.job.result.includes(fc.path));
    console.log("✅ คำขอภาพการ์ตูนอย่างเดียว: แผน 2 งาน (นักการตลาด + QA), ภาพ 1024×1024 cartoon-main, prompt การ์ตูน + ตัวละครออกแบบใหม่, ผลงานอ้างถึงไฟล์");
  }

  // ---------- workspace: ไฟล์ใน data/out/<jobId>/files + manifest + API + event ----------
  const dW = (await json(`/api/jobs/${jobW.id}`)).body;
  assert.ok(dW.job.deliverables?.length >= 1, "job.deliverables ต้องมีภาพ");
  const imgTask = dW.tasks.find((t) => t.deliverables?.length);
  const f = imgTask?.deliverables.at(-1); // ภาพล่าสุดของงาน (QA ส่งกลับแก้ → ทำใหม่ได้ไฟล์ -2 ผลงานฉบับสุดท้ายอ้างถึงไฟล์ล่าสุด)
  assert.ok(f && dW.job.deliverables.some((x) => x.path === f.path));
  assert.match(f.path, /^files\/[a-z0-9_-]+\.png$/); assert.equal(f.kind, "image"); assert.equal(f.placeholder, true); assert.equal(f.width, 1024); assert.equal(f.height, 1536);
  assert.equal(f.url, `/api/jobs/${jobW.id}/files/${f.path}`); assert.ok(f.prompt.length > 20); assert.equal(f.costUsd, 0);
  const absW = path.join(DATA, "out", jobW.id, ...f.path.split("/"));
  assert.ok(fs.existsSync(absW), "ไฟล์ .png ต้องอยู่ที่ " + absW);
  assert.ok(fs.readFileSync(absW).subarray(0, 8).equals(PNG_SIG));
  const manifest = JSON.parse(fs.readFileSync(path.join(DATA, "out", jobW.id, "manifest.json"), "utf8"));
  assert.equal(manifest.jobId, jobW.id); assert.ok(manifest.files.some((x) => x.path === f.path && x.sha256 && x.taskId === f.taskId));
  assert.ok(imgTask && imgTask.role === "marketer" && /สร้างภาพ/.test(imgTask.title), "งานที่สร้างภาพต้องเป็นงานสร้างภาพของนักการตลาด");
  assert.ok(imgTask.toolCalls >= 1); assert.ok(imgTask.history.some((h) => h.type === "file" && h.note.includes(f.path)), "audit ใน task.history");
  assert.ok(imgTask.output.includes(f.path), "ผลงานของงานต้องอ้างถึงไฟล์");
  assert.ok(dW.job.result.includes(f.path), "ผลสรุปของโจทย์ต้องอ้างถึงไฟล์ (กัปตันรวมผลงาน)");
  assert.ok(imgTask.usage.inputTokens > 0);
  const prog = events.find((e) => e.type === "task.progress" && e.data.taskId === imgTask.id && e.data.tool === "generate_image" && e.data.toolStep === "result" && e.data.toolFile?.path === f.path); // ทำใหม่หลัง QA = event ต่อไฟล์
  assert.ok(prog, "task.progress ขั้น result ต้องพก toolFile"); assert.equal(prog.data.toolFile.path, f.path); assert.equal(prog.data.toolOk, true);
  assert.ok(events.some((e) => e.type === "task.progress" && e.data.taskId === imgTask.id && e.data.tool === "generate_image" && e.data.toolStep === "start"));
  assert.ok(events.some((e) => e.type === "task.progress" && e.data.taskId === imgTask.id && e.data.toolStep === "input" && /poster/i.test(e.data.toolInput || "")));
  assert.ok(events.some((e) => e.type === "task.updated" && e.data.task.id === imgTask.id && e.data.task.deliverables?.length), "task.updated พก task.deliverables");
  assert.ok(events.some((e) => e.type === "job.updated" && e.data.job.id === jobW.id && e.data.job.deliverables?.length), "job.updated พก job.deliverables (แท็บผลงานเห็นทันที)");
  assert.ok(events.some((e) => e.type === "log" && /🎨 สร้างภาพ/.test(e.data.message)), "log การสร้างภาพ");
  // เสิร์ฟไฟล์
  const r1 = await fetch(`${BASE}${f.url}`);
  assert.equal(r1.status, 200); assert.equal(r1.headers.get("content-type"), "image/png"); assert.match(r1.headers.get("content-disposition"), /^inline;/);
  assert.ok(Buffer.from(await r1.arrayBuffer()).subarray(0, 8).equals(PNG_SIG));
  const r2 = await fetch(`${BASE}${f.url}?download=1`);
  assert.equal(r2.status, 200); assert.match(r2.headers.get("content-disposition"), /^attachment;/); await r2.arrayBuffer();
  const r3 = await fetch(`${BASE}/api/jobs/${jobW.id}/files/manifest.json`);
  assert.equal(r3.status, 200); assert.match(r3.headers.get("content-type"), /application\/json/); assert.equal((await r3.json()).jobId, jobW.id);
  assert.equal((await fetch(`${BASE}/api/jobs/${jobW.id}/files/files/..%2F..%2F..%2Fx`)).status, 400, "พาธ ../ (เข้ารหัส) ต้องถูกปฏิเสธ");
  assert.ok([400, 404].includes((await fetch(`${BASE}/api/jobs/${jobW.id}/files/%2e%2e/%2e%2e/.env`)).status), "%2e%2e ถูก URL parser ย่อเป็น .. ออกจาก route (404) หรือถูก resolveInRoot ปฏิเสธ (400) — ต้องไม่ 200");
  assert.equal((await fetch(`${BASE}/api/jobs/${jobW.id}/files/.env`)).status, 403, "ไฟล์ค่าลับต้องถูกปฏิเสธแม้ไม่มีอยู่");
  assert.equal((await fetch(`${BASE}/api/jobs/${jobW.id}/files/files/none.png`)).status, 404);
  assert.equal((await fetch(`${BASE}/api/jobs/${jobW.id}/files/`)).status, 400);
  assert.equal((await fetch(`${BASE}/api/jobs/no-such-job/files/files/x.png`)).status, 404);
  assert.equal((await fetch(`${BASE}/api/jobs/${jobW.id}/files/result.md`)).status, 404, "โจทย์ workspace ไม่มี result.md บนดิสก์ (มีเฉพาะบนคลาวด์)");
  console.log("✅ workspace: .png + manifest.json ใน data/out, job.deliverables/task.deliverables/history/result, event toolFile, GET /api/jobs/:id/files (inline/download, กันพาธหลุด/ไฟล์ค่าลับ)");

  // ---------- โปรเจกต์ A: ไฟล์ใน .grock/out/<jobId>/files + result.md/job.json/tasks อ้างถึง ----------
  const dA = (await json(`/api/jobs/${jobA.id}`)).body;
  assert.ok(dA.job.deliverables?.length >= 1);
  const outA = path.join(rootA, ".grock", "out", jobA.id);
  const fA = dA.job.deliverables[0];
  assert.ok(fs.existsSync(path.join(outA, ...fA.path.split("/"))), "ไฟล์ภาพต้องอยู่ในโปรเจกต์");
  assert.ok(fs.existsSync(path.join(outA, "manifest.json")));
  const resultMd = fs.readFileSync(path.join(outA, "result.md"), "utf8");
  assert.ok(resultMd.includes("## ไฟล์ที่สร้าง") && resultMd.includes(`](${fA.path})`), "result.md ต้องมีส่วนไฟล์ที่สร้างและลิงก์ภาพ");
  const jobJson = JSON.parse(fs.readFileSync(path.join(outA, "job.json"), "utf8"));
  assert.equal(jobJson.deliverables[0].path, fA.path); assert.equal(jobJson.deliverables[0].url, undefined); assert.ok(jobJson.tasks.some((t) => t.deliverables?.includes(fA.path)));
  const taskMd = fs.readdirSync(path.join(outA, "tasks")).map((n) => fs.readFileSync(path.join(outA, "tasks", n), "utf8")).find((t) => t.includes("ไฟล์ที่สร้างในงานนี้"));
  assert.ok(taskMd && taskMd.includes(`../${fA.path}`), "tasks/*.md ต้องอ้างถึงภาพด้วยพาธสัมพัทธ์");
  const rA = await fetch(`${BASE}${fA.url}`);
  assert.equal(rA.status, 200); assert.equal(rA.headers.get("content-type"), "image/png"); await rA.arrayBuffer();
  assert.equal((await fetch(`${BASE}/api/jobs/${jobA.id}/files/result.md`)).status, 200);
  console.log("✅ โปรเจกต์: .png ใน .grock/out/<jobId>/files, result.md/job.json/tasks อ้างถึงไฟล์, เสิร์ฟได้");

  // ---------- โปรเจกต์ B (tools.image=false) และโจทย์ที่ไม่ขอภาพ → ไม่มีไฟล์ ----------
  const dB = (await json(`/api/jobs/${jobB.id}`)).body;
  assert.equal((dB.job.deliverables || []).length, 0, "โปรเจกต์ที่ปิด tools.image ต้องไม่มีภาพ");
  assert.ok(!fs.existsSync(path.join(rootB, ".grock", "out", jobB.id, "files")));
  assert.ok(!events.some((e) => e.type === "task.progress" && e.data.tool === "generate_image" && dB.tasks.some((t) => t.id === e.data.taskId)), "ต้องไม่จำลองเครื่องมือสร้างภาพในโปรเจกต์ที่ปิด");
  const dN = (await json(`/api/jobs/${jobN.id}`)).body;
  assert.equal((dN.job.deliverables || []).length, 0, "โจทย์ที่ไม่ขอภาพต้องไม่มีไฟล์");
  console.log("✅ ปิดต่อโปรเจกต์ (tools.image=false) และโจทย์ที่ไม่ต้องการภาพ → ไม่มีไฟล์");
  assert.ok(!/Error|TypeError|ReferenceError/.test(stderr), "stderr ของเซิร์ฟเวอร์ต้องไม่มี error:\n" + stderr);
} finally {
  es?.abort();
  child.kill();
}

// ---------- ล็อกอิน: โหมด token ต้องกั้น GET /api/jobs/:id/files เหมือน API อื่น ----------
{
  const PORT2 = await freePort(PORT + 1);
  const token = "e2e-dashboard-token-0123456789";
  const c2 = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env: { ...env, PORT: String(PORT2), DASHBOARD_TOKEN: token, STATE_DB: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  try {
    for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT2}/api/health`); if (r.status === 401 || r.ok) break; } catch {} await sleep(250); }
    assert.equal((await fetch(`http://127.0.0.1:${PORT2}/api/jobs/x/files/files/a.png`)).status, 401, "ไม่มีโทเคน → 401");
    assert.equal((await fetch(`http://127.0.0.1:${PORT2}/api/jobs/x/files/files/a.png`, { headers: { authorization: `Bearer ${token}` } })).status, 404, "มีโทเคน → ผ่านด่านล็อกอิน (ไม่พบโจทย์ = 404)");
    console.log("✅ โหมด token: ไฟล์ผลงานต้องล็อกอินก่อน");
  } finally {
    c2.kill();
  }
}
console.log("\ne2e-image ผ่านทั้งหมด");
