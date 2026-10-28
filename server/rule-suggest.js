// rule-suggest.js — คำติ → เสนอกฎ "ต้องขออนุญาต" (docs/21-triggers.md §5)
//   ผู้ใช้พิมพ์ "ต่อไปให้ถามก่อน", "อย่า…เอง", "ห้าม…เอง" ในช่องสั่งงานหรือคำตอบถึง AI → แดชบอร์ดเสนอปุ่มตั้งกฎ ask
//   ให้เครื่องมือที่ agent เพิ่งใช้จริง (task.toolsUsed) — เสนอเท่านั้น ไม่ตั้งเอง (ผู้ใช้กดปุ่ม → PUT /api/approval-rules เดิม)
//   เฉพาะเครื่องมือฝั่งเราที่ผ่าน gateTool ได้ (generate_image, remember, MCP) — server tools อย่าง web_search ตั้งกฎไม่ได้จึงไม่เสนอ
import { state } from "./state.js";
import { ruleFor } from "./approvals.js";
import { toolMetaFor } from "./integrations.js";
import { IMAGE_TOOL_NAME } from "./adapters/image.js";

const PATTERNS = [
  /ต่อไป.{0,40}(ถาม|ขออนุญาต|ขออนุมัติ|ปรึกษา|บอก).{0,12}ก่อน/,
  /(ถาม|ขออนุญาต|ขออนุมัติ)(ฉัน|ผม|เรา|หนู|พี่)?ก่อน(ทุกครั้ง)?/,
  /(อย่า|ห้าม)(ไป)?.{1,40}เอง/,
  /ไม่ต้อง.{1,30}เอง/,
  /\b(without asking|ask (?:me )?(?:first|before)|don'?t .{1,40} (?:on your own|by yourself))\b/i,
];
const CLIENT_TOOLS = { [IMAGE_TOOL_NAME]: "สร้างภาพ (generate_image)", remember: "จดความจำข้ามงาน (remember)" };

/** ข้อความนี้เป็น "คำติ" ที่ควรเสนอกฎไหม → { matched, phrase } */
export function detectComplaint(text) {
  const s = String(text || "").slice(0, 2000);
  for (const re of PATTERNS) { const m = re.exec(s); if (m) return { matched: true, phrase: m[0].slice(0, 80) }; }
  return { matched: false, phrase: "" };
}

/**
 * เครื่องมือที่ตั้งกฎได้ซึ่งทีมเพิ่งใช้ → [{ key, label, current, usedIn: { jobId, goal, taskTitle, agentName } }]
 * @param {{ jobId?: string|null, recentJobs?: number }} opts  ไม่ระบุ jobId = ดูโจทย์ล่าสุดที่มีงานย่อย recentJobs โจทย์
 */
export function ruleCandidates({ jobId = null, recentJobs = 3 } = {}) {
  const jobs = jobId ? [state.jobs.get(String(jobId))].filter(Boolean)
    : [...state.jobs.values()].filter((j) => j.taskIds?.length).sort((a, b) => (b.finishedAt || b.createdAt) - (a.finishedAt || a.createdAt)).slice(0, recentJobs);
  const out = new Map();
  for (const j of jobs) {
    for (const tid of j.taskIds || []) {
      const t = state.tasks.get(tid);
      for (const name of t?.toolsUsed || []) {
        const meta = CLIENT_TOOLS[name] ? null : toolMetaFor(name);
        const keys = CLIENT_TOOLS[name] ? [{ key: name, label: CLIENT_TOOLS[name] }]
          : meta?.integration ? [{ key: name, label: meta.label }, { key: `mcp:${meta.integration}`, label: `${meta.label.split(":")[0]} — ทุกเครื่องมือ` }]
          : [];
        for (const k of keys) {
          if (out.has(k.key)) continue;
          out.set(k.key, { ...k, current: ruleFor(k.key) || "default", usedIn: { jobId: j.id, goal: String(j.goal).slice(0, 80), taskTitle: t.title, agentName: state.agents.get(t.assignedTo || t.preferredAgentId)?.name || "" } });
        }
      }
    }
  }
  return [...out.values()].slice(0, 8);
}

/** POST /api/rules/suggest { text, jobId? } → { matched, phrase, candidates } (ไม่ตั้งกฎใด ๆ) */
export function suggestRules({ text, jobId = null } = {}) {
  const d = detectComplaint(text);
  return d.matched ? { ...d, candidates: ruleCandidates({ jobId }) } : { ...d, candidates: [] };
}
