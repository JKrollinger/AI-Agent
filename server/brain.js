// brain.js — "สมอง" ของโหมด LIVE: เลือกผู้ให้บริการตามลำดับใน BRAIN แล้วสลับไปตัวถัดไปเมื่อโควตาหมด — docs/25-brain.md
//   api        Anthropic API ด้วย ANTHROPIC_API_KEY (llm.js) — คิดเงินตามโทเคน คุมด้วยงบต่อโจทย์
//   claude-cli Claude Code (`claude -p`) ที่ล็อกอินด้วยแพ็กเกจ claude.ai — ตัด ANTHROPIC_* ออกจาก env ของโปรเซสลูก จึงใช้โควตาแพ็กเกจ ไม่คิดเงินเพิ่ม
//   codex-cli  Codex (`codex exec`) ที่ล็อกอินด้วย ChatGPT — โควตาแพ็กเกจ ChatGPT
//   โควตาหมด (rate_limit_event ของ claude / ข้อความ usage limit) → พักตัวนั้นถึงเวลารีเซ็ต (หรือ BRAIN_COOLDOWN_MIN) แล้วใช้ตัวถัดไป
//   ล็อกอินหลุด/หาโปรแกรมไม่เจอ → ข้ามตัวนั้น (ตรวจใหม่ทุก 5 นาที)
//   CLI ทำงานในโฟลเดอร์ชั่วคราวว่าง ๆ: claude เปิดเฉพาะ WebSearch/WebFetch (+ เครื่องมือฝั่งเราผ่าน brain-bridge.js) · codex ใช้ sandbox read-only และไม่โหลด config/MCP ส่วนตัวของผู้ใช้
//   ไม่ import โมดูลข้อมูลใด ๆ (เทสต์ import ได้โดยไม่แตะ data/)
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { findClaudeCli, findCodexCli, spawnArgs } from "./clis.js";
import { openBridge } from "./brain-bridge.js";

export const PROVIDERS = ["api", "claude-cli", "codex-cli"];
export const LABELS = { api: "Claude API", "claude-cli": "Claude (แพ็กเกจ)", "codex-cli": "Codex (ChatGPT)" };
const STATUS_MS = 5 * 60_000;
const cooldownMs = () => Math.max(1, Number(process.env.BRAIN_COOLDOWN_MIN) || 30) * 60_000;
const idleTimeoutMs = () => Math.max(1, Number(process.env.BRAIN_TIMEOUT_MIN) || 20) * 60_000; // ไม่มีความเคลื่อนไหวนานเท่านี้ (และไม่ได้รอเครื่องมือ) = ฆ่า
const TOOL_TIMEOUT_MS = Math.max(60_000, Number(process.env.BRAIN_TOOL_TIMEOUT_MIN) * 60_000 || 4 * 60 * 60_000); // เครื่องมือที่รอคนอนุมัติ/ตอบได้นานถึงเท่านี้
const CONCURRENCY = Math.max(1, Number(process.env.BRAIN_CLI_CONCURRENCY) || 3); // CLI ทำพร้อมกันได้กี่คำขอต่อผู้ให้บริการ (ที่เหลือต่อคิว)
const err = (message, extra = {}) => Object.assign(new Error(message), extra);

/** ลำดับผู้ให้บริการจาก BRAIN (คั่นด้วย , · auto = ทุกตัว) — ค่าเริ่มต้น api (พฤติกรรมเดิม) */
export function parseOrder(spec) {
  const list = String(spec || "api").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const out = [];
  for (const p of list.includes("auto") ? PROVIDERS : list) if (PROVIDERS.includes(p) && !out.includes(p)) out.push(p);
  return out.length ? out : ["api"];
}
export const order = () => parseOrder(process.env.BRAIN);
const apiKeySet = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

// ---------------------------------------------------------------------------
// สถานะ: ใช้ได้ไหม (ตรวจโปรแกรม + ล็อกอิน แบบ async ทุก 5 นาที) · พักเพราะโควตา
// ---------------------------------------------------------------------------
const checks = new Map(); // id → { available, reason, detail, launch, checkedAt }
const cooling = new Map(); // id → { until, reason }
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = (ev) => { for (const fn of listeners) { try { fn(ev); } catch {} } };

/** env ของโปรเซสลูก: ไม่ส่งคีย์ API ต่อ — CLI จะได้ใช้การล็อกอินแพ็กเกจ ไม่เผลอคิดเงินตามโทเคน */
function childEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "OPENAI_API_KEY", "CODEX_API_KEY"]) delete env[k];
  return env;
}

function runQuick(launch, args, timeoutMs = 20_000) {
  return new Promise((resolve) => {
    let out = "", done = false;
    const child = spawn(launch.cmd, spawnArgs(launch, args), { env: childEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, shell: launch.shell });
    const finish = (code) => { if (done) return; done = true; clearTimeout(t); resolve({ code, out }); };
    const t = setTimeout(() => { try { child.kill(); } catch {} finish(-1); }, timeoutMs);
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    child.on("error", () => finish(-1));
    child.on("close", (code) => finish(code));
  });
}

async function checkProvider(id) {
  if (id === "api") return { available: apiKeySet(), reason: apiKeySet() ? "" : "ยังไม่มี ANTHROPIC_API_KEY", detail: "" };
  if (id === "claude-cli") {
    const cli = findClaudeCli();
    if (!cli.bin) return { available: false, reason: cli.error, detail: "" };
    const r = await runQuick(cli.launch, ["auth", "status"]);
    let j = null;
    try { j = JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1)); } catch {}
    if (!j?.loggedIn) return { available: false, reason: "claude CLI ยังไม่ได้ล็อกอิน — รัน claude แล้วล็อกอินด้วยบัญชี claude.ai", detail: cli.version, launch: cli.launch };
    return { available: true, reason: "", detail: `${cli.version}${j.subscriptionType ? ` · แพ็กเกจ ${j.subscriptionType}` : ""}${j.authMethod && j.authMethod !== "claude.ai" ? ` · ${j.authMethod}` : ""}`, launch: cli.launch };
  }
  const cli = findCodexCli();
  if (!cli.bin) return { available: false, reason: cli.error, detail: "" };
  const r = await runQuick(cli.launch, ["login", "status"]);
  if (r.code !== 0 || !/logged in/i.test(r.out)) return { available: false, reason: "codex CLI ยังไม่ได้ล็อกอิน — รัน codex login ด้วยบัญชี ChatGPT", detail: cli.version, launch: cli.launch };
  return { available: true, reason: "", detail: `${cli.version} · ${/chatgpt/i.test(r.out) ? "ChatGPT" : r.out.trim().split("\n")[0].slice(0, 60)}`, launch: cli.launch };
}

let refreshing = null;
/** ตรวจผู้ให้บริการทุกตัวในลำดับ (index.js เรียกตอนเริ่มก่อนตัดสินโหมด แล้วทุก 5 นาที) */
export function refresh({ force = false } = {}) {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const before = JSON.stringify(view());
    for (const id of order()) {
      const c = checks.get(id);
      if (!force && c && Date.now() - c.checkedAt < STATUS_MS) continue;
      try { checks.set(id, { ...(await checkProvider(id)), checkedAt: Date.now() }); }
      catch (e) { checks.set(id, { available: false, reason: String(e?.message || e).slice(0, 200), detail: "", checkedAt: Date.now() }); }
    }
    if (JSON.stringify(view()) !== before) notify({ type: "status" });
  })().finally(() => { refreshing = null; });
  return refreshing;
}
let timer = null;
export function startAutoRefresh() {
  if (timer) return;
  timer = setInterval(() => { refresh().catch(() => {}); }, STATUS_MS);
  timer.unref?.();
}

const coolingOf = (id) => { const c = cooling.get(id); if (c && c.until <= Date.now()) { cooling.delete(id); notify({ type: "recovered", id }); return null; } return c || null; };
const availableNow = (id) => (id === "api" ? apiKeySet() : Boolean(checks.get(id)?.available));
/** มีสมองที่ใช้ได้อย่างน้อยหนึ่งตัว (นับรวมตัวที่พักโควตาอยู่ — พักชั่วคราว ไม่ใช่ปิด) */
export const available = () => order().some(availableNow);
/** ตัวที่จะถูกใช้ถ้าเรียกตอนนี้ */
export const active = () => order().find((id) => availableNow(id) && !coolingOf(id)) || null;

export function view() {
  return {
    order: order(),
    active: active(),
    providers: order().map((id) => {
      const c = id === "api" ? { available: apiKeySet(), reason: apiKeySet() ? "" : "ยังไม่มี ANTHROPIC_API_KEY", detail: "" } : checks.get(id) || { available: false, reason: "ยังไม่ได้ตรวจ", detail: "" };
      const cool = coolingOf(id);
      return { id, label: LABELS[id], available: Boolean(c.available), reason: c.reason || "", detail: c.detail || "", coolingUntil: cool?.until || null, coolingReason: cool?.reason || "" };
    }),
  };
}

function cool(id, until, reason) {
  cooling.set(id, { until, reason: String(reason || "").slice(0, 200) });
  notify({ type: "cooling", id, until, reason });
}
function markUnavailable(id, reason) {
  const c = checks.get(id) || {};
  checks.set(id, { ...c, available: false, reason: String(reason || "").slice(0, 200), checkedAt: Date.now() });
  notify({ type: "unavailable", id, reason });
}

// ---------------------------------------------------------------------------
// เลือกผู้ให้บริการ + สลับเมื่อโควตาหมด
// ---------------------------------------------------------------------------
/**
 * เรียกโมเดลผ่านสมองตัวแรกที่ใช้ได้ — รับ/คืนรูปแบบเดียวกับ llm.streamText (+ provider)
 * @param {object} opts   ตัวเลือกของ llm.streamText
 * @param {{ api: Function, summarize?: Function }} hooks  api = เรียก Anthropic API (llm.js) · summarize = สรุป input เครื่องมือสำหรับหน้าจอ
 */
export async function route(opts, hooks) {
  const tried = [];
  for (const id of order()) {
    if (!availableNow(id)) continue;
    const paused = coolingOf(id);
    if (paused) { tried.push(`${LABELS[id]} พักถึง ${new Date(paused.until).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}`); continue; }
    try {
      const r = id === "api" ? await hooks.api(opts) : await limit(id, () => (id === "claude-cli" ? claudeCall(opts, hooks) : codexCall(opts, hooks)));
      return { ...r, provider: id };
    } catch (e) {
      if (e?.name === "AbortError" || opts.signal?.aborted) throw e;
      if (id === "api" && !order().slice(order().indexOf("api") + 1).some(availableNow)) throw e; // API ตัวเดียว = พฤติกรรมเดิม (ไม่พัก ไม่ห่อข้อความ)
      if (e?.quota) { cool(id, e.resetAt && e.resetAt > Date.now() ? e.resetAt : Date.now() + (e.cooldownMs || cooldownMs()), e.message); tried.push(`${LABELS[id]}: ${e.message}`); continue; }
      if (e?.unavailable) { markUnavailable(id, e.message); tried.push(`${LABELS[id]}: ${e.message}`); continue; }
      if (e?.skip) { tried.push(`${LABELS[id]}: ${e.message}`); continue; } // เช่น CLI รุ่นเก่าไม่รู้จักโมเดล — ตัวนี้ยังใช้ได้กับโมเดลอื่น
      throw e; // ผิดพลาดแบบอื่น (คำขอผิด/โมเดลปฏิเสธ) — สลับตัวไม่ช่วย
    }
  }
  throw err(tried.length ? `สมองทุกตัวใช้ไม่ได้ตอนนี้ — ${tried.join(" · ")}` : `ยังไม่มีสมองที่ใช้ได้ (ลำดับ ${order().join(", ")}) — ใส่ ANTHROPIC_API_KEY หรือล็อกอิน claude/codex CLI แล้วตั้ง BRAIN ใน .env`, { status: 503 });
}

const queues = new Map(); // id → { running, waiting: [] }
function limit(id, fn) {
  const q = queues.get(id) || { running: 0, waiting: [] };
  queues.set(id, q);
  return new Promise((resolve, reject) => {
    const go = () => { q.running += 1; fn().then(resolve, reject).finally(() => { q.running -= 1; q.waiting.shift()?.(); }); };
    if (q.running < CONCURRENCY) go(); else q.waiting.push(go);
  });
}

// ---------------------------------------------------------------------------
// ตัวช่วยร่วมของ CLI
// ---------------------------------------------------------------------------
const QUOTA_RE = /usage limit|limit reached|hit your (?:usage )?limit|rate[ _-]?limit|quota|too many requests|\b429\b|out of (?:credits|usage)|exceeded your/i;
const AUTH_RE = /not logged in|please (?:log ?in|run .*login)|login required|authenticat|unauthori[sz]ed|\b401\b|invalid (?:api key|token)|token (?:has )?expired|oauth/i;
const MODEL_RE = /does not support this model|model .{0,40}not (?:supported|available)|unknown model|invalid model|model_not_found/i;
/** ข้อความผิดพลาดจาก CLI → error ที่ route รู้ว่าควรพัก/ข้ามตัวนี้ */
export function classifyCliError(message, { resetAt = null } = {}) {
  const msg = String(message || "").replace(/\s+/g, " ").trim().slice(0, 300) || "ไม่ทราบสาเหตุ";
  if (MODEL_RE.test(msg)) return err(`ใช้โมเดลนี้ไม่ได้ — อัปเดต CLI (เช่น claude update) หรือตั้ง BRAIN_CLAUDE_MODEL / CODEX_MODEL (${msg})`, { skip: true }); // ข้ามไปตัวถัดไปเฉพาะคำขอนี้
  if (QUOTA_RE.test(msg)) return err(`โควตาหมด (${msg})`, { quota: true, resetAt: resetAt || resetFromText(msg) });
  if (AUTH_RE.test(msg)) return err(`ล็อกอินใช้ไม่ได้ (${msg})`, { unavailable: true });
  return err(msg);
}
/** "resets 3pm" / "try again in 2 hours 5 minutes" / "|1731430800" → เวลา ms (หาไม่ได้ = null) */
export function resetFromText(msg, now = Date.now()) {
  const epoch = /\|(\d{10})\b/.exec(msg);
  if (epoch) return Number(epoch[1]) * 1000;
  for (const inM of msg.matchAll(/\bin\s+(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?/gi)) {
    if (inM[1] || inM[2]) return now + ((Number(inM[1]) || 0) * 60 + (Number(inM[2]) || 0)) * 60_000;
  }
  return null;
}

/** system (string หรือ text blocks) → ข้อความเดียว */
export function systemText(system) {
  if (!system) return "";
  if (typeof system === "string") return system;
  return system.map((b) => (typeof b === "string" ? b : b?.text || "")).filter(Boolean).join("\n\n");
}
/** prompt (string หรือ content blocks) → blocks ที่ส่งต่อได้ (ตัด cache_control) */
export function promptBlocks(prompt) {
  if (typeof prompt === "string") return [{ type: "text", text: prompt }];
  return (prompt || []).map((b) => {
    if (typeof b === "string") return { type: "text", text: b };
    const { cache_control, ...rest } = b || {};
    return rest;
  }).filter((b) => b.type);
}
const SERVER_TOOL_OF = { WebSearch: "web_search", WebFetch: "web_fetch" };
const summarizeBuiltin = (name, input = {}) => {
  const one = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
  if (name === "web_search") return one(input.query, 80);
  if (name === "web_fetch") { try { return new URL(String(input.url)).hostname.replace(/^www\./, ""); } catch { return one(input.url, 60); } }
  return "";
};

/** รันโปรเซส CLI อ่าน stdout ทีละบรรทัด — ฆ่าเมื่อเงียบเกิน BRAIN_TIMEOUT_MIN (ยกเว้นกำลังรอเครื่องมือ) หรือถูกยกเลิก */
function runCli({ launch, args, cwd, env, input, signal, onLine, bridge }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(err("งานถูกยกเลิก", { name: "AbortError" }));
    let child;
    try { child = spawn(launch.cmd, spawnArgs(launch, args), { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: launch.shell }); }
    catch (e) { return reject(err(`เปิด CLI ไม่ได้: ${e.message}`, { unavailable: true })); }
    let stderr = "", last = Date.now(), settled = false, killedFor = null;
    const kill = (why) => { killedFor = why; try { child.kill(); } catch {} };
    const idle = setInterval(() => {
      const busy = bridge?.busy?.();
      const lastAny = Math.max(last, bridge?.lastActivity?.() || 0);
      if (!busy && Date.now() - lastAny > idleTimeoutMs()) kill("timeout");
    }, 5000);
    idle.unref?.();
    const onAbort = () => kill("abort");
    signal?.addEventListener("abort", onAbort, { once: true });
    const done = (fn) => { if (settled) return; settled = true; clearInterval(idle); signal?.removeEventListener("abort", onAbort); fn(); };
    readline.createInterface({ input: child.stdout }).on("line", (line) => { last = Date.now(); if (line.trim()) onLine(line); });
    child.stderr.on("data", (c) => { last = Date.now(); stderr = (stderr + c).slice(-4000); });
    child.on("error", (e) => done(() => reject(err(`เปิด CLI ไม่ได้: ${e.message}`, { unavailable: true }))));
    child.on("close", (code) => done(() => {
      if (killedFor === "abort") return reject(err("งานถูกยกเลิก", { name: "AbortError" }));
      if (killedFor === "timeout") return reject(err(`สมองแบบ CLI เงียบเกิน ${Math.round(idleTimeoutMs() / 60000)} นาที — หยุดงานนี้`));
      resolve({ code, stderr });
    }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "grock-brain-"));
const rmDir = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} };
const launchOf = (id) => {
  const c = checks.get(id);
  if (c?.launch) return c.launch;
  const cli = id === "claude-cli" ? findClaudeCli() : findCodexCli();
  if (!cli.bin) throw err(cli.error, { unavailable: true });
  return cli.launch;
};

// ---------------------------------------------------------------------------
// claude -p (แพ็กเกจ claude.ai)
// ---------------------------------------------------------------------------
/** อาร์กิวเมนต์ของ claude -p (pure — มี unit test) */
export function claudeArgs({ model, effort, outputSchema, systemFile, builtins = [], mcpFile = null }) {
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--permission-mode", "dontAsk", "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config", "--disable-slash-commands",
    "--system-prompt-file", systemFile, "--tools", builtins.join(",")];
  const m = process.env.BRAIN_CLAUDE_MODEL || model;
  if (m) args.push("--model", m);
  if (["low", "medium", "high", "xhigh", "max"].includes(effort)) args.push("--effort", effort);
  if (outputSchema) args.push("--json-schema", JSON.stringify(outputSchema));
  if (mcpFile) args.push("--mcp-config", mcpFile);
  const allowed = [...builtins, ...(mcpFile ? ["mcp__grock"] : [])];
  if (allowed.length) args.push("--allowedTools", ...allowed); // variadic → ไว้ท้ายสุด
  return args;
}

async function claudeCall({ model, system, prompt, effort, outputSchema, tools = [], clientTools = [], signal, onText, onThinking, onTool }, hooks = {}) {
  const launch = launchOf("claude-cli");
  const dir = tmpDir();
  let bridge = null;
  try {
    const systemFile = path.join(dir, "system.md");
    fs.writeFileSync(systemFile, systemText(system) || "You are a helpful assistant.", "utf8");
    const builtins = [...new Set((tools || []).map((t) => (t?.name === "web_search" ? "WebSearch" : t?.name === "web_fetch" ? "WebFetch" : null)).filter(Boolean))];
    let mcpFile = null;
    if ((clientTools || []).some((t) => t && typeof t.run === "function")) {
      bridge = await openBridge(clientTools, { signal, onTool, summarize: hooks.summarize });
      mcpFile = path.join(dir, "mcp.json");
      fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { grock: { type: "http", url: bridge.url } } }), "utf8");
    }
    const args = claudeArgs({ model, effort, outputSchema, systemFile, builtins, mcpFile });
    const input = `${JSON.stringify({ type: "user", message: { role: "user", content: promptBlocks(prompt) } })}\n`;
    let text = "", thinking = "", result = null, initModel = null, rateLimit = null, toolCalls = 0;
    const pending = new Map(); // index → { name, json } ของ tool_use ในข้อความปัจจุบัน
    const toolNames = new Map(); // tool_use_id → ชื่อฝั่งเรา (web_search/web_fetch)
    const onLine = (line) => {
      let e; try { e = JSON.parse(line); } catch { return; }
      if (e.type === "system" && e.subtype === "init") initModel = e.model || null;
      else if (e.type === "rate_limit_event") { const i = e.rate_limit_info || {}; if (/reject|exceed|block|denied/i.test(String(i.status || ""))) rateLimit = i; } // allowed / allowed_warning = ยังใช้ได้
      else if (e.type === "stream_event") {
        const ev = e.event || {};
        if (ev.type === "message_start") pending.clear();
        else if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use") {
          const name = SERVER_TOOL_OF[ev.content_block.name];
          if (name) { pending.set(ev.index, { name, json: "" }); toolCalls += 1; onTool?.({ name, phase: "start", summary: "", input: null }); }
        } else if (ev.type === "content_block_delta") {
          const d = ev.delta || {};
          if (d.type === "text_delta") { text += d.text; onText?.(text, d.text); }
          else if (d.type === "thinking_delta") { thinking += d.thinking; onThinking?.(thinking); }
          else if (d.type === "input_json_delta") { const p = pending.get(ev.index); if (p) p.json += d.partial_json; }
        } else if (ev.type === "content_block_stop") {
          const p = pending.get(ev.index);
          if (p) { pending.delete(ev.index); let inp = {}; try { inp = p.json ? JSON.parse(p.json) : {}; } catch {} onTool?.({ name: p.name, phase: "input", summary: summarizeBuiltin(p.name, inp), input: inp }); }
        }
      } else if (e.type === "assistant") {
        for (const b of e.message?.content || []) if (b.type === "tool_use" && SERVER_TOOL_OF[b.name]) toolNames.set(b.id, SERVER_TOOL_OF[b.name]);
      } else if (e.type === "user") {
        for (const b of Array.isArray(e.message?.content) ? e.message.content : []) {
          const name = b.type === "tool_result" && toolNames.get(b.tool_use_id);
          if (name) onTool?.({ name, phase: "result", summary: b.is_error ? (name === "web_search" ? "ค้นเว็บไม่สำเร็จ" : "อ่านหน้าเว็บไม่สำเร็จ") : (name === "web_search" ? "ค้นเว็บแล้ว" : "อ่านหน้าเว็บแล้ว"), ok: !b.is_error });
        }
      } else if (e.type === "result") result = e;
    };
    const { code, stderr } = await runCli({ launch, args, cwd: dir, env: childEnv({ MCP_TOOL_TIMEOUT: String(TOOL_TIMEOUT_MS), MCP_TIMEOUT: "30000" }), input, signal, onLine, bridge });
    const resetAt = rateLimit?.resetsAt ? Number(rateLimit.resetsAt) * 1000 : null;
    if (!result || result.is_error) {
      const msg = result ? (result.result || (result.errors || []).join("; ") || result.subtype) : (stderr.trim().split("\n").slice(-3).join(" ") || `claude จบด้วย code ${code}`);
      if (rateLimit) throw err(`โควตาแพ็กเกจหมด (${rateLimit.rateLimitType || "limit"})`, { quota: true, resetAt });
      throw classifyCliError(msg, { resetAt });
    }
    let out = String(result.result ?? text);
    if (outputSchema) {
      if (result.structured_output && typeof result.structured_output === "object") out = JSON.stringify(result.structured_output);
      else { const j = jsonIn(out); if (!j) throw err("สมอง (claude CLI) ไม่ได้ตอบเป็น JSON ตามโครงที่กำหนด"); out = j; }
    }
    const u = result.usage || {};
    const usage = {
      input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0,
      cache_read_input_tokens: u.cache_read_input_tokens || 0, cache_creation_input_tokens: u.cache_creation_input_tokens || 0,
      ...(u.server_tool_use ? { server_tool_use: u.server_tool_use } : {}),
      total_cost_usd: 0, // ใช้โควตาแพ็กเกจ ไม่คิดเงินตามโทเคน
      notional_usd: Number(result.total_cost_usd) || 0, // มูลค่าถ้าคิดตามราคา API (ไว้ดูเทียบ)
    };
    const usedModel = Object.keys(result.modelUsage || {})[0] || initModel || model;
    return { text: out, thinking, usage, model: usedModel, stopReason: result.stop_reason || "end_turn", toolCalls: toolCalls + (bridge?.calls() || 0), toolRounds: bridge?.calls() || 0 };
  } finally {
    bridge?.close();
    rmDir(dir);
  }
}

/** ข้อความที่อาจห่อ JSON ไว้ (```json …```) → สตริง JSON ที่ parse ได้ หรือ null */
export function jsonIn(text) {
  const s = String(text || "").trim();
  for (const cand of [s, s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, ""), s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1)]) {
    try { if (cand) { JSON.parse(cand); return cand; } } catch {}
  }
  return null;
}

// ---------------------------------------------------------------------------
// codex exec (แพ็กเกจ ChatGPT)
// ---------------------------------------------------------------------------
const CODEX_EFFORT = { low: "low", medium: "medium", high: "high", xhigh: "high", max: "high" };
/** อาร์กิวเมนต์ของ codex exec (pure — มี unit test) */
export function codexArgs({ dir, lastFile, schemaFile = null, effort, images = [], web = false, mcpUrl = null }) {
  const args = ["exec", "--json", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--sandbox", "read-only", "--color", "never", "-C", dir, "-o", lastFile];
  if (schemaFile) args.push("--output-schema", schemaFile);
  if (process.env.CODEX_MODEL) args.push("-m", process.env.CODEX_MODEL);
  if (CODEX_EFFORT[effort]) args.push("-c", `model_reasoning_effort="${CODEX_EFFORT[effort]}"`);
  if (web) args.push("-c", 'web_search="live"');
  // เครื่องมือฝั่งเราผ่านด่านอนุมัติของศูนย์ควบคุมอยู่แล้ว (gateTool) → ให้ codex เรียกได้โดยไม่ถามซ้ำ (exec ไม่มีคนกดอนุมัติ — ไม่ตั้ง = ถูกปฏิเสธ)
  if (mcpUrl) args.push("-c", `mcp_servers.grock.url="${mcpUrl}"`, "-c", 'mcp_servers.grock.default_tools_approval_mode="approve"', "-c", `mcp_servers.grock.tool_timeout_sec=${Math.round(TOOL_TIMEOUT_MS / 1000)}`);
  for (const f of images) args.push(`--image=${f}`);
  args.push("-"); // prompt ทาง stdin
  return args;
}

async function codexCall({ system, prompt, effort, outputSchema, tools = [], clientTools = [], signal, onText, onThinking, onTool }, hooks = {}) {
  const launch = launchOf("codex-cli");
  const dir = tmpDir();
  let bridge = null;
  try {
    const lastFile = path.join(dir, "last.txt");
    let schemaFile = null;
    if (outputSchema) { schemaFile = path.join(dir, "schema.json"); fs.writeFileSync(schemaFile, JSON.stringify(outputSchema), "utf8"); }
    const images = [];
    const parts = [];
    for (const b of promptBlocks(prompt)) {
      if (b.type === "text") parts.push(b.text);
      else if (b.type === "image" && b.source?.type === "base64") {
        const ext = String(b.source.media_type || "image/png").split("/")[1]?.replace("jpeg", "jpg") || "png";
        const f = path.join(dir, `image-${images.length + 1}.${ext}`);
        fs.writeFileSync(f, Buffer.from(b.source.data, "base64"));
        images.push(f);
        parts.push(`[ภาพแนบที่ ${images.length}]`);
      } else if (b.type === "document") parts.push(`[ไฟล์ PDF "${b.title || "ไม่มีชื่อ"}" — สมองแบบ Codex อ่าน PDF ไม่ได้ ให้บอกผู้สั่งงานถ้าจำเป็นต้องใช้]`);
    }
    if ((clientTools || []).some((t) => t && typeof t.run === "function")) bridge = await openBridge(clientTools, { signal, onTool, summarize: hooks.summarize });
    const web = (tools || []).some((t) => t?.name === "web_search" || t?.name === "web_fetch");
    const args = codexArgs({ dir, lastFile, schemaFile, effort, images, web, mcpUrl: bridge?.url || null });
    const sys = systemText(system);
    const input = `${sys ? `<instructions>\n${sys}\n</instructions>\n\n` : ""}${parts.join("\n\n")}\n\nข้อกำหนดของระบบ: ห้ามรันคำสั่ง shell หรือแก้ไฟล์ใด ๆ — ตอบจากความรู้ การค้นเว็บ และเครื่องมือที่ให้มาเท่านั้น`;
    let text = "", thinking = "", usage = null, failure = null, lastError = "", toolCalls = 0;
    const onLine = (line) => {
      let e; try { e = JSON.parse(line); } catch { return; }
      const it = e.item || {};
      if (e.type === "item.completed" && it.type === "agent_message") { text = String(it.text || ""); onText?.(text, text); }
      else if (it.type === "reasoning" && it.text) { thinking = String(it.text); onThinking?.(thinking); }
      else if (it.type === "web_search") {
        if (e.type === "item.started") { toolCalls += 1; onTool?.({ name: "web_search", phase: "start", summary: "", input: null }); }
        if (e.type === "item.completed") {
          onTool?.({ name: "web_search", phase: "input", summary: summarizeBuiltin("web_search", { query: it.query }), input: { query: it.query } });
          onTool?.({ name: "web_search", phase: "result", summary: "ค้นเว็บแล้ว", ok: true });
        }
      } else if (e.type === "turn.completed") usage = e.usage || null;
      else if (e.type === "turn.failed") failure = e.error?.message || "turn failed";
      else if (e.type === "error") lastError = String(e.message || "");
    };
    const { code, stderr } = await runCli({ launch, args, cwd: dir, env: childEnv(), input, signal, onLine, bridge });
    let out = "";
    try { out = fs.readFileSync(lastFile, "utf8").trim(); } catch {}
    if (!out) out = text.trim();
    if (failure || code !== 0 || !out) {
      const msg = failure || lastError || stderr.trim().split("\n").filter((l) => !/rmcp::transport/.test(l)).slice(-3).join(" ") || `codex จบด้วย code ${code}`;
      throw classifyCliError(msg);
    }
    if (outputSchema) { const j = jsonIn(out); if (!j) throw err("สมอง (Codex) ไม่ได้ตอบเป็น JSON ตามโครงที่กำหนด"); out = j; }
    const cached = usage?.cached_input_tokens || 0;
    return {
      text: out, thinking,
      usage: { input_tokens: Math.max(0, (usage?.input_tokens || 0) - cached), output_tokens: (usage?.output_tokens || 0) + (usage?.reasoning_output_tokens || 0), cache_read_input_tokens: cached, total_cost_usd: 0 },
      model: process.env.CODEX_MODEL ? `codex:${process.env.CODEX_MODEL}` : "codex",
      stopReason: "end_turn", toolCalls: toolCalls + (bridge?.calls() || 0), toolRounds: bridge?.calls() || 0,
    };
  } finally {
    bridge?.close();
    rmDir(dir);
  }
}

export function _resetForTests() { checks.clear(); cooling.clear(); queues.clear(); }
export function _setCheckForTests(id, c) { checks.set(id, { checkedAt: Date.now(), ...c }); }
