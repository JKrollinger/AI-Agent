// e2e-routing.mjs — เซิร์ฟเวอร์จริงโหมด sim: สั่งงานที่ผู้จัดการคนเดียว แล้วกัปตันคัดแยกโจทย์เข้าโปรเจกต์เอง (docs/26-routing.md)
//   2 โปรเจกต์ (AssetX Estate / DivisionX Card) · ไม่เลือกโปรเจกต์ → ผูกตามโจทย์ + ผลงานอยู่ในโปรเจกต์นั้น · ไม่เกี่ยวโปรเจกต์ใด = งานทั่วไป
//   เข้าได้หลายโปรเจกต์ → ถามที่ "เรื่องที่รอคุณ" แล้วผูกตามที่เลือก · เลือกโปรเจกต์เอง / autoRoute: false = ไม่คัดแยก
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const freePort = (start) => new Promise((resolve) => { const tryPort = (p) => { const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => resolve(p))); }; tryPort(start); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-routing-"));
const DATA = path.join(TMP, "data");

// โปรเจกต์ลงทะเบียนในโฟลเดอร์ข้อมูลชั่วคราว (ตั้ง GROCK_DATA_DIR ก่อน import)
process.env.GROCK_DATA_DIR = DATA;
const P = await import("../../server/projects.js");
function makeProject(id, name, brief, keywords) {
  const dir = path.join(TMP, id);
  fs.mkdirSync(dir, { recursive: true });
  P.initPack(dir, { id, name });
  const f = path.join(dir, ".grock", "project.json");
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, "utf8")), keywords }, null, 2));
  fs.writeFileSync(path.join(dir, ".grock", "brief.md"), brief);
  return dir;
}
const AX = makeProject("assetx", "AssetX Estate", "# AssetX Estate\nอสังหาริมทรัพย์ รับขายฝาก จำนองที่ดิน", ["ขายฝาก", "จำนอง"]);
makeProject("dvx", "DivisionX Card", "# DivisionX\nตู้การ์ดสะสม", ["การ์ด"]);

const port = await freePort(3951);
const env = { ...process.env, PORT: String(port), MODE: "sim", LOG_EVENTS: "0", GROCK_DATA_DIR: DATA, STATE_DB: "0", IMAGE_PROVIDER: "none", ROUTINES: "0" };
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "API_TOKENS", "BRAIN", "AUTO_ROUTE", "BUSINESS"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (c) => (stderr += c));
child.stdout.on("data", () => {});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 120; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {} await sleep(250); }
const json = (p, init = {}) => fetch(`${base}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const post = (p, body) => json(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
const getJob = async (id) => { const r = await json(`/api/jobs/${id}`); return r.body.job || r.body; };
async function waitJob(id, pred = (j) => ["done", "failed", "cancelled"].includes(j.status), ms = 60_000) {
  const t0 = Date.now();
  for (;;) { const j = await getJob(id); if (pred(j)) return j; if (Date.now() - t0 > ms) throw new Error(`โจทย์ ${id} ไม่ถึงสถานะที่รอใน ${ms} ms (${j.status} ${JSON.stringify(j.routing)})`); await sleep(150); }
}

try {
  await post("/api/settings", { speed: 8 });

  // ---------- ผูกตามโจทย์ ----------
  let r = await post("/api/jobs", { goal: "ร่างโพสต์รับขายฝากที่ดิน ดอกเบี้ยโปร่งใส" });
  assert.equal(r.status, 202); assert.equal(r.body.job.routing?.status, "pending", "ไม่ได้เลือกโปรเจกต์ = กัปตันคัดแยก");
  let job = await waitJob(r.body.job.id);
  assert.equal(job.status, "done", JSON.stringify(job).slice(0, 400));
  assert.equal(job.project, "assetx");
  assert.equal(job.routing.status, "done"); assert.equal(job.routing.by, "rules"); assert.match(job.routing.reason, /ขายฝาก/);
  assert.ok(fs.existsSync(path.join(AX, ".grock", "out", job.id, "result.md")), "ผลงานอยู่ในโปรเจกต์ที่กัปตันเลือก");
  console.log("✅ ไม่เลือกโปรเจกต์ → กัปตันจัดเข้า AssetX ตามโจทย์ (เหตุผลอยู่ใน job.routing) · ผลงานเขียนใน .grock/out ของโปรเจกต์นั้น");

  // ---------- งานทั่วไป ----------
  r = await post("/api/jobs", { goal: "สรุปข่าวเศรษฐกิจวันนี้ 5 ข้อ" });
  job = await waitJob(r.body.job.id);
  assert.equal(job.status, "done"); assert.equal(job.project, null);
  assert.equal(job.routing.status, "done"); assert.equal(job.routing.project, null);
  console.log("✅ โจทย์ที่ไม่เกี่ยวโปรเจกต์ใด → งานทั่วไป (ไม่ผูกโปรเจกต์)");

  // ---------- ไม่แน่ใจ → ถามคน ----------
  r = await post("/api/jobs", { goal: "อัปเดตราคา ขายฝาก กับ การ์ด ประจำเดือน" });
  const jid = r.body.job.id;
  job = await waitJob(jid, (j) => j.routing?.status === "asking");
  assert.ok(job.routing.choices.includes("DivisionX Card (dvx)") && job.routing.choices.at(-1).startsWith("ไม่ผูกโปรเจกต์"));
  let reqs = [];
  for (let i = 0; i < 100 && !reqs.length; i++) { reqs = ((await json("/api/inbox")).body.requests || []).filter((q) => q.jobId === jid); await sleep(100); }
  assert.equal(reqs[0].kind, "question"); assert.match(reqs[0].question, /เป็นงานของโปรเจกต์ไหน/);
  const idx = reqs[0].choices.indexOf("DivisionX Card (dvx)");
  assert.equal((await post(`/api/inbox/${reqs[0].id}/answer`, { choice: idx })).status, 200);
  job = await waitJob(jid);
  assert.equal(job.status, "done"); assert.equal(job.project, "dvx"); assert.equal(job.routing.by, "user");
  console.log("✅ เข้าได้หลายโปรเจกต์ → ถามที่ “เรื่องที่รอคุณ” (ตัวเลือก = โปรเจกต์ + ไม่ผูกโปรเจกต์) → ผูกตามที่เลือก");

  // ---------- เลือกเอง / ปิดการคัดแยก ----------
  r = await post("/api/jobs", { goal: "ร่างโพสต์ขายฝาก", project: "dvx" });
  assert.equal(r.body.job.project, "dvx"); assert.equal(r.body.job.routing, null, "เลือกโปรเจกต์เอง = ไม่คัดแยก");
  r = await post("/api/jobs", { goal: "ร่างโพสต์ขายฝาก", autoRoute: false });
  assert.equal(r.body.job.project, null); assert.equal(r.body.job.routing, null, "autoRoute: false = งานทั่วไปแน่นอน");
  await waitJob(r.body.job.id);
  console.log("✅ เลือกโปรเจกต์เอง หรือ autoRoute: false → ไม่คัดแยก");
} catch (err) {
  console.error(stderr.slice(-3000));
  throw err;
} finally {
  child.kill();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e routing)");
