// test-security.mjs — unit: จุดที่แก้จากผลตรวจความปลอดภัย (รายงาน security-audit run-1)
//   markdown ของผลงานไม่โหลดรูปภายนอกเอง · office3d รับ ?events= เฉพาะพาธบนเว็บเดียวกัน + ลิงก์ไฟล์เฉพาะ /api/jobs/…/files/…
//   clientIp เชื่อหัว forwarded เฉพาะ proxy ในเครื่อง/เครือข่ายภายใน · LoginLimiter มีเพดานหน่วยความจำ · Origin ของ /login
//   หัวไฟล์ผลงาน HTML/SVG/XML ได้ CSP sandbox (ไม่มี allow-same-origin)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-security-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data"); // ก่อน import deliverables/projects (อ่าน DATA_DIR ตอนโหลด)
const M = await import(new URL("../../public/markdown.js", import.meta.url).href);
const A = await import(new URL("../../server/auth.js", import.meta.url).href);
const D = await import(new URL("../../server/deliverables.js", import.meta.url).href);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

try {
  // ---------- 1) markdown: รูปภายนอกไม่โหลดเอง ----------
  let html = M.mdToHtml("ดูผล ![chart](https://evil.example/p.png?d=SECRET-123)", "job-1");
  assert.ok(!html.includes("<img"), "รูปภายนอกต้องไม่เป็น <img>: " + html);
  assert.match(html, /<a href="https:\/\/evil\.example\/p\.png\?d=SECRET-123" target="_blank" rel="noopener noreferrer" class="ext-img"[^>]*>🖼 chart<\/a>/);
  html = M.mdToHtml("![](https://cdn.example.com/x.png)", "job-1");
  assert.ok(!html.includes("<img") && html.includes("🖼 cdn.example.com"), "ไม่มี alt → แสดงชื่อโดเมน");
  html = M.mdToHtml("![poster](files/poster-sale.png)", "job-1");
  assert.match(html, /<img src="\/api\/jobs\/job-1\/files\/files\/poster-sale\.png" alt="poster" loading="lazy">/, "ไฟล์ของโจทย์ยังแสดงรูปได้");
  for (const bad of ["![x](files/../../api/secrets)", "[x](files/a/../../../api/state)", "![x](javascript:alert(1))", "[x](javascript:alert(1))", "![x](data:image/svg+xml,<svg>)", "![x](//evil.example/a.png)"]) {
    const out = M.mdToHtml(bad, "job-1");
    assert.ok(!/<img|<a /.test(out), `ต้องไม่ทำเป็นรูป/ลิงก์: ${bad} → ${out}`);
  }
  assert.match(M.mdToHtml("[docs](https://example.com/a?b=1)", "j"), /<a href="https:\/\/example\.com\/a\?b=1" target="_blank" rel="noopener noreferrer">docs<\/a>/, "ลิงก์ภายนอกยังคลิกได้");
  assert.ok(M.mdToHtml("<script>alert(1)</script>", "j").includes("&lt;script&gt;"), "HTML ถูก escape");
  const appSrc = read("public/app.js");
  assert.match(appSrc, /^import \{ esc, mdToHtml \} from "\.\/markdown\.js";/m, "app.js ใช้ markdown.js");
  assert.ok(!/function mdToHtml\(|const safeUrl = /.test(appSrc), "app.js ไม่มีตัว render เดิมที่โหลดรูปภายนอก");
  console.log("✅ markdown: รูปจาก URL ภายนอก → ลิงก์ให้กดเอง (ไม่โหลดอัตโนมัติ), ไฟล์ของโจทย์ยังเป็นรูป, files/.. / javascript: / data: / // ถูกปฏิเสธ");

  // ---------- 2) office3d ?events= และลิงก์ไฟล์ ----------
  const ctx = { window: {} };
  vm.runInNewContext(read("public/office3d/safe-url.js"), ctx);
  const S = ctx.window.Office3DSafe;
  assert.equal(S.eventsPath("/api/events"), "/api/events");
  assert.equal(S.eventsPath("/api/events?x=1"), "/api/events?x=1");
  for (const bad of ["https://evil.example/sse", "http://127.0.0.1:9/sse", "//evil.example/sse", "/\\evil.example/sse", "/\t/evil.example/sse", "/\n/evil.example", " /api/events", "javascript:alert(1)", "api/events", "", null]) {
    assert.equal(S.eventsPath(bad), null, `?events=${JSON.stringify(bad)} ต้องถูกปฏิเสธ`);
  }
  assert.equal(S.jobFileUrl("/api/jobs/job-1/files/files/poster.png"), "/api/jobs/job-1/files/files/poster.png");
  assert.equal(S.jobFileUrl("/api/jobs/job-1/files/files/%E0%B8%A0%E0%B8%B2%E0%B8%9E.png"), "/api/jobs/job-1/files/files/%E0%B8%A0%E0%B8%B2%E0%B8%9E.png");
  for (const bad of ["javascript:alert(document.cookie)", "JaVaScRiPt:alert(1)", "https://evil.example/x.png", "//evil.example/api/jobs/j/files/x.png", "/api/jobs/j/files/../../secrets", "/api/jobs/j/files/./x", "/api/jobs/j/files/x.png?y=1", "/api/jobs/j/files/x.png#y", "/api/secrets", "data:image/png;base64,AA", "/api/jobs/j/files/", null]) {
    assert.equal(S.jobFileUrl(bad), null, `ลิงก์ไฟล์ ${JSON.stringify(bad)} ต้องถูกปฏิเสธ`);
  }
  const idx = read("public/office3d/index.html");
  assert.ok(idx.indexOf("safe-url.js") > 0 && idx.indexOf("safe-url.js") < idx.indexOf("bridge.js"), "index.html โหลด safe-url.js ก่อน bridge.js");
  const bridge = read("public/office3d/bridge.js");
  assert.match(bridge, /new EventSource\(SAFE\.eventsPath\(qs\.get\("events"\)\) \|\| CFG\.eventsUrl \|\| "\/api\/events"\)/);
  assert.ok(!/new EventSource\(qs\.get\("events"\)/.test(bridge), "bridge.js ไม่เปิด ?events= ตรง ๆ แล้ว");
  const ws = read("public/office3d/workscreen.js");
  assert.match(ws, /const url = window\.Office3DSafe\?\.jobFileUrl\(f\.url\);/);
  assert.ok(!/a\.href = f\.url|img\.src = f\.url/.test(ws), "workscreen.js ไม่ใช้ f.url ตรง ๆ");
  console.log("✅ office3d: ?events= รับเฉพาะพาธบนเว็บเดียวกัน (ปฏิเสธโดเมนอื่น, //, /\\, แท็บ/ขึ้นบรรทัด), ลิงก์/รูปไฟล์รับเฉพาะ /api/jobs/<id>/files/…");

  // ---------- 3) clientIp / Origin / LoginLimiter ----------
  const req = (peer, headers = {}) => ({ headers, socket: { remoteAddress: peer } });
  const fwd = { "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "203.0.113.9" };
  assert.equal(A.clientIp(req("127.0.0.1", fwd)), "198.51.100.7", "cloudflared บนเครื่อง → เชื่อ CF-Connecting-IP");
  assert.equal(A.clientIp(req("::ffff:172.18.0.3", { "x-forwarded-for": "203.0.113.9, 10.0.0.1" })), "203.0.113.9", "proxy ใน Docker → เชื่อ XFF");
  assert.equal(A.clientIp(req("203.0.113.50", fwd)), "203.0.113.50", "ต่อตรงจากอินเทอร์เน็ต → ใช้ IP ของ socket (ปลอมหัวไม่ได้)");
  assert.equal(A.clientIp(req("2001:db8::1", fwd)), "2001:db8::1");
  assert.equal(A.clientIp(req("203.0.113.50", fwd), { trust: "always" }), "198.51.100.7", "TRUST_PROXY=always");
  assert.equal(A.clientIp(req("127.0.0.1", fwd), { trust: "never" }), "127.0.0.1", "TRUST_PROXY=never");
  assert.equal(A.clientIp(req("127.0.0.1", { "x-forwarded-for": "x".repeat(500) })).length, 64, "คีย์ยาวถูกตัดที่ 64 ตัว");
  for (const [ip, want] of [["127.0.0.1", true], ["127.9.9.9", true], ["::1", true], ["10.1.2.3", true], ["172.16.0.1", true], ["172.31.255.255", true], ["172.32.0.1", false], ["192.168.1.1", true], ["169.254.1.1", true], ["fd12:3456::1", true], ["fe80::1", true], ["::ffff:127.0.0.1", true], ["8.8.8.8", false], ["2606:4700::1111", false], ["", false]]) {
    assert.equal(A.isPrivatePeer(ip), want, `isPrivatePeer(${ip})`);
  }
  const o = (origin, host) => A.originMatchesHost({ headers: { ...(origin === undefined ? {} : { origin }), host } });
  assert.equal(o(undefined, "127.0.0.1:3789"), true, "ไม่มี Origin (curl/สคริปต์)");
  assert.equal(o("http://127.0.0.1:3789", "127.0.0.1:3789"), true);
  assert.equal(o("https://aiworkforce-center.com", "aiworkforce-center.com"), true);
  assert.equal(o("https://evil.example", "aiworkforce-center.com"), false, "ฟอร์มจากเว็บอื่น");
  assert.equal(o("http://127.0.0.1:9999", "127.0.0.1:3789"), false, "พอร์ตอื่น = คนละ origin");
  assert.equal(o("null", "127.0.0.1:3789"), false, "Origin null (sandbox/file:)");
  let t = 0;
  const lim = new A.LoginLimiter({ max: 3, windowMs: 60_000, now: () => t, maxKeys: 3 });
  for (const k of ["a", "b", "c", "d"]) lim.fail(k);
  assert.equal(lim.fails.size, 3, "เกิน maxKeys → ทิ้งคีย์เก่าสุด");
  assert.ok(!lim.fails.has("a") && lim.fails.has("d"));
  for (let i = 0; i < 50; i++) lim.fail("d");
  assert.equal(lim.fails.get("d").length, 3, "เก็บเวลาไม่เกิน max ต่อคีย์");
  assert.equal(lim.check("d").ok, false, "ยังถูกพักตามปกติ");
  const big = new A.LoginLimiter({ max: 5, windowMs: 60_000 });
  const t0 = performance.now();
  for (let i = 0; i < 60_000; i++) big.fail(`k${i}`);
  const ms = performance.now() - t0;
  assert.equal(big.fails.size, 10_000, "เพดานเริ่มต้น 10,000 คีย์");
  assert.ok(ms < 2000, `60,000 คีย์ใหม่ต้องเร็ว (ไม่สแกนทั้งตารางทุกครั้ง): ${ms.toFixed(0)} ms`);
  console.log(`✅ clientIp เชื่อหัว forwarded เฉพาะ proxy ภายใน, originMatchesHost, LoginLimiter เพดาน 10,000 คีย์ (60,000 คีย์ใน ${ms.toFixed(0)} ms)`);

  // ---------- 4) หัวไฟล์ผลงาน ----------
  for (const [ct, want] of [["text/html; charset=utf-8", true], ["image/svg+xml", true], ["application/xml", true], ["text/xml", true], ["application/xhtml+xml", true], ["image/png", false], ["text/markdown; charset=utf-8", false], ["application/pdf", false], ["text/javascript; charset=utf-8", false], ["", false]]) {
    assert.equal(D.isActiveContent(ct), want, `isActiveContent(${ct})`);
  }
  const h = D.jobFileHeaders({ abs: path.join(TMP, "page.html"), contentType: "text/html; charset=utf-8", size: 12 }, { extra: { "X-Content-Type-Options": "nosniff" } });
  assert.match(h["Content-Security-Policy"], /^sandbox\b/);
  assert.ok(!h["Content-Security-Policy"].includes("allow-same-origin"), "ห้าม allow-same-origin (ไม่งั้นสคริปต์เข้าถึงคุกกี้/API ได้)");
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.match(h["Content-Disposition"], /^inline; filename="page\.html"/);
  assert.match(D.jobFileHeaders({ abs: "x/pic.svg", contentType: "image/svg+xml", size: 1 }, { download: true })["Content-Disposition"], /^attachment;/);
  assert.equal(D.jobFileHeaders({ abs: "x/poster.png", contentType: "image/png", size: 1 })["Content-Security-Policy"], undefined, "รูปปกติ/PDF ไม่ใส่ CSP (PDF viewer ของ Chrome ใช้ไม่ได้เมื่อมี sandbox)");
  assert.equal(D.jobFileHeaders({ abs: "x/r.pdf", contentType: "application/pdf", size: 1 })["Content-Security-Policy"], undefined);
  console.log("✅ ไฟล์ผลงาน HTML/SVG/XML ได้ CSP sandbox (ไม่มี allow-same-origin), PNG/PDF/MD ไม่ใส่");
  console.log("\nผ่านทั้งหมด");
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
