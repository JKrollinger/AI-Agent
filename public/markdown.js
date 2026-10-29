// markdown.js — render markdown เบื้องต้นของผลงาน (ใช้ใน app.js; ไม่มี DOM จึงเทสต์ใน Node ได้: tools/tests/test-security.mjs)
//   ไฟล์ของโจทย์อ้างด้วย files/… → /api/jobs/:id/files/…
//   รูปแสดงอัตโนมัติเฉพาะไฟล์ของโจทย์ — รูปจาก URL ภายนอกไม่โหลดเอง (โมเดลที่อ่านเว็บที่ฝังคำสั่งจะใช้ URL รูปส่งข้อมูลออกได้ทันทีที่แอดมินเปิดผลงาน) จึงแสดงเป็นลิงก์ให้กดเอง
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const FILE_REF = /^files\/(?!(?:.*\/)?\.\.(?:\/|$))[\w./-]+$/; // files/… ของโจทย์ ห้ามมี .. (ไม่ให้เดินออกไป /api/อื่น)
/** ไฟล์ของโจทย์ files/… → URL ใน API (ไม่ใช่ไฟล์ของโจทย์ → null) */
export const jobFileUrl = (u, jobId) => {
  const s = String(u || "").trim();
  return FILE_REF.test(s) && jobId ? `/api/jobs/${encodeURIComponent(jobId)}/files/${s}` : null;
};
/** ลิงก์ที่ทำให้คลิกได้: http(s) ภายนอก หรือไฟล์ของโจทย์ — javascript:, data: ฯลฯ → null */
export const safeUrl = (u, jobId) => {
  const s = String(u || "").trim();
  if (/^https?:\/\//i.test(s)) return s;
  return jobFileUrl(s, jobId);
};
const hostOf = (u) => { try { return new URL(u.replace(/&amp;/g, "&")).host; } catch { return "ภายนอก"; } };

export function mdInline(s, jobId) { // s ถูก escape แล้ว
  return s
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => {
      const own = jobFileUrl(src, jobId);
      if (own) return `<img src="${esc(own)}" alt="${alt}" loading="lazy">`;
      const ext = safeUrl(src, jobId);
      return ext ? `<a href="${esc(ext)}" target="_blank" rel="noopener noreferrer" class="ext-img" title="รูปจากเว็บภายนอก — ไม่โหลดอัตโนมัติ กดเพื่อเปิด">🖼 ${alt || esc(hostOf(ext))}</a>` : m;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, href) => { const u = safeUrl(href, jobId); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${text}</a>` : m; })
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<i>$2</i>");
}

export function mdToHtml(text, jobId) {
  const lines = esc(text || "").split("\n");
  const out = [];
  let i = 0, para = [], list = null;
  const flushPara = () => { if (para.length) { out.push(`<p>${para.join("<br>")}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((x) => `<li>${x}</li>`).join("")}</${list.tag}>`); list = null; } };
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) { flushPara(); flushList(); const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; out.push(`<pre><code>${buf.join("\n")}</code></pre>`); continue; }
    if (/^\|/.test(line)) { flushPara(); flushList(); const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]); const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => mdInline(c.trim(), jobId)); const body = rows.filter((r) => !/^\|\s*:?-{2,}/.test(r)); out.push(`<table>${body.map((r, k) => `<tr>${cells(r).map((c) => (k === 0 ? `<th>${c}</th>` : `<td>${c}</td>`)).join("")}</tr>`).join("")}</table>`); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flushPara(); flushList(); const lv = Math.min(5, h[1].length + 2); out.push(`<h${lv}>${mdInline(h[2], jobId)}</h${lv}>`); i++; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { flushPara(); flushList(); out.push("<hr>"); i++; continue; }
    const li = /^\s*([-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) { flushPara(); const tag = /\d/.test(li[1]) ? "ol" : "ul"; if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; } list.items.push(mdInline(li[2], jobId)); i++; continue; }
    if (/^&gt;\s?/.test(line)) { flushPara(); flushList(); out.push(`<blockquote>${mdInline(line.replace(/^&gt;\s?/, ""), jobId)}</blockquote>`); i++; continue; } // บรรทัดถูก escape แล้ว: > กลายเป็น &gt;
    if (!line.trim()) { flushPara(); flushList(); i++; continue; }
    flushList(); para.push(mdInline(line, jobId)); i++;
  }
  flushPara(); flushList();
  return out.join("");
}
