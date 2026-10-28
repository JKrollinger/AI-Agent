// deliverables.js — "ผลงานจับต้องได้" ของโจทย์: ไฟล์ที่เครื่องมือสร้าง (เช่น ภาพจาก generate_image) + manifest.json
//
// ที่เก็บ: โจทย์ที่ผูกโปรเจกต์ → <โปรเจกต์>/<output.dir>/<jobId>/files/<ชื่อ>.<ext> (โฟลเดอร์เดียวกับ result.md / tasks/)
//         โจทย์ไม่มีโปรเจกต์ ("workspace") → <GROCK_DATA_DIR>/out/<jobId>/files/… (data/ ไม่เข้า git)
// ทุกพาธผ่าน resolveInRoot (กัน ../, ไดรฟ์อื่น, junction ออกนอกโฟลเดอร์, ชื่อสงวนของ Windows) และชื่อไฟล์ถูกทำให้สะอาด (a-z 0-9 - _)
// manifest.json ที่รากของโฟลเดอร์ผลงาน: { jobId, updatedAt, files: [{ path, kind, mime, bytes, sha256, width, height, prompt, size, style, provider, model, costUsd, ms, taskId, taskTitle, agentId, agentName, createdAt }] }
// เสิร์ฟให้หน้าเว็บผ่าน GET /api/jobs/:id/files/<path> (index.js → resolveJobFile) — เฉพาะไฟล์ใต้โฟลเดอร์ผลงานของโจทย์นั้น และไม่ใช่ไฟล์ค่าลับ
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, resolveInRoot, isDeniedPath, getJobContext, loadPack } from "./projects.js"; // ทางเดียว: projects.js ไม่ import ไฟล์นี้ (กันวงจร import)
import { contentTypeOf } from "./storage.js";

export const FILES_DIR = "files";
export const MANIFEST_FILE = "manifest.json";
export const workspaceOutDir = () => path.join(DATA_DIR, "out"); // โฟลเดอร์ผลงานของโจทย์ที่ไม่ผูกโปรเจกต์ (<GROCK_DATA_DIR>/out)
const MAX_NAME = 60;
const posix = (p) => String(p).split(path.sep).join("/");
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/**
 * โฟลเดอร์ผลงานของโจทย์ → { abs, rel, kind: "project"|"workspace" } หรือ null เมื่อหาไม่ได้ (โปรเจกต์หาย/ยังไม่มีโฟลเดอร์และไม่ขอสร้าง)
 * โปรเจกต์: ใช้บริบทของโจทย์ที่ยังอยู่ก่อน (ไม่ต้องโหลด pack ซ้ำ) ไม่งั้นคำนวณจาก pack ที่ลงทะเบียน (โจทย์เก่าหลังรีสตาร์ต)
 */
export function jobOutDir(job, { create = false } = {}) {
  if (!job) return null;
  const ctx = getJobContext(job.id);
  if (ctx?.outDir) return { abs: ctx.outDir, rel: ctx.outDirRel, kind: "project" };
  if (job.project) {
    let pack;
    try { pack = loadPack(job.project); } catch { return null; }
    try {
      const r = resolveInRoot(pack.root, `${pack.config.output.dir}/${job.id}`);
      if (create) fs.mkdirSync(r.abs, { recursive: true });
      else if (!fs.existsSync(r.abs)) return null;
      return { abs: r.abs, rel: r.rel, kind: "project" };
    } catch { return null; }
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/.test(String(job.id))) return null;
  const base = workspaceOutDir();
  if (create) fs.mkdirSync(base, { recursive: true });
  else if (!fs.existsSync(base)) return null;
  try {
    const r = resolveInRoot(base, job.id);
    if (create) fs.mkdirSync(r.abs, { recursive: true });
    else if (!fs.existsSync(r.abs)) return null;
    return { abs: r.abs, rel: posix(path.relative(DATA_DIR, r.abs)), kind: "workspace" };
  } catch { return null; }
}

/** ชื่อไฟล์ที่ปลอดภัย: a-z 0-9 - _ (ไทย/อักขระอื่นถูกตัด) ไม่เกิน 60 ตัว; ว่าง → fallback */
export function safeFileName(name, fallback = "file") {
  const s = String(name || "").normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/\.[a-z0-9]{1,5}$/, "").replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, MAX_NAME).replace(/-+$/, ""); // ตัดเครื่องหมายกำกับ (é → e) ก่อนแทนอักขระอื่นด้วย -
  return s || fallback;
}
/** ชื่อไฟล์จาก prompt (คำอังกฤษ 6 คำแรก) → "poster-pokemon-tcg-sale" หรือ "image" */
export function nameFromPrompt(prompt) {
  const words = String(prompt || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  return safeFileName(words.slice(0, 6).join("-"), "image");
}
/** ชื่อที่ยังไม่ซ้ำในโฟลเดอร์ (ต่อ -2, -3 …) */
export function uniqueFileName(dir, base, ext) {
  let name = `${base}.${ext}`;
  for (let i = 2; fs.existsSync(path.join(dir, name)) && i < 1000; i++) name = `${base}-${i}.${ext}`;
  return name;
}

export function readManifest(outAbs) {
  try { const m = JSON.parse(fs.readFileSync(path.join(outAbs, MANIFEST_FILE), "utf8")); if (m && Array.isArray(m.files)) return m; } catch {}
  return { jobId: null, updatedAt: null, files: [] };
}
function writeManifest(outAbs, manifest) {
  const file = path.join(outAbs, MANIFEST_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

/** URL สำหรับหน้าเว็บ/ดาวน์โหลด (ผ่านล็อกอินเหมือน API อื่น) */
export const fileUrl = (jobId, rel) => `/api/jobs/${encodeURIComponent(jobId)}/files/${String(rel).split("/").map(encodeURIComponent).join("/")}`;

/**
 * บันทึกไฟล์ผลงาน 1 ไฟล์ลง <out>/files/ + อัปเดต manifest.json → รายการไฟล์ (เก็บใน task.deliverables / job.deliverables และส่งให้หน้าเว็บ)
 * @param {object} p { job, task, agent, buffer, ext, name?, kind="image", mime?, width?, height?, prompt?, size?, style?, provider?, model?, costUsd?, ms?, placeholder? }
 */
export function saveDeliverable({ job, task = null, agent = null, buffer, ext = "png", name = "", kind = "image", mime = "", width = null, height = null, prompt = "", size = "", style = "", provider = "", model = "", costUsd = 0, ms = 0, placeholder = false, meta = null }) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("ไม่มีข้อมูลไฟล์ที่จะบันทึก");
  const out = jobOutDir(job, { create: true });
  if (!out) throw new Error("หาโฟลเดอร์ผลงานของโจทย์ไม่ได้ (โปรเจกต์ถูกถอนทะเบียนหรือโฟลเดอร์หาย)");
  const safeExt = String(ext || "png").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "png";
  const filesDir = resolveInRoot(out.abs, FILES_DIR).abs;
  fs.mkdirSync(filesDir, { recursive: true });
  const fileName = uniqueFileName(filesDir, safeFileName(name, nameFromPrompt(prompt)), safeExt);
  const rel = `${FILES_DIR}/${fileName}`;
  if (isDeniedPath(rel)) throw new Error(`ชื่อไฟล์ไม่อนุญาต: ${rel}`);
  const { abs } = resolveInRoot(out.abs, rel);
  fs.writeFileSync(abs, buffer);
  const entry = {
    path: rel, name: fileName, kind, mime: mime || contentTypeOf(fileName), bytes: buffer.length, sha256: sha256(buffer),
    width: width || null, height: height || null,
    prompt: String(prompt || "").slice(0, 2000), size: String(size || ""), style: String(style || ""),
    provider: provider || "", model: model || "", costUsd: Number(costUsd) || 0, ms: Math.round(ms || 0), placeholder: Boolean(placeholder),
    jobId: job.id, taskId: task?.id || null, taskTitle: task?.title || "", agentId: agent?.id || null, agentName: agent?.name || "",
    createdAt: Date.now(), url: fileUrl(job.id, rel), ...(meta ? { meta } : {}),
  };
  const manifest = readManifest(out.abs);
  manifest.jobId = job.id;
  manifest.updatedAt = new Date().toISOString();
  manifest.files = [...manifest.files.filter((f) => f.path !== rel), { ...entry, createdAt: new Date(entry.createdAt).toISOString(), url: undefined }];
  writeManifest(out.abs, manifest);
  return entry;
}

/**
 * ไฟล์ของโจทย์สำหรับเสิร์ฟ: rel = path ใต้โฟลเดอร์ผลงาน (เช่น files/poster.png, result.md) → { abs, rel, contentType, size }
 * โยน Error (ข้อความไทย) เมื่อพาธหลุด/ต้องห้าม/ไม่พบ — index.js แปลงเป็น 400/404
 */
export function resolveJobFile(job, rel) {
  const out = jobOutDir(job);
  if (!out) throw Object.assign(new Error("โจทย์นี้ยังไม่มีโฟลเดอร์ผลงาน"), { status: 404 });
  const clean = String(rel || "").replace(/\\/g, "/"); // พาธที่ขึ้นต้นด้วย / หรือมี : ถูก resolveInRoot ปฏิเสธ (ต้องเป็นพาธสัมพัทธ์ใต้โฟลเดอร์ผลงาน)
  if (!clean) throw Object.assign(new Error("ต้องระบุพาธไฟล์"), { status: 400 });
  if (isDeniedPath(clean)) throw Object.assign(new Error("ไฟล์นี้ไม่อนุญาตให้เปิด"), { status: 403 });
  let r;
  try { r = resolveInRoot(out.abs, clean); } catch (err) { throw Object.assign(new Error(err.message), { status: 400 }); }
  let st;
  try { st = fs.statSync(r.abs); } catch { throw Object.assign(new Error("ไม่พบไฟล์"), { status: 404 }); }
  if (!st.isFile()) throw Object.assign(new Error("ไม่ใช่ไฟล์"), { status: 404 });
  return { abs: r.abs, rel: r.rel, contentType: contentTypeOf(r.abs), size: st.size };
}

/** ชนิดที่เบราว์เซอร์รันสคริปต์ได้เมื่อเปิดไฟล์ตรง ๆ (HTML/SVG/XML) */
export const isActiveContent = (contentType) => /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/xml|text\/xml)\b/i.test(String(contentType || ""));
/** CSP ของไฟล์ชนิด active: รันในกล่อง sandbox (origin ทึบ) — สคริปต์ในไฟล์ผลงานยังทำงานได้ แต่เข้าถึงคุกกี้/API ของแดชบอร์ดไม่ได้ */
export const ACTIVE_FILE_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals";

/** หัว HTTP สำหรับเสิร์ฟไฟล์ผลงาน (f จาก resolveJobFile) · download = บังคับดาวน์โหลด · extra = หัวความปลอดภัยร่วม */
export function jobFileHeaders(f, { download = false, extra = {} } = {}) {
  const base = path.basename(f.abs);
  return {
    "Content-Type": f.contentType, "Content-Length": String(f.size), "Cache-Control": "private, max-age=300", ...extra,
    ...(isActiveContent(f.contentType) ? { "Content-Security-Policy": ACTIVE_FILE_CSP } : {}),
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${base.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(base)}`,
  };
}

/** รายการไฟล์ของโจทย์จาก manifest บนดิสก์ (ใช้เมื่อ job.deliverables ในหน่วยความจำว่าง เช่น หลังรีสตาร์ต) → [{ ...entry, url }] */
export function listDeliverables(job) {
  const out = jobOutDir(job);
  if (!out) return [];
  return readManifest(out.abs).files.map((f) => ({ ...f, url: fileUrl(job.id, f.path) }));
}

/** ส่วน markdown "ไฟล์ที่สร้าง" อยู่ใน storage.js (ไม่มี import ของระบบ) — ส่งออกซ้ำที่นี่เพื่อความสะดวก */
export { deliverablesMarkdown } from "./storage.js";
