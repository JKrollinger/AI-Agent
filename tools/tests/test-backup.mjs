// test-backup.mjs — unit: สำรอง/กู้คืน (server/backup.js) + audit CSV (server/export.js) + คำสั่ง CLI — docs/16-data.md
//   สำรอง state.db ผ่าน SQLite backup + *.json ยกเว้น secrets.json, manifest sha256, ตรวจเจอไฟล์ถูกแก้, พาธหลุดใน manifest ถูกปฏิเสธ,
//   กู้คืน (ลบ WAL เก่า, ไม่แตะ secrets.json, สำรองของเดิมก่อน), CLI backup --verify / restore ปฏิเสธเมื่อเซิร์ฟเวอร์เปิด,
//   CSV: BOM + CRLF, กันสูตร (=,+,-,@), ข้าม event ถี่/เก่าเกินช่วง
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawnSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-backup-"));
const DATA = path.join(TMP, "data");
const BK = path.join(TMP, "backups");
process.env.GROCK_DATA_DIR = DATA;
process.env.BACKUP_DIR = BK;
process.env.LOG_EVENTS = "0"; // export.js โหลด bus.js — ห้ามเขียน logs/ ของศูนย์ควบคุม
process.env.GROCK_LOG_DIR = path.join(TMP, "logs");
const B = await import("../../server/backup.js");
const { openStateDb } = await import("../../server/state-db.js");
const X = await import("../../server/export.js");

try {
  // ---------- ข้อมูลตั้งต้น ----------
  const db = await openStateDb();
  for (let i = 1; i <= 3; i++) db.saveJob({ id: `job-${i}`, goal: `โจทย์ ${i}`, status: "done", createdAt: 1000 + i, finishedAt: 2000 + i, taskIds: [`task-${i}`] });
  db.saveTask({ id: "task-1", jobId: "job-1", status: "done", title: "งาน" });
  db.close();
  fs.writeFileSync(path.join(DATA, "backlog.json"), JSON.stringify({ items: { a: { title: "งานค้าง A" } } }));
  fs.writeFileSync(path.join(DATA, "routines.json"), JSON.stringify({ routines: [] }));
  fs.writeFileSync(path.join(DATA, "secrets.json"), JSON.stringify({ secrets: { BRAVE_API_KEY: { value: "sekret-value-123" } } }));
  fs.mkdirSync(path.join(DATA, "out", "job-1"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "out", "job-1", "result.md"), "# ผลงาน");

  // ---------- สำรอง + ตรวจ ----------
  const b1 = await B.createBackup({ now: Date.UTC(2026, 9, 28, 1, 2, 3) });
  const names = b1.manifest.files.map((f) => f.path);
  assert.deepEqual(names, ["data/backlog.json", "data/routines.json", "data/state.db"]);
  assert.ok(!fs.existsSync(path.join(b1.dir, "data", "secrets.json")));
  assert.deepEqual(b1.manifest.counts, { jobs: 3, tasks: 1 });
  assert.ok(b1.manifest.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256) && f.bytes > 0));
  assert.match(path.basename(b1.dir), /^grock-\d{8}-\d{6}$/);
  let v = await B.verifyBackup(b1.dir);
  assert.equal(v.ok, true); assert.deepEqual(v.counts, { jobs: 3, tasks: 1 });
  const all = await B.createBackup({ all: true });
  assert.ok(all.manifest.files.some((f) => f.path === "data/out/job-1/result.md"));
  assert.equal(B.listBackups().length, 2);
  console.log("✅ สำรอง: state.db (SQLite backup, 3 โจทย์) + *.json ไม่รวม secrets.json, sha256, --all รวม data/out, รายการชุดสำรอง");

  // ---------- ไฟล์ถูกแก้ / manifest อันตราย ----------
  fs.appendFileSync(path.join(b1.dir, "data", "backlog.json"), " ");
  v = await B.verifyBackup(b1.dir);
  assert.equal(v.ok, false); assert.match(v.errors.join(), /backlog\.json/);
  await assert.rejects(B.restoreBackup(b1.dir), /ไม่ผ่านการตรวจ/);
  const evil = path.join(BK, "evil");
  fs.mkdirSync(evil, { recursive: true });
  for (const p of ["data/../outside.json", "/etc/passwd", "data/secrets.json"]) {
    fs.writeFileSync(path.join(evil, "manifest.json"), JSON.stringify({ format: B.BACKUP_FORMAT, files: [{ path: p, bytes: 1, sha256: "0" }] }));
    await assert.rejects(B.verifyBackup(evil), /ไม่อนุญาต/, p);
  }
  await assert.rejects(B.verifyBackup(path.join(TMP, "nope")), /ไม่ใช่โฟลเดอร์ชุดสำรอง/);
  console.log("✅ ตรวจ: ไฟล์ถูกแก้ → ไม่ผ่านและไม่กู้คืน, manifest ที่ชี้นอกโฟลเดอร์/secrets.json ถูกปฏิเสธ");

  // ---------- กู้คืน ----------
  const b2 = await B.createBackup({ label: "clean" });
  for (const f of ["backlog.json", "routines.json", "state.db"]) fs.rmSync(path.join(DATA, f), { force: true });
  fs.writeFileSync(path.join(DATA, "state.db-wal"), "WAL เก่าที่ไม่เข้ากับฐานใหม่");
  let r = await B.restoreBackup(b2.dir);
  assert.equal(r.restored, 3); assert.equal(r.safetyDir, null); // ไม่มีข้อมูลเดิม (นอกจาก secrets) ให้สำรอง
  assert.ok(!fs.existsSync(path.join(DATA, "state.db-wal")));
  assert.match(fs.readFileSync(path.join(DATA, "secrets.json"), "utf8"), /sekret-value-123/); // คีย์ลับปัจจุบันไม่ถูกแตะ
  const db2 = await openStateDb();
  assert.equal(db2.count().jobs, 3); db2.close();
  fs.writeFileSync(path.join(DATA, "backlog.json"), JSON.stringify({ items: {} })); // แก้หลังกู้คืน
  r = await B.restoreBackup(b2.dir);
  assert.ok(r.safetyDir && path.basename(r.safetyDir).startsWith("pre-restore-"));
  assert.match(fs.readFileSync(path.join(DATA, "backlog.json"), "utf8"), /งานค้าง A/);
  assert.match(fs.readFileSync(path.join(r.safetyDir, "data", "backlog.json"), "utf8"), /"items":\{\}/);
  console.log("✅ กู้คืน: ลบ WAL เก่า, จำนวนโจทย์ตรง, secrets.json ไม่ถูกแตะ, สำรองของเดิมเป็น pre-restore-… ก่อนเขียนทับ");

  // ---------- CLI ----------
  const cliEnv = (url) => ({ ...process.env, GROCK_DATA_DIR: DATA, BACKUP_DIR: BK, GROCK_URL: url, GROCK_TOKEN: "", DASHBOARD_TOKEN: "" });
  const dead = "http://127.0.0.1:9";
  let c = spawnSync(process.execPath, ["tools/grock.mjs", "backup", "--verify"], { cwd: ROOT, env: cliEnv(dead), encoding: "utf8" });
  assert.equal(c.status, 0, c.stderr); assert.match(c.stdout, /^OK .+grock-\d{8}-\d{6}/); assert.match(c.stdout, /3 โจทย์ \/ 1 งาน · ตรวจ sha256/);
  const cliDir = c.stdout.split("\n")[0].slice(3).trim();
  c = spawnSync(process.execPath, ["tools/grock.mjs", "verify-backup", cliDir], { cwd: ROOT, env: cliEnv(dead), encoding: "utf8" });
  assert.equal(c.status, 0, c.stderr); assert.match(c.stdout, /^OK /);
  // เซิร์ฟเวอร์ยังเปิดอยู่ → restore ปฏิเสธ
  const fake = http.createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); });
  await new Promise((ok) => fake.listen(0, "127.0.0.1", ok));
  const upUrl = `http://127.0.0.1:${fake.address().port}`;
  const runCli = (args, env) => new Promise((ok) => { const p = spawn(process.execPath, ["tools/grock.mjs", ...args], { cwd: ROOT, env }); let o = "", e = ""; p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (e += d)); p.on("close", (code) => ok({ status: code, stdout: o, stderr: e })); });
  c = await runCli(["restore", cliDir], cliEnv(upUrl));
  assert.equal(c.status, 1); assert.match(c.stderr, /ยังเปิดอยู่/);
  fake.close();
  c = spawnSync(process.execPath, ["tools/grock.mjs", "restore", cliDir], { cwd: ROOT, env: cliEnv(dead), encoding: "utf8" });
  assert.equal(c.status, 0, c.stderr); assert.match(c.stdout, /^OK กู้คืน 3 ไฟล์/); assert.match(c.stdout, /pre-restore-/);
  c = spawnSync(process.execPath, ["tools/grock.mjs", "backups"], { cwd: ROOT, env: cliEnv(dead), encoding: "utf8" });
  assert.equal(c.status, 0); assert.match(c.stdout, /pre-restore-/);
  console.log("✅ CLI: backup --verify พิมพ์ OK <path>, verify-backup, restore ปฏิเสธเมื่อเซิร์ฟเวอร์เปิด / สำเร็จเมื่อปิด, backups");

  // ---------- audit CSV ----------
  const now = Date.UTC(2026, 9, 28, 5, 0, 0);
  const evs = [
    { id: 1, ts: now - 40 * 86_400_000, type: "log", data: { message: "เก่าเกินช่วง" } },
    { id: 2, ts: now - 3600_000, type: "log", data: { message: "🔓 ล็อกอินสำเร็จจาก 1.2.3.4" } },
    { id: 3, ts: now - 3000_000, type: "task.progress", data: { task: { id: "t" } } },
    { id: 4, ts: now - 2000_000, type: "integration.call", data: { id: "fetch", tool: "fetch", ok: false, ms: 12, args: '{"url":"=HYPERLINK(\\"http://x\\")"}', error: "boom", jobId: "job-9", taskId: "task-9", agentId: "researcher" } },
    { id: 5, ts: now - 1000_000, type: "job.completed", data: { job: { id: "job-9", goal: "สรุป \"ยอดขาย\"\nบรรทัดสอง", status: "done" } } },
  ];
  const evFile = path.join(TMP, "events.jsonl");
  fs.writeFileSync(evFile, evs.map((e) => JSON.stringify(e)).join("\n") + "\n{ไม่ใช่ json\n");
  const out = await X.auditCsv({ file: evFile, days: 30, now });
  assert.equal(out.rows, 3);
  assert.ok(out.csv.startsWith("﻿\"เวลา\",\"ประเภท\""));
  assert.ok(out.csv.includes("\r\n")); assert.ok(!/[^\r]\n/.test(out.csv));
  assert.match(out.csv, /"2026-10-28 11:00:00","log","","🔓 ล็อกอินสำเร็จจาก 1\.2\.3\.4"/); // เวลาไทย
  assert.match(out.csv, /"fetch: fetch \{""url"":""=HYPERLINK/); // ไม่ได้ขึ้นต้นช่อง → ไม่ต้องเติม '
  assert.match(out.csv, /"สรุป ""ยอดขาย"" ⏎ บรรทัดสอง"/);
  assert.ok(!out.csv.includes("เก่าเกินช่วง") && !out.csv.includes("task.progress"));
  assert.equal(X.csvCell("=1+1"), `"'=1+1"`); assert.equal(X.csvCell("-cmd"), `"'-cmd"`); assert.equal(X.csvCell("@SUM(A1)"), `"'@SUM(A1)"`); assert.equal(X.csvCell("ปกติ"), `"ปกติ"`);
  const capped = await X.auditCsv({ file: evFile, days: 30, now, maxRows: 1 });
  assert.equal(capped.rows, 1); assert.equal(capped.truncated, true);
  const none = await X.auditCsv({ file: path.join(TMP, "missing.jsonl") });
  assert.equal(none.rows, 0); assert.ok(none.csv.startsWith("﻿"));
  console.log("✅ audit CSV: BOM + CRLF, เวลาไทย, ข้าม event ถี่/เก่า/เสีย, escape เครื่องหมายคำพูด/ขึ้นบรรทัด, กันสูตร, จำกัดจำนวนแถว");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (backup)");
