// e2e-brain.mjs — เซิร์ฟเวอร์จริงโหมด LIVE โดยไม่มี API key: สมองเป็น claude/codex CLI จำลอง (docs/25-brain.md)
//   MODE=auto + BRAIN=claude-cli,codex-cli → เริ่มเป็น LIVE · /api/health + /api/state บอกสมอง · โจทย์วิ่งครบ (วางแผน → ทำ → QA → รวมผล) ด้วย claude ต้นทุน 0
//   claude โควตาหมดกลางทาง → พัก + บันทึกกิจกรรม + โจทย์ถัดไปเสร็จด้วย codex · CLI ไม่เคยได้รับ ANTHROPIC_API_KEY · สลับ SIM/LIVE ได้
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-e2e-brain-"));
const CTL = path.join(TMP, "ctl.txt");
const LOG = path.join(TMP, "cli-calls.jsonl");
const LOGDIR = path.join(TMP, "logs");
fs.writeFileSync(CTL, "ok ok\n");

const port = await freePort(3941);
const env = {
  ...process.env, PORT: String(port), MODE: "auto", LOG_EVENTS: "1", GROCK_LOG_DIR: LOGDIR, GROCK_DATA_DIR: path.join(TMP, "data"), STATE_DB: "0", IMAGE_PROVIDER: "none",
  BRAIN: "claude-cli,codex-cli", CLAUDE_BIN: path.join(ROOT, "tools", "tests", "fake-brain-claude.mjs"), CODEX_BIN: path.join(ROOT, "tools", "tests", "fake-brain-codex.mjs"),
  FAKE_BRAIN_CTL: CTL, FAKE_BRAIN_LOG: LOG, ROUTINES: "0",
};
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "DASHBOARD_TOKEN", "DASHBOARD_PASSWORD", "AUTH", "AUTH_PASSWORD", "ALLOWED_HOSTS", "HOST", "STORAGE_PROVIDER", "JOB_WEBHOOK_URL", "API_TOKENS", "CODEX_MODEL", "BRAIN_CLAUDE_MODEL", "BUSINESS"]) delete env[k];
const child = spawn(process.execPath, ["server/index.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
let stdout = "", stderr = "";
child.stdout.on("data", (c) => (stdout += c));
child.stderr.on("data", (c) => (stderr += c));
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 120; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch {} await sleep(250); }
const json = (p, init = {}) => fetch(`${base}${p}`, init).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const post = (p, body) => json(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
async function waitJob(id, ms = 60_000) {
  const t0 = Date.now();
  for (;;) {
    const r = await json(`/api/jobs/${id}`);
    const job = r.body.job || r.body;
    if (["done", "failed", "cancelled"].includes(job.status)) return job;
    if (Date.now() - t0 > ms) throw new Error(`โจทย์ ${id} ไม่จบใน ${ms} ms (สถานะ ${job.status})`);
    await sleep(200);
  }
}
const cliCalls = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

try {
  // ---------- เริ่มเป็น LIVE ด้วยสมองแบบ CLI ----------
  let r = await json("/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.body.mode, "live", "MODE=auto + CLI ที่ล็อกอินแล้ว = LIVE โดยไม่มี API key");
  assert.equal(r.body.liveAvailable, true);
  assert.deepEqual(r.body.brain.order, ["claude-cli", "codex-cli"]);
  assert.equal(r.body.brain.active, "claude-cli");
  assert.ok(r.body.brain.providers.every((p) => p.available), JSON.stringify(r.body.brain));
  const st = await json("/api/state");
  assert.equal(st.body.online.brain.active, "claude-cli");
  assert.match(stdout, /🧠 สมอง \(BRAIN=claude-cli,codex-cli\): Claude \(แพ็กเกจ\) ✓/);
  console.log("✅ เริ่มเป็น LIVE (BRAIN=claude-cli,codex-cli) · /api/health + /api/state บอกสมองที่ใช้ · log ตอนเริ่ม");

  // ---------- โจทย์วิ่งครบด้วย claude ----------
  r = await post("/api/jobs", { goal: "สรุปภาพรวมตลาดขายฝากที่ดินเดือนนี้" });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  let job = await waitJob(r.body.job.id);
  assert.equal(job.status, "done", JSON.stringify(job).slice(0, 600));
  assert.equal(job.costUsd || 0, 0, "ใช้โควตาแพ็กเกจ ไม่คิดเงิน");
  const res = await fetch(`${base}/api/jobs/${job.id}/result`).then((x) => x.text()).catch(() => "");
  assert.ok(/fake claude/.test(JSON.stringify(job)) || /fake claude/.test(res), "ผลงานมาจาก claude (จำลอง)");
  let calls = cliCalls();
  assert.ok(calls.length >= 3, `เรียก CLI ${calls.length} ครั้ง (วางแผน/ทำ/ตรวจ/รวมผล)`);
  assert.ok(calls.every((c) => c.cli === "claude"));
  assert.ok(calls.some((c) => c.argv.includes("--json-schema")), "แผนของกัปตัน/ผลตรวจ QA ใช้โครง JSON");
  console.log(`✅ โจทย์วิ่งครบด้วย claude CLI (${calls.length} คำขอ: วางแผน → ทำ → QA → รวมผล) · ต้นทุน $0`);

  // ---------- claude โควตาหมด → codex ----------
  fs.writeFileSync(CTL, "quota ok\n");
  const n0 = calls.length;
  r = await post("/api/jobs", { goal: "ร่างโพสต์ประกาศรับขายฝากที่ดิน" });
  job = await waitJob(r.body.job.id);
  assert.equal(job.status, "done", JSON.stringify(job).slice(0, 600));
  calls = cliCalls().slice(n0);
  assert.equal(calls[0].cli, "claude"); assert.equal(calls[1].cli, "codex");
  assert.ok(calls.slice(1).every((c) => c.cli === "codex"), "ระหว่างพัก ไม่เรียก claude อีก");
  r = await json("/api/health");
  assert.equal(r.body.brain.active, "codex-cli");
  assert.equal(r.body.brain.providers[0].coolingUntil, 1_900_000_000_000);
  const events = fs.readFileSync(path.join(LOGDIR, "events.jsonl"), "utf8");
  assert.match(events, /Claude \(แพ็กเกจ\) โควตาหมด — พักถึง/);
  assert.match(events, /brain\.updated/);
  console.log(`✅ claude โควตาหมด → พักถึงเวลารีเซ็ต + บันทึกกิจกรรม + event brain.updated · โจทย์เสร็จด้วย codex (${calls.length - 1} คำขอ)`);

  // ---------- ความปลอดภัย + สลับโหมด ----------
  assert.ok(cliCalls().every((c) => !c.hasApiKey), "CLI ไม่เคยได้รับคีย์ API");
  assert.equal((await post("/api/mode", { mode: "sim" })).status, 200);
  assert.equal((await json("/api/health")).body.mode, "sim");
  assert.equal((await post("/api/mode", { mode: "live" })).status, 200, "เปิด LIVE ได้โดยไม่มี API key");
  console.log("✅ CLI ไม่ได้รับ ANTHROPIC_API_KEY · สลับ SIM/LIVE ได้ด้วยสมองแบบ CLI");
} catch (err) {
  console.error(stderr.slice(-3000));
  console.error(stdout.slice(-2000));
  throw err;
} finally {
  child.kill();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (e2e brain)");
