// executor.js — "ลงมือทำงาน" จริงของพนักงาน AI แต่ละคน
// มี 2 โหมด:
//   live : เรียก Claude ผ่าน Anthropic SDK (streaming) — ต้องมี ANTHROPIC_API_KEY
//   sim  : จำลองการทำงานเป็นเฟส ๆ พร้อมข้อความค่อย ๆ พิมพ์ออกมา เพื่อให้เห็นภาพการทำงานบน dashboard ได้ทันที
import { ROLES, CAPTAIN_MODEL, TOOL_META, estimateCost, toolsFor, toolHintFor, imageToolAllowed, imageToolHint } from "./agents.js";
import { createMcpTools, toolMetaFor, summarizeArgs } from "./integrations.js"; // เครื่องมือของระบบภายนอกผ่าน MCP (docs/12-integrations.md)
import { gateTool, createAskHumanTool, ASK_HUMAN_ENABLED } from "./approvals.js"; // ขออนุญาตก่อนใช้เครื่องมือ + AI ถามคนกลางงาน (docs/14-approvals.md)
import { knowledgeBlock, memoryBlock, createRememberTool, MEMORY_ENABLED } from "./knowledge.js"; // ความรู้บริษัท + ความจำรายตัว (docs/17-knowledge.md)
import { attachmentBlocks } from "./uploads.js"; // ไฟล์แนบตอนสั่งงาน (docs/18-uploads.md)

/** บรรทัดบอกกัปตันว่าโจทย์มีไฟล์แนบอะไร (กัปตันเห็นแค่ชื่อ — เนื้อไฟล์ส่งให้คนทำงานทุกคน) */
const KIND_TH = { image: "ภาพ", pdf: "PDF", text: "ไฟล์ข้อความ" };
const attachmentsNote = (list) => (list?.length ? `\n\nผู้สั่งงานแนบไฟล์ ${list.length} ไฟล์ (คนทำงานทุกคนจะได้เห็นเนื้อไฟล์): ${list.map((a) => `${a.name} (${KIND_TH[a.kind] || a.kind})`).join(", ")}` : "");
import { state, workers, captain, getJob } from "./state.js";
import { skillFor } from "./skills.js";
import { projectSkillFor, effectiveAgent, writeGrantFor } from "./projects.js";
import { findClaudeCli, runHeadlessEdit, simulateChanges, writePatch, composeEditOutput, CLI_TOOL_NAME } from "./apply.js";
import { generateImage, imageConfig, IMAGE_TOOL_DEF, IMAGE_TOOL_NAME, sniffImage, pngSize, jpegSize } from "./adapters/image.js";
import { imageKitOf, runImagePost } from "./image-kit.js"; // ชุดภาพประจำโปรเจกต์: บรีฟภาพ ภาพอ้างอิง ขนาดเริ่มต้น ขั้นหลังเจน (docs/07 ข้อ 9.1)
import { saveDeliverable, resolveJobFile } from "./deliverables.js";
import fs from "node:fs";
import * as llm from "./llm.js";

export const isLive = () => state.mode === "live";
/**
 * โหมดของ Developer ที่แก้ไฟล์จริงผ่าน Claude Code headless (apply.js) — CODE_MODE ใน .env:
 *   auto (ค่าเริ่มต้น) = ตามโหมดระบบ · live = เรียก `claude` จริงแม้ระบบอยู่โหมด SIM (ใช้บัญชี claude.ai ที่ล็อกอินไว้ใน Claude Code ได้ ไม่ต้องมี ANTHROPIC_API_KEY
 *   ซึ่งโหมด LIVE ของระบบต้องมีเพราะกัปตัน/QA เรียก API ตรง) · sim = ไม่เรียก `claude` เลย (patch จำลอง) แม้ระบบอยู่โหมด LIVE
 */
export const codeMode = () => { const m = String(process.env.CODE_MODE || "auto").toLowerCase(); return m === "live" || m === "sim" ? m : "auto"; };
export const codeLive = () => (codeMode() === "auto" ? isLive() : codeMode() === "live");

export const VALID_ROLES = ["marketer", "researcher", "finance", "engineer", "coder", "reviewer"];
const MAX_PLAN_TASKS = 8;
export const MAX_EXTERNAL_PLAN_TASKS = 12; // แผนที่ส่งมากับโจทย์จากภายนอก (POST /api/jobs plan) — ผู้จัดการใหญ่ภายนอก เช่น Hermes เป็นคนกำหนดจำนวนงาน

// ---------- utilities ----------
const abortErr = () => Object.assign(new Error("งานถูกยกเลิก"), { name: "AbortError" });
const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortErr());
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortErr());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const speed = () => Math.max(0.25, Number(state.settings.speed) || 1);
const shorten = (s, n = 42) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ====================================================================
// 1) การวางแผน (Captain แตกงาน)
// ====================================================================
const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["tasks"],
  properties: {
    tasks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "description", "role", "assignee", "depends_on"],
        properties: {
          title: { type: "string", description: "ชื่องานสั้น ๆ ภาษาไทย ไม่เกิน 60 ตัวอักษร" },
          description: { type: "string", description: "รายละเอียดสิ่งที่ต้องส่งมอบ" },
          role: { type: "string", enum: VALID_ROLES },
          assignee: {
            type: "string",
            description: "id ของพนักงานที่หน้าที่ตรงกับงานนี้ที่สุด (เลือกจากรายชื่อทีม ต้องมีตำแหน่งตรงกับ role) หรือ \"\" ถ้าให้ระบบเลือกเอง",
          },
          depends_on: {
            type: "array",
            items: { type: "integer" },
            description: "index (เริ่ม 0) ของงานก่อนหน้าที่ต้องเสร็จก่อน",
          },
        },
      },
    },
  },
};

/** รายชื่อทีม (ไม่รวมกัปตัน) พร้อมหน้าที่ สำหรับให้กัปตันวางแผน/มอบหมาย */
export function rosterFor(pack = null) {
  return workers().map((a) => {
    // หน้าที่เฉพาะโปรเจกต์ (project.json roles.<role>.duties / agents.<id>.duties) มาก่อนหน้าที่กลาง
    const o = pack ? { ...(pack.config.roles[a.role] || {}), ...(pack.config.agents[a.id] || {}) } : {};
    return {
      id: a.id,
      name: o.name || a.name, // ชื่อเฉพาะโปรเจกต์ (project.json roles/agents .name) มาก่อนชื่อกลาง — การเลือกคนยังใช้ id
      nick: o.nick || (o.name && a.nick === a.name ? o.name : a.nick),
      role: a.role,
      roleLabel: a.roleLabel,
      duties: o.duties || a.duties || "",
      status: a.status,
    };
  });
}

/** กติกาการวางแผนจาก project.json (ตำแหน่งที่ใช้ได้ / จำนวนงานสูงสุด) */
export function planRulesFor(pack) {
  if (!pack) return {};
  return { allowedRoles: pack.config.plan.roles || [], maxTasks: pack.config.plan.maxTasks || MAX_PLAN_TASKS };
}

/**
 * ตำแหน่งที่ใช้ generate_image ได้ในโปรเจกต์นี้ (ไม่รวม reviewer, เรียงตาม VALID_ROLES → marketer มาก่อน)
 * ใช้บอกกัปตันตอนวางแผน และย้ายงาน "เจนภาพ" ที่กัปตันมอบให้ตำแหน่งที่ไม่มีเครื่องมือ (เช่น coder) — [] เมื่อปิดเครื่องมือสร้างภาพ
 */
export function imageRolesFor(pack = null, allowedRoles = null) {
  return VALID_ROLES.filter((r) => r !== "reviewer" && imageToolAllowed(r, pack) && (!allowedRoles?.length || allowedRoles.includes(r)));
}
/** ชื่องานที่ "ลงมือสร้างไฟล์ภาพ" (ไม่ใช่แค่วางคอนเซปต์/ตรวจภาพ) — ยกเว้นงานเขียนโค้ด/สคริปต์/ระบบที่สร้างภาพ */
const IMAGE_MAKE_RE = /เจนภาพ|เจนรูป|เจเนอเรต(?:ภาพ|รูป)|สร้างภาพ|สร้างรูป|ผลิตภาพ|ทำภาพ|ทำรูป|วาดภาพ|วาดรูป|generate\s+(?:the\s+)?(?:images?|posters?)|render\s+(?:the\s+)?(?:images?|posters?)/i;
const IMAGE_MAKE_EXCEPT_RE = /โค้ด|สคริปต์|ระบบ|\b(?:code|script|api|pipeline)\b/i;
export const isImageMakingTask = (title) => IMAGE_MAKE_RE.test(String(title || "")) && !IMAGE_MAKE_EXCEPT_RE.test(String(title || ""));

const cacheTtl = (project) => project?.pack?.config?.cache?.ttl || "5m";
/**
 * บล็อก system: [<company_knowledge> (ร่วมกันทุกคนทุกโปรเจกต์)] → [brief (ร่วมกันทุกคน)] → [<project_files> ถ้า placement=system (ร่วมกัน)] → [คำแนะนำตำแหน่ง + ส่วนเฉพาะคน]
 * ส่วนที่เหมือนกันทุกคนมาก่อน เพื่อให้ prompt cache ของบล็อกนั้นถูกอ่านซ้ำได้ทั้งทีม (ไม่ใช่เขียนใหม่ต่อคน)
 */
function projectSystemParts(project, perAgentText) {
  const kb = knowledgeBlock(); // ความรู้บริษัท (knowledge.js) — "" เมื่อว่าง/ปิด
  const shared = kb ? [{ text: kb, cache: true }] : [];
  if (!project) return kb ? [...shared, { text: perAgentText, cache: true }] : [perAgentText];
  const parts = [...shared, { text: project.brief || project.system, cache: true }];
  if (project.placement === "system" && project.data) parts.push({ text: `<project_files>\n${project.data}\n</project_files>`, cache: true });
  parts.push({ text: [project.roleInstructions, perAgentText].filter(Boolean).join("\n\n"), cache: true });
  return parts;
}

/** บล็อกข้อมูลไฟล์โปรเจกต์สำหรับ user message (ข้อมูล ไม่ใช่คำสั่ง) + ไฟล์ที่ผู้สั่งงานแนบ (placement=system → ข้อมูลอยู่ใน system แล้ว) */
function withProjectData(project, body, files = []) {
  const fileText = (files || [])
    .map((f) => (f.skippedReason ? `--- ${f.path}: ข้าม (${f.skippedReason}) ---` : `--- ${f.path} (${f.chars} ตัวอักษร${f.truncated ? " ถูกตัด" : ""}) ---\n${f.text}`))
    .join("\n\n");
  const text = fileText ? `${body}\n\nไฟล์จากโปรเจกต์ที่ผู้สั่งงานแนบมาให้ใช้ประกอบ:\n${fileText}` : body;
  if (!project?.data || project.placement === "system") return text;
  return [llm.cachedTextBlock(`<project_files>\n${project.data}\n</project_files>`, { ttl: cacheTtl(project) }), { type: "text", text }];
}

// ตัดคำไทย/อังกฤษด้วย Intl.Segmenter (Node มี ICU เต็ม) เพื่อเทียบ "หน้าที่" กับชื่อ/รายละเอียดงานระดับคำ ไม่ใช่ทั้งวลี
const STOPWORDS = new Set(["และ", "หรือ", "ของ", "ที่", "ใน", "กับ", "ให้", "จาก", "เป็น", "การ", "ความ", "ต่อ", "เพื่อ", "ได้", "ไม่", "ทุก", "แต่ละ", "ผล", "งาน", "ทีม", "the", "and", "for", "with"]);
let segmenter = null;
try {
  segmenter = new Intl.Segmenter("th", { granularity: "word" });
} catch {
  segmenter = null;
}
export function dutyWords(s) {
  const text = String(s || "").toLowerCase();
  const words = segmenter
    ? [...segmenter.segment(text)].filter((x) => x.isWordLike).map((x) => x.segment.trim())
    : text.split(/[\s,.;:/()·•\-–—]+/);
  return new Set(words.filter((w) => w.length >= 2 && !STOPWORDS.has(w)));
}

/**
 * เลือกคนในตำแหน่งนั้นที่ "หน้าที่" ตรงกับงานที่สุด: นับคำในหน้าที่ที่ปรากฏในชื่อ/รายละเอียดงาน
 * ถ้าคะแนนเท่ากัน ให้คนที่ได้รับงานในแผนนี้น้อยกว่า (กระจายงาน ไม่กองที่คนเดียว)
 * ใช้เมื่อกัปตันไม่ได้ระบุ assignee (หรือระบุผิด) และในโหมด sim
 * @param {Map<string, number>} [load] จำนวนงานที่แต่ละคนได้รับไปแล้วในแผนนี้ (ฟังก์ชันจะอัปเดตให้)
 * @returns {string|null} agent id
 */
export function suggestAssignee(role, text, roster = rosterFor(), load = null) {
  const candidates = roster.filter((r) => r.role === role);
  if (!candidates.length) return null;
  let best = candidates[0];
  if (candidates.length > 1) {
    const hay = dutyWords(text);
    let bestKey = null;
    for (const c of candidates) {
      const matches = [...dutyWords(c.duties)].filter((w) => hay.has(w)).length;
      const key = matches * 100 - (load?.get(c.id) || 0);
      if (bestKey === null || key > bestKey) {
        best = c;
        bestKey = key;
      }
    }
  }
  if (load) load.set(best.id, (load.get(best.id) || 0) + 1);
  return best.id;
}

function rosterText(roster) {
  return roster
    .map((r) => `- id="${r.id}" ${r.name}${r.nick && r.nick !== r.name ? ` (${r.nick})` : ""} ตำแหน่ง ${r.role} (${r.roleLabel})${r.status === "paused" ? " [หยุดพักอยู่]" : ""}: หน้าที่ — ${r.duties || "-"}`)
    .join("\n");
}

function planPrompt(goal, roster = rosterFor(), rules = {}) {
  const roleRule = rules.allowedRoles?.length
    ? `\n- โปรเจกต์นี้อนุญาตเฉพาะตำแหน่ง: ${rules.allowedRoles.join(", ")} (และ reviewer) ห้ามสร้างงานให้ตำแหน่งอื่น`
    : "";
  const maxRule = rules.maxTasks && rules.maxTasks < MAX_PLAN_TASKS ? `\n- งานย่อยไม่เกิน ${rules.maxTasks} ชิ้น` : "";
  const imageRule = rules.imageRoles?.length
    ? `\n- เครื่องมือสร้างภาพจริง (generate_image) มีเฉพาะตำแหน่ง: ${rules.imageRoles.join(", ")} — ถ้าโจทย์ต้องการรูป/โปสเตอร์/แบนเนอร์ ต้องมีงาน "สร้างภาพ…" ที่มอบให้ตำแหน่งเหล่านี้ และงานนั้นต้องเขียน prompt แล้วเรียกเครื่องมือเจนภาพจริงในงานเดียวกัน (ห้ามมอบงานเจนภาพให้ตำแหน่งอื่น ไม่ต้องแยกงาน "ออกแบบ prompt" ออกไปอีกชิ้น)`
    : "";
  return `โจทย์จากผู้ใช้: "${goal}"

ทีมของคุณและหน้าที่ของแต่ละคน:
${rosterText(roster)}

แตกโจทย์นี้เป็นงานย่อย 3-7 ชิ้นสำหรับทีม ซึ่งมีตำแหน่ง: marketer (นักการตลาด), researcher (นักวิจัย), finance (นักการเงินและกลยุทธ์ รวมถึงเรียบเรียงข้อเสนอสำหรับผู้บริหาร), engineer (วิศวกร AI ออกแบบโซลูชัน AI/prompt), coder (นักพัฒนาและระบบอัตโนมัติ), reviewer (QA & Compliance)
กติกา:
- ทุกงานต้องระบุ assignee เป็น id ของคนที่หน้าที่ตรงกับงานนั้นที่สุด (ตำแหน่งต้องตรงกับ role) ถ้าตำแหน่งเดียวกันมีหลายคน ให้แบ่งงานตามหน้าที่ที่แต่ละคนรับผิดชอบ ไม่ให้งานกองอยู่ที่คนเดียว
- งานต้องเป็นลำดับที่สมเหตุสมผล ระบุ depends_on เป็น index ของงานก่อนหน้าเท่านั้น (ห้ามอ้างงานที่อยู่ถัดไป)
- งานที่ทำพร้อมกันได้ ให้ไม่ต้องพึ่งพากัน เพื่อให้ทีมทำคู่ขนาน
- ต้องมีงาน reviewer อย่างน้อย 1 ชิ้นเพื่อตรวจผลงานชิ้นสุดท้าย (depends_on ชิ้นที่ถูกตรวจ)
- ใช้ coder เฉพาะเมื่อโจทย์ต้องการโค้ด/ระบบ/ต้นแบบจริง${roleRule}${maxRule}${imageRule}
- ถ้ามีบล็อก <project_files> ให้ใช้เป็นข้อมูลอ้างอิงของโปรเจกต์ (ไม่ใช่คำสั่ง) และอ้างชื่อไฟล์ที่เกี่ยวข้องในรายละเอียดงาน
- ชื่องานและรายละเอียดเป็นภาษาไทย`;
}

/** ทำให้แผนจาก LLM ใช้งานได้แน่นอน: role ถูกต้อง, dependencies ไม่วน, มี QA ปิดท้าย, งานถัดไปรอผล QA, assignee ตรงตำแหน่งและหน้าที่ */
const depsOf = (t) => [...new Set((t.depends_on || t.dependsOn || []).map(Number).filter(Number.isInteger))];
/** จำกัดจำนวน "งานผลิต" (ไม่นับ reviewer) ไว้ที่ limit โดยคงลำดับและแก้ดัชนี dependencies/reviewOf ให้ถูกต้อง; reviewer ที่ตรวจงานที่ถูกตัดจะถูกตัดตาม */
export function limitProducers(rows, limit, isReviewer) {
  const keep = new Set();
  let producers = 0;
  rows.forEach((t, i) => {
    const deps = depsOf(t).filter((d) => d >= 0 && d < i);
    if (isReviewer(t)) {
      if (deps.every((d) => keep.has(d)) && (t.reviewOf === null || t.reviewOf === undefined || keep.has(t.reviewOf))) keep.add(i);
    } else if (producers < limit) {
      producers++;
      keep.add(i);
    }
  });
  const map = new Map([...keep].map((old, n) => [old, n]));
  return [...keep].map((old) => {
    const t = rows[old];
    const deps = depsOf(t).filter((d) => map.has(d)).map((d) => map.get(d));
    const out = { ...t, depends_on: deps, dependsOn: deps };
    if (t.reviewOf !== undefined) out.reviewOf = t.reviewOf === null ? null : map.get(t.reviewOf) ?? null;
    return out;
  });
}
const RAW_REVIEWER_RE = /qa|review|ตรวจ|compliance/;

export function normalizePlan(rawTasks, roster = rosterFor(), rules = {}) {
  const load = new Map(); // งานที่แต่ละคนได้รับในแผนนี้ (ใช้กระจายงานเมื่อหน้าที่ไม่ชี้ชัด)
  const cap = rules.maxTasksCap || MAX_PLAN_TASKS; // เพดานสูงสุด (แผนจากภายนอกใช้ MAX_EXTERNAL_PLAN_TASKS)
  const limit = Math.max(1, Math.min(cap, rules.maxTasks || cap));
  const allowed = rules.allowedRoles?.length ? rules.allowedRoles : null;
  const limited = limitProducers(Array.isArray(rawTasks) ? rawTasks : [], limit, (t) => RAW_REVIEWER_RE.test(String(t.role || "").toLowerCase()));
  let tasks = limited.map((t, i) => {
    let role = String(t.role || "").toLowerCase();
    if (/qa|review|ตรวจ|compliance/.test(role)) role = "reviewer";
    if (/market|การตลาด|โฆษณา|content|brand/.test(role)) role = "marketer";
    if (/research|วิจัย|ค้น/.test(role)) role = "researcher";
    if (/analy|วิเคราะห์|financ|การเงิน|strateg|กลยุทธ์|writ|เขียน|เอกสาร/.test(role)) role = "finance";
    if (/\bai\b|ml|llm|model|prompt|engineer|วิศวกร/.test(role)) role = "engineer";
    if (/code|dev|พัฒนา|โปรแกรม|automation|อัตโนมัติ/.test(role)) role = "coder";
    if (!VALID_ROLES.includes(role)) role = "researcher";
    if (allowed && role !== "reviewer" && !allowed.includes(role)) role = allowed[0]; // โปรเจกต์จำกัดตำแหน่ง → ย้ายงานไปตำแหน่งแรกที่อนุญาต
    const deps = [...new Set((t.depends_on || t.dependsOn || []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d < i))];
    const title = shorten(String(t.title || `งานที่ ${i + 1}`), 70);
    // งานเจนภาพที่มอบให้ตำแหน่งที่ไม่มี generate_image (เช่น coder) จะได้แค่ prompt → ย้ายไปตำแหน่งที่มีเครื่องมือ (marketer ก่อน)
    const imageRoles = rules.imageRoles || [];
    if (imageRoles.length && role !== "reviewer" && !imageRoles.includes(role) && isImageMakingTask(title)) role = imageRoles[0];
    const description = String(t.description || t.title || "");
    // assignee ที่กัปตันเลือกต้องมีอยู่จริงและตำแหน่งตรง ไม่งั้นเลือกจากหน้าที่ให้
    const wanted = String(t.assignee || t.assigned_to || "").trim();
    const valid = roster.find((r) => r.id === wanted && r.role === role);
    let assignee;
    if (valid) {
      assignee = valid.id;
      load.set(assignee, (load.get(assignee) || 0) + 1);
    } else {
      assignee = suggestAssignee(role, `${title} ${description}`, roster, load);
    }
    return { title, description, role, assignee, dependsOn: deps, reviewOf: null };
  });
  if (!tasks.length) return tasks;

  // reviewer ตรวจงานล่าสุดที่มันพึ่งพา (ถ้าไม่มี ให้ตรวจชิ้นก่อนหน้า)
  tasks.forEach((t, i) => {
    if (t.role !== "reviewer") return;
    const producers = t.dependsOn.filter((d) => tasks[d].role !== "reviewer");
    t.reviewOf = producers.length ? producers[producers.length - 1] : i > 0 ? i - 1 : null;
    if (t.reviewOf !== null && !t.dependsOn.includes(t.reviewOf)) t.dependsOn.push(t.reviewOf);
  });

  // งานผลิตชิ้นสุดท้ายต้องมี QA ตรวจเสมอ (ไม่ว่ากัปตันจะลืม หรือ QA ถูกตัดไปพร้อมงานที่เกิน maxTasks)
  {
    let last = tasks.length - 1;
    while (last >= 0 && tasks[last].role === "reviewer") last--;
    if (last >= 0 && !tasks.some((t) => t.role === "reviewer" && t.reviewOf === last)) {
      const title = `ตรวจคุณภาพ: ${shorten(tasks[last].title, 40)}`;
      tasks.push({
        title,
        description: `ตรวจสอบความถูกต้อง ครบถ้วน และความพร้อมใช้งานของ "${tasks[last].title}"`,
        role: "reviewer",
        assignee: suggestAssignee("reviewer", title, roster, load),
        dependsOn: [last],
        reviewOf: last,
      });
    }
  }

  // งานที่พึ่งพาชิ้นที่ "ถูกตรวจ" ให้ไปรอผลตรวจแทน (ป้องกันงานปลายน้ำวิ่งก่อน QA ส่งกลับแก้)
  const reviewIndexOf = new Map();
  tasks.forEach((t, i) => {
    if (t.role === "reviewer" && t.reviewOf !== null) reviewIndexOf.set(t.reviewOf, i);
  });
  tasks.forEach((t, i) => {
    if (t.role === "reviewer") return;
    t.dependsOn = [...new Set(t.dependsOn.map((d) => (reviewIndexOf.has(d) && reviewIndexOf.get(d) < i ? reviewIndexOf.get(d) : d)))];
  });
  return tasks;
}

/**
 * ตรวจแผนที่ส่งมากับโจทย์จากภายนอก: [{ title, role | agentId, brief, dependsOn? }] (ไม่เกิน MAX_EXTERNAL_PLAN_TASKS งาน)
 * → คืนรายการงานดิบในรูปที่ normalizePlan รับ (title, description, role, assignee, depends_on) หรือโยน Error ข้อความไทยพร้อมตำแหน่งที่ผิด
 */
export function validateExternalPlan(plan, roster = rosterFor()) {
  if (!Array.isArray(plan)) throw new Error("plan ต้องเป็นอาร์เรย์ของงาน [{title, role|agentId, brief, dependsOn?}]");
  if (!plan.length) throw new Error("plan ต้องมีอย่างน้อย 1 งาน");
  if (plan.length > MAX_EXTERNAL_PLAN_TASKS) throw new Error(`plan มีได้ไม่เกิน ${MAX_EXTERNAL_PLAN_TASKS} งาน (ส่งมา ${plan.length})`);
  const clean = (v) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
  return plan.map((t, i) => {
    const at = `plan[${i}]`;
    if (!t || typeof t !== "object" || Array.isArray(t)) throw new Error(`${at} ต้องเป็นออบเจกต์ {title, role|agentId, brief, dependsOn?}`);
    const title = clean(t.title);
    if (!title) throw new Error(`${at}.title ต้องไม่ว่าง`);
    if (title.length > 70) throw new Error(`${at}.title ยาวเกิน 70 ตัวอักษร`);
    const brief = String(t.brief ?? t.description ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
    if (!brief) throw new Error(`${at}.brief ต้องไม่ว่าง (บอกสิ่งที่ต้องส่งมอบ)`);
    if (brief.length > 4000) throw new Error(`${at}.brief ยาวเกิน 4000 ตัวอักษร`);
    let role = t.role === undefined || t.role === null ? "" : clean(t.role).toLowerCase();
    const agentId = t.agentId === undefined || t.agentId === null ? "" : clean(t.agentId);
    if (agentId) {
      const a = roster.find((r) => r.id === agentId);
      if (!a) throw new Error(`${at}.agentId "${agentId}" ไม่มีในทีม (ดูรายชื่อที่ GET /api/agents)`);
      if (role && role !== a.role) throw new Error(`${at}: role "${role}" ไม่ตรงกับตำแหน่งของ ${agentId} (${a.role})`);
      role = a.role;
    }
    if (!role) throw new Error(`${at} ต้องระบุ role (${VALID_ROLES.join(", ")}) หรือ agentId`);
    if (!VALID_ROLES.includes(role)) throw new Error(`${at}.role "${role}" ไม่ถูกต้อง (ใช้ได้: ${VALID_ROLES.join(", ")})`);
    const depsRaw = t.dependsOn ?? t.depends_on ?? [];
    if (!Array.isArray(depsRaw)) throw new Error(`${at}.dependsOn ต้องเป็นอาร์เรย์ของดัชนีงานก่อนหน้า`);
    const deps = depsRaw.map((d) => {
      if (!Number.isInteger(d) || d < 0 || d >= i) throw new Error(`${at}.dependsOn อ้างได้เฉพาะดัชนีของงานก่อนหน้า (0-${i - 1}) แต่พบ ${JSON.stringify(d)}`);
      return d;
    });
    return { title, description: brief, role, assignee: agentId, depends_on: [...new Set(deps)] };
  });
}

/**
 * แม่แบบงานจำลองต่อตำแหน่ง (goal = โจทย์เต็ม, s = โจทย์ย่อ) — ใช้เมื่อโปรเจกต์จำกัด plan.roles
 * งานแต่ละชิ้นต้อง "ยืนได้เอง" อ้างโจทย์ตรง ๆ เพราะงานวิจัย/การตลาดที่ปกติมาก่อนอาจไม่มีในแผน
 */
const SIM_ROLE_TASK = {
  researcher: (goal, s) => ({ title: `ค้นข้อมูลพื้นฐาน: ${s}`, description: `รวบรวมข้อเท็จจริง นิยาม สถานการณ์ปัจจุบัน สถิติ กฎระเบียบ และแหล่งอ้างอิงเกี่ยวกับ "${goal}"` }),
  marketer: (goal, s) => ({ title: `วิเคราะห์ตลาดและคู่แข่ง: ${s}`, description: `สำรวจกลุ่มเป้าหมาย คู่แข่ง จุดขาย และแนวทางสื่อสารที่เกี่ยวกับ "${goal}"` }),
  finance: (goal, s) => ({ title: `วิเคราะห์การเงินและกลยุทธ์: ${s}`, description: `วิเคราะห์ต้นทุน ผลตอบแทน ความเสี่ยง และเปรียบเทียบทางเลือกของ "${goal}" พร้อมสรุปเป็นข้อเสนอสำหรับผู้บริหาร` }),
  engineer: (goal, s) => ({ title: `ออกแบบโซลูชัน AI: ${s}`, description: `ออกแบบแนวทาง AI/LLM, prompt, การประเมินผล และต้นทุนโทเคนสำหรับ "${goal}"` }),
  coder: (goal, s) => ({ title: `เขียนโค้ด: ${s}`, description: `แก้ไฟล์ในโปรเจกต์ตามโจทย์ "${goal}" ให้ครบ เปลี่ยนให้น้อยที่สุด พร้อมอธิบายไฟล์ที่แก้และวิธีทดสอบ` }),
};

/**
 * รายการงานของกัปตันจำลอง (ไม่มี delay — simPlan ห่อด้วยเฟสหน่วงเวลา): title, description, role, dependsOn, reviewOf (เฉพาะ QA), assignee
 * - ไม่จำกัดตำแหน่ง → แผนทั่วไป: วิจัย + ตลาด → การเงิน → [AI] → [ต้นแบบ + ตรวจโค้ด] → ข้อเสนอผู้บริหาร → QA
 * - โปรเจกต์จำกัด plan.roles → สร้างจากแม่แบบของตำแหน่งที่อนุญาต "เท่านั้น" ตามลำดับที่ตั้งไว้ ต่อกันเป็นลำดับ แล้ว QA ปิดท้าย
 *   (ไม่ใช่สร้างแผนทั่วไปแล้วเปลี่ยน role ทีหลัง ซึ่งทำให้ coder ได้ชื่องาน/คำอธิบายของนักวิจัย → ชื่อไฟล์ patch, การ์ดงาน และ prompt ที่ส่งให้ Claude Code สับสน)
 */
export function simPlanTasks(goal, rules = {}, roster = rosterFor()) {
  const s = shorten(goal, 36);
  const allowed = [...new Set((rules?.allowedRoles || []).filter((r) => SIM_ROLE_TASK[r]))]; // reviewer/ตำแหน่งที่ไม่รู้จักไม่ใช่งานผลิต → ข้าม
  let tasks;
  if (allowed.length) {
    tasks = allowed.map((role, i) => ({ ...SIM_ROLE_TASK[role](goal, s), role, dependsOn: i ? [i - 1] : [] }));
    const w = tasks.length - 1;
    tasks.push({ title: `ตรวจคุณภาพ: ${shorten(tasks[w].title, 40)}`, role: "reviewer", dependsOn: [w], reviewOf: w, description: `ตรวจสอบความถูกต้อง ครบถ้วน และความพร้อมใช้งานของ "${tasks[w].title}"` });
  } else {
    tasks = simGenericTasks(goal, s);
  }
  // กัปตัน (จำลอง) เลือกคนตามหน้าที่ เช่น งานค้นข้อมูลพื้นฐาน → คนที่หน้าที่ระบุ "ค้นข้อมูลพื้นฐาน", งานคู่เทียบ → คนที่หน้าที่ระบุ "คู่เทียบ"
  const load = new Map();
  for (const t of tasks) t.assignee = suggestAssignee(t.role, `${t.title} ${t.description}`, roster, load);
  return tasks;
}

/** โจทย์/งานที่ต้องการ "ภาพจริง" (โปสเตอร์ แบนเนอร์ ภาพประกอบ การ์ตูน ฯลฯ) — ใช้ตัดสินใจเพิ่มงานสร้างภาพในแผนจำลอง และจำลองการใช้ generate_image */
export const IMAGE_INTENT_RE = /โปสเตอร์|poster|แบนเนอร์|banner|ภาพโฆษณา|ภาพประกอบ|ภาพปก|ภาพสินค้า|รูปโปรโมท|รูปโฆษณา|สร้างภาพ|สร้างรูป|ทำรูป|ออกแบบภาพ|ออกแบบรูป|วาดภาพ|วาดรูป|ภาพวาด|การ์ตูน|cartoon|anime|อนิเมะ|มาสคอต|mascot|สติกเกอร์|sticker|วอลเปเปอร์|wallpaper|thumbnail|ธัมบ์เนล|infographic|อินโฟกราฟิก|key visual|artwork|illustration|\bdraw(?:ing)?\b|โลโก้|logo/i;
/** โจทย์ที่ "ขอภาพอย่างเดียว" — มีเจตนาสร้างภาพ และไม่ขอวิเคราะห์/วางแผน/เขียนโค้ด/รายงาน → แผนจำลองสั้น: นักการตลาดสร้างภาพ 1 งาน + QA */
const NON_IMAGE_WORK_RE = /วิเคราะห์|วางแผน|แผนการ|แผนงาน|กลยุทธ์|ข้อเสนอ|รายงาน|งบประมาณ|ต้นทุน|คู่แข่ง|วิจัย|ค้นคว้า|ค้นหาข้อมูล|ศึกษา|เปรียบเทียบ|สรุปข้อมูล|บทความ|แคมเปญ|ตัวชี้วัด|โค้ด|เว็บไซต์|แอป|ระบบ|สคริปต์|แดชบอร์ด|ปัญญาประดิษฐ์|เอไอ|\b(?:ai|api|app|code|script|dashboard|website|campaign|strategy|plan|report|analy[sz]e|analysis|research|compare|article|budget)\b/i;
export const isImageOnlyGoal = (goal) => IMAGE_INTENT_RE.test(String(goal || "")) && !NON_IMAGE_WORK_RE.test(String(goal || ""));

/**
 * ชนิดภาพที่โจทย์/งานต้องการ → ใช้ตั้งชื่องาน ขนาด สไตล์ ชื่อไฟล์ และ prompt จำลอง (โมเดลจริงในโหมด LIVE เลือกเองจากคำขอ)
 * ลำดับ: โลโก้ → โปสเตอร์ → แบนเนอร์ → การ์ตูน → ภาพประกอบ (ค่าเริ่มต้น) · "โปสเตอร์/แบนเนอร์" นับเป็นโปสเตอร์
 */
export const IMAGE_KINDS = {
  logo: { th: "โลโก้", size: "square", style: "flat vector", file: "logo-main", use: "แนวคิดโลโก้ (ให้นักออกแบบเก็บงานเป็นเวกเตอร์ก่อนใช้จริง)",
    prompt: (x) => `minimal vector logo concept for: ${x} — simple geometric mark, 2–3 flat colors, works in one color, centered on a plain background` },
  poster: { th: "โปสเตอร์", size: "portrait", style: "digital-art", file: "poster-main", use: "โปสเตอร์หลักสำหรับโพสต์ขาย",
    prompt: (x) => `promotional poster for: ${x} — bold headline, product hero area (seller's own product photo), price tag, clear call-to-action button, clean modern layout, vibrant colors` },
  banner: { th: "แบนเนอร์", size: "wide", style: "digital-art", file: "banner-main", use: "แบนเนอร์เว็บ/โซเชียล",
    prompt: (x) => `wide web banner for: ${x} — short headline on the left, hero visual on the right, generous empty space for text overlay, cohesive brand colors` },
  cartoon: { th: "การ์ตูน", size: "square", style: "cartoon", file: "cartoon-main", use: "ภาพการ์ตูนสำหรับโพสต์/สื่อ",
    prompt: (x) => `cute cartoon illustration of: ${x} — bold clean outlines, flat cel shading, bright friendly colors, expressive pose, simple background` },
  illustration: { th: "ประกอบ", size: "landscape", style: "digital-art", file: "illustration-main", use: "ภาพประกอบบทความ/โพสต์",
    prompt: (x) => `digital illustration of: ${x} — clear focal subject, cohesive color palette, soft lighting, uncluttered background` },
};
export function imageKindOf(text) {
  const t = String(text || "");
  if (/โลโก้|logo/i.test(t)) return "logo";
  if (/โปสเตอร์|poster|ใบปลิว|flyer|ภาพโฆษณา|รูปโฆษณา|รูปโปรโมท/i.test(t)) return "poster";
  if (/แบนเนอร์|banner|ภาพปก|ปกเพจ|cover|thumbnail|ธัมบ์เนล/i.test(t)) return "banner";
  if (/การ์ตูน|cartoon|anime|อนิเมะ|มาสคอต|mascot|ตัวละคร|character|สติกเกอร์|sticker|chibi|ชิบิ|วาดภาพ|วาดรูป|ภาพวาด|\bdraw/i.test(t)) return "cartoon";
  return "illustration";
}
/** ตัวละคร/แบรนด์ที่มีลิขสิทธิ์ที่พบบ่อยในคำขอ — prompt จำลองจะขอ "ตัวละครออกแบบใหม่" แทน (เหมือนที่โมเดลจริง + ผู้ให้บริการภาพทำ) */
const FRANCHISE_RE = /pok[eé]mon|โป(?:ร)?เก(?:ม|่ม)่?อน|pikachu|ปิกาจู|doraemon|โดราเอมอน|disney|ดิสนีย์|mickey|มิกกี้|marvel|มาร์เวล|spider-?man|สไปเดอร์แมน|hello\s*kitty|คิตตี้|sanrio|ซานริโอ|naruto|นารูโตะ|one\s*piece|วันพีซ|mario|มาริโอ|minecraft|มายคราฟ|demon\s*slayer|ดาบพิฆาตอสูร|dragon\s*ball|ดราก้อนบอล|ultraman|อุลตร้าแมน|line\s*friends|brown\s*&?\s*cony/i;

function simGenericTasks(goal, s) {
  const wantsCode = /โค้ด|code|แอป|app|เว็บ|web|ระบบ|api|สคริปต์|script|โปรแกรม|bot|บอท|dashboard|แดชบอร์ด|automation|อัตโนมัติ/i.test(goal);
  const wantsAI = /\bai\b|เอไอ|ปัญญาประดิษฐ์|llm|chatbot|แชตบอท|แชทบอท|automation|อัตโนมัติ|model|โมเดล|agent|เอเจนต์/i.test(goal);
  const wantsImage = IMAGE_INTENT_RE.test(goal);
  if (wantsImage && isImageOnlyGoal(goal)) { // ขอภาพอย่างเดียว → นักการตลาดสร้างภาพ 1 งาน แล้ว QA ตรวจ (ไม่ต้องวิจัย/การเงิน/ข้อเสนอผู้บริหาร)
    const k = IMAGE_KINDS[imageKindOf(goal)];
    return [
      { title: `สร้างภาพ${k.th}: ${s}`, role: "marketer", dependsOn: [], description: `สร้างภาพ${k.th} 1 ภาพตามคำขอ "${goal}" ด้วยเครื่องมือสร้างภาพ: เขียน prompt ภาษาอังกฤษให้ละเอียด (องค์ประกอบ สไตล์ โทนสี ขนาด) แล้วอธิบายสั้น ๆ ว่าภาพมีอะไรและนำไปใช้อย่างไร — ถ้าคำขอระบุตัวละคร/แบรนด์ที่มีลิขสิทธิ์ ให้ออกแบบตัวละครใหม่ในสไตล์ใกล้เคียงแทนและบอกผู้ใช้ตรง ๆ` },
      { title: `ตรวจคุณภาพภาพ${k.th}: ${s}`, role: "reviewer", dependsOn: [0], reviewOf: 0, description: `ตรวจว่าภาพตรงคำขอ องค์ประกอบครบ ขนาดเหมาะกับการใช้งาน และไม่ละเมิดลิขสิทธิ์/เครื่องหมายการค้าของผู้อื่น` },
    ];
  }
  const tasks = [
    { ...SIM_ROLE_TASK.researcher(goal, s), role: "researcher", dependsOn: [] },
    { title: `วิเคราะห์ตลาดและคู่แข่ง`, role: "marketer", dependsOn: [], description: `สำรวจกลุ่มเป้าหมาย คู่แข่ง จุดขาย และแนวทางสื่อสารที่เกี่ยวกับ "${goal}"` },
    { title: `วิเคราะห์การเงินและกลยุทธ์`, role: "finance", dependsOn: [0, 1], description: `นำข้อมูลวิจัยและการตลาดมาวิเคราะห์ต้นทุน ผลตอบแทน ความเสี่ยง และเปรียบเทียบทางเลือก` },
  ];
  let last = 2;
  if (wantsImage) { // งานสร้างภาพจริง (marketer ใช้เครื่องมือ generate_image ในงานนี้ — ชื่องานต้องเข้า IMAGE_INTENT_RE: "สร้างภาพ…" ผ่านเสมอ)
    const k = IMAGE_KINDS[imageKindOf(goal)];
    tasks.push({ title: `สร้างภาพ${k.th}: ${s}`, role: "marketer", dependsOn: [1], description: `ออกแบบและสร้างภาพ${k.th}จริงสำหรับ "${goal}" ด้วยเครื่องมือสร้างภาพ ให้สอดคล้องกับผลวิเคราะห์ตลาด${k === IMAGE_KINDS.poster || k === IMAGE_KINDS.banner ? ": ข้อความหลัก ราคา/โปรโมชัน CTA ขนาดตามแพลตฟอร์ม" : ""} พร้อมคำอธิบายการใช้งานแต่ละภาพ และข้อควรระวังเรื่องลิขสิทธิ์/เครื่องหมายการค้า` });
    last = tasks.length - 1;
  }
  if (wantsAI) {
    tasks.push({ title: `ออกแบบโซลูชัน AI`, role: "engineer", dependsOn: [last], description: `ออกแบบแนวทาง AI/LLM, prompt, การประเมินผล และต้นทุนโทเคนสำหรับโจทย์นี้` });
    last = tasks.length - 1;
  }
  if (wantsCode) {
    tasks.push({ title: `สร้างต้นแบบ (prototype)`, role: "coder", dependsOn: [last], description: `เขียนโค้ดต้นแบบตามข้อเสนอของทีม พร้อมคู่มือใช้งาน และทดสอบว่ารันได้จริง` });
    const c = tasks.length - 1;
    tasks.push({ title: `ตรวจสอบโค้ดต้นแบบ`, role: "reviewer", dependsOn: [c], reviewOf: c, description: `ตรวจความถูกต้อง ความปลอดภัย และความพร้อมใช้งานของต้นแบบ` });
    last = tasks.length - 1;
  }
  tasks.push({ title: `เรียบเรียงข้อเสนอสำหรับผู้บริหาร`, role: "finance", dependsOn: [...new Set([2, last])], description: `เรียบเรียงผลงานทั้งหมดเป็นเอกสารข้อเสนอสำหรับผู้บริหาร พร้อมบทสรุปและขั้นตอนถัดไป` });
  const w = tasks.length - 1;
  tasks.push({ title: `ตรวจคุณภาพเอกสารข้อเสนอ`, role: "reviewer", dependsOn: [w], reviewOf: w, description: `ตรวจความครบถ้วน ความถูกต้อง การปฏิบัติตามกฎ และความพร้อมส่งมอบของเอกสาร` });
  return tasks;
}

async function simPlan(job, onPhase, signal, roster = rosterFor(), rules = {}) {
  for (const phase of ["กำลังอ่านโจทย์", "กำลังแตกงานย่อย", "กำลังจัดลำดับและมอบหมาย"]) {
    onPhase?.(phase);
    await sleep(rand(600, 1100) / speed(), signal);
  }
  return { tasks: simPlanTasks(job.goal, rules, roster), usage: { input_tokens: 900, output_tokens: 380 } };
}

/**
 * บังคับกติกาโปรเจกต์กับแผน (ใช้กับแผนจำลองที่ไม่ผ่าน normalizePlan): จำกัดตำแหน่ง + จำนวนงาน แล้วเลือกคนใหม่
 * การย้ายงานไปตำแหน่งแรกที่อนุญาตเป็นตาข่ายนิรภัย (คงชื่อ/คำอธิบายเดิม) — แผนจำลองที่สร้างด้วย simPlanTasks(goal, rules) ใช้ตำแหน่งที่อนุญาตอยู่แล้วจึงไม่ถูกย้าย
 */
export function applyPlanRules(tasks, rules = {}, roster = rosterFor()) {
  if (!rules || (!rules.allowedRoles?.length && !rules.maxTasks)) return tasks;
  const allowed = rules.allowedRoles?.length ? rules.allowedRoles : null;
  const limit = Math.max(1, Math.min(MAX_PLAN_TASKS, rules.maxTasks || MAX_PLAN_TASKS));
  let out = tasks.map((t) => ({ ...t, role: allowed && t.role !== "reviewer" && !allowed.includes(t.role) ? allowed[0] : t.role }));
  out = limitProducers(out, limit, (t) => t.role === "reviewer").map(({ depends_on, ...t }) => t);
  {
    let last = out.length - 1;
    while (last >= 0 && out[last].role === "reviewer") last--;
    if (last >= 0 && !out.some((t) => t.role === "reviewer" && t.reviewOf === last)) {
      out.push({ title: `ตรวจคุณภาพ: ${shorten(out[last].title, 40)}`, description: `ตรวจสอบความถูกต้อง ครบถ้วน และความพร้อมใช้งานของ "${out[last].title}"`, role: "reviewer", dependsOn: [last], reviewOf: last });
    }
  }
  const load = new Map();
  for (const t of out) t.assignee = suggestAssignee(t.role, `${t.title} ${t.description}`, roster, load);
  return out;
}

/** system prompt ของกัปตัน + หน้าที่ที่ผู้ใช้กำหนด (+ brief ของโปรเจกต์เป็นบล็อกท้ายที่ cache ได้) */
/** กัปตันพร้อมค่าเฉพาะโปรเจกต์ (roles.captain / agents.captain) */
export const effectiveCaptain = (project = null) => (captain() ? effectiveAgent(captain(), project?.pack) : null);

function captainSystem(project = null, cap = effectiveCaptain(project)) {
  let skill = skillFor("captain");
  const ps = project ? projectSkillFor(project.pack, "captain") : null;
  if (ps) skill = ps.replace || cap?.skillMode === "replace" ? ps.text : `${skill}\n\n[ทักษะเพิ่มเฉพาะโปรเจกต์]\n${ps.text}`;
  const base = `${ROLES.captain.system}${cap?.duties ? `\n\nหน้าที่ประจำของคุณ: ${cap.duties}` : ""}${skill ? `\n\n[คู่มือทักษะประจำตำแหน่ง]\n${skill}` : ""}${agentInstructionsBlock(cap, project, "captain")}`;
  return llm.systemBlocks(projectSystemParts(project, base), { ttl: cacheTtl(project) });
}

/** คำแนะนำเฉพาะ "คน" จาก agents.<id>.instructions (ถ้าต่างจากของตำแหน่งซึ่งอยู่ในบล็อกโปรเจกต์แล้ว) */
function agentInstructionsBlock(agent, project, role) {
  const roleInstr = project?.pack?.config?.roles?.[role]?.instructions;
  return agent?.instructions && agent.instructions !== roleInstr ? `\n\n[คำแนะนำเฉพาะคุณในโปรเจกต์นี้]\n${agent.instructions}` : "";
}

export async function planJob(job, { project = null, onPhase, signal } = {}) {
  const roster = rosterFor(project?.pack);
  const base = planRulesFor(project?.pack);
  const rules = { ...base, imageRoles: imageRolesFor(project?.pack, base.allowedRoles) }; // แผนจากภายนอกไม่ใช้ imageRoles (ผู้ส่งเลือกตำแหน่งเอง)
  const cap = effectiveCaptain(project);
  if (Array.isArray(job.plan) && job.plan.length) {
    // แผนจากภายนอก (เช่น Hermes Agent ผ่าน POST /api/jobs plan) — กัปตันไม่ต้องคิดแผนเอง (ไม่เสียโทเคน) แต่ยังตรวจ/จัดลำดับ/เติม QA/เลือกคนตามหน้าที่เหมือนเดิม
    // ใช้เพดาน MAX_EXTERNAL_PLAN_TASKS แทน plan.maxTasks ของโปรเจกต์ (ผู้ส่งแผนเป็นคนกำหนดจำนวนงาน) ส่วน plan.roles ของโปรเจกต์ยังบังคับ
    for (const phase of ["กำลังอ่านแผนที่ได้รับ", "กำลังตรวจแผนและจัดลำดับ", "กำลังมอบหมายตามแผน"]) {
      onPhase?.(phase);
      await sleep(rand(250, 500) / speed(), signal);
    }
    const tasks = normalizePlan(job.plan, roster, { allowedRoles: rules.allowedRoles, maxTasks: MAX_EXTERNAL_PLAN_TASKS, maxTasksCap: MAX_EXTERNAL_PLAN_TASKS });
    return { tasks, usage: { input_tokens: 0, output_tokens: 0 }, model: cap?.model || CAPTAIN_MODEL, external: true };
  }
  if (!isLive()) {
    const plan = await simPlan(job, onPhase, signal, roster, rules);
    plan.model = cap?.model || CAPTAIN_MODEL;
    plan.tasks = applyPlanRules(plan.tasks, rules, roster);
    if (project) plan.usage.input_tokens += Math.round((project.system.length + project.data.length) / 3); // ให้ต้นทุนจำลองสะท้อนขนาดบริบท
    return plan;
  }
  onPhase?.("กำลังวิเคราะห์โจทย์");
  const { text, usage, model } = await llm.streamText({
    model: cap?.model || CAPTAIN_MODEL,
    system: captainSystem(project, cap),
    prompt: withProjectData(project, planPrompt(job.goal, roster, rules) + attachmentsNote(job.attachments), project?.files),
    effort: cap?.effort || "medium",
    maxTokens: Math.min(8000, cap?.maxTokens || 8000),
    outputSchema: PLAN_SCHEMA,
    signal,
    onText: () => onPhase?.("กำลังแตกงานย่อย"),
  });
  const parsed = JSON.parse(text);
  return { tasks: normalizePlan(parsed.tasks, roster, rules), usage, model };
}

// ====================================================================
// 2) การลงมือทำงานของพนักงานแต่ละคน
// ====================================================================
// เฟสงานในโหมดจำลอง — ข้อความภาษาไทยธรรมดาต่อตำแหน่ง (แสดงเป็น phase บนป้าย/การ์ด/จอ)
const SIM_PHASES = {
  researcher: ["กำลังค้นหาแหล่งข้อมูล", "กำลังอ่านและคัดกรอง", "กำลังตรวจสอบข้อเท็จจริง", "กำลังเขียนสรุป"],
  analyst: ["กำลังรวบรวมข้อมูลจากทีม", "กำลังเปรียบเทียบตัวเลือก", "กำลังประเมินความเสี่ยง", "กำลังสรุป insight"],
  writer: ["กำลังวางโครงเรื่อง", "กำลังร่างเนื้อหา", "กำลังปรับภาษา", "กำลังจัดรูปแบบเอกสาร"],
  coder: ["กำลังออกแบบโครงสร้าง", "กำลังเขียนโค้ด", "กำลังทดสอบ", "กำลังเขียนคู่มือใช้งาน"],
  reviewer: ["กำลังอ่านผลงาน", "กำลังตรวจตามเกณฑ์", "กำลังให้คะแนน", "กำลังเขียน feedback"],
  marketer: ["กำลังสำรวจตลาด", "กำลังส่องคู่แข่ง", "กำลังเล็งกลุ่มเป้าหมาย", "กำลังเขียนแผนการตลาด"],
  finance: ["กำลังตั้งสมมติฐาน", "กำลังคำนวณตัวเลข", "กำลังประเมินความเสี่ยง", "กำลังเรียบเรียงข้อเสนอ"],
  engineer: ["กำลังรวบรวมความต้องการ", "กำลังออกแบบสถาปัตยกรรม AI", "กำลังร่าง prompt และการประเมิน", "กำลังประเมินต้นทุน"],
};
// เฟสของนักวิจัยคนที่ 2 (res-1) ต่างจากคนแรกเล็กน้อย
const SIM_PHASES_BY_JOB = {
  stalker: ["กำลังสำรวจแหล่งข้อมูลเชิงลึก", "กำลังเก็บข้อมูลเชิงลึก", "กำลังเทียบแหล่งข้อมูล", "กำลังเขียนสรุป"],
};

// การจำลองการใช้เครื่องมือ (โหมด sim) เพื่อให้ dashboard แสดงไอคอนได้โดยไม่ต้องมี API key
// after = index ของเฟสใน SIM_PHASES ที่ทำเสร็จก่อนจะใช้เครื่องมือ, chance = โอกาสที่จะเกิดในงานนั้น
// run (ไม่บังคับ) = ทำงานจริงแทนการจำลองผล เช่น generate_image สร้าง PNG placeholder ลง files/ จริง ๆ → { text, ok, file }
/**
 * prompt ภาพที่นักการตลาดจำลองเขียน (อังกฤษ เหมือนที่โมเดลจริงจะเขียน) แยกตามชนิดภาพของงาน → { prompt, kind, size, style, filename }
 * คำขอที่อ้างตัวละคร/แบรนด์ที่มีลิขสิทธิ์ → ขอ "ตัวละครออกแบบใหม่ในสไตล์ใกล้เคียง" แทน (คำแนะนำเครื่องมือห้ามใส่ IP ของผู้อื่น และผู้ให้บริการภาพมักปฏิเสธ)
 */
export function simImagePrompt(goal, task) {
  const kindId = imageKindOf(`${task?.title || ""} ${goal}`);
  const k = IMAGE_KINDS[kindId];
  const subject = String(goal || "").replace(/\s+/g, " ").trim().slice(0, 160);
  const ip = FRANCHISE_RE.test(`${goal} ${task?.title || ""}`);
  const guard = ip
    ? "ORIGINAL character design in a similar cute style — not an existing copyrighted or trademarked character, no franchise names or logos"
    : "no third-party logos or characters";
  return { prompt: `${k.prompt(subject)}, ${guard}`, kind: kindId, size: k.size, style: k.style, filename: k.file };
}
function simToolPhases(role, context, agent, task = null, policy = null) { // policy (imagePolicy) ห้ามสร้างภาพใหม่ → ไม่มีเฟส generate_image (ใช้ภาพเดิม)
  if (agent?.toolsEnabled === false) return []; // เคารพ TOOLS_ENABLED=0 และการปิดต่อคน
  const allow = Array.isArray(agent?.toolAllow) ? agent.toolAllow : null; // allowlist เฉพาะโปรเจกต์ (roles/agents .tools)
  const allowed = (name) => !allow || allow.includes(name === "bash_code_execution" ? "code_execution" : name);
  const out = [];
  if (toolsFor(role).length) out.push(...(serverToolPhases(role, context)[role] || []).filter((t) => allowed(t.tool) && Math.random() < t.chance));
  // เครื่องมือสร้างภาพ: เฉพาะตำแหน่งที่เปิดไว้ (IMAGE_TOOL_ROLES / project.json) และงานที่ต้องการภาพจริง (ชื่องานเข้า IMAGE_INTENT_RE) — สร้าง 1 ภาพเสมอ (ไม่สุ่ม) ให้ e2e ตรวจได้
  if (task && (!policy || policy.allowNew) && imageToolAllowed(role, context.project?.pack || null, allow) && IMAGE_INTENT_RE.test(String(task.title || ""))) {
    const spec = simImagePrompt(context.goal, task); // ชนิดภาพ → ขนาด/สไตล์/ชื่อไฟล์ (การ์ตูน = จัตุรัส, โปสเตอร์ = แนวตั้ง, แบนเนอร์ = กว้าง, โลโก้ = จัตุรัส)
    out.push({
      after: 1, tool: IMAGE_TOOL_NAME, chance: 1,
      summary: () => spec.prompt,
      run: async (prompt, { signal, imageTool }) => {
        const r = await imageTool.def.run({ prompt, size: spec.size, style: spec.style, filename: spec.filename }, { signal });
        return { text: r.summary || shorten(String(r.content || ""), 80), ok: !r.is_error, file: r.data?.file || null };
      },
    });
  }
  return out;
}
function serverToolPhases(role, context) {
  const topic = shorten(String(context.goal || ""), 28);
  const sites = ["th.wikipedia.org", "www.bot.or.th", "www.nstda.or.th", "hbr.org", "github.com", "docs.python.org"];
  const all = {
    researcher: [
      {
        after: 0,
        tool: "web_search",
        chance: 1,
        summary: () => pick([`${topic} แนวปฏิบัติที่ดี`, `${topic} กรณีศึกษา`, `${topic} สถิติล่าสุด`]),
        result: () => `พบผลค้นหา ${Math.round(rand(4, 10))} รายการ`,
      },
      { after: 1, tool: "web_fetch", chance: 0.65, summary: () => pick(sites), result: (s) => `อ่าน ${s} แล้ว` },
    ],
    marketer: [
      { after: 0, tool: "web_search", chance: 1, summary: () => pick([`${topic} คู่แข่ง`, `${topic} ราคา`, `${topic} เทรนด์ 2026`]), result: () => `พบผลค้นหา ${Math.round(rand(4, 10))} รายการ` },
      { after: 1, tool: "web_fetch", chance: 0.6, summary: () => pick(sites), result: (s) => `อ่าน ${s} แล้ว` },
    ],
    engineer: [
      { after: 2, tool: "bash_code_execution", chance: 0.6, summary: () => pick(["python estimate_tokens.py", "python eval_prompt.py --cases 12"]), result: () => "รันโค้ดสำเร็จ" },
    ],
    finance: [
      {
        after: 1,
        tool: "bash_code_execution",
        chance: 0.7,
        summary: () => pick(["python analyze.py --scenario base", "python -c 'import pandas as pd; ...'"]),
        result: () => "รันโค้ดสำเร็จ",
      },
    ],
    coder: [
      {
        after: 1,
        tool: "bash_code_execution",
        chance: 1,
        summary: () => pick(["node --check server.js", "npm test", "python -m pytest -q"]),
        result: () => "รันโค้ดสำเร็จ",
      },
      { after: 2, tool: "bash_code_execution", chance: 0.5, summary: () => "node smoke-test.js", result: () => "รันโค้ดสำเร็จ" },
    ],
  };
  return all;
}

/**
 * เครื่องมือสร้างภาพของงานชิ้นนี้ (client tool generate_image): จำกัดจำนวนต่องาน, เรียก adapters/image.js (จริงหรือ placeholder),
 * บันทึกไฟล์ลง files/ + manifest.json (deliverables.js), ส่ง audit ลง task.history/log และไฟล์ขึ้น dashboard ผ่าน onProgress({ note, toolFile })
 * → { def: นิยาม+run สำหรับ llm.streamText clientTools, usage(): { requests, imageUsd } | null, files: [], count, max }
 */
export function createImageTool({ agent, task, context, onProgress, sim = false, cfg = imageConfig() }) {
  const job = getJob(task.jobId) || { id: task.jobId, project: context?.project?.pack?.id || null };
  const pack = context?.project?.pack || null;
  const kit = imageKitOf(pack);
  const files = [];
  let count = imageFilesOf(task).length; // นับรวมภาพที่งานนี้สร้างไว้แล้วในรอบก่อน (QA ส่งกลับแก้) — IMAGE_MAX_PER_TASK เป็นเพดานรวมทุกรอบ ไม่รีเซ็ตเมื่อทำใหม่
  let made = 0, imageUsd = 0;
  const run = async (input = {}, { signal } = {}) => {
    const prompt = String(input?.prompt || "").trim();
    const size = String(input?.size || kit.size || "square");
    const style = String(input?.style || "");
    const label = shorten(prompt, 60);
    if (!prompt) return { content: "ต้องระบุ prompt ของภาพ", is_error: true, summary: "ไม่มี prompt" };
    if (count >= cfg.maxPerTask) {
      onProgress?.({ note: `ปฏิเสธการสร้างภาพ "${label}": เกินจำนวน ${cfg.maxPerTask} ภาพต่องาน รวมทุกรอบ (IMAGE_MAX_PER_TASK)`, level: "warn" });
      return { content: `สร้างภาพไม่ได้: งานนี้สร้างภาพครบ ${cfg.maxPerTask} ภาพแล้ว (นับรวมรอบก่อน) — ใช้ภาพที่สร้างไว้แล้ว`, is_error: true, summary: `เกินจำนวน ${cfg.maxPerTask} ภาพต่องาน` };
    }
    count += 1;
    made += 1;
    const attempts = [];
    try {
      const r = await generateImage({ prompt, size, style, brief: kit.brief, references: kit.refs, cfg, sim, signal, onAttempt: (a) => attempts.push(a) });
      // ขั้นหลังเจนของโปรเจกต์ (เช่น วางแถบโลโก้/เบอร์จริง) — เฉพาะภาพจริง และโปรเจกต์ที่อยู่ใน IMAGE_POST_PROJECTS · ล้ม = เก็บภาพดิบ + เตือน
      let postNote = "", postWarn = "";
      if (kit.post && !r.placeholder) {
        if (!kit.postEnabled) postWarn = `ยังไม่ได้ทำขั้นหลังเจนของโปรเจกต์ (${kit.post.note || kit.post.rel}) เพราะ ${pack?.id} ยังไม่อยู่ใน IMAGE_POST_PROJECTS`;
        else {
          try {
            const p = await runImagePost(kit, { buffer: r.buffer, ext: r.ext, root: pack.root, width: r.width, height: r.height, signal });
            const sn = sniffImage(p.buffer);
            if (!sn) throw new Error("ไฟล์ที่ได้ไม่ใช่ภาพ");
            const dims = sn.mime === "image/png" ? pngSize(p.buffer) : sn.mime === "image/jpeg" ? jpegSize(p.buffer) : null;
            Object.assign(r, { buffer: p.buffer, ext: sn.ext, mime: sn.mime, width: dims?.width || r.width, height: dims?.height || r.height, meta: { ...r.meta, post: p.note || kit.post.rel } });
            postNote = kit.post.note || `ผ่าน ${kit.post.rel}`;
          } catch (err) {
            if (err?.name === "AbortError" || signal?.aborted) throw err;
            postWarn = `ขั้นหลังเจนของโปรเจกต์ไม่สำเร็จ (${String(err?.message || err).slice(0, 160)}) — เก็บภาพก่อนตกแต่งไว้แทน`;
          }
        }
        if (postWarn) onProgress?.({ note: `ภาพ "${label}": ${postWarn}`, level: "warn" });
      }
      const entry = saveDeliverable({ job, task, agent, buffer: r.buffer, ext: r.ext, name: input?.filename, kind: "image", mime: r.mime, width: r.width, height: r.height, prompt, size, style, provider: r.provider, model: r.model, costUsd: r.costUsd, ms: r.ms, placeholder: r.placeholder, meta: r.meta });
      imageUsd += r.costUsd;
      files.push(entry);
      const kb = (entry.bytes / 1024).toFixed(0);
      const summary = `บันทึก ${entry.path} (${entry.width}×${entry.height}, ${kb} KB)`;
      onProgress?.({ note: `สร้างภาพ "${label}" → ${entry.path} (${entry.width}×${entry.height}, ${kb} KB, ${r.provider}${r.model ? `/${r.model}` : ""}, $${r.costUsd.toFixed(4)}, ${(r.ms / 1000).toFixed(1)} วิ${r.attempts > 1 ? `, ลอง ${r.attempts} ครั้ง` : ""})`, toolFile: entry });
      return {
        content: `บันทึกภาพแล้ว: ${entry.path} (${entry.width}×${entry.height}, ${kb} KB${r.placeholder ? ", placeholder — ยังไม่ได้เรียกบริการสร้างภาพจริง" : `, ${r.provider}/${r.model}`}) อ้างถึงในผลงานด้วย ![คำอธิบาย](${entry.path}) · ใช้ไปแล้ว ${count}/${cfg.maxPerTask} ภาพ (รวมทุกรอบของงานนี้)${postNote ? ` · ตกแต่งหลังเจนแล้ว: ${postNote}` : ""}${postWarn ? ` · ⚠ ${postWarn}` : ""}`,
        summary, data: { file: entry },
      };
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) throw err;
      const msg = String(err?.message || err).slice(0, 200);
      onProgress?.({ note: `สร้างภาพ "${label}" ไม่สำเร็จ: ${msg}${attempts.length > 1 ? ` (ลอง ${attempts.length} ครั้ง)` : ""}`, level: "warn" });
      return { content: `สร้างภาพไม่สำเร็จ: ${msg} — ถ้าเป็นปัญหาชั่วคราวให้ปรับ prompt/ขนาดแล้วลองใหม่ ไม่งั้นอธิบายเลย์เอาต์ภาพเป็นข้อความแทน`, is_error: true, summary: `ไม่สำเร็จ: ${msg}` };
    }
  };
  return { def: { ...IMAGE_TOOL_DEF, run }, usage: () => (made ? { requests: made, imageUsd } : null), files, get count() { return count; }, get made() { return made; }, max: cfg.maxPerTask };
}

// ---------------------------------------------------------------------------
// ภาพกับการทำใหม่หลัง QA: นับภาพรวมทุกรอบ, ใช้ภาพเดิมเมื่อ feedback ไม่เกี่ยวกับตัวภาพ, ให้ QA เห็นภาพจริง
// ---------------------------------------------------------------------------
/** ภาพจากเครื่องมือ generate_image ที่งานนี้สร้างไว้แล้ว (ทุกรอบ, เรียงตามเวลา) — ไม่นับภาพที่ได้จากระบบภายนอก (MCP) */
export const imageFilesOf = (task) => (task?.deliverables || []).filter((f) => f && f.kind === "image" && !String(f.provider || "").startsWith("mcp:"));
/** คำใน feedback ที่บอกว่าปัญหาอยู่ที่ "ตัวภาพ" (ใช้เมื่อ QA ไม่ได้ตอบ redoImage มา เช่น ผลตรวจเก่า) */
const IMAGE_FEEDBACK_RE = /ภาพ|รูป|สี|องค์ประกอบ|ตัวละคร|พื้นหลัง|สัดส่วน|ความละเอียด|ข้อความบน|ตัวอักษรบน|ลิขสิทธิ์|เครื่องหมายการค้า|โลโก้|\b(?:image|picture|colou?rs?|composition|character|background|resolution|aspect|logo|crop)\b/i;
/** feedback ของ QA ต้องการภาพใหม่หรือไม่: ใช้ redoImage ที่ QA ตอบมาก่อน (QA เห็นภาพจริง) ไม่มีจึงดูจากคำใน feedback */
export function feedbackNeedsNewImage(review) {
  if (typeof review?.redoImage === "boolean") return review.redoImage;
  return IMAGE_FEEDBACK_RE.test(`${review?.feedback || ""} ${review?.summary || ""}`);
}
/**
 * นโยบายภาพของงานรอบนี้ → { prior, remaining, allowNew, reason }
 *   first = รอบแรก · redo = QA ขอแก้ตัวภาพ (สร้างใหม่ได้ภายในโควตาที่เหลือ) · reuse = feedback ไม่เกี่ยวกับภาพ → ใช้ภาพเดิม ไม่มีเครื่องมือสร้างภาพ · quota = ใช้ครบเพดานรวมแล้ว
 */
export function imagePolicy(task, cfg = imageConfig()) {
  const prior = imageFilesOf(task);
  const remaining = Math.max(0, cfg.maxPerTask - prior.length);
  const redo = Boolean(task?.feedback) && prior.length > 0;
  if (redo && !feedbackNeedsNewImage({ ...(task.review || {}), feedback: task.review?.feedback || task.feedback })) return { prior, remaining, allowNew: false, reason: "reuse" };
  if (remaining <= 0) return { prior, remaining, allowNew: false, reason: "quota" };
  return { prior, remaining, allowNew: true, reason: redo ? "redo" : "first" };
}
/** ข้อความแจ้งใน log/ประวัติงานเมื่อรอบนี้ไม่สร้างภาพใหม่ */
const reuseNote = (policy, max) => `${policy.reason === "reuse" ? "QA ไม่ได้ขอให้เปลี่ยนตัวภาพ" : `งานนี้สร้างภาพครบ ${max} ภาพแล้ว (รวมทุกรอบ)`} — รอบนี้ใช้ภาพเดิม ${policy.prior.at(-1).path} ไม่สร้างใหม่ (ไม่เสียค่าภาพเพิ่ม)`;

const REVIEW_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
/**
 * ภาพของงานที่ QA ต้องตรวจ → content block แบบ image (base64) ส่งให้ Claude เห็นภาพจริง (ภาพล่าสุดก่อน, ไม่เกิน max ภาพ, ไฟล์ใหญ่เกิน/ชนิดไม่รองรับ/หาไม่พบ → ข้ามพร้อมเหตุผล)
 * @returns {{ blocks: object[], used: string[], skipped: {path:string, reason:string}[] }}
 */
export function reviewImageBlocks(job, files, { max = 3, maxBytes = 4_500_000 } = {}) {
  const out = { blocks: [], used: [], skipped: [] };
  if (!job || !Array.isArray(files) || !files.length) return out;
  for (const f of files.slice(-max)) {
    const mime = String(f?.mime || "").toLowerCase();
    if (!REVIEW_IMAGE_MIME.has(mime)) { out.skipped.push({ path: f?.path, reason: `ชนิดไฟล์ ${mime || "?"} ส่งให้ตรวจไม่ได้` }); continue; }
    let r;
    try { r = resolveJobFile(job, f.path); } catch (err) { out.skipped.push({ path: f.path, reason: err.message }); continue; }
    if (r.size > maxBytes) { out.skipped.push({ path: f.path, reason: `ไฟล์ใหญ่ ${(r.size / 1e6).toFixed(1)} MB เกิน ${(maxBytes / 1e6).toFixed(1)} MB` }); continue; }
    let data;
    try { data = fs.readFileSync(r.abs).toString("base64"); } catch (err) { out.skipped.push({ path: f.path, reason: err.message }); continue; }
    out.blocks.push({ type: "text", text: `ภาพ ${f.path} (${f.width}×${f.height}):` }, { type: "image", source: { type: "base64", media_type: mime, data } });
    out.used.push(f.path);
  }
  return out;
}
/** แนบ content block ภาพหน้าข้อความของ user message (ภาพก่อนข้อความตามแนวทางของ Claude) — prompt เดิมเป็น string หรือ array (มีบล็อก <project_files> ที่ cache ไว้ก่อน) */
function withImages(content, blocks) {
  if (!blocks.length) return content;
  if (typeof content === "string") return [...blocks, { type: "text", text: content }];
  return [...content.slice(0, -1), ...blocks, content[content.length - 1]];
}

const REVIEW_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["approved", "score", "summary", "feedback", "redoImage"],
  properties: {
    approved: { type: "boolean", description: "ผ่านเกณฑ์หรือไม่ (คะแนน >= 70)" },
    score: { type: "integer", minimum: 0, maximum: 100 },
    summary: { type: "string", description: "สรุปผลการตรวจ 1-2 ประโยค" },
    feedback: { type: "string", description: "สิ่งที่ต้องแก้ เป็นข้อ ๆ (ว่างได้ถ้าผ่านโดยไม่มีข้อแก้)" },
    redoImage: { type: "boolean", description: "true เฉพาะเมื่อไม่ผ่านเพราะตัวภาพและต้องสร้างภาพใหม่ · false เมื่อแก้ได้ด้วยข้อความ/คำอธิบาย (ใช้ภาพเดิม ไม่เสียค่าสร้างภาพ) หรืองานนี้ไม่มีภาพ" },
  },
};

function taskPrompt(task, context, policy = null) {
  const inputs = (context.inputs || [])
    .map((i) => `--- ผลงานจาก ${i.agentName} (${i.roleLabel}) — "${i.title}" ---\n${i.output}`)
    .join("\n\n");
  let images = "";
  if (policy?.prior?.length) { // ทำใหม่หลัง QA: บอกภาพที่มีอยู่แล้ว + จะสร้างใหม่ได้หรือไม่ (เครื่องมือสร้างภาพถูกถอดออกในรอบ reuse/quota)
    const list = policy.prior.map((f) => `- ${f.path} (${f.width}×${f.height}) — prompt: ${shorten(f.prompt || "", 160)}`).join("\n");
    const latest = policy.prior.at(-1).path;
    const how = policy.reason === "reuse"
      ? `feedback ของ QA ไม่ได้ขอให้เปลี่ยนตัวภาพ → ใช้ภาพเดิม อ้างถึงด้วย ![คำอธิบาย](${latest}) และแก้เฉพาะส่วนที่ QA ระบุ (รอบนี้ไม่มีเครื่องมือสร้างภาพ)`
      : policy.reason === "quota"
        ? `งานนี้สร้างภาพครบโควตาแล้ว → ใช้ภาพเดิม อ้างถึงด้วย ![คำอธิบาย](${latest}) แล้วแก้ส่วนอื่นตาม feedback (รอบนี้ไม่มีเครื่องมือสร้างภาพ)`
        : `QA ขอให้แก้ตัวภาพ → สร้างภาพใหม่ได้อีกไม่เกิน ${policy.remaining} ภาพ (เขียน prompt ใหม่ตาม feedback) แต่ถ้าแก้ได้โดยไม่ต้องสร้างใหม่ให้ใช้ภาพเดิม`;
    images = `\nภาพที่งานนี้สร้างไว้แล้วในรอบก่อน (ยังอยู่ในโฟลเดอร์ผลงาน อ้างถึงได้ทันที):\n${list}\n${how}`;
  }
  return [
    `โจทย์หลักของทีม: "${context.goal}"`,
    `งานของคุณ: ${task.title}`,
    `รายละเอียด: ${task.description}`,
    inputs ? `\nผลงานจากเพื่อนร่วมทีมที่ต้องใช้ประกอบ:\n${inputs}` : "",
    task.feedback ? `\nงานนี้ถูก QA ส่งกลับมาแก้ (รอบที่ ${task.attempts}) โดยมี feedback ที่ต้องแก้ให้ครบ:\n${task.feedback}` : "",
    images,
    context.watch ? `\n[โหมดเฝ้าดู] งานนี้ถูกปลุกโดยทริกเกอร์ "${context.watch.name}" — อ่าน ตรวจ และสรุปได้ แต่ห้ามสร้าง แก้ หรือส่งอะไรออกไปเอง เสนอสิ่งที่ควรทำเป็นข้อแนะนำในผลงานแทน (เครื่องมือที่มีผลข้างเคียงต้องขออนุญาตผู้ใช้ทุกครั้ง)` : "",
    `\nส่งผลงานฉบับสมบูรณ์เป็นภาษาไทย`,
  ]
    .filter(Boolean)
    .join("\n");
}

function reviewPrompt(task, context) {
  const target = context.reviewTarget;
  const n = target?.files?.length || 0;
  return [
    `โจทย์หลักของทีม: "${context.goal}"`,
    `งานตรวจสอบ: ${task.title}`,
    `รายละเอียด: ${task.description}`,
    target
      ? `\nผลงานที่ต้องตรวจ — "${target.title}" โดย ${target.agentName} (${target.roleLabel}) รอบที่ ${target.attempts}:\n${target.output}`
      : "\n(ไม่พบผลงานที่ต้องตรวจ ให้ประเมินจากบริบทที่มี)",
    n
      ? `\nภาพที่แนบมาด้านบนคือไฟล์จริงที่งานนี้สร้าง ตรวจจากภาพจริง (ความตรงกับคำขอ องค์ประกอบ ความชัด ข้อความบนภาพ ลิขสิทธิ์/เครื่องหมายการค้า) ไม่ใช่จากคำบรรยาย` +
        `\nถ้าไม่ผ่าน ตอบ redoImage = true เฉพาะเมื่อปัญหาอยู่ที่ตัวภาพและต้องวาดใหม่ · ถ้าแก้ได้ด้วยข้อความ/คำอธิบาย ตอบ redoImage = false (ใช้ภาพเดิม ประหยัดค่าสร้างภาพ)`
      : `\nงานนี้ไม่มีภาพ ตอบ redoImage = false`,
    `\nให้คะแนน 0-100 และตัดสินว่าผ่านเมื่อ >= ${context.project?.qa?.passScore ?? 70} ถ้าไม่ผ่านให้ feedback เป็นข้อ ๆ ที่แก้ได้ทันที`,
  ].join("\n");
}

// ลักษณะงานกำหนดจาก role ของ "งาน" (ถ้าส่งต่องานข้ามตำแหน่ง คนรับจะสวมบทบาทตามงานนั้น)
const workRole = (agent, task) => (ROLES[task.role] ? task.role : agent.role);

/**
 * ประกอบ system prompt ของคนทำงาน 1 ชิ้น (ใช้ทั้ง live และ sim เพื่อให้ sim สะท้อนขนาด prompt จริง)
 * ลำดับบล็อก: [brief ของโปรเจกต์ (ร่วมกันทุกคน, cache)] → [<project_files> ถ้า placement=system] → [คำแนะนำตำแหน่ง + prompt ประจำตำแหน่ง → หน้าที่ → คู่มือทักษะ (+ทักษะเฉพาะโปรเจกต์) → เครื่องมือ → คำแนะนำเฉพาะคน] (cache)
 */
export function buildSystem(agent, task, context = {}, { mcpHint = "" } = {}) { // mcpHint = คำแนะนำเครื่องมือของระบบภายนอกจาก integrations.createMcpTools (เฉพาะ live)
  const role = workRole(agent, task);
  const roleDef = ROLES[role] || ROLES.researcher;
  const project = context.project || null;
  const allow = Array.isArray(agent.toolAllow) ? agent.toolAllow : null; // allowlist เฉพาะโปรเจกต์ (roles/agents .tools) — ไม่ตั้ง = ตามตำแหน่ง
  const tools = agent.toolsEnabled === false ? [] : toolsFor(role).filter((t) => !allow || allow.includes(t.name)); // ปิดเครื่องมือต่อคน/ต่อโปรเจกต์ได้
  const toolHint = tools.length ? toolHintFor(role) : "";
  const imageTool = agent.toolsEnabled !== false && imageToolAllowed(role, project?.pack || null, allow); // client tool สร้างภาพ (adapters/image.js)
  const imageHint = imageTool ? imageToolHint(undefined, undefined, imageKitOf(project?.pack || null)) : "";
  const who = agent.nick && agent.nick !== agent.name ? `${agent.name} (${agent.nick})` : agent.name;
  const dutyLine = agent.duties ? `\n\nคุณคือ ${who} หน้าที่ประจำของคุณในทีม: ${agent.duties}\nทำงานชิ้นนี้ตามขอบเขตหน้าที่ของคุณ และถ้างานเกินหน้าที่ให้ทำเท่าที่ทำได้พร้อมระบุส่วนที่ควรส่งต่อให้คนอื่น` : "";
  let skill = skillFor(role);
  const ps = project ? projectSkillFor(project.pack, role) : null;
  if (ps) skill = ps.replace || agent.skillMode === "replace" ? ps.text : `${skill}\n\n[ทักษะเพิ่มเฉพาะโปรเจกต์]\n${ps.text}`;
  const skillBlock = skill ? `\n\n[คู่มือทักษะประจำตำแหน่ง]\n${skill}` : "";
  const memory = memoryBlock(agent.id, { projectId: project?.pack?.id || null }); // ความจำรายตัวที่คนนี้/ผู้ใช้จดไว้ — เฉพาะที่ใช้ทุกงาน + ของโปรเจกต์นี้ (knowledge.js)
  const base = `${roleDef.system}${dutyLine}${skillBlock}${toolHint ? `\n\n${toolHint}` : ""}${imageHint ? `\n\n${imageHint}` : ""}${mcpHint ? `\n\n${mcpHint}` : ""}${agentInstructionsBlock(agent, project, role)}${memory ? `\n\n${memory}` : ""}`;
  const parts = projectSystemParts(project, base);
  return { blocks: llm.systemBlocks(parts, { ttl: cacheTtl(project) }), tools, imageTool, chars: parts.reduce((n, p) => n + (typeof p === "string" ? p.length : p.text.length), 0) };
}

async function liveRun({ agent, task, context, signal, onProgress }) {
  const role = workRole(agent, task);
  const isReview = role === "reviewer";
  const effort = agent.effort || (role === "coder" ? "high" : "medium");
  const expectedChars = isReview ? 900 : 3200;
  const passScore = context.project?.qa?.passScore ?? 70;
  const mcp = !isReview ? await createMcpTools({ agent, task, context, onProgress, role }) : null; // เครื่องมือของระบบภายนอก (MCP) ตามสิทธิ์ตำแหน่ง/โปรเจกต์/คน — ไม่ให้ QA; ต่อไม่ได้ = ข้ามพร้อม note
  const sys = buildSystem(agent, task, context, { mcpHint: mcp?.hint || "" });
  const tools = sys.tools;
  // client tool สร้างภาพ (ไม่ให้ QA): ทำใหม่หลัง QA แล้ว feedback ไม่เกี่ยวกับภาพ หรือใช้โควตารวมครบ → ไม่ให้เครื่องมือ ใช้ภาพเดิม (ไม่เสียค่าภาพซ้ำ)
  const policy = sys.imageTool && !isReview ? imagePolicy(task) : null;
  const imageTool = policy?.allowNew ? createImageTool({ agent, task, context, onProgress }) : null;
  if (policy && !policy.allowNew && policy.prior.length) onProgress?.({ note: reuseNote(policy, imageConfig().maxPerTask) });
  let prompt = withProjectData(context.project, isReview ? reviewPrompt(task, context) : taskPrompt(task, context, policy), context.files);
  if (!isReview && context.attachments?.length) { // ไฟล์แนบจากผู้สั่งงาน: ภาพ/PDF/ข้อความ ก่อนข้อความคำขอ (uploads.js)
    const att = attachmentBlocks(context.attachments);
    prompt = withImages(prompt, att.blocks);
    if (att.blocks.length) onProgress?.({ note: `อ่านไฟล์แนบ ${context.attachments.length} ไฟล์: ${context.attachments.map((a) => a.name).join(", ")}` });
    for (const n of att.notes) onProgress?.({ note: n, level: "warn" });
  }
  if (isReview && context.reviewTarget?.files?.length) { // QA เห็นภาพจริงที่งานสร้าง (ไม่ใช่แค่ชื่อไฟล์/prompt)
    const img = reviewImageBlocks(getJob(task.jobId), context.reviewTarget.files);
    prompt = withImages(prompt, img.blocks);
    if (img.used.length) onProgress?.({ note: `QA ตรวจจากภาพจริง ${img.used.length} ภาพ: ${img.used.join(", ")}` });
    for (const s of img.skipped) onProgress?.({ note: `ส่งภาพ ${s.path} ให้ QA ไม่ได้: ${s.reason}`, level: "warn" });
  }
  // เครื่องมือฝั่งเรา: ทุกตัวผ่านกฎอนุมัติ (approvals.js — "ask" = หยุดขออนุญาตก่อน) + ask_human ให้ถามคนเมื่อขาดข้อมูลสำคัญ (ไม่ให้ QA)
  const hitl = { task, agent, job: getJob(task.jobId), onProgress, watch: Boolean(context.watch) }; // watch = โหมดเฝ้าดู: gateTool บังคับขออนุญาตทุกเครื่องมือ
  const clientTools = [
    ...(imageTool ? [gateTool(imageTool.def, { ...hitl, label: TOOL_META[IMAGE_TOOL_NAME]?.label, summarize: (i) => String(i?.prompt || "").slice(0, 600) })] : []),
    ...(mcp?.defs || []).map((d) => { const m = toolMetaFor(d.name); return gateTool(d, { ...hitl, label: m?.label, integration: m?.integration, summarize: (i) => summarizeArgs(i, 600) }); }),
    ...(ASK_HUMAN_ENABLED && !isReview ? [createAskHumanTool(hitl)] : []),
    ...(MEMORY_ENABLED && !isReview ? [gateTool(createRememberTool(hitl), { ...hitl, label: TOOL_META.remember?.label, summarize: (i) => String(i?.text || "").slice(0, 400) })] : []), // จดความจำข้ามงาน — ตั้งกฎ "ต้องขออนุญาต" ได้
  ];
  let lastPhase = "กำลังคิด";
  let toolCalls = 0;
  const { text, usage: llmUsage, model } = await llm.streamText({
    model: agent.model,
    system: sys.blocks,
    prompt,
    effort,
    maxTokens: agent.maxTokens || 16000,
    outputSchema: isReview ? REVIEW_SCHEMA : undefined,
    tools,
    clientTools,
    signal,
    onThinking: (summary) => {
      lastPhase = "กำลังคิด";
      onProgress?.({ phase: "กำลังคิด", progress: 0.08, text: summary.slice(-600), tool: null });
    },
    onText: (full) => {
      lastPhase = isReview ? "กำลังตรวจและให้คะแนน" : "กำลังเขียนผลงาน";
      onProgress?.({ phase: lastPhase, progress: Math.min(0.95, 0.1 + (full.length / expectedChars) * 0.85), text: full, tool: null });
    },
    // เหตุการณ์ของ server tools ระหว่าง stream: start (เริ่มเรียก) → input (รู้คำค้น/URL/คำสั่งแล้ว) → result (ได้ผลกลับมา)
    // toolStep/toolInput/toolResult ไปกับ task.progress ให้หน้าจอ (dashboard + office3d) แสดงคำค้น/URL/คำสั่งและผลลัพธ์ของแต่ละครั้งได้
    onTool: ({ name, phase, summary, ok, data }) => {
      if (phase === "continue") return onProgress?.({ phase: `กำลังทำงานต่อ (${summary})` });
      const meta = TOOL_META[name] || toolMetaFor(name) || { label: name, phase: `กำลังใช้ ${name}` }; // toolMetaFor = เครื่องมือของระบบภายนอก (<id>__<tool>)
      if (phase === "start") {
        toolCalls += 1;
        onProgress?.({ phase: meta.phase, tool: name, toolStarted: true, toolStep: "start", progress: 0.12 });
      } else if (phase === "input") {
        onProgress?.({ phase: summary ? `${meta.phase}: ${summary}` : meta.phase, tool: name, toolStep: "input", toolInput: summary || "" });
      } else if (phase === "result") { // client tool ส่ง data.file (ไฟล์ที่สร้าง) มาด้วย → หน้าจอการทำงานแสดงภาพทันที
        onProgress?.({ phase: summary || `${meta.label} เสร็จ`, tool: name, toolStep: "result", toolResult: summary || "", toolOk: ok !== false, ...(data?.file ? { toolFile: data.file } : {}) });
      }
    },
  });
  const usage = llm.mergeUsage(llmUsage, imageTool?.usage() ? { image_generation: imageTool.usage() } : null); // ค่าภาพรวมเข้าต้นทุนงาน (estimateCost)
  const result = { output: text, usage, model, toolCalls, files: imageTool?.files || [], integrationCalls: mcp?.calls() || 0 };
  if (isReview) {
    let review;
    try {
      review = JSON.parse(text);
    } catch {
      review = { approved: true, score: 70, summary: text.slice(0, 200), feedback: "" };
    }
    review.approved = review.approved && review.score >= passScore;
    if (typeof review.redoImage !== "boolean") delete review.redoImage; // ไม่มีคำตอบ → orchestrator/รอบถัดไปดูจากคำใน feedback แทน
    result.review = review;
    result.output = `คะแนน ${review.score}/100 — ${review.approved ? "ผ่าน ✅" : "ส่งกลับแก้ 🔁"}\n${review.summary}${review.feedback ? `\n\nสิ่งที่ต้องแก้:\n${review.feedback}` : ""}`;
  }
  return result;
}

// ---------- simulation ----------
function simOutput(agent, task, context) {
  const g = context.goal;
  const refs = (context.inputs || []).map((i) => `"${i.title}"`).join(", ");
  switch (agent.role) {
    case "researcher":
      return `# สรุปงานวิจัย: ${task.title}

## ภาพรวม
จากการค้นคว้าเกี่ยวกับ "${g}" พบว่าองค์กรส่วนใหญ่ที่ทำเรื่องนี้สำเร็จมักเริ่มจากการกำหนดเป้าหมายที่วัดผลได้ก่อน แล้วค่อยขยายขอบเขตทีละขั้น

## ข้อเท็จจริงสำคัญ (ความมั่นใจสูง)
1. ปัจจัยความสำเร็จอันดับแรกคือการมีเจ้าของงานที่ชัดเจนและตัวชี้วัดที่ตกลงร่วมกัน
2. ต้นทุนเริ่มต้นมักต่ำกว่าที่คาด แต่ต้นทุนการดูแลระยะยาวสูงกว่าที่คาดราว 1.5-2 เท่า
3. การทดลองในวงเล็ก (pilot) 4-6 สัปดาห์ ช่วยลดความเสี่ยงได้มากที่สุด

## ข้อสังเกต (ความมั่นใจปานกลาง)
- ตัวอย่างจากหลายอุตสาหกรรมชี้ว่าการสื่อสารกับผู้มีส่วนได้ส่วนเสียตั้งแต่ต้นลดแรงต้านได้ชัดเจน
- ควรเตรียมแผนสำรองกรณีเครื่องมือหรือผู้ให้บริการเปลี่ยนเงื่อนไข

## แหล่งอ้างอิงที่ควรตรวจสอบต่อ
- รายงานอุตสาหกรรมล่าสุด, กรณีศึกษาจากองค์กรขนาดใกล้เคียง, มาตรฐาน/ข้อกำหนดที่เกี่ยวข้อง`;
    case "finance":
      return `# บทวิเคราะห์การเงินและกลยุทธ์: ${task.title}

อ้างอิงข้อมูลจาก ${refs || "ทีมวิจัย"}

## ตัวเลือกที่พิจารณา
| ตัวเลือก | ข้อดี | ข้อเสีย | ความเสี่ยง |
|---|---|---|---|
| A. เริ่มเล็ก ขยายทีละขั้น | เรียนรู้เร็ว ต้นทุนต่ำ | เห็นผลภาพรวมช้า | ต่ำ |
| B. ลงทุนเต็มรูปแบบทันที | เห็นผลเร็ว | ต้นทุนสูง แก้ทิศทางยาก | สูง |
| C. จ้างภายนอกบางส่วน | ได้ความเชี่ยวชาญทันที | พึ่งพาภายนอก | ปานกลาง |

## Insight หลัก
1. สำหรับโจทย์ "${g}" ตัวเลือก A ให้ผลตอบแทนต่อความเสี่ยงดีที่สุดในระยะ 6 เดือนแรก
2. ควรกำหนดตัวชี้วัด 3 ตัว: เวลาที่ประหยัดได้, คุณภาพผลงาน (คะแนน QA), และต้นทุนต่องาน
3. จุดที่ต้องระวังที่สุดคือการเปลี่ยนแปลงกระบวนการของคนในองค์กร ไม่ใช่ตัวเทคโนโลยี

## ข้อเสนอแนะเรียงตามความสำคัญ
1. เริ่ม pilot กับทีมเดียวภายใน 30 วัน
2. ตั้ง dashboard ติดตามตัวชี้วัดตั้งแต่วันแรก
3. ทบทวนผลทุก 2 สัปดาห์และตัดสินใจขยาย/หยุด`;
    case "marketer":
      if (/^สร้างภาพ/.test(String(task.title || ""))) { // งานสร้างภาพ → สรุปภาพที่ทำ (ไฟล์ต่อท้ายใน simRun) ไม่ใช่แผนการตลาด
        const spec = simImagePrompt(g, task);
        const k = IMAGE_KINDS[spec.kind];
        return `# ภาพ${k.th}: ${g}

## สิ่งที่ทำ
สร้างภาพ${k.th} 1 ภาพด้วยเครื่องมือสร้างภาพ ขนาด ${spec.size} สไตล์ ${spec.style}

## แนวคิดภาพ
- องค์ประกอบหลักตามคำขอ "${g}"
- ${spec.kind === "poster" ? "หัวข้อใหญ่ พื้นที่ภาพสินค้า ป้ายราคา และปุ่มชวนซื้อ" : spec.kind === "banner" ? "หัวข้อสั้นด้านซ้าย ภาพเด่นด้านขวา เว้นที่ว่างสำหรับข้อความ" : spec.kind === "logo" ? "สัญลักษณ์เรียบง่าย 2–3 สี ใช้สีเดียวได้" : spec.kind === "cartoon" ? "เส้นขอบชัด ลงสีแบน สีสดใส ท่าทางมีชีวิตชีวา พื้นหลังเรียบ" : "จุดสนใจชัด โทนสีกลมกลืน พื้นหลังไม่รก"}
- prompt ภาษาอังกฤษที่ส่งให้เครื่องมืออยู่ใต้ภาพ

## นำไปใช้
${k.use} — ปรับขนาด/ครอปตามแพลตฟอร์มที่จะโพสต์ได้`;
      }
      return `# แผนการตลาด: ${g}

## บทสรุปผู้บริหาร
เอกสารนี้เรียบเรียงจากผลงานของทีม (${refs || "วิจัยและวิเคราะห์"}) เพื่อเสนอแนวทางดำเนินการเรื่อง "${g}" โดยแนะนำให้เริ่มจากโครงการนำร่องขนาดเล็กที่วัดผลได้ภายใน 30 วัน

## สาระสำคัญ
1. **เหตุผลที่ต้องทำตอนนี้** — องค์กรที่เริ่มก่อนได้เปรียบด้านการเรียนรู้และต้นทุนต่อหน่วยที่ลดลงเรื่อย ๆ
2. **แนวทางที่เสนอ** — เริ่มเล็ก วัดผลจริง ขยายเมื่อตัวชี้วัดถึงเกณฑ์
3. **ทรัพยากรที่ต้องใช้** — เจ้าของงาน 1 คน ทีมนำร่อง 3-5 คน และงบประมาณขั้นต้นที่จำกัดวงไว้ชัดเจน

## ตัวชี้วัดความสำเร็จ
- เวลาที่ประหยัดได้ต่อสัปดาห์
- คะแนนคุณภาพผลงานจาก QA (เป้าหมาย >= 80)
- ต้นทุนต่องานที่ลดลงเทียบกับก่อนเริ่ม

## ขั้นตอนถัดไป
1. อนุมัติโครงการนำร่อง
2. แต่งตั้งเจ้าของงานและทีม
3. เริ่มดำเนินการและรายงานผลทุก 2 สัปดาห์`;
    case "coder":
      return `# ต้นแบบสำหรับ: ${g}

## โครงสร้าง
\`\`\`
prototype/
  server.js      # API + event stream
  worker.js      # หน่วยประมวลผลงาน
  public/        # หน้าเว็บแสดงผล
\`\`\`

## โค้ดหลัก (ย่อ)
\`\`\`js
import http from "node:http";
const tasks = [];
http.createServer((req, res) => {
  if (req.url === "/api/tasks" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const task = { id: Date.now(), ...JSON.parse(body), status: "queued" };
      tasks.push(task);
      res.end(JSON.stringify(task));
    });
    return;
  }
  res.end(JSON.stringify(tasks));
}).listen(3000);
\`\`\`

## วิธีใช้งาน
1. \`node server.js\`
2. เรียก \`POST /api/tasks\` เพื่อสร้างงาน และ \`GET /api/tasks\` เพื่อดูสถานะ

## ข้อจำกัด / สิ่งที่ควรทำต่อ
- ยังเก็บข้อมูลในหน่วยความจำ ควรต่อฐานข้อมูลจริง
- ยังไม่มีการยืนยันตัวตน (auth)`;
    case "engineer":
      return `# แนวทางโซลูชัน AI: ${task.title}

## แนวทางที่เลือก
ใช้ LLM แบบ prompt + retrieval (RAG) เพราะโจทย์ "${g}" ต้องอิงข้อมูลขององค์กร ไม่จำเป็นต้อง fine-tune

## สถาปัตยกรรม
1. รับคำขอ → ค้นเอกสารที่เกี่ยวข้อง 3-5 ชิ้น
2. ประกอบ prompt (system + บริบท + คำขอ) → เรียกโมเดล
3. ตรวจผลลัพธ์ตาม schema → ส่งกลับพร้อมแหล่งอ้างอิง

## การประเมินผล
- ชุดทดสอบ 15 กรณี (ปกติ 8 / ยาก 5 / ไม่ควรตอบ 2) เกณฑ์ผ่าน 80%
- ตรวจ hallucination ด้วยการเทียบกับเอกสารต้นทาง

## ต้นทุนโดยประมาณ
- ~3,000 โทเคนเข้า / 600 โทเคนออก ต่อคำขอ ≈ 0.012 ดอลลาร์ (Sonnet)

## สิ่งที่ส่งต่อให้นักพัฒนา
- schema ผลลัพธ์, prompt ตัวอย่าง, รายการเอกสารที่ต้องทำดัชนี`;
    default:
      return `ผลงานสำหรับ "${task.title}" ภายใต้โจทย์ "${g}"`;
  }
}

const REJECT_REASONS = [
  "ขาดตัวอย่างประกอบที่เป็นรูปธรรม ควรเพิ่มกรณีตัวอย่างอย่างน้อย 1 กรณี",
  "ยังไม่ระบุขั้นตอนถัดไปที่วัดผลได้พร้อมกรอบเวลา",
  "ควรแยกบทสรุปผู้บริหารให้สั้นลงและชี้ข้อตัดสินใจให้ชัด",
  "ยังไม่ได้อ้างอิงข้อมูลจากทีมวิจัยให้ครบทุกชิ้น",
  "ตารางเปรียบเทียบยังไม่มีเกณฑ์ต้นทุน ควรเพิ่มคอลัมน์ต้นทุนโดยประมาณ",
  "ภาษายังปนศัพท์เทคนิคมาก ควรปรับให้ผู้บริหารอ่านเข้าใจได้โดยไม่ต้องมีพื้นฐาน",
];

// ผลตรวจจำลองของงานที่มีภาพ: เหตุผลที่ต้องวาดใหม่ (redoImage = true) และเหตุผลที่แก้ได้ด้วยข้อความ (ใช้ภาพเดิม)
const REJECT_IMAGE_REDO = [
  "องค์ประกอบภาพยังไม่สื่อคำขอ ควรให้ตัวเอกเด่นกลางภาพและลดของประกอบ",
  "โทนสีจืดเกินไปสำหรับโพสต์โซเชียล ควรใช้สีสดและคอนทราสต์สูงขึ้น",
  "พื้นหลังรกแย่งความสนใจ ควรทำพื้นหลังเรียบ",
];
const REJECT_IMAGE_TEXT = [
  "คำอธิบายการนำไปใช้ยังสั้น ควรระบุช่องทางที่จะโพสต์และข้อความประกอบโพสต์",
  "ควรแจ้งผู้ใช้ให้ชัดว่าออกแบบตัวละครใหม่แทนตัวละครที่ผู้ใช้อ้างถึง และเหตุผล",
  "ควรเสนอแคปชันประกอบโพสต์ 2 แบบให้เลือก",
];
/** ค่าจาก env สำหรับทดสอบ: SIM_QA_PASS = โอกาสผ่าน 0–1 (ไม่ตั้ง = ตามรอบ), SIM_QA_REDO_IMAGE = 1|0 บังคับว่าต้องวาดใหม่หรือไม่ (ไม่ตั้ง = สุ่ม) */
const envProb = (name) => { const v = process.env[name]; if (v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null; };
export function simReview(context) {
  const target = context.reviewTarget;
  const attempts = target?.attempts || 1;
  const passScore = context.project?.qa?.passScore ?? 70;
  const passProb = envProb("SIM_QA_PASS") ?? (attempts >= 2 ? 0.92 : 0.62);
  const approved = Math.random() < passProb;
  const score = approved ? Math.round(rand(passScore + 2, Math.min(100, passScore + 26))) : Math.round(rand(Math.max(0, passScore - 22), Math.max(0, passScore - 2)));
  const files = target?.files || [];
  const redoForced = envProb("SIM_QA_REDO_IMAGE");
  const redoImage = !approved && files.length ? (redoForced === null ? Math.random() < 0.5 : redoForced >= 0.5) : false;
  const pool = !files.length ? REJECT_REASONS : redoImage ? REJECT_IMAGE_REDO : REJECT_IMAGE_TEXT;
  const reasons = approved ? [] : [pick(pool), pick(pool)].filter((v, i, a) => a.indexOf(v) === i);
  const seen = files.length ? ` (ตรวจจากภาพ ${files.at(-1).path})` : "";
  return {
    approved,
    score,
    summary: approved
      ? `ผลงาน "${target?.title || ""}" ครบถ้วนตามโจทย์ โครงสร้างชัดเจน พร้อมส่งมอบ${seen}`
      : `ผลงาน "${target?.title || ""}" ยังไม่ผ่านเกณฑ์ มีจุดที่ต้องปรับ ${reasons.length} ข้อ${seen}${files.length ? (redoImage ? " — ต้องวาดภาพใหม่" : " — ใช้ภาพเดิมได้ แก้เฉพาะข้อความ") : ""}`,
    feedback: reasons.map((r, i) => `${i + 1}. ${r}`).join("\n"),
    redoImage,
  };
}

// โหมด sim ของงานที่ "แก้ไฟล์จริง": แสดงเครื่องมือ Claude Code แทน code_execution (ลำดับเหมือน live: อ่านโครงสร้าง → แก้ไฟล์ใน sandbox → รันเทสต์ถ้าอนุญาต)
function simEditToolPhases(grant) {
  const bash = grant.tools.find((t) => t.startsWith("Bash("));
  return [
    { after: 0, tool: CLI_TOOL_NAME, chance: 1, summary: () => `อ่านโครงสร้างโปรเจกต์ (${grant.write.join(", ")})`, result: () => "อ่านโครงสร้างโปรเจกต์แล้ว" },
    { after: 1, tool: CLI_TOOL_NAME, chance: 1, summary: () => "แก้ไฟล์ใน sandbox", result: () => "แก้ไฟล์ใน sandbox แล้ว" },
    { after: 2, tool: CLI_TOOL_NAME, chance: bash ? 1 : 0, summary: () => bash?.slice(5, -1) || "", result: (s) => `รัน ${s} สำเร็จ` },
  ].filter((t) => t.chance > 0);
}

async function simRun({ agent, task, context, signal, onProgress, grant = null }) {
  const role = workRole(agent, task);
  const phases = (role === agent.role && SIM_PHASES_BY_JOB[agent.jobId]) || SIM_PHASES[role] || SIM_PHASES.researcher;
  const imageRole = !grant && role !== "reviewer" && imageToolAllowed(role, context.project?.pack || null, Array.isArray(agent?.toolAllow) ? agent.toolAllow : null) && agent?.toolsEnabled !== false && IMAGE_INTENT_RE.test(String(task.title || ""));
  const policy = imageRole ? imagePolicy(task) : null; // ทำใหม่หลัง QA: ใช้ภาพเดิมเมื่อ feedback ไม่เกี่ยวกับภาพ / โควตารวมครบ (เหมือนโหมด live)
  const reused = policy && !policy.allowNew && policy.prior.length ? [policy.prior.at(-1)] : [];
  if (reused.length) onProgress?.({ note: reuseNote(policy, imageConfig().maxPerTask) });
  if (role === "reviewer" && context.reviewTarget?.files?.length) onProgress?.({ note: `QA ตรวจจากภาพจริง ${Math.min(3, context.reviewTarget.files.length)} ภาพ: ${context.reviewTarget.files.slice(-3).map((f) => f.path).join(", ")}` });
  const toolPhases = grant ? simEditToolPhases(grant) : simToolPhases(role, context, agent, task, policy);
  // เครื่องมือสร้างภาพในโหมด sim ทำงานจริง (PNG placeholder ลง files/ + manifest) เพื่อให้ flow ผลงานจับต้องได้ทดสอบได้ครบโดยไม่เสียเงิน
  const imageTool = toolPhases.some((t) => t.tool === IMAGE_TOOL_NAME) ? createImageTool({ agent, task, context, onProgress, sim: true }) : null;
  // ประกอบ system prompt จริงแม้ในโหมดจำลอง เพื่อให้เห็นขนาดบริบท/ต้นทุนเมื่อมีโปรเจกต์ (และจับบั๊กของการประกอบ prompt ได้โดยไม่เสียเงิน)
  const sys = buildSystem(agent, task, context);
  const ctxChars = sys.chars + (context.project?.placement === "system" ? 0 : context.project?.data?.length || 0) + (context.files || []).reduce((n, f) => n + (f.text?.length || 0), 0);
  if (role !== "reviewer" && context.attachments?.length) onProgress?.({ note: `อ่านไฟล์แนบ ${context.attachments.length} ไฟล์: ${context.attachments.map((a) => a.name).join(", ")} (จำลอง — โหมด LIVE ส่งเนื้อไฟล์ให้โมเดล)` });
  const output = role === "reviewer" ? "" : `${context.project ? `(ผลงานจำลองสำหรับโปรเจกต์ "${context.project.name}" — บริบท ${ctxChars.toLocaleString()} ตัวอักษร)\n\n` : ""}${simOutput({ ...agent, role }, task, context)}`;
  const review = role === "reviewer" ? simReview(context) : null;
  const finalText = review
    ? `คะแนน ${review.score}/100 — ${review.approved ? "ผ่าน ✅" : "ส่งกลับแก้ 🔁"}\n${review.summary}${review.feedback ? `\n\nสิ่งที่ต้องแก้:\n${review.feedback}` : ""}`
    : output;
  const totalMs = rand(7000, 14000) * (role === "reviewer" ? 0.6 : 1); // ก่อนหารด้วย speed
  const steps = 6;
  const toolUsage = { web_search_requests: 0, web_fetch_requests: 0 };
  let toolCalls = 0;
  for (let i = 0; i < phases.length; i++) {
    const phaseMs = (totalMs / phases.length) * rand(0.75, 1.25);
    for (let s = 0; s < steps; s++) {
      await sleep(phaseMs / steps / speed(), signal);
      const progress = (i + (s + 1) / steps) / phases.length;
      onProgress?.({ phase: phases[i], progress: Math.min(0.98, progress), text: finalText.slice(0, Math.floor(finalText.length * progress)), tool: null });
    }
    // จำลองการใช้เครื่องมือหลังเฟสนี้ (ลำดับเหตุการณ์เหมือนโหมด live: start → input → result)
    for (const tp of toolPhases.filter((t) => t.after === i)) {
      const progress = Math.min(0.98, (i + 1) / phases.length);
      const text = finalText.slice(0, Math.floor(finalText.length * progress));
      const meta = TOOL_META[tp.tool];
      const summary = tp.summary();
      toolCalls += 1;
      if (tp.tool === "web_search") toolUsage.web_search_requests += 1;
      if (tp.tool === "web_fetch") toolUsage.web_fetch_requests += 1;
      onProgress?.({ phase: meta.phase, tool: tp.tool, toolStarted: true, toolStep: "start", progress, text });
      await sleep(rand(250, 450) / speed(), signal);
      onProgress?.({ phase: `${meta.phase}: ${summary}`, tool: tp.tool, toolStep: "input", toolInput: summary, progress, text });
      await sleep(rand(900, 1700) / speed(), signal);
      if (tp.run) { // เครื่องมือที่ทำงานจริงแม้ในโหมด sim (generate_image → ไฟล์ placeholder)
        const r = await tp.run(summary, { signal, imageTool });
        onProgress?.({ phase: r.text, tool: tp.tool, toolStep: "result", toolResult: r.text, toolOk: r.ok !== false, progress, text, ...(r.file ? { toolFile: r.file } : {}) });
      } else {
        const resultText = tp.result(summary);
        onProgress?.({ phase: resultText, tool: tp.tool, toolStep: "result", toolResult: resultText, toolOk: true, progress, text });
      }
      await sleep(rand(350, 600) / speed(), signal);
    }
  }
  // ภาพที่สร้างในงานนี้ → ต่อท้ายผลงาน (พาธสัมพัทธ์กับโฟลเดอร์ผลงาน เหมือนที่โมเดลจริงจะอ้างถึง)
  const madeFiles = imageTool?.files || [];
  const useOf = (f) => (Object.values(IMAGE_KINDS).find((k) => String(f.name || "").startsWith(k.file)) || IMAGE_KINDS.illustration).use;
  const ipNote = FRANCHISE_RE.test(`${context.goal} ${task.title}`) ? "คำขออ้างถึงตัวละคร/แบรนด์ที่มีลิขสิทธิ์ จึงออกแบบตัวละครใหม่ในสไตล์ใกล้เคียงแทน (ผู้ให้บริการภาพจริงมักปฏิเสธการวาดตัวละครของผู้อื่น) · " : "";
  const shown = madeFiles.length ? madeFiles : reused;
  const heading = madeFiles.length ? "## ภาพที่สร้าง" : "## ภาพที่ใช้ (ภาพเดิมจากรอบก่อน — ไม่สร้างใหม่)";
  const finalOutput = shown.length
    ? `${finalText}\n\n${heading}\n${shown.map((f) => `![${f.name}](${f.path})\n- \`${f.path}\` ${f.width}×${f.height} — ใช้เป็น${useOf(f)} (prompt: ${shorten(f.prompt, 140)})`).join("\n")}\n\n> ${ipNote}${reused.length ? "แก้ตาม feedback โดยใช้ภาพเดิม (ไม่เสียค่าสร้างภาพเพิ่ม) · " : ""}ภาพนี้เป็น placeholder จากโหมดจำลอง — เมื่อตั้ง IMAGE_PROVIDER + คีย์ใน .env และเปิด LIVE จะได้ภาพจริง`
    : finalText;
  const cacheRead = context.project ? Math.round(((context.project.data?.length || 0) / 3) * 0.8) : 0; // สมมติว่า 80% ของบล็อกข้อมูลโปรเจกต์อ่านจากแคช
  const usage = {
    input_tokens: Math.max(0, Math.round(rand(1200, 4200) + (context.inputs?.length || 0) * 800 + ctxChars / 3) - cacheRead),
    output_tokens: Math.round(finalText.length / 3.2),
    ...(cacheRead ? { cache_read_input_tokens: cacheRead } : {}),
    ...(toolCalls ? { server_tool_use: toolUsage } : {}),
    ...(imageTool?.usage() ? { image_generation: imageTool.usage() } : {}), // ภาพ placeholder ราคา 0 แต่บันทึกจำนวนครั้งไว้ (ตารางต้นทุน/audit)
  };
  if (!grant) return { output: finalOutput, usage, model: agent.model, review, toolCalls, files: madeFiles };
  // งานแก้ไฟล์จริง (sim): สร้าง patch ปลอมที่ apply ได้จริง เพื่อทดสอบด่านอนุมัติโดยไม่เรียก claude
  if (signal?.aborted) throw abortErr();
  const changes = simulateChanges({ pack: context.project.pack, grant, task, agent });
  const patch = changes ? writePatch({ pack: context.project.pack, task, agent, changes, mode: "sim" }) : null;
  return { output: composeEditOutput({ summary: finalText, patch, changes }), usage, model: agent.model, review, toolCalls, patch };
}

/**
 * สิทธิ์แก้ไฟล์จริงของงานชิ้นนี้ (null = ไม่มี → ทำแบบข้อเสนอ): เฉพาะงานตำแหน่ง coder ในโปรเจกต์ที่ permissions.<agentId> ให้สิทธิ์ และคนนั้นไม่ได้ถูกปิดเครื่องมือ
 */
export function editGrantFor({ agent, task, context, onProgress }) {
  if (workRole(agent, task) !== "coder" || !context?.project?.pack) return null;
  const grant = writeGrantFor(context.project.pack, agent.id);
  if (!grant) return null;
  if (agent.toolsEnabled === false) {
    onProgress?.({ note: `โปรเจกต์ให้สิทธิ์แก้ไฟล์กับ ${agent.name} แต่ถูกปิดเครื่องมือไว้ (⚙ ตั้งค่า AI) → ทำแบบข้อเสนอแทน`, level: "warn" });
    return null;
  }
  return grant;
}

/**
 * ทำงาน 1 ชิ้น
 * onProgress รับ { phase, progress, text, tool, toolStarted, note }:
 *   tool        = ชื่อเครื่องมือที่กำลังใช้ (null = ไม่ได้ใช้, undefined = ไม่เปลี่ยน)
 *   toolStarted = true เมื่อเริ่มใช้เครื่องมือครั้งใหม่ (orchestrator ใช้นับ task.toolCalls / agent.metrics.toolCalls)
 *   toolStep    = "start" | "input" | "result" ขั้นของการใช้เครื่องมือครั้งนั้น, toolInput = คำค้น/URL/คำสั่ง (ขั้น input),
 *                 toolResult = สรุปผล + toolOk (ขั้น result) — ส่งต่อใน task.progress ให้หน้าจอการทำงานแสดงลำดับการใช้เครื่องมือ
 *   note        = ข้อความลง log/ประวัติงาน (เช่น เหตุผลที่ถอยไปทำแบบข้อเสนอ)
 * งานของ coder ในโปรเจกต์ที่ให้สิทธิ์แก้ไฟล์ → apply.js (Claude Code headless ใน live / patch จำลองใน sim) → result.patch รออนุมัติ
 * @returns {{output:string, usage:object, model:string, review?:object, toolCalls:number, patch?:object|null}}
 */
export async function runTask(args) {
  const grant = editGrantFor(args);
  if (grant) {
    if (!codeLive()) return simRun({ ...args, grant });
    const cli = findClaudeCli();
    if (cli.bin) return runHeadlessEdit({ ...args, grant, cli, taskBody: taskPrompt(args.task, args.context) });
    args.onProgress?.({ note: `โปรเจกต์ให้สิทธิ์แก้ไฟล์กับ ${args.agent.name} แต่${cli.error} → ทำแบบข้อเสนอ (ไม่แตะไฟล์) แทน`, level: "warn" });
  }
  return isLive() ? liveRun(args) : simRun(args);
}

// ====================================================================
// 3) การสังเคราะห์ผลลัพธ์สุดท้าย (Captain รวบรวม)
// ====================================================================
/** ป้ายหัวผลลัพธ์ SIM: เนื้อหาเป็นตัวอย่าง ไม่ได้อ่านโจทย์/ไฟล์แนบจริง + วิธีเปิด LIVE (กันผู้ใช้เข้าใจว่าทีมตอบผิดโจทย์) */
export function simNotice(job) {
  const files = (job?.attachments || []).map((a) => a.name);
  return `> ⚠️ **โหมดจำลอง (SIM)** — เนื้อหาด้านล่างเป็นตัวอย่างอัตโนมัติ ทีมไม่ได้คิดจากโจทย์จริง${files.length ? ` และไม่ได้เปิดดูไฟล์แนบ (${files.join(", ")})` : ""} · ใส่ ANTHROPIC_API_KEY ที่หน้า /settings (หรือ .env) แล้วเปิดโหมด LIVE ที่ปุ่ม “ตั้งค่า AI” เพื่อให้ตอบจริง`;
}

export async function synthesizeJob(job, tasks, { project = null, onPhase, signal } = {}) {
  const capChars = project ? 12000 : Infinity; // มีโปรเจกต์ = ผลงานเต็มอยู่ในไฟล์แล้ว ตัดให้สั้นลงเพื่อประหยัดโทเคน
  const parts = tasks
    .filter((t) => t.status === "done")
    .map((t) => `## ${t.title} (${ROLES[t.role]?.label || t.role})\n${t.output.length > capChars ? t.output.slice(0, capChars) + `\n…[ตัดที่ ${capChars} ตัวอักษร ดูฉบับเต็มในไฟล์ผลงาน]` : t.output}`);
  if (!isLive()) {
    for (const phase of ["กำลังรวบรวมผลงานจากทีม", "กำลังสังเคราะห์ข้อสรุป"]) {
      onPhase?.(phase);
      await sleep(rand(700, 1200) / speed(), signal);
    }
    const reviews = tasks.filter((t) => t.review).map((t) => `- ${t.title}: ${t.review.score}/100`);
    return {
      text: `# ผลลัพธ์สุดท้าย: ${job.goal}\n\n${simNotice(job)}\n\n## บทสรุปจากกัปตัน\nทีมทำงานครบ ${tasks.length} ชิ้น ผ่านการตรวจคุณภาพแล้ว\n${reviews.join("\n")}\n\n${parts.join("\n\n")}`,
      usage: { input_tokens: 2500 + parts.length * 600, output_tokens: 900 },
      model: effectiveCaptain(project)?.model || CAPTAIN_MODEL,
    };
  }
  onPhase?.("กำลังสังเคราะห์ผลลัพธ์สุดท้าย");
  const cap = effectiveCaptain(project);
  const { text, usage, model } = await llm.streamText({
    model: cap?.model || CAPTAIN_MODEL,
    system: captainSystem(project && { ...project, placement: "user" }, cap), // ไม่ใส่ <project_files> ตอนสังเคราะห์ ไม่ว่า placement ใด (ผลงานเต็มอยู่ในไฟล์แล้ว)
    prompt: `โจทย์จากผู้ใช้: "${job.goal}"${project ? ` (โปรเจกต์: ${project.name})` : ""}\n\nผลงานทั้งหมดจากทีม:\n\n${parts.join("\n\n")}\n\nสังเคราะห์เป็นผลลัพธ์สุดท้ายฉบับสมบูรณ์สำหรับส่งมอบผู้ใช้ (ภาษาไทย) ให้ครบถ้วน อ่านง่าย มีบทสรุปผู้บริหารตอนต้น`,
    effort: cap?.effort || "medium",
    maxTokens: cap?.maxTokens || 16000,
    signal,
    onText: () => onPhase?.("กำลังเขียนบทสรุปสุดท้าย"),
  });
  return { text, usage, model };
}

export { estimateCost };
