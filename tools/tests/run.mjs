#!/usr/bin/env node
// run.mjs — รันชุดเทสต์ทั้งหมดทีละไฟล์ (unit ก่อน e2e) ใช้: npm test  หรือ  node tools/tests/run.mjs [ชื่อไฟล์บางส่วน]  (npm run test:unit = test-*, npm run test:e2e = e2e-*)
// ไฟล์ test-templates / e2e-templates ใช้ node:test (รันตรง ๆ ได้ exit code 1 เมื่อมีเทสต์ล้ม) ไฟล์อื่นใช้ assert ธรรมดา
// ทุกเทสต์ใช้โฟลเดอร์ชั่วคราว (GROCK_DATA_DIR/โปรเจกต์ใน temp) ไม่แตะ data/ ของศูนย์ควบคุม และไม่เรียก API จริง
// (test-llm ใช้ fake-anthropic.mjs จำลอง Messages API แบบ SSE, test-image ใช้ fake server ของ openai/google/stability, e2e-image ใช้ภาพ placeholder)
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ALL = ["test-projects.mjs", "test-templates.mjs", "test-plan-rules.mjs", "test-review2.mjs", "test-apply.mjs", "test-hermes.mjs", "test-storage.mjs", "test-state-db.mjs", "test-auth.mjs", "test-image.mjs", "test-llm.mjs", "test-integrations.mjs", "test-backlog.mjs", "test-security.mjs", "test-approvals.mjs", "test-routines.mjs", "test-backup.mjs", "test-search.mjs", "test-knowledge.mjs", "test-uploads.mjs", "test-plan-review.mjs", "test-decisions.mjs", "test-triggers.mjs", "test-voice.mjs", "test-sim-result.mjs", "test-businesses.mjs", "test-interview.mjs", "test-brain.mjs", "test-routing.mjs", "test-image-codex.mjs", "test-image-kit.mjs", "e2e-projects.mjs", "e2e-templates.mjs", "e2e-apply.mjs", "e2e-hermes.mjs", "e2e-online.mjs", "e2e-image.mjs", "e2e-image-redo.mjs", "e2e-integrations.mjs", "e2e-backlog.mjs", "e2e-security.mjs", "e2e-approvals.mjs", "e2e-routines.mjs", "e2e-backup.mjs", "e2e-knowledge.mjs", "e2e-uploads.mjs", "e2e-plan-review.mjs", "e2e-decisions.mjs", "e2e-triggers.mjs", "e2e-voice.mjs", "e2e-businesses.mjs", "e2e-interview.mjs", "e2e-brain.mjs", "e2e-routing.mjs"];
const filter = process.argv.slice(2);
const files = filter.length ? ALL.filter((f) => filter.some((x) => f.includes(x))) : ALL;
const results = [];
for (const f of files) {
  const t0 = Date.now();
  process.stdout.write(`\n━━━ ${f} ━━━\n`);
  const r = spawnSync(process.execPath, [path.join(here, f)], { stdio: "inherit", env: { ...process.env, LOG_EVENTS: "0" } });
  results.push({ f, ok: r.status === 0, ms: Date.now() - t0 });
}
process.stdout.write("\n");
for (const r of results) process.stdout.write(`${r.ok ? "✅" : "❌"} ${r.f.padEnd(24)} ${(r.ms / 1000).toFixed(1)}s\n`);
const failed = results.filter((r) => !r.ok);
process.stdout.write(failed.length ? `\n${failed.length} ไฟล์ล้มเหลว\n` : "\nผ่านทั้งหมด\n");
process.exit(failed.length ? 1 : 0);
