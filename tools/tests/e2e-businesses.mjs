// e2e-businesses.mjs — เซิร์ฟเวอร์จริงโหมด sim + state.db: ชุดธุรกิจ (docs/23-businesses.md)
//   ธุรกิจหลักมีความรู้/งานประจำ/ทริกเกอร์/กฎ/ทีม/โจทย์ → ส่งออกแม่แบบ (ไม่มีเนื้อหาความรู้) → สร้างธุรกิจจากแม่แบบ + แบบว่าง
//   สลับ = เซิร์ฟเวอร์เปิดตัวเองใหม่ (PID ใหม่) → ธุรกิจใหม่ไม่เห็นโจทย์/ความรู้ของธุรกิจเดิม + ได้โครงจากแม่แบบ (งานประจำ/ทริกเกอร์ปิดไว้)
//   สลับกลับ → ข้อมูลธุรกิจหลักยังอยู่ครบ · มีโจทย์ทำงานอยู่ = สลับไม่ได้ (409) · โทเคน jobs เรียก /api/businesses ไม่ได้ (403)
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const PORT = await freePort(3934);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-biz-"));
const TOKEN = "hermes-token-e2e-businesses-0123";

const env = { ...process.env, PORT: String(PORT), MODE: "sim", LOG_EVENTS: "0", GROCK_DATA_DIR: path.join(TMP, "data"), IMAGE_PROVIDER: "none", API_TOKENS: `hermes:${TOKEN}:jobs`, INTEGRATIONS: "0" };
for (const k of ["DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "ANTHROPIC_API_KEY", "STORAGE_PROVIDER", "MAX_USD_PER_JOB", "ROUTINES", "WEBHOOK_SECRET", "JOB_WEBHOOK_URL", "STATE_DB", "BUSINESS", "BUSINESS_DIR", "BUSINESS_RESTART", "TRIGGER_INBOX_DIR", "BACKUP_DIR", "GROCK_LOG_DIR"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let out = "";
child.stderr.on("data", (c) => (out += c));
child.stdout.on("data", (c) => (out += c));
const json = (p, init = {}) => fetch(`${BASE}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const send = (method, p, body, headers = {}) => json(p, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body ?? {}) });
const post = (p, body, headers) => send("POST", p, body, headers);
const put = (p, body) => send("PUT", p, body);
const health = async () => { try { const r = await fetch(`${BASE}/api/health`); return r.ok ? await r.json() : null; } catch { return null; } };
const waitBusiness = async (id, ms = 30_000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const h = await health(); if (h?.business?.id === id) return h; await sleep(250); } return null; };
const waitJob = async (id, statuses, ms = 30_000) => { const t0 = Date.now(); let d; while (Date.now() - t0 < ms) { d = (await json(`/api/jobs/${id}`)).body; if (statuses.includes(d.job?.status)) return d; await sleep(150); } return d; };
const jobGoals = async () => { const r = (await json("/api/jobs")).body; return (Array.isArray(r) ? r : r.jobs || []).map((j) => j.goal); };
let lastPid = null;

try {
  assert.ok(await waitBusiness("main"), "เซิร์ฟเวอร์เริ่มที่ธุรกิจหลัก");
  await post("/api/settings", { speed: 6 });

  // ---------- 1) ธุรกิจหลัก: ใส่ข้อมูลทุกส่วน ----------
  let r = await json("/api/knowledge");
  const sections = r.body.sections.map((s) => ({ id: s.id, title: s.title, body: s.id === "business" ? "ร้าน A ขายการ์ดสะสม ลูกค้าหลักคือนักสะสมวัยทำงาน" : "" }));
  r = await put("/api/knowledge", { rev: r.body.rev, sections });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await post("/api/routines", { name: "แผนคอนเทนต์ร้าน A", goal: "วางแผนโพสต์ 5 โพสต์สัปดาห์นี้", schedule: { kind: "weekly", time: "09:00", days: [1] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await post("/api/triggers", { type: "folder", name: "บิลเข้า", agentId: "fin-1", goal: "สรุปยอดบิลที่เข้ามา", folder: "bills" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await put("/api/approval-rules", { key: "generate_image", effect: "ask" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await post("/api/agents/mkt-1/config", { name: "ริน-การตลาด", duties: "ดูแลโพสต์ขายการ์ดและแคปชัน" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await post("/api/jobs", { goal: "งานลับของร้าน A: สรุปลูกค้าประจำ" });
  assert.equal(r.status, 202);
  assert.equal((await waitJob(r.body.job.id, ["done", "failed"])).job.status, "done");
  console.log("✅ ธุรกิจหลัก: ความรู้ งานประจำ ทริกเกอร์ กฎ ทีม และโจทย์ 1 รายการ");

  // ---------- 2) ส่งออกแม่แบบ: มีโครง ไม่มีเนื้อหา ----------
  r = await json("/api/businesses/pattern");
  assert.equal(r.body.kind, "grock-pattern");
  assert.ok(r.body.knowledge.some((s) => s.title === "ธุรกิจของเรา"), "มีหัวข้อความรู้");
  assert.ok(!JSON.stringify(r.body).includes("ร้าน A ขายการ์ด"), "ไม่มีเนื้อหาความรู้ในแม่แบบ");
  assert.ok(!JSON.stringify(r.body).includes("งานลับของร้าน A"), "ไม่มีโจทย์ในแม่แบบ");
  assert.equal(r.body.routines.length, 1); assert.equal(r.body.triggers.length, 1);
  assert.equal(r.body.approvalRules.generate_image, "ask");
  assert.equal(r.body.team.find((a) => a.id === "mkt-1").name, "ริน-การตลาด");
  const exported = r.body;
  r = await post("/api/businesses/pattern/check", { pattern: exported });
  assert.deepEqual([r.body.summary.routines, r.body.summary.triggers, r.body.summary.rules], [1, 1, 1]);
  r = await post("/api/businesses/pattern/check", { pattern: { kind: "something-else" } });
  assert.equal(r.status, 400);
  console.log("✅ ส่งออกแม่แบบ: หัวข้อความรู้ (ไม่มีเนื้อหา) งานประจำ ทริกเกอร์ กฎ ทีม — ไม่มีโจทย์/ข้อมูลลูกค้า · ตรวจไฟล์แม่แบบได้");

  // ---------- 3) สร้างธุรกิจ ----------
  r = await post("/api/businesses", { name: "Shop Two", note: "สาขาสอง", from: "current" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.business.id, "shop-two"); assert.equal(r.body.pattern.routines, 1);
  assert.ok(fs.existsSync(path.join(TMP, "businesses", "shop-two", "data", "pattern.pending.json")), "แม่แบบรอใช้ในโฟลเดอร์ของธุรกิจใหม่");
  r = await post("/api/businesses", { name: "ร้านสาม", from: "empty" });
  assert.equal(r.status, 201); assert.match(r.body.business.id, /^b-[0-9a-f]{6}$/); assert.equal(r.body.pattern, null);
  assert.equal((await post("/api/businesses", { name: "Shop Two" })).status, 409, "ชื่อซ้ำ");
  assert.equal((await post("/api/businesses", { name: "x", from: "file", pattern: { kind: "nope" } })).status, 400, "ไฟล์แม่แบบผิด");
  assert.equal((await post("/api/businesses", { name: "   " })).status, 400, "ไม่มีชื่อ");
  r = await json("/api/businesses");
  assert.deepEqual(r.body.businesses.map((b) => b.id).slice(0, 2), ["main", "shop-two"]);
  assert.equal(r.body.active.id, "main"); assert.equal(r.body.restart, "auto");
  lastPid = r.body.pid;
  assert.equal((await json("/api/businesses", { headers: { authorization: `Bearer ${TOKEN}` } })).status, 403, "โทเคน jobs ไม่มีสิทธิ์");
  console.log("✅ สร้างธุรกิจจากรูปแบบงานปัจจุบัน + แบบว่าง (id ภาษาไทย = b-xxxxxx) · ชื่อซ้ำ 409 · แม่แบบผิด 400 · โทเคน jobs 403");

  // ---------- 4) มีโจทย์ทำงานอยู่ = สลับไม่ได้ ----------
  await post("/api/settings", { speed: 0.25 });
  r = await post("/api/jobs", { goal: "โจทย์ที่ยังทำอยู่ตอนสลับ" });
  const busyJob = r.body.job.id;
  r = await post("/api/businesses/shop-two/activate", {});
  assert.equal(r.status, 409, JSON.stringify(r.body)); assert.match(r.body.error, /ยังมีโจทย์ทำงานอยู่/);
  await post("/api/settings", { speed: 6 });
  assert.equal((await waitJob(busyJob, ["done", "failed"], 60_000)).job.status, "done");
  assert.equal((await post("/api/businesses/main/activate", {})).status, 400, "เปิดอยู่แล้ว");
  console.log("✅ มีโจทย์ทำงานอยู่ → สลับไม่ได้ (409) · สลับไปธุรกิจที่เปิดอยู่ → 400");

  // ---------- 5) สลับไป Shop Two: เปิดตัวเองใหม่ + ข้อมูลแยก + ได้โครงจากแม่แบบ ----------
  r = await post("/api/businesses/shop-two/activate", {});
  assert.equal(r.status, 202); assert.equal(r.body.restart, "auto");
  assert.ok(await waitBusiness("shop-two"), `เปิด Shop Two หลังรีสตาร์ต\n${out.slice(-2000)}`);
  r = await json("/api/businesses");
  assert.notEqual(r.body.pid, lastPid, "เป็นโปรเซสใหม่"); lastPid = r.body.pid;
  assert.equal(r.body.active.id, "shop-two");
  assert.deepEqual(await jobGoals(), [], "ไม่เห็นโจทย์ของธุรกิจหลัก");
  const kb2 = (await json("/api/knowledge")).body;
  assert.ok(kb2.sections.some((s) => s.title === "ธุรกิจของเรา"), "ได้หัวข้อความรู้จากแม่แบบ");
  assert.ok(kb2.sections.every((s) => !s.body), "ความรู้ยังว่าง");
  const rt2 = (await json("/api/routines")).body.routines;
  assert.equal(rt2.length, 1); assert.equal(rt2[0].name, "แผนคอนเทนต์ร้าน A"); assert.equal(rt2[0].enabled, false, "งานประจำจากแม่แบบปิดไว้");
  const tr2 = (await json("/api/triggers")).body;
  assert.equal(tr2.triggers.length, 1); assert.equal(tr2.triggers[0].enabled, false, "ทริกเกอร์จากแม่แบบปิดไว้");
  assert.equal(path.resolve(tr2.inboxRoot), path.join(TMP, "businesses", "shop-two", "inbox"), "โฟลเดอร์ inbox ของธุรกิจเอง");
  assert.equal((await json("/api/approval-rules")).body.rules.generate_image, "ask");
  assert.equal((await json("/api/state")).body.agents.find((a) => a.id === "mkt-1").name, "ริน-การตลาด", "ทีมตามแม่แบบ");
  const dir2 = path.join(TMP, "businesses", "shop-two", "data");
  assert.ok(!fs.existsSync(path.join(dir2, "pattern.pending.json")) && fs.existsSync(path.join(dir2, "pattern.applied.json")), "ใช้แม่แบบครั้งเดียว");
  await post("/api/settings", { speed: 6 }); // ความเร็วจำลองไม่ข้ามการรีสตาร์ต
  r = await post("/api/jobs", { goal: "งานของร้านสอง: แคปชันโปรโมชัน" });
  assert.equal((await waitJob(r.body.job.id, ["done", "failed"], 60_000)).job.status, "done");
  assert.ok(fs.existsSync(path.join(dir2, "state.db")), "state.db อยู่ในโฟลเดอร์ของธุรกิจ");
  console.log("✅ สลับไป Shop Two: PID ใหม่ · ไม่เห็นโจทย์/ความรู้ของธุรกิจหลัก · ได้หัวข้อความรู้ งานประจำ (ปิด) ทริกเกอร์ (ปิด, inbox ของตัวเอง) กฎ และทีมจากแม่แบบ");

  // ---------- 6) สลับกลับ: ข้อมูลธุรกิจหลักยังอยู่ครบ ----------
  r = await post("/api/businesses/main/activate", {});
  assert.equal(r.status, 202);
  assert.ok(await waitBusiness("main"), `กลับธุรกิจหลัก\n${out.slice(-2000)}`);
  r = await json("/api/businesses"); assert.notEqual(r.body.pid, lastPid); lastPid = r.body.pid;
  const goals = await jobGoals();
  assert.ok(goals.includes("งานลับของร้าน A: สรุปลูกค้าประจำ"), "โจทย์เดิมยังอยู่ (state.db ของธุรกิจหลัก)");
  assert.ok(!goals.some((g) => g.includes("ร้านสอง")), "ไม่เห็นโจทย์ของ Shop Two");
  assert.match((await json("/api/knowledge")).body.sections.find((s) => s.id === "business").body, /ร้าน A ขายการ์ด/);
  assert.equal((await json("/api/routines")).body.routines[0].enabled, true, "งานประจำของธุรกิจหลักยังเปิดอยู่");
  assert.ok(!fs.existsSync(path.join(TMP, "data", "pattern.applied.json")), "ไม่แตะโฟลเดอร์ธุรกิจหลัก");
  const reg = JSON.parse(fs.readFileSync(path.join(TMP, "businesses", "registry.json"), "utf8"));
  assert.equal(reg.active, "main"); assert.equal(reg.list.length, 2);
  console.log("✅ สลับกลับธุรกิจหลัก: โจทย์ ความรู้ งานประจำเดิมอยู่ครบ ไม่ปนกับ Shop Two");

  // ---------- 7) แก้ชื่อธุรกิจที่เปิดอยู่ → ป้ายบนแดชบอร์ด ----------
  r = await put("/api/businesses/main", { name: "ร้านการ์ดสาขาหลัก" });
  assert.equal(r.status, 200); assert.equal((await health()).business.name, "ร้านการ์ดสาขาหลัก");
  assert.equal((await json("/api/state")).body.online.business.name, "ร้านการ์ดสาขาหลัก");
  console.log("✅ แก้ชื่อธุรกิจที่เปิดอยู่ → /api/health และ /api/state เห็นชื่อใหม่ทันที");
} catch (err) {
  console.error(out.slice(-3000));
  throw err;
} finally {
  child.kill();
  if (lastPid) { try { process.kill(lastPid); } catch { /* จบไปแล้ว */ } }
  await sleep(500);
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log("\nผ่านทั้งหมด (e2e businesses)");
