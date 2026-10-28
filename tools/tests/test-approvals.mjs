// test-approvals.mjs — unit: net-guard.js (กัน SSRF ของ HTTP MCP / webhook) + approvals.js (กฎอนุมัติ, คำขอที่รอคน, ห่อเครื่องมือ, ask_human)
//   ไม่ใช้เครือข่ายจริง: lookup จำลอง · เวลารอสั้นด้วย timeoutMs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-approvals-unit-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.LOG_EVENTS = "0";
const G = await import(new URL("../../server/net-guard.js", import.meta.url).href);
const W = await import(new URL("../../server/webhook.js", import.meta.url).href);
const A = await import(new URL("../../server/approvals.js", import.meta.url).href);
const { bus } = await import(new URL("../../server/bus.js", import.meta.url).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const blocked = async (p) => { try { await p; return null; } catch (e) { return e; } };
const keepAlive = setInterval(() => {}, 1000); // ตัวจับเวลาหมดอายุของคำขอเป็น unref (ในเซิร์ฟเวอร์จริง HTTP server ค้ำ event loop ไว้)

try {
  // ---------- net-guard ----------
  for (const u of ["http://127.0.0.1:3789/api/state", "http://localhost/x", "http://[::1]/", "http://10.0.0.5/", "http://172.20.1.1/", "http://192.168.1.10/", "http://169.254.169.254/latest/meta-data", "http://100.64.0.1/", "http://0.0.0.0/", "http://0x7f000001/", "http://2130706433/", "http://[::ffff:127.0.0.1]/", "http://[fd00::1]/", "http://[fe80::1]/", "http://printer.local/", "http://db.internal/", "http://metadata.google.internal/"]) {
    const e = await blocked(G.checkUrl(u));
    assert.ok(e instanceof G.NetGuardError, `ต้องปฏิเสธ ${u}`);
  }
  for (const [u, why] of [["https://u:p@example.com/", "ชื่อผู้ใช้"], ["ftp://example.com/", "http"], ["javascript:alert(1)", "http"], ["not a url", "ไม่ถูกต้อง"]]) {
    const e = await blocked(G.checkUrl(u)); assert.ok(e && e.message.includes(why), `${u} → ${e?.message}`);
  }
  const pub = async () => [{ address: "93.184.216.34", family: 4 }];
  assert.equal((await G.checkUrl("https://api.example.com/mcp", { lookup: pub })).hostname, "api.example.com");
  assert.ok(await blocked(G.checkUrl("https://evil.example/", { lookup: async () => [{ address: "93.184.216.34" }, { address: "10.1.2.3" }] })), "ชื่อที่ resolve ได้ทั้งสาธารณะและภายใน → ปฏิเสธ");
  assert.ok(await blocked(G.checkUrl("https://gone.example/", { lookup: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); } })));
  assert.equal((await G.checkUrl("http://127.0.0.1:9000/mcp", { allowPrivate: ["127.0.0.1:9000"] })).port, "9000", "ยกเว้นโฮสต์:พอร์ตที่ระบุ");
  assert.ok(await blocked(G.checkUrl("http://127.0.0.1:9001/mcp", { allowPrivate: ["127.0.0.1:9000"] })), "พอร์ตอื่นไม่ได้รับยกเว้น");
  assert.ok(await G.checkUrl("http://mcp.lan:8080/", { allowPrivate: ["mcp.lan"], lookup: async () => [{ address: "192.168.1.20" }] }), "ยกเว้นโฮสต์ = ทุกพอร์ต");
  assert.ok(await blocked(G.checkUrl("http://127.0.0.1:3789/api/x", { allowPrivate: ["127.0.0.1"], denyLocalPort: 3789 })), "พอร์ตของศูนย์ควบคุมเองห้ามเสมอ");
  assert.deepEqual(G.parseAllowList(" A.lan, 127.0.0.1:9000 ,,"), ["a.lan", "127.0.0.1:9000"]);
  for (const [ip, want] of [["8.8.8.8", false], ["1.1.1.1", false], ["2606:4700::1111", false], ["127.0.0.1", true], ["::1", true], ["::ffff:10.0.0.1", true], ["64:ff9b::7f00:1", true], ["ff02::1", true], ["224.0.0.1", true], ["198.18.0.1", true], ["garbage", true]]) assert.equal(G.isPrivateAddress(ip), want, `isPrivateAddress(${ip})`);
  // webhook ของโจทย์: ยกเว้นเฉพาะโฮสต์ตรงตัวใน WEBHOOK_ALLOWED_HOSTS และห้ามพอร์ตของตัวเอง
  assert.ok(await W.guardJobWebhook("http://127.0.0.1:8644/webhooks/grock", { allowed: ["127.0.0.1"], port: 3789 }));
  assert.ok(await blocked(W.guardJobWebhook("http://127.0.0.1:3789/api/tasks/x/apply", { allowed: ["127.0.0.1"], port: 3789 })), "self-SSRF กลับเข้า API ของตัวเอง");
  assert.ok(await blocked(W.guardJobWebhook("http://hooks.corp.example/x", { allowed: [".corp.example"], port: 3789, lookup: async () => [{ address: "10.0.0.9" }] })), "โดเมนแบบ .wildcard ไม่ได้รับยกเว้นที่อยู่ภายใน");
  // deliver ไม่ตามรีไดเรกต์
  let seenInit = null;
  const r307 = await W.deliver("https://hooks.example/x", { a: 1 }, { attempts: 1, fetchImpl: async (_u, init) => { seenInit = init; return { ok: false, status: 307, body: null }; } });
  assert.equal(seenInit.redirect, "manual"); assert.equal(r307.ok, false); assert.match(r307.error, /ไม่ตามรีไดเรกต์/);
  // readCapped
  const big = new Response("x".repeat(2000));
  assert.ok(await blocked(G.readCapped(big, 1000)), "เกินเพดาน → โยน");
  assert.equal(await G.readCapped(new Response("สวัสดี"), 1000), "สวัสดี");
  console.log("✅ net-guard: loopback/LAN/link-local/CGNAT/metadata/hex/IPv4-mapped/ชื่อภายใน ถูกปฏิเสธ, ยกเว้นตามชื่อ, กันส่งกลับเข้าพอร์ตตัวเอง, webhook ไม่ตามรีไดเรกต์, อ่าน body มีเพดาน");

  // ---------- กฎอนุมัติ ----------
  assert.equal(A.ruleFor("fake__echo", "fake"), null);
  A.setRule("mcp:fake", "ask");
  assert.equal(A.ruleFor("fake__echo", "fake"), "ask", "กฎทั้งระบบ");
  A.setRule("fake__echo", "allow");
  assert.equal(A.ruleFor("fake__echo", "fake"), "allow", "กฎรายตัวมาก่อน");
  assert.equal(A.ruleFor("fake__other", "fake"), "ask");
  assert.throws(() => A.setRule("bad key!", "ask"), /ไม่ถูกต้อง/);
  assert.throws(() => A.setRule("x", "sometimes"), /ask, allow/);
  A.setRule("fake__echo", "default");
  assert.deepEqual(A.rulesView(), { "mcp:fake": "ask" });
  A._resetForTests();
  assert.deepEqual(A.rulesView(), { "mcp:fake": "ask" }, "อ่านกลับจากไฟล์ได้");
  console.log("✅ กฎอนุมัติ: mcp:<id> ทั้งระบบ, ชื่อรายตัวมาก่อน, default = ลบกฎ, บันทึก/อ่านไฟล์");

  // ---------- คำขอ + ห่อเครื่องมือ ----------
  const events = []; bus.on("event", (e) => { if (e.type === "inbox.updated") events.push(e.data.action); });
  const progress = [];
  const ctx = { task: { id: "t1", jobId: "j1", title: "งานทดสอบ" }, agent: { id: "a1", name: "นักวิจัย" }, job: { goal: "เป้าหมาย" }, onProgress: (p) => progress.push(p) };
  let ran = 0;
  const def = { name: "fake__echo", description: "", input_schema: { type: "object" }, run: async (i) => { ran += 1; return { content: `echo: ${i.text}` } } };
  const gated = A.gateTool(def, { ...ctx, label: "Fake: echo", integration: "fake", summarize: (i) => JSON.stringify(i) });
  // ปฏิเสธ
  let p = gated.run({ text: "hi" }, {});
  await sleep(20);
  let reqs = A.listRequests(); assert.equal(reqs.length, 1); assert.equal(reqs[0].kind, "approval"); assert.equal(reqs[0].toolLabel, "Fake: echo"); assert.equal(reqs[0].agentName, "นักวิจัย");
  assert.equal(progress[0].waiting.kind, "approval");
  assert.throws(() => A.answer(reqs[0].id, { decision: "maybe" }), /decision/);
  A.answer(reqs[0].id, { decision: "deny" });
  let out = await p; assert.equal(out.is_error, true); assert.match(out.content, /ไม่อนุญาต/); assert.equal(ran, 0, "ปฏิเสธ = ไม่เรียกจริง");
  assert.equal(progress.at(-1).waiting, null, "ล้างสถานะรอ");
  // อนุญาตครั้งนี้
  p = gated.run({ text: "hi" }, {}); await sleep(20);
  A.answer(A.listRequests()[0].id, { decision: "once" });
  out = await p; assert.equal(out.content, "echo: hi"); assert.equal(ran, 1);
  // หมดเวลา = ไม่อนุญาต
  const r = await A.request({ kind: "approval", tool: "x" }, { timeoutMs: 1000 });
  assert.equal(r.timedOut, true); assert.equal(r.decision, "deny");
  // ยกเลิกงาน = AbortError และเรื่องหาย
  const ac = new AbortController();
  p = gated.run({ text: "hi" }, { signal: ac.signal }); await sleep(20);
  assert.equal(A.pendingCount(), 1); ac.abort();
  const err = await blocked(p); assert.equal(err?.name, "AbortError"); assert.equal(A.pendingCount(), 0); assert.equal(ran, 1);
  // อนุญาตเสมอ → กฎ allow รายตัว ครั้งถัดไปไม่ถาม
  p = gated.run({ text: "x" }, {}); await sleep(20);
  A.answer(A.listRequests()[0].id, { decision: "always" });
  await p; assert.equal(A.ruleFor("fake__echo", "fake"), "allow");
  out = await gated.run({ text: "y" }, {}); assert.equal(out.content, "echo: y"); assert.equal(A.pendingCount(), 0, "มีกฎ allow แล้วไม่ถาม");
  assert.ok(["added", "resolved", "expired", "cancelled"].every((a) => events.includes(a)), `event ครบ: ${events}`);
  assert.throws(() => A.answer("req_nope", { decision: "once" }), (e) => e.status === 404);
  console.log("✅ gateTool: ปฏิเสธ = ไม่เรียกจริง, ครั้งนี้ = เรียก, หมดเวลา = ไม่อนุญาต, ยกเลิก = AbortError + เรื่องหาย, เสมอ = กฎ allow, event ครบ");

  // ---------- ask_human ----------
  const ask = A.createAskHumanTool(ctx, { max: 2 });
  assert.equal(ask.name, "ask_human"); assert.deepEqual(ask.input_schema.required, ["question"]);
  p = ask.run({ question: "งบเท่าไร", choices: ["5,000", "10,000", ""] }, {}); await sleep(20);
  reqs = A.listRequests(); assert.equal(reqs[0].kind, "question"); assert.deepEqual(reqs[0].choices, ["5,000", "10,000"]);
  assert.throws(() => A.answer(reqs[0].id, {}), /คำตอบ/);
  A.answer(reqs[0].id, { choice: 1 });
  out = await p; assert.match(out.content, /คำตอบจากผู้ใช้.*10,000/);
  p = ask.run({ question: "อีกข้อ" }, {}); await sleep(20);
  A.answer(A.listRequests()[0].id, { answer: "ตอบเอง" });
  assert.match((await p).content, /ตอบเอง/);
  out = await ask.run({ question: "ข้อที่สาม" }, {});
  assert.equal(out.is_error, true); assert.match(out.content, /ถามครบ 2 ครั้ง/); assert.equal(A.pendingCount(), 0);
  assert.equal((await ask.run({}, {})).is_error, true, "ไม่มีคำถาม → error");
  console.log("✅ ask_human: คำถาม + ตัวเลือก, ตอบด้วยตัวเลือก/พิมพ์เอง, จำกัดจำนวนต่องาน");

  // ---------- แจ้ง Telegram (attachInboxNotify) ----------
  const sent = [];
  const stop = W.attachInboxNotify(bus, { url: "https://hooks.example/grock", secret: "s", delayMs: 50, dashboardUrl: "https://ai.example.com", listRequests: A.listRequests, deliverImpl: async (u, payload) => { sent.push(payload); return { ok: true }; } });
  const p1 = A.request({ kind: "approval", tool: "t1", toolLabel: "ระบบ: t1", agentName: "A" }, { timeoutMs: 5000 });
  const p2 = A.request({ kind: "question", question: "q?", agentName: "B" }, { timeoutMs: 5000 });
  await sleep(150);
  assert.equal(sent.length, 1, "สองเรื่องใกล้กัน → แจ้งครั้งเดียว"); assert.equal(sent[0].event, "inbox.waiting"); assert.equal(sent[0].count, 2);
  assert.equal(sent[0].resultPath, "https://ai.example.com/#inbox"); assert.match(sent[0].summary, /ขออนุญาตใช้ ระบบ: t1/); assert.match(sent[0].summary, /ถาม "q\?"/);
  for (const q of A.listRequests()) A.answer(q.id, q.kind === "approval" ? { decision: "deny" } : { answer: "x" });
  await Promise.all([p1, p2]); stop();
  console.log("✅ แจ้ง Telegram: รวมหลายเรื่องเป็นข้อความเดียว พร้อมลิงก์ #inbox");
  console.log("\nผ่านทั้งหมด");
} finally {
  clearInterval(keepAlive);
  A._resetForTests();
  fs.rmSync(TMP, { recursive: true, force: true });
}
