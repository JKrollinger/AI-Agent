// mcp.js — MCP client ฝั่งศูนย์ควบคุม (Model Context Protocol, JSON-RPC 2.0) ไม่มี dependency
//   transport "stdio": รันคำสั่งบนเครื่องนี้ คุยผ่าน stdin/stdout บรรทัดละ 1 ข้อความ (เหมือน tools/mcp-server.mjs ซึ่งเป็นฝั่ง server)
//   transport "http":  Streamable HTTP — POST ทุกข้อความไปที่ URL เดียว ตอบกลับเป็น JSON หรือ SSE (text/event-stream), Mcp-Session-Id จาก initialize
//   รองรับ: initialize → notifications/initialized, tools/list (มี cursor), tools/call, ping จาก server, notifications/cancelled เมื่อถูกยกเลิก
//   ดู docs/12-integrations.md
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { checkUrl, parseAllowList, readCapped, NetGuardError } from "./net-guard.js";

export const PROTOCOL_VERSION = "2025-06-18";
export const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const CLIENT_INFO = { name: "ai-workforce-control-center", title: "AI Workforce Control Center", version: "0.1.0" };
export const CONNECT_TIMEOUT_MS = Math.max(5_000, Number(process.env.MCP_CONNECT_TIMEOUT_MS) || 90_000); // npx รอบแรกต้องดาวน์โหลดแพ็กเกจ
export const DEFAULT_TIMEOUT_MS = 60_000;
const STDERR_TAIL = 4_000;
const NOISE_KEEP = 20;
export const MAX_MESSAGE_BYTES = 50_000_000; // ข้อความเดียวจาก server (stdio และ HTTP เท่ากัน)
/** ปลายทาง HTTP ที่อนุญาตให้อยู่ในเครื่อง/LAN: MCP_ALLOW_PRIVATE=127.0.0.1:9000,mcp.lan (อ่านทุกครั้ง) — ที่เหลือต้องเป็นที่อยู่สาธารณะ (net-guard.js) */
const guardHttp = (url, label) => checkUrl(url, { allowPrivate: parseAllowList(process.env.MCP_ALLOW_PRIVATE), label });

const shorten = (s, n = 200) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const abortError = (msg = "งานถูกยกเลิก") => Object.assign(new Error(msg), { name: "AbortError" });

// ---------------------------------------------------------------------------
// environment ของโปรเซส MCP: ไม่สืบทอด process.env ทั้งก้อน (มีคีย์จาก .env ทุกตัว) — ส่งเฉพาะตัวแปรระบบพื้นฐาน + env ของ integration
// ---------------------------------------------------------------------------
const BASE_ENV_KEYS = process.platform === "win32"
  ? ["PATH", "Path", "PATHEXT", "SYSTEMROOT", "SystemRoot", "WINDIR", "windir", "COMSPEC", "ComSpec", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMFILES", "ProgramFiles", "ProgramFiles(x86)", "PROGRAMDATA", "ProgramData", "ALLUSERSPROFILE", "USERNAME", "COMPUTERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS", "LANG", "SYSTEMDRIVE", "SystemDrive", "PUBLIC"]
  : ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TERM", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME"];
export function baseEnv(src = process.env) {
  const out = {};
  for (const k of BASE_ENV_KEYS) if (src[k] !== undefined) out[k] = src[k];
  // ตัวแปรของ npm/node ที่ npx ต้องใช้หาแคช (ไม่มีคีย์ลับ)
  for (const k of Object.keys(src)) if (/^(npm_config_cache|NPM_CONFIG_CACHE|NODE_EXTRA_CA_CERTS|NODE_OPTIONS|HTTPS?_PROXY|https?_proxy|NO_PROXY|no_proxy)$/.test(k)) out[k] = src[k];
  return out;
}

// ---------------------------------------------------------------------------
// การรันคำสั่งบน Windows: npx/uvx/claude เป็น .cmd ต้องผ่าน cmd.exe (shell) → quote อาร์กิวเมนต์เอง
// ---------------------------------------------------------------------------
const quoteWin = (a) => (/[\s()&|<>^"]/.test(a) || a === "" ? `"${a.replace(/"/g, '\\"')}"` : a);
/** หาไฟล์ของคำสั่งบน Windows (PATH + PATHEXT) → { file, kind: "exec" (.exe) | "shell" (.cmd/.bat ต้องผ่าน cmd.exe) | "node" (.js) } — ไม่พบ = spawn ตรง ๆ ให้ ENOENT รายงาน */
export function resolveCommand(command) {
  const cmd = String(command).trim();
  const kindOf = (f) => (/\.(cmd|bat)$/i.test(f) ? "shell" : /\.(mjs|cjs|js)$/i.test(f) ? "node" : "exec");
  if (process.platform !== "win32") return { file: cmd, kind: kindOf(cmd) };
  const exts = String(process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const ext = path.extname(cmd).toLowerCase();
  const hasExt = exts.includes(ext) || /^\.(mjs|cjs|js)$/.test(ext);
  const dirs = /[\\/]/.test(cmd) ? [""] : ["", ...String(process.env.PATH || process.env.Path || "").split(";").map((d) => d.trim()).filter(Boolean)];
  for (const dir of dirs) {
    const base = dir ? path.join(dir, cmd) : cmd;
    for (const f of hasExt ? [base] : exts.map((e) => base + e)) { // ไม่มีนามสกุล → ลองตาม PATHEXT เท่านั้น (ไฟล์ "npx" เปล่า ๆ เป็นสคริปต์ POSIX รันบน Windows ไม่ได้)
      try { if (fs.statSync(f).isFile()) return { file: f, kind: kindOf(f) }; } catch { /* ไม่มี */ }
    }
  }
  return { file: cmd, kind: kindOf(cmd) };
}
export function spawnSpec(command, args = []) {
  const r = resolveCommand(command);
  if (r.kind === "node") return { cmd: process.execPath, args: [r.file, ...args], shell: false };
  if (r.kind === "shell" && process.platform === "win32") {
    // .cmd/.bat (npx, uvx, claude จาก npm) ต้องผ่าน cmd.exe: ส่งบรรทัดคำสั่งทั้งก้อนแบบ verbatim (ไม่ใช้ shell: true ซึ่ง Node 24 เตือนเรื่องการต่อสตริง)
    const line = [r.file, ...args].map(quoteWin).join(" ");
    return { cmd: process.env.COMSPEC || "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], shell: false, windowsVerbatimArguments: true };
  }
  return { cmd: r.file, args: [...args], shell: false };
}

/** ฆ่าโปรเซสพร้อมลูก (บน Windows ที่รันผ่าน cmd.exe ต้อง taskkill /T ไม่งั้น npx/node ลูกค้างอยู่) */
export function killTree(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode) return;
  if (process.platform === "win32") {
    try { spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {}); } catch { /* ignore */ }
    return;
  }
  try { proc.kill("SIGTERM"); } catch { /* ignore */ }
  setTimeout(() => { try { if (proc.exitCode === null && !proc.signalCode) proc.kill("SIGKILL"); } catch { /* ignore */ } }, 3000).unref();
}

// ---------------------------------------------------------------------------
// SSE parser (สำหรับ transport http): text/event-stream → ข้อความ JSON-RPC ใน data:
// ---------------------------------------------------------------------------
export function parseSse(chunkText, state = { buf: "" }) {
  state.buf += chunkText;
  const out = [];
  let i;
  while ((i = state.buf.indexOf("\n\n")) >= 0) {
    const block = state.buf.slice(0, i);
    state.buf = state.buf.slice(i + 2);
    const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
    if (!data) continue;
    try { out.push(JSON.parse(data)); } catch { /* ข้าม event ที่ไม่ใช่ JSON */ }
  }
  return out;
}

const combineSignals = (a, b) => (a && b ? AbortSignal.any([a, b]) : a || b || undefined);

// ---------------------------------------------------------------------------
// McpClient
// ---------------------------------------------------------------------------
export class McpClient {
  /**
   * @param {object} cfg  { id, name, transport: "stdio"|"http", command, args, cwd, env, url, headers, timeoutMs, connectTimeoutMs }
   *   env/headers/args ต้องแทนค่า ${secret:} แล้ว (integrations.js ทำให้ก่อนสร้าง client)
   */
  constructor(cfg = {}) {
    this.cfg = cfg;
    this.id = cfg.id || "mcp";
    this.label = cfg.name || cfg.id || "MCP";
    this.transport = cfg.transport === "http" ? "http" : "stdio";
    this.timeoutMs = Math.max(1000, Number(cfg.timeoutMs) || DEFAULT_TIMEOUT_MS);
    this.connectTimeoutMs = Math.max(this.timeoutMs, Number(cfg.connectTimeoutMs) || CONNECT_TIMEOUT_MS);
    this.seq = 0;
    this.pending = new Map(); // id → { resolve, reject, timer }
    this.server = null; // { name, version, title }
    this.protocolVersion = null;
    this.capabilities = {};
    this.instructions = "";
    this.connected = false;
    this.closed = false;
    this.toolsCache = null;
    this.toolsDirty = false;
    this.lastUsedAt = Date.now();
    this.closeListeners = new Set();
    // stdio
    this.proc = null;
    this.stdoutBuf = "";
    this.stderrTail = "";
    this.noise = [];
    this.exitInfo = null;
    // http
    this.sessionId = null;
  }

  onClose(fn) { this.closeListeners.add(fn); return () => this.closeListeners.delete(fn); }
  touch() { this.lastUsedAt = Date.now(); }

  // ---------- เชื่อมต่อ ----------
  async connect() {
    if (this.connected) return this.info();
    if (this.closed) throw new Error(`การเชื่อมต่อ ${this.label} ถูกปิดแล้ว — สร้างใหม่`);
    if (this.transport === "stdio") this.spawnProcess();
    const params = { protocolVersion: PROTOCOL_VERSION, capabilities: { roots: { listChanged: false } }, clientInfo: CLIENT_INFO };
    const r = await this.request("initialize", params, { timeoutMs: this.connectTimeoutMs, init: true });
    if (!r || typeof r !== "object") throw new Error(`${this.label}: initialize ตอบไม่ถูกต้อง`);
    this.protocolVersion = typeof r.protocolVersion === "string" ? r.protocolVersion : PROTOCOL_VERSION;
    this.capabilities = r.capabilities && typeof r.capabilities === "object" ? r.capabilities : {};
    this.server = r.serverInfo && typeof r.serverInfo === "object" ? { name: shorten(r.serverInfo.name, 80), version: shorten(r.serverInfo.version, 40), title: shorten(r.serverInfo.title || "", 80) } : { name: this.label, version: "" };
    this.instructions = typeof r.instructions === "string" ? r.instructions.slice(0, 4000) : "";
    this.connected = true;
    await this.notify("notifications/initialized", {});
    if (!this.capabilities.tools) this.noise.push("server ไม่ประกาศ capability tools");
    return this.info();
  }
  info() {
    return { id: this.id, server: this.server, protocolVersion: this.protocolVersion, capabilities: Object.keys(this.capabilities), instructions: this.instructions, transport: this.transport, supported: SUPPORTED_VERSIONS.includes(this.protocolVersion) };
  }

  // ---------- เครื่องมือ ----------
  async listTools({ force = false, signal } = {}) {
    if (this.toolsCache && !force && !this.toolsDirty) return this.toolsCache;
    const tools = [];
    let cursor;
    for (let page = 0; page < 20; page++) {
      const r = await this.request("tools/list", cursor ? { cursor } : {}, { signal });
      for (const t of Array.isArray(r?.tools) ? r.tools : []) {
        if (!t || typeof t.name !== "string" || !t.name) continue;
        tools.push({ name: t.name, title: typeof t.title === "string" ? t.title : "", description: typeof t.description === "string" ? t.description : "", inputSchema: t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object", properties: {} }, annotations: t.annotations && typeof t.annotations === "object" ? t.annotations : null });
      }
      cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : null;
      if (!cursor) break;
    }
    this.toolsCache = tools;
    this.toolsDirty = false;
    return tools;
  }

  /**
   * เรียกเครื่องมือ → { content: block[], isError, structuredContent, text }
   *   text = ข้อความรวมจาก block ชนิด text (+ สรุปของ block ชนิดอื่น) สำหรับส่งให้โมเดล
   */
  async callTool(name, args = {}, { signal, timeoutMs } = {}) {
    this.touch();
    const r = await this.request("tools/call", { name, arguments: args && typeof args === "object" ? args : {} }, { signal, timeoutMs });
    const content = Array.isArray(r?.content) ? r.content : [];
    const isError = r?.isError === true;
    const parts = [];
    for (const b of content) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "text") parts.push(String(b.text ?? ""));
      else if (b.type === "image") parts.push(`[ภาพ ${b.mimeType || "image"} ${Math.round(String(b.data || "").length * 0.75 / 1024)} KB]`);
      else if (b.type === "audio") parts.push(`[เสียง ${b.mimeType || "audio"}]`);
      else if (b.type === "resource") parts.push(typeof b.resource?.text === "string" ? b.resource.text : `[resource ${b.resource?.uri || ""}${b.resource?.mimeType ? ` ${b.resource.mimeType}` : ""}]`);
      else if (b.type === "resource_link") parts.push(`[ลิงก์ ${b.uri || ""}${b.name ? ` ${b.name}` : ""}]`);
      else parts.push(`[${b.type || "content"}]`);
    }
    let text = parts.join("\n").trim();
    if (!text && r?.structuredContent !== undefined) { try { text = JSON.stringify(r.structuredContent); } catch { text = ""; } }
    return { content, isError, structuredContent: r?.structuredContent, text };
  }

  // ---------- JSON-RPC ----------
  request(method, params, { timeoutMs, signal, init = false } = {}) {
    if (this.closed) return Promise.reject(new Error(`การเชื่อมต่อ ${this.label} ถูกปิดแล้ว`));
    if (!init && !this.connected) return Promise.reject(new Error(`${this.label} ยังไม่ได้เชื่อมต่อ`));
    if (signal?.aborted) return Promise.reject(abortError());
    const id = ++this.seq;
    const msg = { jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) };
    const wait = Math.max(1000, Number(timeoutMs) || this.timeoutMs);
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, timer: null, onAbort: null };
      const finish = (fn, v) => { if (!this.pending.has(id)) return; this.pending.delete(id); clearTimeout(entry.timer); if (entry.onAbort) signal?.removeEventListener("abort", entry.onAbort); fn(v); };
      entry.timer = setTimeout(() => { this.cancelRemote(id, "timeout"); finish(reject, new Error(`${this.label}: ${method} ไม่ตอบใน ${Math.round(wait / 1000)} วินาที${this.hint()}`)); }, wait);
      if (signal) { entry.onAbort = () => { this.cancelRemote(id, "cancelled"); finish(reject, abortError()); }; signal.addEventListener("abort", entry.onAbort, { once: true }); }
      this.pending.set(id, { ...entry, finish });
      this.transport === "stdio"
        ? this.writeStdio(msg, (err) => finish(reject, err))
        : this.postHttp(msg, { signal, timeoutMs: wait, init }).then((res) => { if (res !== undefined) this.handleMessage(res); }).catch((err) => finish(reject, err));
    });
  }
  notify(method, params) {
    const msg = { jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) };
    if (this.transport === "stdio") { this.writeStdio(msg, () => {}); return Promise.resolve(); } // เขียนไม่ได้ = โปรเซสตายแล้ว (request ถัดไปจะรายงานเอง)
    return this.postHttp(msg, { notification: true, timeoutMs: 15_000 }).catch(() => {});
  }
  cancelRemote(requestId, reason) { try { void this.notify("notifications/cancelled", { requestId, reason }); } catch { /* ignore */ } }

  /** ข้อความจาก server (response / request / notification) */
  handleMessage(msg) {
    if (Array.isArray(msg)) { msg.forEach((m) => this.handleMessage(m)); return; }
    if (!msg || typeof msg !== "object") return;
    if (msg.id !== undefined && msg.method === undefined) { // response
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.error) p.finish(p.reject, new Error(`${this.label}: ${shorten(msg.error.message || "error", 300)}${msg.error.code !== undefined ? ` (code ${msg.error.code})` : ""}`));
      else p.finish(p.resolve, msg.result);
      return;
    }
    if (msg.method && msg.id !== undefined) { // request จาก server
      const reply = (result, error) => this.send({ jsonrpc: "2.0", id: msg.id, ...(error ? { error } : { result: result ?? {} }) });
      if (msg.method === "ping") return reply({});
      if (msg.method === "roots/list") return reply({ roots: [] });
      return reply(null, { code: -32601, message: `client ไม่รองรับ ${msg.method}` });
    }
    if (msg.method) { // notification
      if (msg.method === "notifications/tools/list_changed") this.toolsDirty = true;
      else if (msg.method === "notifications/message" && msg.params?.data !== undefined) this.pushNoise(`[${msg.params.level || "log"}] ${shorten(typeof msg.params.data === "string" ? msg.params.data : JSON.stringify(msg.params.data), 300)}`);
    }
  }
  send(msg) {
    if (this.transport === "stdio") this.writeStdio(msg, () => {});
    else void this.postHttp(msg, { notification: true, timeoutMs: 15_000 }).catch(() => {});
  }
  pushNoise(line) { this.noise.push(line); if (this.noise.length > NOISE_KEEP) this.noise.shift(); }
  hint() {
    const tail = shorten(this.stderrTail.split("\n").filter((l) => l.trim()).slice(-3).join(" | "), 300);
    return tail ? ` — stderr: ${tail}` : "";
  }

  // ---------- stdio ----------
  spawnProcess() {
    const c = this.cfg;
    if (!c.command || !String(c.command).trim()) throw new Error(`${this.label}: ไม่ได้ระบุคำสั่ง (command)`);
    const spec = spawnSpec(c.command, Array.isArray(c.args) ? c.args.map(String) : []);
    const env = { ...baseEnv(), ...(c.env && typeof c.env === "object" ? c.env : {}) };
    const cwd = c.cwd ? path.resolve(String(c.cwd)) : undefined;
    let proc;
    try {
      proc = spawn(spec.cmd, spec.args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: spec.shell, ...(spec.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) });
    } catch (err) {
      throw new Error(`${this.label}: รันคำสั่ง "${c.command}" ไม่ได้ — ${err.message}`);
    }
    this.proc = proc;
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => this.onStdout(chunk));
    proc.stderr.on("data", (chunk) => { this.stderrTail = (this.stderrTail + chunk).slice(-STDERR_TAIL); });
    proc.on("error", (err) => this.fail(new Error(`${this.label}: รันคำสั่ง "${c.command}" ไม่ได้ — ${err.code === "ENOENT" ? "ไม่พบคำสั่ง (ติดตั้งแล้วหรือยัง? อยู่ใน PATH ไหม?)" : err.message}`)));
    proc.on("exit", (code, sig) => {
      this.exitInfo = { code, signal: sig };
      this.fail(new Error(`${this.label}: โปรเซส MCP ปิดตัว (${sig ? `signal ${sig}` : `exit ${code}`})${this.hint()}`));
    });
    proc.stdin.on("error", () => {});
  }
  onStdout(chunk) {
    this.stdoutBuf += chunk;
    let i;
    while ((i = this.stdoutBuf.indexOf("\n")) >= 0) {
      const line = this.stdoutBuf.slice(0, i).trim();
      this.stdoutBuf = this.stdoutBuf.slice(i + 1);
      if (!line) continue;
      if (line[0] !== "{" && line[0] !== "[") { this.pushNoise(shorten(line, 300)); continue; } // บางเซิร์ฟเวอร์พิมพ์ log ออก stdout
      let msg;
      try { msg = JSON.parse(line); } catch { this.pushNoise(shorten(line, 300)); continue; }
      this.handleMessage(msg);
    }
    if (this.stdoutBuf.length > MAX_MESSAGE_BYTES) this.fail(new Error(`${this.label}: ข้อความจาก server ใหญ่เกิน 50 MB`));
  }
  writeStdio(msg, onError) {
    const proc = this.proc;
    if (!proc || proc.exitCode !== null || proc.signalCode || !proc.stdin.writable) { onError(new Error(`${this.label}: โปรเซส MCP ไม่ทำงานแล้ว${this.hint()}`)); return false; }
    try { proc.stdin.write(JSON.stringify(msg) + "\n"); return true; } catch (err) { onError(err); return false; }
  }

  // ---------- http (Streamable HTTP) ----------
  async postHttp(msg, { signal, timeoutMs, notification = false, init = false } = {}) {
    const c = this.cfg;
    if (!c.url) throw new Error(`${this.label}: ไม่ได้ระบุ URL`);
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", ...(c.headers && typeof c.headers === "object" ? c.headers : {}) };
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    if (this.protocolVersion && !init) headers["mcp-protocol-version"] = this.protocolVersion;
    await guardHttp(c.url, this.label); // ตรวจทุกคำขอ (ไม่ใช่แค่ตอนบันทึก) — ที่อยู่ภายในต้องอยู่ใน MCP_ALLOW_PRIVATE
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), Math.max(1000, Number(timeoutMs) || this.timeoutMs));
    let res;
    try {
      res = await fetch(c.url, { method: "POST", headers, body: JSON.stringify(msg), signal: combineSignals(ac.signal, signal), redirect: "manual" });
    } catch (err) {
      clearTimeout(timer);
      if (signal?.aborted) throw abortError();
      throw new Error(`${this.label}: ต่อ ${c.url} ไม่ได้ — ${err?.cause?.code || err?.cause?.message || err.message}`);
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    try {
      if (res.status === 202 || res.status === 204) return undefined;
      if (res.status === 401 || res.status === 403) throw new Error(`${this.label}: ปลายทางปฏิเสธ (HTTP ${res.status}) — ตรวจคีย์ใน headers`);
      if (res.status === 404 && this.sessionId && !init) { this.sessionId = null; this.connected = false; throw new Error(`${this.label}: เซสชันหมดอายุ (HTTP 404) — ระบบจะเชื่อมต่อใหม่ในครั้งถัดไป`); }
      if (!res.ok) throw new Error(`${this.label}: HTTP ${res.status}${res.status >= 300 && res.status < 400 ? " (redirect — ใช้ URL ปลายทางตรง ๆ)" : ""} ${shorten(await readCapped(res, 65_536, this.label).catch(() => ""), 200)}`.trim());
      if (notification) return undefined;
      const ct = String(res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("text/event-stream")) {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        const st = { buf: "" };
        let total = 0;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_MESSAGE_BYTES) { reader.cancel().catch(() => {}); throw new NetGuardError(`${this.label}: stream ใหญ่เกิน 50 MB`); }
          for (const m of parseSse(dec.decode(value, { stream: true }), st)) {
            if (m && m.id === msg.id && m.method === undefined) { reader.cancel().catch(() => {}); return m; }
            this.handleMessage(m); // request/notification ของ server ระหว่าง stream
          }
        }
        throw new Error(`${this.label}: stream จบโดยไม่มีคำตอบของ ${msg.method}`);
      }
      const text = await readCapped(res, MAX_MESSAGE_BYTES, this.label);
      if (!text.trim()) return undefined;
      try { return JSON.parse(text); } catch { throw new Error(`${this.label}: ตอบกลับไม่ใช่ JSON (${shorten(text, 120)})`); }
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- ปิด ----------
  fail(err) {
    if (this.closed && !this.pending.size) return;
    this.connected = false;
    for (const p of [...this.pending.values()]) p.finish(p.reject, err);
    this.pending.clear();
    this.closeSelf(false);
  }
  async close() { this.closeSelf(true); }
  closeSelf(graceful) {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    const proc = this.proc;
    if (proc) {
      try { proc.stdin.end(); } catch { /* ignore */ }
      if (graceful) setTimeout(() => killTree(proc), 1500).unref(); else killTree(proc);
    }
    if (this.transport === "http" && this.sessionId && graceful) { // ปิดเซสชัน: ผ่าน net-guard และไม่ตามรีไดเรกต์ (เดิมตามได้ → ปลายทางพา DELETE พร้อม header ลับไปที่อื่น)
      const headers = { ...(this.cfg.headers || {}), "mcp-session-id": this.sessionId };
      const url = this.cfg.url;
      void guardHttp(url, this.label).then(() => fetch(url, { method: "DELETE", headers, redirect: "manual", signal: AbortSignal.timeout(5000) })).catch(() => {});
    }
    for (const fn of this.closeListeners) { try { fn(this); } catch { /* ignore */ } }
    this.closeListeners.clear();
  }
}

/** เชื่อมต่อใหม่ → initialize + tools/list → ปิด : { ok, server, protocolVersion, tools, ms, noise } (โยน Error เมื่อล้มเหลว) */
export async function probe(cfg, { signal } = {}) {
  const t0 = Date.now();
  const client = new McpClient(cfg);
  try {
    const info = await client.connect();
    const tools = await client.listTools({ signal });
    return { ok: true, server: info.server, protocolVersion: info.protocolVersion, supported: info.supported, instructions: info.instructions, tools, ms: Date.now() - t0, noise: client.noise.slice(-5) };
  } finally {
    await client.close();
  }
}
