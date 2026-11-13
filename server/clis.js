// clis.js — หาและเรียกโปรแกรมบรรทัดคำสั่งภายนอก (Claude Code `claude`, Codex `codex`) แบบไม่ผ่าน cmd.exe เมื่อทำได้
//   ใช้โดย apply.js (Developer แก้ไฟล์จริง) และ brain.js (สมองแบบ CLI — docs/25-brain.md)
//   ไม่ import โมดูลข้อมูลใด ๆ (เทสต์ import ได้โดยไม่แตะ data/)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const CLI_CACHE_MS = 60_000;

/** ไฟล์ที่เจอ → วิธีเรียก { cmd, args, shell } — npm shim (.cmd) ชี้ไปที่ .exe/.js จริงตรง ๆ (ไม่ผ่าน cmd.exe จะได้ไม่ต้อง quote อาร์กิวเมนต์) */
export function launcherFor(file) {
  const lower = file.toLowerCase();
  if (lower.endsWith(".cmd") || lower.endsWith(".bat")) {
    if (path.basename(lower).startsWith("claude")) { // claude รุ่นใหม่เป็น claude.exe ในแพ็กเกจ (shim อาจยังชี้ cli.js)
      const pkg = path.join(path.dirname(file), "node_modules", "@anthropic-ai", "claude-code");
      for (const f of [path.join(pkg, "bin", "claude.exe"), path.join(pkg, "cli.js")]) if (fs.existsSync(f)) return launcherFor(f);
    }
    try { // shim ของ npm: "%dp0%\node_modules\<แพ็กเกจ>\bin\x.js" → เรียกไฟล์นั้นตรง ๆ (ข้าม "%dp0%\node.exe" ที่ shim ใช้หา node)
      for (const m of fs.readFileSync(file, "utf8").matchAll(/"%~?dp0%?\\([^"%]+\.(?:exe|js|mjs|cjs))"/gi)) {
        if (/^node\.exe$/i.test(m[1])) continue;
        const target = path.join(path.dirname(file), m[1]);
        if (fs.existsSync(target)) return launcherFor(target);
      }
    } catch {}
    return { cmd: file, args: [], shell: true };
  }
  if (/\.(mjs|cjs|js)$/.test(lower)) return { cmd: process.execPath, args: [file], shell: false };
  return { cmd: file, args: [], shell: false };
}
const quoteWin = (a) => (/[\s()&|<>^"]/.test(a) || a === "" ? `"${a.replace(/"/g, '\\"')}"` : a);
export function spawnArgs(launch, args) {
  return launch.shell ? [...launch.args, ...args].map(quoteWin) : [...launch.args, ...args];
}

const caches = new Map();
/**
 * หาโปรแกรม: ตัวแปร env (เช่น CLAUDE_BIN) → PATH → ตำแหน่งติดตั้งมาตรฐาน; ยืนยันด้วย --version (cache 60 วินาที)
 * @param {{ key: string, envVar: string, names: string[], extra?: string[], missing: string, force?: boolean }} o
 * @returns {{ bin: string|null, launch: object|null, version: string|null, checkedAt: number, error: string|null }}
 */
export function findCli({ key, envVar, names, extra = [], missing, force = false }) {
  const hit = caches.get(key);
  if (hit && !force && Date.now() - hit.checkedAt < CLI_CACHE_MS) return hit;
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  const candidates = [];
  if (process.env[envVar]) candidates.push(path.resolve(process.env[envVar]));
  for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean)) for (const n of names) for (const e of exts) candidates.push(path.join(dir, n + e));
  candidates.push(...extra);
  const tried = [];
  for (const c of [...new Set(candidates)]) {
    if (!fs.existsSync(c) || fs.statSync(c).isDirectory()) continue;
    tried.push(c);
    const launch = launcherFor(c);
    try {
      const v = spawnSync(launch.cmd, spawnArgs(launch, ["--version"]), { encoding: "utf8", timeout: 20000, windowsHide: true, shell: launch.shell });
      if (v.status === 0 && /\d+\.\d+/.test(v.stdout || "")) {
        const out = { bin: c, launch, version: (v.stdout || "").trim().split("\n")[0], checkedAt: Date.now(), error: null };
        caches.set(key, out);
        return out;
      }
    } catch {}
  }
  const out = { bin: null, launch: null, version: null, checkedAt: Date.now(), error: `${missing}${tried.length ? ` — ลองแล้ว: ${tried.join(", ")}` : ""}` };
  caches.set(key, out);
  return out;
}

const home = () => process.env.USERPROFILE || process.env.HOME || "";
/** Claude Code CLI (CLAUDE_BIN) */
export function findClaudeCli({ force = false } = {}) {
  const extra = process.platform === "win32"
    ? [...(process.env.APPDATA ? [path.join(process.env.APPDATA, "npm", "claude.cmd")] : []), ...(home() ? [path.join(home(), ".local", "bin", "claude.exe")] : [])]
    : [...(home() ? [path.join(home(), ".local", "bin", "claude")] : []), "/usr/local/bin/claude", "/opt/homebrew/bin/claude"];
  return findCli({ key: "claude", envVar: "CLAUDE_BIN", names: ["claude"], extra, missing: "ไม่พบ claude CLI (ติดตั้ง Claude Code หรือตั้ง CLAUDE_BIN ใน .env)", force });
}
/** Codex CLI (CODEX_BIN) */
export function findCodexCli({ force = false } = {}) {
  const extra = process.platform === "win32"
    ? (process.env.APPDATA ? [path.join(process.env.APPDATA, "npm", "codex.cmd")] : [])
    : ["/usr/local/bin/codex", "/opt/homebrew/bin/codex", ...(home() ? [path.join(home(), ".local", "bin", "codex")] : [])];
  return findCli({ key: "codex", envVar: "CODEX_BIN", names: ["codex"], extra, missing: "ไม่พบ codex CLI (npm install -g @openai/codex หรือตั้ง CODEX_BIN ใน .env)", force });
}
