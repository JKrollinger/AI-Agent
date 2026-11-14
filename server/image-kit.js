// image-kit.js — "ชุดภาพประจำโปรเจกต์" (docs/07-projects.md ข้อ 9.1): แต่ละโปรเจกต์ออกแบบกติกาภาพของตัวเอง ระบบใช้ให้ทุกภาพอัตโนมัติ
//   .grock/image.md        = บรีฟภาพของแบรนด์ (art direction สี ตัวอักษร สิ่งที่ห้าม พื้นที่ที่ต้องเว้น) → ต่อท้ายทุก prompt + อยู่ในคำแนะนำของคนที่เจนภาพ
//   project.json "image"   = { size: ขนาดเริ่มต้น, references: [{ file, note }] ภาพอ้างอิงแนบทุกภาพ (codex ≤ 5), post: ขั้นหลังเจน }
//   post (เช่น วางแถบโลโก้/เบอร์จริงหลังเจน) = รันสคริปต์ของโปรเจกต์ → ต้องเปิดเองใน .env ของ Grock: IMAGE_POST_PROJECTS=<id>,<id>
//     (project.json อยู่ในโฟลเดอร์โปรเจกต์ ใครแก้ไฟล์โปรเจกต์ได้ก็แก้คำสั่งได้ — จึงไม่รันจนกว่าเจ้าของ Grock อนุญาตโปรเจกต์นั้น)
//   แนวทางมาจากปลั๊กอิน gpt-image (codex exec + ChatGPT) และระบบภาพที่ AssetX/DivisionX วัดผลจริง (PASS-THROUGH RULE, ห้ามโมเดลวาดโลโก้/เบอร์)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

export const MAX_IMAGE_BRIEF_CHARS = 6000;
export const MAX_IMAGE_REFS = 5;
export const POST_RUNNERS = ["powershell", "node", "python"];
export const IMAGE_REF_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const PLACEHOLDER_RE = /\{(src|dst|root|width|height)\}/g;

const EMPTY_KIT = Object.freeze({ brief: "", size: "", refs: [], post: null, postEnabled: false });

/** โปรเจกต์ที่เจ้าของ Grock อนุญาตให้รันขั้นหลังเจน (IMAGE_POST_PROJECTS=assetx,dvx หรือ * = ทุกโปรเจกต์) */
export function postAllowed(projectId, env = process.env) {
  const list = String(env.IMAGE_POST_PROJECTS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return Boolean(projectId) && (list.includes("*") || list.includes(String(projectId).toLowerCase()));
}

/** ชุดภาพของ pack → { brief, size, refs: [{ abs, rel, note }], post, postEnabled } (ไม่มี pack/ไม่ได้ตั้ง = ชุดว่าง) */
export function imageKitOf(pack, env = process.env) {
  const k = pack?.image;
  if (!k) return EMPTY_KIT;
  return { brief: k.brief || "", size: k.size || "", refs: k.refs || [], post: k.post || null, postEnabled: Boolean(k.post) && postAllowed(pack.id, env) };
}

/** มีอะไรให้ใช้หรือไม่ (ใช้ตัดสินว่าจะเพิ่มส่วน "ชุดภาพของโปรเจกต์" ในคำแนะนำหรือไม่) */
export const hasKit = (kit) => Boolean(kit && (kit.brief || kit.size || kit.refs?.length || kit.post));

/** คำสั่งที่จะรัน (pure — มี unit test): แทน {src} {dst} {root} {width} {height} ใน args (ทั้งค่า ไม่ต่อ string ผ่าน shell) */
export function postCommand(post, { src, dst, root, width = 0, height = 0 }) {
  const vars = { src, dst, root, width: String(width), height: String(height) };
  const args = (post.args || []).map((a) => String(a).replace(PLACEHOLDER_RE, (_, k) => vars[k]));
  if (post.run === "powershell") return { cmd: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", post.script, ...args] };
  if (post.run === "node") return { cmd: process.execPath, args: [post.script, ...args] };
  if (post.run === "python") return { cmd: process.platform === "win32" ? "python" : "python3", args: [post.script, ...args] };
  throw new Error(`post.run ต้องเป็น ${POST_RUNNERS.join(" | ")}`);
}

// ค่าลับไม่ต้องส่งให้สคริปต์ตกแต่งภาพ
const SECRET_ENV_RE = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|SESSION/i;
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET_ENV_RE.test(k)));

function killTree(child) {
  try {
    if (process.platform === "win32") spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else child.kill("SIGKILL");
  } catch {}
}

/**
 * ขั้นหลังเจนของโปรเจกต์ (เช่น วางแถบโลโก้/เบอร์จริง): เขียนภาพลงโฟลเดอร์ชั่วคราว → รันสคริปต์ (ไม่ผ่าน shell, cwd = รากโปรเจกต์) → อ่านไฟล์ผลลัพธ์
 * → { buffer, note } · ล้ม/เกินเวลา = throw (ผู้เรียกเก็บภาพดิบไว้และแจ้งเตือน)
 */
export function runImagePost(kit, { buffer, ext = "png", root, width = 0, height = 0, signal } = {}) {
  const post = kit?.post;
  if (!post || !kit.postEnabled) return Promise.reject(new Error("ขั้นหลังเจนยังไม่ได้เปิด (IMAGE_POST_PROJECTS)"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "grock-image-post-"));
  const src = path.join(work, `src.${ext}`);
  const dst = path.join(work, `out.${post.ext || "jpg"}`);
  fs.writeFileSync(src, buffer);
  const { cmd, args } = postCommand(post, { src, dst, root, width, height });
  const done = (fn) => { try { return fn(); } finally { try { fs.rmSync(work, { recursive: true, force: true }); } catch {} } };
  return new Promise((resolve, reject) => {
    let out = "", err = "", why = null, child;
    try { child = spawn(cmd, args, { cwd: root, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); }
    catch (e) { return done(() => reject(new Error(`เปิดสคริปต์หลังเจนไม่ได้: ${e.message}`))); }
    const timer = setTimeout(() => { why = "timeout"; killTree(child); }, (post.timeoutSec || 90) * 1000);
    const onAbort = () => { why = "abort"; killTree(child); };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (d) => { out = (out + d).slice(-4000); });
    child.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
    child.on("error", (e) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); done(() => reject(new Error(`เปิดสคริปต์หลังเจนไม่ได้: ${e.message}`))); });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      done(() => {
        if (why === "abort") return reject(Object.assign(new Error("งานถูกยกเลิก"), { name: "AbortError" }));
        if (why === "timeout") return reject(new Error(`สคริปต์หลังเจนเกิน ${post.timeoutSec || 90} วินาที`));
        let bytes = null;
        try { bytes = fs.readFileSync(dst); } catch {}
        if (code !== 0 || !bytes?.length) return reject(new Error(`สคริปต์หลังเจนไม่สำเร็จ (exit ${code}) ${err.replace(/\s+/g, " ").trim().slice(-200)}`));
        const last = out.trim().split(/\r?\n/).filter(Boolean).at(-1) || "";
        resolve({ buffer: bytes, note: last.replace(/\s+/g, " ").slice(0, 200) });
      });
    });
  });
}
