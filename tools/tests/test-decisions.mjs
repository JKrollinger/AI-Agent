// test-decisions.mjs — unit: การ์ดตัดสินใจรวม (server/decisions.js) + ตรวจข้อเท็จจริง (server/factcheck.js) — docs/20-decisions.md
//   คำแนะนำต้องอยู่ในปุ่มที่เรื่องนั้นมีจริง (ไม่มี always), คำตอบตรงตัวเลือก → choice, เรื่องรอครบ 5 แบบ, SIM แนะนำตามกติกาตายตัว,
//   ทำตามคำแนะนำตรวจซ้ำและไม่หยุดเมื่อรายการหนึ่งล้ม · ผลตรวจข้อเท็จจริง: verdict นอกชุด → ตรวจไม่ได้, ลิงก์เฉพาะ http(s), ≤ 12 ข้อ
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-test-decisions-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
const D = await import("../../server/decisions.js");
const F = await import("../../server/factcheck.js");
const { state, createJob, createTask } = await import("../../server/state.js");
const approvals = await import("../../server/approvals.js");

try {
  // ---------- validateRecommendation ----------
  const ap = { kind: "approval", actions: ["once", "deny"] };
  assert.deepEqual(D.validateRecommendation(ap, { action: "deny", reason: "เสี่ยง" }), { action: "deny", reason: "เสี่ยง" });
  assert.equal(D.validateRecommendation(ap, { action: "always" }), null, "ไม่มีอนุญาตเสมอในการ์ดรวม");
  assert.equal(D.validateRecommendation(ap, { action: "none" }), null);
  assert.equal(D.validateRecommendation(ap, null), null);
  const q = { kind: "question", actions: ["answer"], choices: ["ก", "ข"] };
  assert.deepEqual(D.validateRecommendation(q, { action: "answer", answer: "ข", reason: "" }), { action: "answer", answer: "ข", choice: 1, reason: "" });
  assert.deepEqual(D.validateRecommendation(q, { action: "answer", answer: "อื่น ๆ", reason: "r" }), { action: "answer", answer: "อื่น ๆ", reason: "r" });
  assert.equal(D.validateRecommendation(q, { action: "answer", answer: "   " }), null, "คำตอบว่าง = ตัดสินเอง");

  // ---------- pendingItems: 5 แบบ ----------
  const job = createJob("เปิดร้านใหม่");
  job.status = "plan_review"; job.draftPlan = { tasks: [{ title: "วิจัย", role: "researcher" }], at: 1 };
  const job2 = createJob("ทำเว็บ"); job2.status = "done"; job2.git = { status: "pending", branch: "grock/x", remote: "origin" };
  const t = createTask({ jobId: job2.id, seq: 1, title: "แก้ไฟล์", description: "", role: "coder" });
  t.patch = { status: "pending", files: [{ path: "a.js" }, { path: "b.js" }], agentName: "นักพัฒนา" };
  const pa = approvals.request({ kind: "approval", jobId: job.id, taskId: "t1", agentId: "res-1", tool: "fetch__get", toolLabel: "Fetch", integration: "fetch", summary: "url=https://x" });
  const pq = approvals.request({ kind: "question", jobId: job.id, taskId: "t2", agentId: "mkt-1", question: "งบเท่าไร", choices: ["5k", "10k"] });
  const items = D.pendingItems();
  assert.deepEqual(items.map((x) => x.kind).sort(), ["approval", "patch", "plan", "push", "question"]);
  assert.match(items.find((x) => x.kind === "approval").detail, /เปิดเว็บ\/เขียน\/ส่งข้อมูลออกได้/, "บอกว่าระบบเสี่ยง");
  assert.match(items.find((x) => x.kind === "patch").title, /patch 2 ไฟล์/);

  // ---------- createDigest (SIM): กติกาตายตัว ----------
  const dg = await D.createDigest({ live: false });
  const rec = (k) => dg.items.find((x) => x.kind === k).recommendation;
  assert.equal(dg.simulated, true);
  assert.equal(rec("approval").action, "deny", "fetch อยู่ในกลุ่มเสี่ยง → ปฏิเสธ");
  assert.deepEqual([rec("question").action, rec("question").choice], ["answer", 0]);
  assert.equal(rec("plan").action, "approve");
  assert.equal(rec("patch"), null); assert.equal(rec("push"), null);

  // ---------- createDigest (LIVE ปลอม): ค่านอกปุ่มถูกทิ้ง, โมเดลล่ม = 503 ----------
  const fake = (out) => async () => ({ text: JSON.stringify(out), usage: { input_tokens: 10, output_tokens: 10 }, model: "claude-opus-5-5" });
  const live = await D.createDigest({ live: true, call: fake({ summary: "ส", items: [{ ref: items.find((x) => x.kind === "push").ref, action: "apply", reason: "ผิดชนิด" }, { ref: items.find((x) => x.kind === "patch").ref, action: "reject", reason: "ไม่มี QA" }] }) });
  assert.equal(live.items.find((x) => x.kind === "push").recommendation, null, "apply ใช้กับ push ไม่ได้");
  assert.equal(live.items.find((x) => x.kind === "patch").recommendation.action, "reject");
  await assert.rejects(D.createDigest({ live: true, call: async () => { throw new Error("overloaded"); } }), (e) => e.status === 503);
  await assert.rejects(D.createDigest({ live: true, call: async () => ({ text: "ไม่ใช่ JSON" }) }), (e) => e.status === 503);

  // ---------- applyDecisions ----------
  const calls = [];
  const handlers = { approval: (id, r) => calls.push(["approval", id, r.action]), question: (id, r) => calls.push(["question", id, r.choice]), plan: () => { throw new Error("แผนเปลี่ยนแล้ว"); }, patch: () => calls.push(["patch"]), push: () => calls.push(["push"]) };
  const res = D.applyDecisions([
    { ref: items.find((x) => x.kind === "plan").ref, action: "approve" },
    { ref: items.find((x) => x.kind === "approval").ref, action: "once" },
    { ref: items.find((x) => x.kind === "question").ref, action: "answer", choice: 1 },
    { ref: items.find((x) => x.kind === "push").ref, action: "apply" },
    { ref: "req:nope", action: "once" },
  ], { handlers });
  assert.deepEqual(res.map((r) => r.ok), [false, true, true, false, false]);
  assert.match(res[0].error, /แผนเปลี่ยนแล้ว/); assert.match(res[3].error, /ใช้กับเรื่องนี้ไม่ได้/); assert.match(res[4].error, /ไม่รออยู่แล้ว/);
  assert.deepEqual(calls, [["approval", items.find((x) => x.kind === "approval").id, "once"], ["question", items.find((x) => x.kind === "question").id, 1]]);
  assert.throws(() => D.applyDecisions([], { handlers }), /ไม่มีรายการ/);
  approvals._resetForTests();
  await Promise.allSettled([pa, pq]);
  console.log("✅ decisions: ปุ่มที่มีจริงเท่านั้น · เรื่องรอ 5 แบบ · SIM กติกาตายตัว · LIVE ค่านอกปุ่มถูกทิ้ง/ล่ม 503 · ทำตามคำแนะนำตรวจซ้ำและไม่หยุดเมื่อล้ม");

  // ---------- factcheck ----------
  const claims = F.sanitizeClaims([
    { claim: "ก", verdict: "supported", evidence: "e", sources: ["https://a.example/x", "javascript:alert(1)", "ความรู้บริษัท: ธุรกิจ", "ftp://x"] },
    { claim: "ข", verdict: "true", evidence: "", sources: "ไม่ใช่อาร์เรย์" },
    { claim: "", verdict: "refuted" },
    ...Array.from({ length: 20 }, (_, i) => ({ claim: `c${i}`, verdict: "refuted", evidence: "", sources: [] })),
  ]);
  assert.deepEqual(claims[0].sources, ["https://a.example/x", "ความรู้บริษัท: ธุรกิจ"]);
  assert.equal(claims[1].verdict, "unverifiable"); assert.deepEqual(claims[1].sources, []);
  assert.ok(claims.length <= F.FACTCHECK_MAX_CLAIMS);
  assert.deepEqual(F.countsOf([{ verdict: "supported" }, { verdict: "refuted" }, { verdict: "refuted" }]), { supported: 1, refuted: 2, unverifiable: 0 });
  const sim = F.simClaims("# หัวข้อ\nยอดขายโต 12% ในปี 2025 ตาม https://x.example/r\nข้อความทั่วไปไม่มีตัวเลขเลย\n- ราคา 120 บาทต่อแก้ว");
  assert.equal(sim.length, 2); assert.ok(sim.every((c) => c.verdict === "unverifiable")); assert.deepEqual(sim[0].sources, ["https://x.example/r"]);
  assert.throws(() => F.startFactCheck("job-ไม่มี", { live: false }), (e) => e.status === 404);
  assert.throws(() => F.startFactCheck(job.id, { live: false }), (e) => e.status === 409, "ยังไม่เสร็จ");
  console.log("✅ factcheck: verdict นอกชุด → ตรวจไม่ได้ · ลิงก์เฉพาะ http(s)/ความรู้บริษัท · ≤ 12 ข้อ · SIM เลือกประโยคที่มีตัวเลข/ลิงก์ · ยังไม่เสร็จ 409");
} finally {
  state.jobs.clear(); state.tasks.clear();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("\nผ่านทั้งหมด (decisions)");
