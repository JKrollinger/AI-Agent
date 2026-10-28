// test-integrations.mjs — unit: ระบบภายนอกผ่าน MCP (docs/12-integrations.md)
//   secrets.js (ตรวจค่า/คำใบ้/อ้างอิง ${secret:}/${env:}/ใส่เข้า process.env), integrations.js (ตรวจค่า/ปิดบังคีย์/ทะเบียน/สิทธิ์ต่อตำแหน่ง-โปรเจกต์-คน/พูล/audit/createMcpTools),
//   mcp.js กับ fake-mcp-server.mjs (stdio: initialize/list แบ่งหน้า/call/ping จาก server/timeout/ยกเลิก/ภาพ/env ถูกกรอง/โปรเซสตาย/ไม่พบคำสั่ง) และ fake-mcp-http.mjs (JSON + SSE + session + 401),
//   projects.js รับชื่อ mcp:<id> ใน allowlist และ tools.mcp, llm.streamText เรียกเครื่องมือ MCP ผ่าน tool-use loop (fake-anthropic), executor.buildSystem ใส่ mcpHint
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFakeMcpHttp } from "./fake-mcp-http.mjs";
import { createFakeAnthropic } from "./fake-anthropic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, "fake-mcp-server.mjs");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-integ-unit-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
process.env.LOG_EVENTS = "0";
process.env.MCP_ALLOW_PRIVATE = "127.0.0.1"; // fake-mcp-http ฟังที่ 127.0.0.1 — net-guard ยอมเฉพาะที่ระบุ (ทดสอบการปฏิเสธใน test-security)
process.env.MCP_RESULT_CAP = "1000"; // ต่ำสุดที่ integrations.js ยอม
process.env.MCP_CONNECT_TIMEOUT_MS = "6000";
process.env.ANTHROPIC_API_KEY = "sk-ant-fromenv-000000"; // .env มาก่อนคลัง
delete process.env.OPENAI_API_KEY; delete process.env.TOOLS_ENABLED; delete process.env.INTEGRATIONS; delete process.env.INTEGRATIONS_REMOTE_STDIO;
process.env.MY_SECRET_X = "must-not-leak";
const S = await import("../../server/secrets.js");
const M = await import("../../server/mcp.js");
const I = await import("../../server/integrations.js");
const A = await import("../../server/agents.js");
const P = await import("../../server/projects.js");
const E = await import("../../server/executor.js");
const { bus } = await import("../../server/bus.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fakeCfg = (extra = {}) => ({ id: "fake", name: "Fake MCP", transport: "stdio", command: "node", args: [FAKE], env: { HELLO: "world", TOKEN: "${secret:FAKE_TOKEN}" }, roles: ["researcher", "coder"], timeoutMs: 3000, ...extra });
let http = null, fakeApi = null;
const events = [];
bus.on("event", (e) => events.push(e));

try {
  // ---------- 1) secrets ----------
  {
    assert.match(S.validateSecret("bad-name", "x"), /ชื่อคีย์/);
    assert.match(S.validateSecret("OK_NAME", ""), /ว่าง/);
    assert.match(S.validateSecret("OK_NAME", "a\nb"), /ควบคุม/);
    assert.equal(S.validateSecret("OK_NAME", "ok-value"), null);
    assert.throws(() => S.setSecret("lower", "x"), /ชื่อคีย์/);
    const r = S.setSecret("FAKE_TOKEN", "ghp_1234567890abcdef");
    assert.equal(r.hint, "••••cdef"); assert.ok(!("value" in r));
    assert.equal(S.hintOf("short"), "••••");
    assert.deepEqual(S.listSecrets().map((s) => s.name), ["FAKE_TOKEN"]);
    assert.ok(S.listSecrets().every((s) => !("value" in s)), "รายการต้องไม่มีค่า");
    assert.equal(S.getSecret("FAKE_TOKEN"), "ghp_1234567890abcdef");
    const json = JSON.parse(fs.readFileSync(S.SECRETS_FILE, "utf8"));
    assert.equal(json.secrets.FAKE_TOKEN.value, "ghp_1234567890abcdef");
    assert.deepEqual(S.findRefs("Bearer ${secret:A} ${env:B} ${secret:A}"), [{ kind: "secret", name: "A" }, { kind: "env", name: "B" }]);
    assert.deepEqual(S.secretRefsIn({ env: { X: "${secret:FAKE_TOKEN}" }, args: ["${secret:OTHER}"], headers: {} }).sort(), ["FAKE_TOKEN", "OTHER"]);
    assert.equal(S.resolveRefs("Bearer ${secret:FAKE_TOKEN}"), "Bearer ghp_1234567890abcdef");
    assert.throws(() => S.resolveRefs("${secret:NOPE}"), /ไม่พบคีย์ "NOPE"/);
    assert.throws(() => S.resolveRefs("${env:NOPE_ENV_X}"), /ไม่พบตัวแปร NOPE_ENV_X/);
    assert.equal(S.resolveRefs("${env:MY_SECRET_X}"), "must-not-leak");
    assert.equal(S.hasRef("${secret:A}"), true); assert.equal(S.hasRef("plain"), false);
    // คลัง → process.env เฉพาะ PROVIDER_ENV_KEYS และเฉพาะเมื่อ .env ไม่ได้ตั้ง
    S.setSecret("OPENAI_API_KEY", "sk-openai-from-store-123456");
    S.setSecret("ANTHROPIC_API_KEY", "sk-ant-from-store-999999");
    S.setSecret("NOT_PROVIDER_KEY", "zzz-not-in-env");
    const ap = S.applySecretsToEnv();
    assert.deepEqual(ap.applied, ["OPENAI_API_KEY"]);
    assert.ok(ap.fromEnv.includes("ANTHROPIC_API_KEY"));
    assert.equal(process.env.OPENAI_API_KEY, "sk-openai-from-store-123456");
    assert.equal(process.env.ANTHROPIC_API_KEY, "sk-ant-fromenv-000000", ".env มาก่อนคลัง");
    assert.equal(process.env.NOT_PROVIDER_KEY, undefined, "คีย์ที่ไม่ใช่ผู้ให้บริการในตัวไม่เข้า env");
    assert.equal(S.envSourceOf("OPENAI_API_KEY"), "store"); assert.equal(S.envSourceOf("ANTHROPIC_API_KEY"), "env"); assert.equal(S.envSourceOf("GOOGLE_API_KEY"), null);
    S.setSecret("GOOGLE_API_KEY", "AIza-from-store-after-start");
    assert.equal(process.env.GOOGLE_API_KEY, "AIza-from-store-after-start", "ตั้งหลังสตาร์ตก็เข้า env");
    assert.equal(S.deleteSecret("GOOGLE_API_KEY"), true); assert.equal(process.env.GOOGLE_API_KEY, undefined, "ลบแล้วหายจาก env");
    assert.equal(S.deleteSecret("ANTHROPIC_API_KEY"), true); assert.equal(process.env.ANTHROPIC_API_KEY, "sk-ant-fromenv-000000", "ลบจากคลังไม่แตะค่าจาก .env");
    assert.equal(S.deleteSecret("NOPE"), false);
    S.deleteSecret("NOT_PROVIDER_KEY");
    console.log("✅ secrets: ตรวจค่า/คำใบ้/ไม่ส่งค่า/อ้างอิง ${secret:}/${env:}/คลัง → process.env เฉพาะผู้ให้บริการในตัวและเมื่อ .env ไม่ตั้ง");
  }

  // ---------- 2) normalizeIntegration ----------
  {
    let r = I.normalizeIntegration({ name: "GitHub ของทีม!", transport: "http", url: "https://api.githubcopilot.com/mcp/", headers: "Authorization: Bearer ${secret:GITHUB_TOKEN}\nContent-Type: text/plain", roles: ["coder", "reviewer", "captain"], tools: "", maxCallsPerTask: 999, timeoutMs: 5, note: "x".repeat(400) });
    assert.deepEqual(r.errors, []);
    assert.equal(r.config.id, "github"); assert.equal(r.config.transport, "http");
    assert.deepEqual(r.config.roles, ["coder"]); assert.equal(r.warnings.filter((w) => /reviewer|captain/.test(w)).length, 2);
    assert.equal(r.config.tools, null, "ว่าง = ทุกเครื่องมือ");
    assert.equal(r.config.maxCallsPerTask, 100); assert.equal(r.config.timeoutMs, 1000); assert.equal(r.config.note.length, 300);
    assert.deepEqual(Object.keys(r.config.headers), ["Authorization"]); assert.ok(r.warnings.some((w) => /Content-Type/.test(w)));
    r = I.normalizeIntegration({ name: "x", transport: "stdio" }); assert.ok(r.errors.some((e) => /คำสั่ง/.test(e)));
    r = I.normalizeIntegration({ name: "x", transport: "http", url: "ftp://a" }); assert.ok(r.errors.some((e) => /http/.test(e)));
    r = I.normalizeIntegration({ name: "x", transport: "http", url: "https://u:p@host/mcp" }); assert.ok(r.errors.some((e) => /user:pass/.test(e)));
    r = I.normalizeIntegration({ name: "x", transport: "stdio", command: "npx", env: "BAD-KEY=1\nNOEQ" }); assert.equal(r.errors.filter((e) => /env/.test(e)).length, 2);
    r = I.normalizeIntegration({ name: "x", id: "Bad Id!" }); assert.ok(r.errors.some((e) => /id/.test(e)));
    r = I.normalizeIntegration({ name: "x", transport: "stdio", command: "node", args: "a\n b \n\nc", tools: ["echo", "echo", " add "] });
    assert.deepEqual(r.config.args, ["a", "b", "c"]); assert.deepEqual(r.config.tools, ["echo", "add"]);
    // MASK = คงค่าเดิม
    const existing = { id: "x", args: ["--token=real"], env: { API_KEY: "real-key" }, headers: { Authorization: "Bearer real" }, createdAt: 1, lastTest: { at: 1, ok: true } };
    r = I.normalizeIntegration({ name: "x", transport: "stdio", command: "node", args: [S.MASK], env: { API_KEY: S.MASK, NEW: "n" } }, { existing });
    assert.deepEqual(r.errors, []); assert.deepEqual(r.config.args, ["--token=real"]); assert.deepEqual(r.config.env, { API_KEY: "real-key", NEW: "n" }); assert.equal(r.config.createdAt, 1); assert.equal(r.config.lastTest.ok, true);
    r = I.normalizeIntegration({ name: "x", transport: "http", url: "https://h/", headers: { Authorization: S.MASK } }, { existing });
    assert.deepEqual(r.config.headers, { Authorization: "Bearer real" });
    r = I.normalizeIntegration({ name: "x", transport: "stdio", command: "node", env: { OTHER: S.MASK } }, { existing });
    assert.ok(r.errors.some((e) => /ไม่มีค่าเดิม/.test(e)));
    assert.equal(I.slugify("  Hello World ระบบ 2 "), "hello-world-2");
    console.log("✅ normalizeIntegration: id จากชื่อ, ตรวจ transport/url/env/headers, ตำแหน่งที่ไม่ให้, tools ว่าง=ทั้งหมด, MASK คงค่าเดิม, clamp ขีดจำกัด");
  }

  // ---------- 3) ทะเบียน + publicView ปิดบังคีย์ ----------
  {
    const { config, warnings } = I.saveIntegration(fakeCfg({ args: [FAKE, "--token=supersecret", "ghp_abcdefghijklmnop", "postgres://u:pw@db/x", "--plain"], env: { HELLO: "world", TOKEN: "${secret:FAKE_TOKEN}", API_KEY: "literal-key-value" } }));
    assert.deepEqual(warnings, []);
    assert.equal(config.createdAt > 0, true); assert.equal(config.updatedAt, config.createdAt);
    assert.throws(() => I.saveIntegration(fakeCfg()), (e) => e.status === 409);
    assert.throws(() => I.saveIntegration({ name: "", transport: "stdio" }), (e) => e.status === 400);
    assert.throws(() => I.saveIntegration(fakeCfg({ id: "other" }), { replaceId: "fake" }), /เปลี่ยน id/);
    assert.throws(() => I.saveIntegration(fakeCfg(), { replaceId: "nope" }), (e) => e.status === 404 || e.status === 400);
    const v = I.publicView(I.getIntegration("fake"));
    assert.equal(v.env.HELLO, "world"); assert.equal(v.env.TOKEN, "${secret:FAKE_TOKEN}", "การอ้างอิงแสดงได้"); assert.equal(v.env.API_KEY, S.MASK, "คีย์ตรง ๆ ถูกปิดบัง");
    assert.equal(v.args[1], `--token=${S.MASK}`); assert.equal(v.args[2], S.MASK); assert.equal(v.args[3], `postgres://u:${S.MASK}@db/x`); assert.equal(v.args[4], "--plain");
    assert.deepEqual(v.calls, { total: 0, failed: 0, lastAt: 0 }); assert.equal(v.connected, false);
    const json = JSON.parse(fs.readFileSync(I.INTEGRATIONS_FILE, "utf8"));
    assert.equal(json.servers.fake.env.API_KEY, "literal-key-value", "ไฟล์เก็บค่าจริง");
    // PUT ด้วยค่าที่ปิดบัง → คงค่าเดิม
    const upd = I.saveIntegration({ ...v, name: "Fake MCP v2", roles: ["researcher"] }, { replaceId: "fake" }).config;
    assert.equal(upd.name, "Fake MCP v2"); assert.equal(upd.env.API_KEY, "literal-key-value"); assert.equal(upd.args[1], "--token=supersecret"); assert.equal(upd.args[2], "ghp_abcdefghijklmnop"); assert.equal(upd.args[3], "postgres://u:pw@db/x");
    assert.ok(upd.updatedAt >= upd.createdAt);
    assert.equal(I.listIntegrations().length, 1);
    const sv = I.secretsView();
    assert.deepEqual(sv.find((s) => s.name === "FAKE_TOKEN").usedBy, ["fake"]);
    assert.equal(sv.find((s) => s.name === "OPENAI_API_KEY").source, "store"); assert.equal(sv.find((s) => s.name === "OPENAI_API_KEY").provider, true);
    const pv = I.providersView();
    assert.equal(pv.find((p) => p.id === "anthropic").set, true); assert.equal(pv.find((p) => p.id === "anthropic").source, "env");
    assert.equal(pv.find((p) => p.id === "storage").set, false); assert.equal(pv.find((p) => p.id === "storage").restart, true);
    const api = I.apiView({ local: false });
    assert.equal(api.local, false); assert.equal(api.enabled, true); assert.equal(api.roles.length, 5); assert.ok(api.catalog.length >= 8); assert.equal(api.servers[0].env.API_KEY, S.MASK);
    assert.ok(api.catalog.every((c) => c.id && c.name && (c.transport === "http" ? c.url : c.command)));
    assert.equal(I.stdioAllowed({ local: false }), false); assert.equal(I.stdioAllowed({ local: true }), true);
    I.saveIntegration(fakeCfg({ roles: ["researcher", "coder"], args: [FAKE] }), { replaceId: "fake" }); // คืนค่าสำหรับเทสต์ถัดไป
    console.log("✅ ทะเบียน: เพิ่ม/ซ้ำ 409/แก้/ห้ามเปลี่ยน id, publicView ปิดบังคีย์ใน env/headers/args (ref แสดงได้), PUT ด้วย MASK คงค่าเดิม, secretsView/providersView/apiView");
  }

  // ---------- 4) สิทธิ์: ตำแหน่ง / โปรเจกต์ / คน / allowlist ----------
  {
    I.saveIntegration({ id: "off", name: "Off", transport: "http", url: "https://example.com/mcp", roles: ["researcher"], enabled: false });
    I.saveIntegration({ id: "mk", name: "Mk", transport: "http", url: "https://example.com/mcp2", roles: ["marketer"] });
    const ids = (x) => x.map(({ cfg }) => cfg.id);
    assert.deepEqual(ids(I.applicableIntegrations({ role: "researcher" })), ["fake"], "ระบบที่ปิดอยู่ไม่ถูกนับ");
    assert.deepEqual(ids(I.applicableIntegrations({ role: "marketer" })), ["mk"]);
    assert.deepEqual(I.applicableIntegrations({ role: "reviewer" }), []); assert.deepEqual(I.applicableIntegrations({ role: "captain" }), []);
    assert.deepEqual(I.applicableIntegrations({ role: "researcher", agent: { toolsEnabled: false } }), [], "ปิดต่อคน");
    assert.deepEqual(I.applicableIntegrations({ role: "researcher", pack: { config: { tools: { mcp: false }, roles: {} } } }), [], "ปิดต่อโปรเจกต์");
    assert.deepEqual(ids(I.applicableIntegrations({ role: "researcher", pack: { config: { tools: { mcp: true }, roles: { researcher: { tools: ["web_search"] } } } } })), [], "allowlist ไม่มี mcp → ไม่ได้");
    assert.deepEqual(ids(I.applicableIntegrations({ role: "researcher", pack: { config: { tools: { mcp: true }, roles: { researcher: { tools: ["mcp:*"] } } } } })), ["fake"]);
    assert.deepEqual(ids(I.applicableIntegrations({ role: "researcher", agent: { toolAllow: ["mcp:fake"] } })), ["fake"]);
    const f = I.applicableIntegrations({ role: "researcher", agent: { toolAllow: ["mcp:fake/echo", "mcp:fake/add"] } });
    assert.deepEqual([...f[0].toolFilter].sort(), ["add", "echo"]);
    assert.equal(I.allowFilterFor(null, "x"), null); assert.equal(I.allowFilterFor(["web_fetch"], "x"), false); assert.equal(I.allowFilterFor(["mcp:x"], "x"), null);
    assert.deepEqual(I.agentToolNames("researcher"), ["mcp:fake"]); assert.deepEqual(I.agentToolNames("finance"), []);
    const agents = A.DEFAULT_TEAM.map((d) => A.makeAgent(d));
    const res = agents.find((a) => a.id === "res-1");
    assert.deepEqual(res.tools, A.baseToolNames("researcher"));
    const emitted = [];
    const changed = I.refreshAgentTools(agents, (a) => emitted.push(a.id));
    assert.ok(changed.includes("res-1") && changed.includes("mkt-1") && !changed.includes("fin-1"), JSON.stringify(changed));
    assert.deepEqual(res.tools, [...A.baseToolNames("researcher"), "mcp:fake"]); assert.deepEqual(emitted, changed);
    assert.deepEqual(I.refreshAgentTools(agents, (a) => emitted.push(a.id)), [], "ไม่เปลี่ยน → ไม่ emit");
    I.deleteIntegration("off"); I.deleteIntegration("mk");
    assert.equal(I.deleteIntegration("off"), false);
    assert.ok(I.refreshAgentTools(agents).includes("mkt-1"));
    assert.deepEqual(agents.find((a) => a.id === "mkt-1").tools, A.baseToolNames("marketer"));
    console.log("✅ สิทธิ์: เปิด/ปิดระบบ, ตำแหน่ง (QA/กัปตันไม่ได้), ปิดต่อคน/โปรเจกต์, allowlist mcp:* / mcp:<id> / mcp:<id>/<tool>, agent.tools เติม mcp:<id> และ emit เมื่อเปลี่ยน");
  }

  // ---------- 5) projects.js: allowlist mcp:* และ tools.mcp ----------
  {
    const root = path.join(TMP, "Proj");
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, "README.md"), "# Proj\n", "utf8");
    P.initPack(root, { id: "proj", register: true });
    const load = (cfg) => { fs.writeFileSync(path.join(root, ".grock", "project.json"), JSON.stringify(cfg), "utf8"); return P.loadPack("proj", { force: true }); };
    let pk = load({ roles: { coder: { tools: ["code_execution", "mcp:github", "mcp:x/y.z", "mcp:*", "mcp:Bad Id", "bogus"] } }, tools: { image: true, mcp: false, other: 1 } });
    assert.deepEqual(pk.config.roles.coder.tools, ["code_execution", "mcp:github", "mcp:x/y.z", "mcp:*"]);
    assert.ok(pk.warnings.some((w) => /bogus/.test(w) && /mcp:Bad Id/.test(w)), JSON.stringify(pk.warnings));
    assert.equal(pk.config.tools.mcp, false); assert.equal(pk.config.tools.image, true); assert.ok(pk.warnings.some((w) => /other/.test(w)));
    pk = load({});
    assert.equal(pk.config.tools.mcp, true, "ค่าเริ่มต้นเปิด");
    assert.equal(P.isKnownToolName("mcp:github"), true); assert.equal(P.isKnownToolName("mcp:"), false); assert.equal(P.isKnownToolName("generate_image"), true);
    console.log("✅ project.json: roles.<role>.tools รับ mcp:<id> | mcp:<id>/<tool> | mcp:*, tools.mcp=false, คีย์แปลกเตือน");
  }

  // ---------- 6) MCP client stdio ----------
  {
    const cfg = { ...fakeCfg(), env: { HELLO: "world" }, connectTimeoutMs: 6000 };
    const c = new M.McpClient(cfg);
    const info = await c.connect();
    assert.equal(info.server.name, "fake-mcp"); assert.equal(info.server.version, "9.9.9"); assert.equal(info.protocolVersion, "2025-06-18"); assert.equal(info.supported, true); assert.match(info.instructions, /echo/);
    const tools = await c.listTools();
    assert.equal(tools.length, 9, "tools/list 2 หน้า (cursor)"); assert.equal(tools[0].inputSchema.type, "object"); assert.deepEqual(tools.find((t) => t.name === "secret-key").inputSchema, {}, "client เก็บ schema ตามที่ server ประกาศ (createMcpTools เติม type: object ให้ทีหลัง)");
    assert.equal((await c.listTools()), tools, "cache"); assert.notEqual(await c.listTools({ force: true }), tools);
    const e = await c.callTool("echo", { text: "สวัสดี" }); assert.equal(e.text, "echo: สวัสดี"); assert.equal(e.isError, false);
    const a = await c.callTool("add", { a: 2, b: 3 }); assert.equal(a.text, "5"); assert.deepEqual(a.structuredContent, { sum: 5 });
    assert.equal((await c.callTool("env", { name: "HELLO" })).text, "world", "env ของ integration ถูกส่งให้โปรเซส");
    assert.equal((await c.callTool("env", { name: "MY_SECRET_X" })).text, "(unset)", "process.env ของเซิร์ฟเวอร์ไม่รั่วไปโปรเซส MCP");
    assert.notEqual((await c.callTool("env", { name: "PATH" })).text, "(unset)", "PATH ถูกส่ง");
    assert.equal((await c.callTool("fail", { text: "nope" })).isError, true);
    await assert.rejects(c.callTool("boom", {}), /boom!.*-32000/);
    await assert.rejects(c.callTool("slow", { ms: 4000 }, { timeoutMs: 1000 }), /ไม่ตอบใน 1 วินาที/);
    const ac = new AbortController(); setTimeout(() => ac.abort(), 100);
    await assert.rejects(c.callTool("slow", { ms: 3000 }, { signal: ac.signal }), (err) => err.name === "AbortError");
    const img = await c.callTool("image", {}); assert.deepEqual(img.content.map((b) => b.type), ["text", "image"]); assert.match(img.text, /ภาพมาแล้ว/);
    assert.ok(c.noise.some((n) => /fake-mcp starting/.test(n)) && c.noise.some((n) => /hello from fake/.test(n)), "บรรทัดที่ไม่ใช่ JSON และ notifications/message ถูกเก็บเป็น noise: " + JSON.stringify(c.noise));
    assert.equal(c.pending.size, 0, "ping จาก server ถูกตอบและไม่มีคำขอค้าง");
    await assert.rejects(c.callTool("crash", {}), /ปิดตัว.*exit 3/);
    assert.equal(c.connected, false); assert.equal(c.closed, true);
    await assert.rejects(c.callTool("echo", { text: "x" }), /ถูกปิดแล้ว/);
    const p = await M.probe(cfg); assert.equal(p.ok, true); assert.equal(p.tools.length, 9); assert.equal(p.server.name, "fake-mcp");
    await assert.rejects(new M.McpClient({ ...cfg, command: "definitely-not-a-command-xyz" }).connect(), /ไม่พบคำสั่ง/);
    await assert.rejects(new M.McpClient({ ...cfg, env: { FAKE_MCP_DELAY_INIT: "4000" }, timeoutMs: 1000, connectTimeoutMs: 1500 }).connect(), /initialize ไม่ตอบ/);
    const be = M.baseEnv({ PATH: "p", MY_SECRET_X: "s", npm_config_cache: "c", HOME: "h", USERPROFILE: "u" });
    assert.equal(be.MY_SECRET_X, undefined); assert.equal(be.PATH, "p"); assert.equal(be.npm_config_cache, "c");
    if (process.platform === "win32") {
      const spec = M.spawnSpec("npx", ["-y", "@x/y z"]);
      assert.ok(/cmd\.exe$/i.test(spec.cmd) && spec.windowsVerbatimArguments === true && /npx\.cmd" -y "@x\/y z""?$/.test(spec.args[3]), JSON.stringify(spec));
      assert.equal(M.resolveCommand("node").kind, "exec");
    }
    const sse = M.parseSse("event: message\ndata: {\"a\":1}\n\ndata: {\"b\":2}\n\ndata: not json\n\ndata: {\"c\"");
    assert.deepEqual(sse, [{ a: 1 }, { b: 2 }]);
    console.log("✅ MCP stdio: initialize/list 2 หน้า/call/structuredContent/env กรอง/isError/JSON-RPC error/timeout/ยกเลิก/ภาพ/noise/ping/โปรเซสตาย/ไม่พบคำสั่ง/initialize ช้า/parseSse");
  }

  // ---------- 7) MCP client http (JSON / SSE / 401 / session หมดอายุ) ----------
  {
    http = await createFakeMcpHttp({ requireAuth: "Bearer tok-123" });
    const bad = new M.McpClient({ id: "h", name: "H", transport: "http", url: http.url, headers: {}, timeoutMs: 3000 });
    await assert.rejects(bad.connect(), /ปฏิเสธ.*401/);
    const c = new M.McpClient({ id: "h", name: "H", transport: "http", url: http.url, headers: { Authorization: "Bearer tok-123" }, timeoutMs: 3000 });
    const info = await c.connect();
    assert.equal(info.server.name, "fake-http"); assert.ok(c.sessionId, "ได้ Mcp-Session-Id");
    const tools = await c.listTools(); assert.deepEqual(tools.map((t) => t.name), ["echo", "fail", "slow"]);
    assert.equal((await c.callTool("echo", { text: "x" })).text, "http echo: x");
    assert.equal((await c.callTool("fail", {})).isError, true);
    await assert.rejects(c.callTool("nope", {}), /unknown tool/);
    await assert.rejects(c.callTool("slow", { ms: 3000 }, { timeoutMs: 1000 }), /ไม่ตอบใน 1 วินาที/);
    const init = http.requests.find((r) => r.body.method === "initialize"); assert.equal(init.headers.accept, "application/json, text/event-stream");
    const inited = http.requests.find((r) => r.body.method === "notifications/initialized"); assert.equal(inited.headers["mcp-session-id"], c.sessionId);
    const call = http.requests.find((r) => r.body.method === "tools/call"); assert.equal(call.headers["mcp-protocol-version"], "2025-06-18"); assert.equal(call.headers.authorization, "Bearer tok-123");
    http.sessions.clear(); // server ลืมเซสชัน → 404
    await assert.rejects(c.callTool("echo", { text: "y" }), /เซสชันหมดอายุ/);
    assert.equal(c.connected, false);
    await c.close();
    await http.close();
    http = await createFakeMcpHttp({ sse: true });
    const s = new M.McpClient({ id: "s", name: "S", transport: "http", url: http.url, timeoutMs: 3000 });
    await s.connect();
    assert.equal((await s.callTool("echo", { text: "sse" })).text, "http echo: sse");
    await sleep(100);
    assert.ok(http.requests.some((r) => r.body.id >= 5001 && r.body.result !== undefined), "ping ที่ server ส่งมาใน stream ถูกตอบกลับด้วย POST");
    await s.close();
    await sleep(100);
    assert.ok(http.requests.some((r) => r.method === "DELETE"), "ปิด = DELETE เซสชัน");
    await http.close(); http = null;
    console.log("✅ MCP http: 401, session id/protocol-version headers, JSON และ SSE (ตอบ ping ใน stream), timeout, เซสชันหมดอายุ, DELETE ตอนปิด");
  }

  // ---------- 8) พูล + callIntegration + audit + testIntegration ----------
  {
    const c1 = await I.getClient("fake"); const c2 = await I.getClient("fake");
    assert.equal(c1, c2, "พูลใช้การเชื่อมต่อเดิม"); assert.equal(I.poolSize(), 1);
    const k = events.length;
    const r = await I.callIntegration("fake", "echo", { text: "hi", api_key: "SECRET-1234" }, { agent: { id: "res-1", name: "นักวิจัย" }, task: { id: "t1", jobId: "j1" }, by: "agent" });
    assert.equal(r.ok, true); assert.equal(r.text, "echo: hi"); assert.ok(r.ms >= 0);
    const ev = events.slice(k).find((e) => e.type === "integration.call");
    assert.ok(ev, "ต้องมี event integration.call");
    assert.equal(ev.data.id, "fake"); assert.equal(ev.data.tool, "echo"); assert.equal(ev.data.agentId, "res-1"); assert.equal(ev.data.taskId, "t1"); assert.equal(ev.data.ok, true);
    assert.match(ev.data.args, /"text":"hi"/); assert.match(ev.data.args, /"api_key":"••••••"/); assert.ok(!ev.data.args.includes("SECRET-1234"), "คีย์ใน args ไม่ลง audit");
    assert.deepEqual(I.statsOf("fake"), { total: 1, failed: 0, lastAt: ev.data.at });
    const boom = await I.callIntegration("fake", "boom", {}); assert.equal(boom.ok, false); assert.match(boom.error, /boom!/);
    const fail = await I.callIntegration("fake", "fail", { text: "bad" }); assert.equal(fail.ok, false); assert.equal(fail.isError, true); assert.match(fail.error, /bad/);
    const nope = await I.callIntegration("nope", "echo", {}); assert.match(nope.error, /ไม่พบระบบ/);
    const big = await I.callIntegration("fake", "echo", { text: "x".repeat(3000) }); assert.ok(big.text.length < 1200 && /ตัดผลลัพธ์ที่ 1,000 ตัวอักษร จากทั้งหมด 3,006/.test(big.text), "ตัดที่ MCP_RESULT_CAP: " + big.text.slice(-80));
    assert.equal(I.callsOf("fake").length, 4); assert.equal(I.callsOf("fake")[0].tool, "echo", "ล่าสุดก่อน"); assert.equal(I.statsOf("fake").failed, 2);
    I.saveIntegration({ ...I.getIntegration("fake"), tools: ["echo"] }, { replaceId: "fake" });
    assert.equal(I.poolSize(), 0, "แก้ค่า → การเชื่อมต่อเดิมถูกปิด");
    const deny = await I.callIntegration("fake", "add", { a: 1, b: 2 }); assert.match(deny.error, /ไม่ได้อยู่ในรายการที่อนุญาต/);
    assert.equal((await I.callIntegration("fake", "echo", { text: "again" })).text, "echo: again"); assert.equal(I.poolSize(), 1);
    S.setSecret("FAKE_TOKEN", "ghp_rotated0000000000"); assert.equal(I.poolSize(), 0, "คีย์ที่ถูกอ้างถึงเปลี่ยน → ต่อใหม่");
    const crash = await I.callIntegration("fake", "crash", {}); assert.equal(crash.ok, false); assert.equal(I.poolSize(), 0, "โปรเซสตาย → ออกจากพูล");
    I.saveIntegration({ ...I.getIntegration("fake"), tools: null, env: { HELLO: "world", TOKEN: "${secret:NOPE_MISSING}" } }, { replaceId: "fake" });
    const miss = await I.callIntegration("fake", "echo", { text: "x" }); assert.match(miss.error, /ไม่พบคีย์ "NOPE_MISSING"/);
    I.saveIntegration({ ...I.getIntegration("fake"), env: { HELLO: "world", TOKEN: "${secret:FAKE_TOKEN}" } }, { replaceId: "fake" });
    const t = await I.testIntegration("fake");
    assert.equal(t.ok, true); assert.equal(t.tools.length, 9); assert.equal(t.server.name, "fake-mcp"); assert.ok(t.tools.every((x) => x.inputSchema && typeof x.description === "string"));
    assert.equal(I.getIntegration("fake").lastTest.ok, true); assert.equal(I.getIntegration("fake").lastTest.tools, 9);
    const t2 = await I.testIntegration({ ...I.getIntegration("fake"), command: "definitely-not-a-command-xyz" }, { save: false });
    assert.equal(t2.ok, false); assert.match(t2.error, /ไม่พบคำสั่ง/); assert.equal(I.getIntegration("fake").lastTest.ok, true, "ทดสอบจากฟอร์มไม่เขียนทับ lastTest");
    await assert.rejects(I.testIntegration("nope"), (e) => e.status === 404);
    assert.equal(I.summarizeArgs({ q: "a", token: "t", nested: { password: "p", ok: 1 } }), '{"q":"a","token":"••••••","nested":{"password":"••••••","ok":1}}');
    console.log("✅ พูล/การเรียก: ใช้การเชื่อมต่อเดิม, audit event + ปิดบังคีย์ใน args, นับสถิติ, ตัดผลลัพธ์, allowlist เครื่องมือ, แก้ค่า/คีย์เปลี่ยน/โปรเซสตาย → ออกจากพูล, ไม่พบคีย์, testIntegration บันทึก lastTest");
  }

  // ---------- 9) createMcpTools (client tools ของงาน) ----------
  {
    I.saveIntegration({ ...I.getIntegration("fake"), maxCallsPerTask: 2 }, { replaceId: "fake" });
    const agent = { id: "res-1", name: "นักวิจัย", role: "researcher", toolsEnabled: true };
    const task = { id: "t9", jobId: "job-unit-9", title: "ทดสอบ" };
    const notes = [];
    const mcp = await I.createMcpTools({ agent, task, context: {}, onProgress: (p) => notes.push(p), role: "researcher" });
    assert.equal(mcp.errors.length, 0);
    assert.deepEqual(mcp.defs.map((d) => d.name), ["fake__add", "fake__boom", "fake__crash", "fake__echo", "fake__env", "fake__fail", "fake__image", "fake__secret-key", "fake__slow"], "เรียงชื่อคงที่");
    assert.ok(mcp.defs.every((d) => typeof d.run === "function" && d.input_schema.type === "object" && d.description.startsWith("[Fake MCP]")));
    assert.match(mcp.hint, /Fake MCP \(9 เครื่องมือ เรียกได้ไม่เกิน 2 ครั้ง/); assert.match(mcp.hint, /echo/); assert.match(mcp.hint, /ใช้ echo เมื่อต้องการทดสอบ/, "instructions ของ server อยู่ใน hint");
    assert.deepEqual(I.toolMetaFor("fake__echo"), { icon: "🔌", label: "Fake MCP: echo", phase: "กำลังใช้ Fake MCP (echo)", integration: "fake", tool: "echo" });
    assert.equal(I.toolMetaFor("web_search"), null);
    const echo = mcp.defs.find((d) => d.name === "fake__echo");
    const r1 = await echo.run({ text: "one" }); assert.equal(r1.content, "echo: one"); assert.ok(!r1.is_error); assert.match(r1.summary, /สำเร็จ/);
    assert.ok(notes.some((n) => /ใช้ Fake MCP · echo/.test(n.note) && /ครั้งที่ 1\/2/.test(n.note)), JSON.stringify(notes));
    const image = mcp.defs.find((d) => d.name === "fake__image");
    const r2 = await image.run({});
    assert.ok(r2.data?.file?.path && /^files\/.+\.png$/.test(r2.data.file.path), "ภาพจาก MCP ถูกบันทึกเป็นไฟล์ผลงาน: " + JSON.stringify(r2.data));
    assert.match(r2.content, /ไฟล์ภาพที่ได้: files\//);
    assert.ok(fs.existsSync(path.join(process.env.GROCK_DATA_DIR, "out", "job-unit-9", r2.data.file.path)), "ไฟล์อยู่ใน data/out/<jobId>/files");
    assert.ok(notes.some((n) => n.toolFile?.path === r2.data.file.path));
    const r3 = await echo.run({ text: "three" }); assert.equal(r3.is_error, true); assert.match(r3.content, /เกินจำนวน 2 ครั้ง/);
    assert.equal(mcp.calls(), 2);
    const fail = await mcp.defs.find((d) => d.name === "fake__fail").run({ text: "x" }); assert.equal(fail.is_error, true); // เกินโควตาแล้ว → is_error เช่นกัน
    // ต่อไม่ได้ → ข้ามพร้อม note (งานไม่ล้ม)
    I.saveIntegration({ id: "dead", name: "Dead", transport: "stdio", command: "definitely-not-a-command-xyz", roles: ["researcher"] });
    const notes2 = [];
    const mcp2 = await I.createMcpTools({ agent, task, context: {}, onProgress: (p) => notes2.push(p), role: "researcher" });
    assert.equal(mcp2.errors.length, 1); assert.equal(mcp2.errors[0].id, "dead");
    assert.ok(notes2.some((n) => n.level === "warn" && /ต่อระบบภายนอก "Dead" ไม่ได้/.test(n.note)));
    assert.equal(mcp2.defs.length, 9, "ระบบที่ดีใช้ได้ตามปกติ");
    I.deleteIntegration("dead");
    assert.deepEqual((await I.createMcpTools({ agent: { ...agent, toolsEnabled: false }, task, context: {}, role: "researcher" })).defs, []);
    assert.deepEqual((await I.createMcpTools({ agent, task, context: { project: { pack: { config: { tools: { mcp: false }, roles: {} } } } }, role: "researcher" })).defs, []);
    // buildSystem ใส่ hint
    const sys = E.buildSystem({ ...agent, model: "claude-sonnet-5-5" }, { role: "researcher", title: "x", description: "y" }, {}, { mcpHint: mcp.hint });
    assert.ok(sys.blocks.some((b) => b.text.includes("เครื่องมือจากระบบภายนอก")));
    const sys0 = E.buildSystem({ ...agent, model: "claude-sonnet-5-5" }, { role: "researcher", title: "x", description: "y" }, {});
    assert.ok(!sys0.blocks.some((b) => b.text.includes("เครื่องมือจากระบบภายนอก")));
    console.log("✅ createMcpTools: นิยามเรียงชื่อ, hint + instructions, run → ผล/ภาพเป็นไฟล์ผลงาน/note/จำกัดครั้งต่องาน, ระบบที่ต่อไม่ได้ถูกข้าม, ปิดต่อคน/โปรเจกต์, buildSystem ใส่ hint");
  }

  // ---------- 10) llm.streamText เรียกเครื่องมือ MCP ผ่าน tool-use loop (fake-anthropic) ----------
  {
    let scenario = null;
    fakeApi = await createFakeAnthropic({ script: (body, n) => scenario(body, n) });
    process.env.ANTHROPIC_BASE_URL = fakeApi.url;
    const L = await import("../../server/llm.js");
    L.resetClient();
    const mcp = await I.createMcpTools({ agent: { id: "res-1", name: "นักวิจัย", role: "researcher", toolsEnabled: true }, task: { id: "t10", jobId: "j10" }, context: {}, role: "researcher" });
    const k = fakeApi.requests.length;
    scenario = (body, n) => (n === k + 1
      ? { text: "ขอบวกเลขก่อน ", toolUses: [{ id: "tu_mcp", name: "fake__add", input: { a: 40, b: 2 } }], stopReason: "tool_use" }
      : { text: "ผลคือ 42", stopReason: "end_turn" });
    const ev = [];
    const r = await L.streamText({ model: "claude-test-1", system: "s", prompt: "p", clientTools: mcp.defs, onTool: (e) => ev.push(e) });
    const b1 = fakeApi.requests[k].body, b2 = fakeApi.requests[k + 1].body;
    assert.ok(b1.tools.some((t) => t.name === "fake__add" && t.input_schema.type === "object" && !("run" in t)), "นิยามเครื่องมือ MCP ถูกส่งให้ API โดยไม่มี run");
    assert.deepEqual(b2.messages[2].content, [{ type: "tool_result", tool_use_id: "tu_mcp", content: "42" }], "ผลจาก MCP server กลับไปเป็น tool_result");
    assert.equal(r.text, "ขอบวกเลขก่อน ผลคือ 42"); assert.equal(r.toolRounds, 1);
    assert.deepEqual(ev.map((e) => `${e.name}:${e.phase}`), ["fake__add:start", "fake__add:input", "fake__add:result", "tool_use:continue"]);
    assert.equal(ev[1].summary, "40 · 2", "summarizeInput ทั่วไปสำหรับเครื่องมือ MCP"); assert.equal(ev[2].ok, true);
    assert.equal(I.callsOf("fake")[0].tool, "add");
    console.log("✅ llm.streamText: นิยาม MCP → tool_use → integrations.callIntegration → tool_result → end_turn, onTool ครบ, audit");
  }
} finally {
  await I.closeAll();
  if (http) await http.close();
  if (fakeApi) await fakeApi.close?.();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log("INTEGRATIONS UNIT ALL PASSED");
process.exit(0);
