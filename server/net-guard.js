// net-guard.js — กัน SSRF ของคำขอขาออกที่ปลายทางมาจากการตั้งค่า/ผู้เรียก (HTTP MCP, webhook ที่ส่งมากับโจทย์)
//   แนวทางเดียวกับ Rakazo (Apache-2.0: web-ssrf.ts / remote-mcp.ts) — เขียนใหม่สำหรับ Grock
//   1) URL: http(s) เท่านั้น · ห้ามชื่อผู้ใช้/รหัสผ่านใน URL · ห้ามชื่อโฮสต์ภายใน (localhost, *.localhost, *.local, *.internal, metadata)
//   2) DNS: resolve ทุกที่อยู่ — มีอันใดเป็น loopback / LAN / link-local / CGNAT / metadata / multicast → ปฏิเสธ (ตรวจทุกครั้งที่ส่ง ไม่ใช่แค่ตอนบันทึก)
//   3) ข้อยกเว้นต้องตั้งชื่อชัด: allowPrivate = ["127.0.0.1:8644", "mcp.lan"] (โฮสต์ = ทุกพอร์ต, โฮสต์:พอร์ต = พอร์ตนั้น)
//   ผู้เรียกส่งต่อด้วย redirect: "manual" เสมอ (รีไดเรกต์ = ล้มเหลว) และอ่าน body ไม่เกินเพดาน (readCapped)
//   ข้อจำกัด: ตรวจก่อนส่ง แล้ว fetch resolve ซ้ำเอง — DNS ที่เปลี่ยนคำตอบระหว่างสองครั้ง (rebinding) ยังเป็นความเสี่ยงที่เหลือ
import dns from "node:dns/promises";
import net from "node:net";

export class NetGuardError extends Error {
  constructor(message) { super(message); this.name = "NetGuardError"; this.code = "NET_GUARD"; }
}

const BLOCKED_NAMES = new Set(["localhost", "metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal"]);
const BLOCKED_SUFFIX = [".localhost", ".local", ".internal", ".home.arpa", ".lan"];

/** ชื่อโฮสต์ที่ชี้เข้าเครื่อง/เครือข่ายภายในตามธรรมเนียม (ไม่ต้อง resolve) */
export function isBlockedHostname(host) {
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  return !h || BLOCKED_NAMES.has(h) || BLOCKED_SUFFIX.some((s) => h.endsWith(s));
}

function v4Private(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true; // รูปแบบแปลก = ไม่ไว้ใจ
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

/** ที่อยู่ IP (v4/v6) ที่ไม่ใช่อินเทอร์เน็ตสาธารณะ: loopback, LAN, link-local, CGNAT, multicast, ว่าง, IPv4-mapped/NAT64 ของสิ่งเหล่านี้ */
export function isPrivateAddress(ip) {
  const s = String(ip || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const kind = net.isIP(s);
  if (kind === 4) return v4Private(s);
  if (kind !== 6) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s) || /^64:ff9b::(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (mapped) return v4Private(mapped[1]);
  if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(s) || /^64:ff9b::[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(s)) { // IPv4 ในรูปฐานสิบหก
    const [hi, lo] = s.split(":").slice(-2).map((x) => parseInt(x, 16));
    return v4Private(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (s === "::" || s === "::1") return true;
  const first = parseInt(s.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00; // fc00::/7, fe80::/10, ff00::/8
}

/** รายการยกเว้นจาก env/การตั้งค่า: "a, b:8080" → ["a", "b:8080"] */
export const parseAllowList = (spec) => String(spec || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

const defaultPort = (u) => u.port || (u.protocol === "https:" ? "443" : "80");
function allowed(u, list) {
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return list.some((e) => {
    const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(e);
    return m && m[1] === host && (!m[2] || m[2] === defaultPort(u));
  });
}

/**
 * ตรวจปลายทางก่อนส่ง → URL object · ไม่ผ่าน → โยน NetGuardError (ข้อความไทย)
 * @param {string} raw
 * @param {{ allowPrivate?: string[], lookup?: Function, label?: string, denyLocalPort?: string|number }} [opts]
 *   denyLocalPort = พอร์ตของศูนย์ควบคุมเอง: ปลายทางที่เป็นเครื่องนี้ + พอร์ตนี้ถูกปฏิเสธแม้อยู่ในข้อยกเว้น (กันส่งคำขอกลับเข้า API ของตัวเอง)
 */
export async function checkUrl(raw, { allowPrivate = [], lookup = dns.lookup, label = "ปลายทาง", denyLocalPort = null } = {}) {
  let u;
  try { u = new URL(String(raw || "")); } catch { throw new NetGuardError(`${label}: URL ไม่ถูกต้อง`); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new NetGuardError(`${label}: รับเฉพาะ http:// หรือ https://`);
  if (u.username || u.password) throw new NetGuardError(`${label}: ห้ามใส่ชื่อผู้ใช้/รหัสผ่านใน URL`);
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const exempt = allowed(u, allowPrivate);
  const literal = net.isIP(host) ? [{ address: host }] : null;
  if (!exempt && !literal && isBlockedHostname(host)) throw new NetGuardError(`${label}: ไม่อนุญาตโฮสต์ภายใน "${host}"`);
  let addrs = literal;
  if (!addrs) {
    try { addrs = await lookup(host, { all: true, verbatim: true }); } catch (err) { throw new NetGuardError(`${label}: หาที่อยู่ของ "${host}" ไม่ได้ (${err?.code || err?.message || err})`); }
    if (!Array.isArray(addrs) || !addrs.length) throw new NetGuardError(`${label}: "${host}" ไม่มีที่อยู่ IP`);
  }
  const local = addrs.filter((a) => isPrivateAddress(a.address));
  if (denyLocalPort != null && String(defaultPort(u)) === String(denyLocalPort) && addrs.some((a) => isLoopbackOrAny(a.address))) {
    throw new NetGuardError(`${label}: ห้ามส่งคำขอกลับเข้าศูนย์ควบคุมเอง (${host}:${defaultPort(u)})`);
  }
  if (local.length && !exempt) throw new NetGuardError(`${label}: "${host}" ชี้ไปที่อยู่ภายใน (${local.map((a) => a.address).join(", ")}) — ถ้าตั้งใจ ให้ใส่ในรายการยกเว้น`);
  return u;
}

const isLoopbackOrAny = (ip) => { const s = String(ip).toLowerCase(); return s === "::" || s === "::1" || s === "0.0.0.0" || /^127\./.test(s) || /^::ffff:127\./.test(s); };

/** อ่าน body ของ Response ไม่เกิน maxBytes → string (เกิน → ยกเลิกการอ่านแล้วโยน) */
export async function readCapped(res, maxBytes, label = "ปลายทาง") {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let total = 0, out = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { reader.cancel().catch(() => {}); throw new NetGuardError(`${label}: คำตอบใหญ่เกิน ${Math.round(maxBytes / 1_048_576)} MB`); }
    out += dec.decode(value, { stream: true });
  }
  return out + dec.decode();
}
