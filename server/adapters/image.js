// adapters/image.js — เครื่องมือ "สร้างภาพ" ของทีม AI: prompt → ไฟล์ PNG
//
// ผู้ให้บริการ (ตั้งใน .env เท่านั้น — ห้ามใส่คีย์ใน project.json/โค้ด/แชต):
//   IMAGE_PROVIDER=none|openai|google|stability|codex   none (ค่าเริ่มต้น) = ไม่เรียกบริการจริง สร้าง PNG placeholder (พื้นสี + ข้อความ prompt) ขนาดจริง
//   (ไม่ต้องมีคีย์) codex → `codex exec` ที่ล็อกอินด้วย ChatGPT ใช้เครื่องมือสร้างภาพของแพ็กเกจ (โควตาภาพของ ChatGPT ไม่คิดเงินเพิ่ม) แล้วเก็บไฟล์จาก $CODEX_HOME/generated_images — docs/25-brain.md §8
//   OPENAI_API_KEY        openai   → POST https://api.openai.com/v1/images/generations  (model gpt-image-2 ค่าเริ่มต้น; gpt-image-2.5-*, gpt-image-1.5, gpt-image-1[-mini] ใช้ได้)
//   GOOGLE_API_KEY        google   → POST https://generativelanguage.googleapis.com/v1beta/interactions (Interactions API; model gemini-3.1-flash-image ค่าเริ่มต้น, gemini-3-pro-image)
//   STABILITY_API_KEY     stability→ POST https://api.stability.ai/v2beta/stable-image/generate/{core|ultra|sd3} (multipart; IMAGE_MODEL=core|ultra|sd3.5-large|sd3.5-large-turbo|sd3.5-medium|sd3.5-flash)
//   IMAGE_MODEL           โมเดลของผู้ให้บริการ (ไม่ตั้ง = ค่าเริ่มต้นข้างบน)
//   IMAGE_QUALITY         openai: low|medium|high|auto (ค่าเริ่มต้น medium) · google: ขนาด 1K|2K|4K (ค่าเริ่มต้น 1K)
//   IMAGE_MAX_PER_TASK=4  จำนวนภาพสูงสุดต่องาน 1 ชิ้น
//   IMAGE_TOOL_ROLES=marketer,engineer  ตำแหน่งที่มีเครื่องมือนี้ (ปิด/เปิดต่อโปรเจกต์ได้ใน project.json: tools.image / roles.<role>.tools)
//   IMAGE_TIMEOUT_MS=120000, IMAGE_ATTEMPTS=3, IMAGE_RETRY_MS=1500   เวลารอต่อครั้ง / ลองใหม่เมื่อเครือข่ายล่ม, 408/429/5xx (4xx อื่นไม่ลองใหม่)
//   IMAGE_USD_PER_IMAGE   ราคาต่อภาพแบบตายตัว (ไม่ตั้ง = ใช้ตารางราคาของผู้ให้บริการด้านล่าง / คิดจาก usage ที่ API ตอบ)
//   IMAGE_API_BASE        แทน base URL ของผู้ให้บริการที่เลือก (ใช้กับ fake server ในเทสต์)
//
// อ้างอิงเอกสารทางการ (ตรวจ 2026-10-21): OpenAI Image API (data[].b64_json, usage โทเคนภาพ $30/1M สำหรับ gpt-image-2/2.5),
// Gemini Interactions API (response_format {type:"image", mime_type, aspect_ratio, image_size} → steps[].content[] {type:"image", data}),
// Stability v2beta (multipart prompt/aspect_ratio/output_format, accept: application/json → {image, finish_reason, seed}; 1 เครดิต = $0.01)
// ไม่เพิ่ม dependency: ใช้ fetch/FormData/zlib ของ Node เอง
import crypto from "node:crypto";
import zlib from "node:zlib";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { findCodexCli, spawnArgs } from "../clis.js";

export const IMAGE_TOOL_NAME = "generate_image";
export const IMAGE_PROVIDERS = ["none", "openai", "google", "stability", "codex"];
export const DEFAULT_IMAGE_ROLES = ["marketer", "engineer"];
const DEFAULT_MODEL = { openai: "gpt-image-2", google: "gemini-3.1-flash-image", stability: "core", codex: "chatgpt-image" };
const NO_KEY = new Set(["none", "codex"]); // ผู้ให้บริการที่ไม่ใช้คีย์ API
const DEFAULT_BASE = { openai: "https://api.openai.com", google: "https://generativelanguage.googleapis.com", stability: "https://api.stability.ai" };
const KEY_ENV = { openai: "OPENAI_API_KEY", google: "GOOGLE_API_KEY", stability: "STABILITY_API_KEY" };

// ---------------------------------------------------------------------------
// ราคาต่อภาพ (USD) — ใช้เมื่อ API ไม่ตอบ usage; ตรวจกับหน้า pricing ทางการเมื่อ 2026-10-21 (ราคาเปลี่ยนได้ → IMAGE_USD_PER_IMAGE บังคับค่าได้)
// ---------------------------------------------------------------------------
const GPT_IMAGE_2_USD = { low: { square: 0.006, portrait: 0.005, landscape: 0.005 }, medium: { square: 0.053, portrait: 0.041, landscape: 0.041 }, high: { square: 0.211, portrait: 0.165, landscape: 0.165 } };
const GPT_IMAGE_1_TOKENS = { low: { square: 272, portrait: 408, landscape: 400 }, medium: { square: 1056, portrait: 1584, landscape: 1568 }, high: { square: 4160, portrait: 6240, landscape: 6208 } };
export const IMAGE_PRICING = {
  openai: {
    // tokenOut = USD ต่อ 1M โทเคนภาพออก (คิดจาก usage.output_tokens เมื่อมี), textIn/imageIn = USD ต่อ 1M โทเคนเข้า
    "gpt-image-2.5-sunburst": { perImage: GPT_IMAGE_2_USD, tokenOut: 30, textIn: 5, imageIn: 8 },
    "gpt-image-2.5-flare": { perImage: GPT_IMAGE_2_USD, tokenOut: 30, textIn: 5, imageIn: 8 },
    "gpt-image-2": { perImage: GPT_IMAGE_2_USD, tokenOut: 30, textIn: 5, imageIn: 8 },
    "gpt-image-1.5": { tokensPerImage: GPT_IMAGE_1_TOKENS, tokenOut: 32, textIn: 5, imageIn: 8 },
    "gpt-image-1": { tokensPerImage: GPT_IMAGE_1_TOKENS, tokenOut: 40, textIn: 5, imageIn: 10 },
    "gpt-image-1-mini": { tokensPerImage: GPT_IMAGE_1_TOKENS, tokenOut: 8, textIn: 2, imageIn: 2.5 },
  },
  google: {
    // perImage ตามขนาด (1K/2K/4K), tokenOut = USD ต่อ 1M โทเคนภาพออก (output_tokens_by_modality modality=image)
    "gemini-3.1-flash-image": { perImage: { "1K": 0.067, "2K": 0.067, "4K": 0.067 }, tokenOut: 60 },
    "gemini-3-pro-image": { perImage: { "1K": 0.134, "2K": 0.134, "4K": 0.24 }, tokenOut: 120 },
  },
  stability: { core: 0.03, ultra: 0.08, "sd3.5-large": 0.065, "sd3.5-large-turbo": 0.04, "sd3.5-medium": 0.035, "sd3.5-flash": 0.025 },
};

// ---------------------------------------------------------------------------
// การตั้งค่า
// ---------------------------------------------------------------------------
const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min ? Math.min(max, n) : def; };
/** อ่านค่าจาก env → { enabled, provider, model, apiKey, baseUrl, quality, maxPerTask, roles, timeoutMs, attempts, retryMs, usdPerImage, warnings, errors } */
export function imageConfig(env = process.env) {
  const warnings = [], errors = [];
  let provider = String(env.IMAGE_PROVIDER || "none").trim().toLowerCase();
  if (!IMAGE_PROVIDERS.includes(provider)) { errors.push(`IMAGE_PROVIDER "${provider}" ไม่รู้จัก (ใช้ ${IMAGE_PROVIDERS.join("|")}) — ใช้ none`); provider = "none"; }
  const apiKey = NO_KEY.has(provider) ? "" : String(env[KEY_ENV[provider]] || "").trim();
  if (!NO_KEY.has(provider) && apiKey.length < 8) { errors.push(`IMAGE_PROVIDER=${provider} แต่ไม่มี ${KEY_ENV[provider]} ใน .env — จะใช้ภาพ placeholder แทน`); }
  const roles = String(env.IMAGE_TOOL_ROLES ?? DEFAULT_IMAGE_ROLES.join(",")).split(",").map((r) => r.trim().toLowerCase()).filter(Boolean);
  const usd = env.IMAGE_USD_PER_IMAGE === undefined || env.IMAGE_USD_PER_IMAGE === "" ? null : Number(env.IMAGE_USD_PER_IMAGE);
  if (usd !== null && !(Number.isFinite(usd) && usd >= 0)) warnings.push(`IMAGE_USD_PER_IMAGE "${env.IMAGE_USD_PER_IMAGE}" ไม่ใช่ตัวเลข — ใช้ตารางราคา`);
  const model = String(env.IMAGE_MODEL || "").trim() || DEFAULT_MODEL[provider] || "";
  const baseUrl = String(env.IMAGE_API_BASE || "").trim().replace(/\/+$/, "") || DEFAULT_BASE[provider] || "";
  return {
    enabled: env.TOOLS_ENABLED !== "0" && env.IMAGE_TOOL !== "0",
    provider, model, apiKey, baseUrl, live: provider === "codex" || (provider !== "none" && apiKey.length >= 8),
    quality: String(env.IMAGE_QUALITY || "").trim().toLowerCase() || (provider === "google" ? "1K" : "medium"),
    maxPerTask: Math.round(num(env.IMAGE_MAX_PER_TASK, 4, 1, 20)),
    roles, timeoutMs: num(env.IMAGE_TIMEOUT_MS, provider === "codex" ? 360_000 : 120_000, 1000, 900_000), attempts: Math.round(num(env.IMAGE_ATTEMPTS, provider === "codex" ? 1 : 3, 1, 10)), retryMs: num(env.IMAGE_RETRY_MS, 1500, 10, 60_000),
    usdPerImage: usd !== null && Number.isFinite(usd) && usd >= 0 ? usd : null,
    warnings, errors,
  };
}

// ---------------------------------------------------------------------------
// ขนาดภาพ: preset / WxH / a:b → { width, height, aspect, orientation }
// ---------------------------------------------------------------------------
export const SIZE_PRESETS = {
  square: { width: 1024, height: 1024 }, portrait: { width: 1024, height: 1536 }, landscape: { width: 1536, height: 1024 },
  story: { width: 1080, height: 1920 }, wide: { width: 1920, height: 1080 }, banner: { width: 1920, height: 823 },
  a4: { width: 1240, height: 1754 }, poster: { width: 1024, height: 1536 },
};
const ASPECTS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "9:21"];
const ratioOf = (a) => { const [w, h] = a.split(":").map(Number); return w / h; };
export function nearestAspect(ratio, list = ASPECTS) {
  let best = list[0], d = Infinity;
  for (const a of list) { const e = Math.abs(Math.log(ratioOf(a) / ratio)); if (e < d) { d = e; best = a; } }
  return best;
}
export function normalizeSize(input) {
  const s = String(input || "square").trim().toLowerCase().replace(/\s+/g, "");
  let width, height;
  if (SIZE_PRESETS[s]) ({ width, height } = SIZE_PRESETS[s]);
  else if (/^\d{2,5}x\d{2,5}$/.test(s)) [width, height] = s.split("x").map(Number);
  else if (/^\d{1,2}:\d{1,2}$/.test(s)) { const r = ratioOf(s); if (r >= 1) { width = 1536; height = Math.round(1536 / r); } else { height = 1536; width = Math.round(1536 * r); } }
  else ({ width, height } = SIZE_PRESETS.square);
  width = Math.max(64, Math.min(4096, width)); height = Math.max(64, Math.min(4096, height));
  const ratio = width / height;
  return { width, height, aspect: nearestAspect(ratio), orientation: Math.abs(ratio - 1) < 0.05 ? "square" : ratio < 1 ? "portrait" : "landscape" };
}

// ---------------------------------------------------------------------------
// PNG encoder เล็ก ๆ (RGB 8 บิต, ไม่ interlace) — ใช้ zlib ของ Node, ไม่มี dependency
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(buf) {
  if (typeof zlib.crc32 === "function") return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** rgb = Buffer ยาว width*height*3 → ไฟล์ PNG */
export function encodePng(width, height, rgb) {
  if (rgb.length !== width * height * 3) throw new Error(`encodePng: ขนาดบัฟเฟอร์ไม่ตรง (${rgb.length} ≠ ${width}×${height}×3)`);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // bit depth 8, RGB, deflate, filter 0, no interlace
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (stride + 1)] = 0; rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]);
}
/** อ่านหัว PNG → { width, height } หรือ null (ใช้ตรวจไฟล์ที่ผู้ให้บริการส่งกลับ และในเทสต์) */
export function pngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
/** ขนาดภาพ JPEG จาก marker SOF (ใช้กับภาพหลังขั้นตกแต่งของโปรเจกต์ที่ได้เป็น JPEG) → { width, height } | null */
export function jpegSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
    i += 2 + len;
  }
  return null;
}
const MAGIC = [[Buffer.from([0x89, 0x50, 0x4e, 0x47]), "image/png", "png"], [Buffer.from([0xff, 0xd8, 0xff]), "image/jpeg", "jpg"], [Buffer.from("RIFF", "ascii"), "image/webp", "webp"]];
/** ชนิดไฟล์จากไบต์แรก → { mime, ext } (ไม่รู้จัก = null) */
export function sniffImage(buf) {
  for (const [m, mime, ext] of MAGIC) if (buf.length >= m.length + 8 && buf.subarray(0, m.length).equals(m)) return mime === "image/webp" && buf.toString("ascii", 8, 12) !== "WEBP" ? null : { mime, ext };
  return null;
}

// ---------------------------------------------------------------------------
// placeholder: พื้นสีไล่เฉด (สีจาก hash ของ prompt) + ข้อความ prompt ด้วยฟอนต์บิตแมป 5×7
// ฟอนต์มีเฉพาะ ASCII: ข้อความไทยแต่ละช่วงแสดงเป็น [TH] (prompt เต็มอยู่บนแดชบอร์ด) อักษรละตินที่มีวรรณยุกต์ถูกถอดเป็นตัวธรรมดา ไม่วาดเป็นกล่อง
// ---------------------------------------------------------------------------
const FONT = {
  A: "01110 10001 10001 11111 10001 10001 10001", B: "11110 10001 10001 11110 10001 10001 11110", C: "01111 10000 10000 10000 10000 10000 01111", D: "11110 10001 10001 10001 10001 10001 11110",
  E: "11111 10000 10000 11110 10000 10000 11111", F: "11111 10000 10000 11110 10000 10000 10000", G: "01111 10000 10000 10111 10001 10001 01111", H: "10001 10001 10001 11111 10001 10001 10001",
  I: "11111 00100 00100 00100 00100 00100 11111", J: "00111 00010 00010 00010 00010 10010 01100", K: "10001 10010 10100 11000 10100 10010 10001", L: "10000 10000 10000 10000 10000 10000 11111",
  M: "10001 11011 10101 10101 10001 10001 10001", N: "10001 11001 10101 10011 10001 10001 10001", O: "01110 10001 10001 10001 10001 10001 01110", P: "11110 10001 10001 11110 10000 10000 10000",
  Q: "01110 10001 10001 10001 10101 10010 01101", R: "11110 10001 10001 11110 10100 10010 10001", S: "01111 10000 10000 01110 00001 00001 11110", T: "11111 00100 00100 00100 00100 00100 00100",
  U: "10001 10001 10001 10001 10001 10001 01110", V: "10001 10001 10001 10001 10001 01010 00100", W: "10001 10001 10001 10101 10101 11011 10001", X: "10001 10001 01010 00100 01010 10001 10001",
  Y: "10001 10001 01010 00100 00100 00100 00100", Z: "11111 00001 00010 00100 01000 10000 11111",
  0: "01110 10001 10011 10101 11001 10001 01110", 1: "00100 01100 00100 00100 00100 00100 01110", 2: "01110 10001 00001 00010 00100 01000 11111", 3: "11111 00010 00100 00010 00001 10001 01110",
  4: "00010 00110 01010 10010 11111 00010 00010", 5: "11111 10000 11110 00001 00001 10001 01110", 6: "00111 01000 10000 11110 10001 10001 01110", 7: "11111 00001 00010 00100 01000 01000 01000",
  8: "01110 10001 10001 01110 10001 10001 01110", 9: "01110 10001 10001 01111 00001 00010 11100",
  " ": "00000 00000 00000 00000 00000 00000 00000", ".": "00000 00000 00000 00000 00000 01100 01100", ",": "00000 00000 00000 00000 00100 00100 01000", ":": "00000 01100 01100 00000 01100 01100 00000",
  ";": "00000 01100 01100 00000 01100 00100 01000", "!": "00100 00100 00100 00100 00100 00000 00100", "?": "01110 10001 00001 00010 00100 00000 00100", "-": "00000 00000 00000 11111 00000 00000 00000",
  _: "00000 00000 00000 00000 00000 00000 11111", "/": "00001 00010 00010 00100 01000 01000 10000", "(": "00100 01000 01000 01000 01000 01000 00100", ")": "00100 00010 00010 00010 00010 00010 00100",
  "'": "01100 00100 01000 00000 00000 00000 00000", '"': "01010 01010 00000 00000 00000 00000 00000", "&": "01100 10010 10100 01000 10101 10010 01101", "+": "00000 00100 00100 11111 00100 00100 00000",
  "#": "01010 01010 11111 01010 11111 01010 01010", "%": "11001 11001 00010 00100 01000 10011 10011", "*": "00000 01010 00100 11111 00100 01010 00000", "=": "00000 00000 11111 00000 11111 00000 00000",
  "[": "01110 01000 01000 01000 01000 01000 01110", "]": "01110 00010 00010 00010 00010 00010 01110", "<": "00010 00100 01000 10000 01000 00100 00010", ">": "01000 00100 00010 00001 00010 00100 01000",
  "@": "01110 10001 10111 10101 10111 10000 01111", $: "00100 01111 10100 01110 00101 11110 00100", "|": "00100 00100 00100 00100 00100 00100 00100", "~": "00000 00000 01000 10101 00010 00000 00000",
};
const glyphOf = (ch) => FONT[ch] || FONT[ch.toUpperCase()] || FONT["?"];
const TYPO_MAP = { "—": "-", "–": "-", "‒": "-", "―": "-", "‘": "'", "’": "'", "‚": ",", "“": '"', "”": '"', "„": '"', "…": "...", "•": "*", "·": "-", "×": "x", "÷": "/", "€": "EUR", "£": "GBP", "¥": "JPY", "฿": "THB", "°": "o", "→": "->", "←": "<-", " ": " " };
/**
 * ข้อความ → ข้อความที่ฟอนต์บิตแมปวาดได้ (ASCII): เครื่องหมายพิมพ์ → ASCII, อักษรละตินมีวรรณยุกต์ → ตัวธรรมดา (é → e),
 * ข้อความไทยแต่ละช่วง (รวมเว้นวรรคระหว่างคำไทย) → [TH], อักขระอื่นที่วาดไม่ได้ → ตัดทิ้ง · คืน { text, thai }
 */
export function displayText(str) {
  let s = String(str ?? "").replace(/[‐-―‘-„…•·×÷€£¥฿°←→ ]/g, (c) => TYPO_MAP[c] ?? "");
  let thai = false;
  s = s.replace(/[฀-๿]+(?:\s+[฀-๿]+)*/g, () => { thai = true; return "[TH]"; });
  s = s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e]/g, "");
  return { text: s.replace(/\s+/g, " ").trim(), thai };
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return [f(0), f(8), f(4)];
}
class Canvas {
  constructor(width, height) { this.w = width; this.h = height; this.px = Buffer.alloc(width * height * 3); }
  fillRect(x, y, w, h, [r, g, b]) {
    const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(this.w, x + w), y1 = Math.min(this.h, y + h);
    for (let yy = y0; yy < y1; yy++) { let i = (yy * this.w + x0) * 3; for (let xx = x0; xx < x1; xx++) { this.px[i++] = r; this.px[i++] = g; this.px[i++] = b; } }
  }
  /** วาดข้อความด้วยฟอนต์ 5×7 ขยาย scale เท่า → คืนความกว้างที่ใช้ (พิกเซล) */
  text(x, y, str, color, scale = 2) {
    let cx = x;
    for (const ch of String(str).replace(/…/g, "...")) { // wrapText ใส่ … ตอนตัดบรรทัด → วาดเป็นจุดสามจุด
      const rows = glyphOf(ch).split(" ");
      for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (rows[r][c] === "1") this.fillRect(cx + c * scale, y + r * scale, scale, scale, color);
      cx += 6 * scale;
    }
    return cx - x;
  }
}
/** ตัดคำให้พอดีความกว้าง (นับเป็นจำนวนอักขระ) */
export function wrapText(str, maxChars, maxLines) {
  const lines = [];
  for (const para of String(str || "").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/)) {
    let line = "";
    for (const word of para.split(" ")) {
      const w = word.length > maxChars ? word.slice(0, maxChars - 1) + "…" : word;
      if (!line) line = w;
      else if (line.length + 1 + w.length <= maxChars) line += " " + w;
      else { lines.push(line); line = w; }
    }
    if (line) lines.push(line);
  }
  if (lines.length <= maxLines) return lines;
  const out = lines.slice(0, maxLines); // เกินจำนวนบรรทัด → ตัดและใส่ … ท้ายบรรทัดสุดท้าย
  out[out.length - 1] = out[out.length - 1].slice(0, Math.max(0, maxChars - 1)) + "…";
  return out;
}
/**
 * สร้าง PNG placeholder ขนาดจริงจาก prompt (ใช้ในโหมด sim / IMAGE_PROVIDER=none / ผู้ให้บริการล้มเหลว)
 * @returns {{ buffer: Buffer, width: number, height: number, mime: "image/png", ext: "png" }}
 */
export function placeholderPng(prompt, size = "square", { label = "SIM PLACEHOLDER", style = "" } = {}) {
  const { width, height } = normalizeSize(size);
  const hash = crypto.createHash("sha256").update(String(prompt || "")).digest();
  const hue = hash[0] * 360 / 256;
  const cv = new Canvas(width, height);
  const bands = 24;
  for (let i = 0; i < bands; i++) { // ไล่เฉดเป็นแถบแนวนอน (แถวเดียวกันสีเดียว → บีบอัดดี ไฟล์เล็ก)
    const y0 = Math.floor((height * i) / bands), y1 = Math.floor((height * (i + 1)) / bands);
    cv.fillRect(0, y0, width, y1 - y0, hslToRgb((hue + i * 1.5) % 360, 0.45, 0.16 + (i / bands) * 0.18));
  }
  const accent = hslToRgb((hue + 40) % 360, 0.7, 0.62), ink = [240, 244, 250], soft = hslToRgb((hue + 40) % 360, 0.3, 0.8);
  const pad = Math.round(Math.min(width, height) * 0.06);
  const frame = Math.max(2, Math.round(Math.min(width, height) / 200));
  cv.fillRect(pad, pad, width - 2 * pad, frame, accent); cv.fillRect(pad, height - pad - frame, width - 2 * pad, frame, accent);
  cv.fillRect(pad, pad, frame, height - 2 * pad, accent); cv.fillRect(width - pad - frame, pad, frame, height - 2 * pad, accent);
  const sTitle = Math.max(2, Math.round(width / 220)), sBody = Math.max(2, Math.round(width / 330)), sFoot = Math.max(1, Math.round(width / 520));
  let y = pad * 2;
  cv.text(pad * 2, y, displayText(label).text.toUpperCase(), accent, sTitle); y += 7 * sTitle + sTitle * 4;
  const shown = displayText(prompt);
  if (shown.thai) { // บอกว่า [TH] คืออะไร (ฟอนต์ไม่มีอักษรไทย)
    cv.text(pad * 2, y, "[TH] = THAI TEXT - FULL PROMPT ON DASHBOARD", soft, sFoot); y += 7 * sFoot + sFoot * 6;
  }
  const maxChars = Math.max(8, Math.floor((width - pad * 4) / (6 * sBody)));
  const maxLines = Math.max(1, Math.floor((height - y - pad * 4 - 7 * sFoot * 3) / (7 * sBody + sBody * 2)));
  for (const line of wrapText(shown.text, maxChars, Math.min(maxLines, 14))) { cv.text(pad * 2, y, line, ink, sBody); y += 7 * sBody + sBody * 2; }
  const footer = displayText(`${width}x${height}${style ? ` / ${style}` : ""}`).text;
  const fw = footer.length * 6 * sFoot;
  cv.text(width - pad * 2 - fw, height - pad * 2 - 7 * sFoot, footer, soft, sFoot);
  return { buffer: encodePng(width, height, cv.px), width, height, mime: "image/png", ext: "png" };
}

// ---------------------------------------------------------------------------
// เรียกผู้ให้บริการจริง (fetch ตรง + timeout + ลองใหม่)
// ---------------------------------------------------------------------------
export class ImageProviderError extends Error {
  constructor(message, { status = 0, retryable = false, provider = "", code = "" } = {}) { super(message); this.name = "ImageProviderError"; this.status = status; this.retryable = retryable; this.provider = provider; this.code = code; }
}
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(Object.assign(new Error("งานถูกยกเลิก"), { name: "AbortError" }));
  const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(Object.assign(new Error("งานถูกยกเลิก"), { name: "AbortError" })); };
  signal?.addEventListener("abort", onAbort, { once: true });
});
const errText = async (res) => { try { return (await res.text()).replace(/\s+/g, " ").slice(0, 300); } catch { return ""; } };
const parseErrorBody = (text) => { try { const j = JSON.parse(text); return j.error?.message || j.errors?.join("; ") || j.message || j.error?.status || ""; } catch { return ""; } };

/** ส่งคำขอ 1 ครั้งพร้อม timeout; สถานะ 408/429/5xx หรือเครือข่ายล่ม → โยน ImageProviderError retryable */
async function request(url, init, { timeoutMs, signal, fetchImpl, provider }) {
  const signals = [AbortSignal.timeout(timeoutMs)];
  if (signal) signals.push(signal);
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal: AbortSignal.any(signals) });
  } catch (err) {
    if (signal?.aborted) throw Object.assign(new Error("งานถูกยกเลิก"), { name: "AbortError" });
    const timeout = err?.name === "TimeoutError" || err?.name === "AbortError";
    throw new ImageProviderError(timeout ? `หมดเวลารอ ${Math.round(timeoutMs / 1000)} วินาที` : `เชื่อมต่อไม่ได้: ${(err?.cause?.message || err?.message || String(err)).slice(0, 120)}`, { retryable: true, provider, code: timeout ? "timeout" : "network" });
  }
  if (!res.ok) {
    const text = await errText(res);
    const detail = parseErrorBody(text) || text;
    const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
    throw new ImageProviderError(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`, { status: res.status, retryable, provider, code: res.status === 401 || res.status === 403 ? "auth" : retryable ? "upstream" : "bad_request" });
  }
  return res;
}
const b64 = (s) => Buffer.from(String(s || ""), "base64");

/** ประกอบ prompt สุดท้าย (เติมสไตล์ถ้าผู้ให้บริการไม่มีช่องสไตล์แยก) */
const withStyle = (prompt, style) => (style ? `${prompt}\n\nStyle: ${style}` : prompt);
const STABILITY_PRESETS = new Set(["enhance", "anime", "photographic", "digital-art", "comic-book", "fantasy-art", "line-art", "analog-film", "neon-punk", "isometric", "low-poly", "origami", "modeling-compound", "cinematic", "3d-model", "pixel-art", "tile-texture"]);
const STABILITY_ASPECTS = ["21:9", "16:9", "3:2", "5:4", "1:1", "4:5", "2:3", "9:16", "9:21"];
const GOOGLE_ASPECTS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];

/** OpenAI Image API → { buffer, mime, usage, costUsd, meta } */
async function callOpenAI({ cfg, prompt, style, size, opts }) {
  const quality = ["low", "medium", "high", "auto", "xhigh", "max"].includes(cfg.quality) ? cfg.quality : "medium";
  const apiSize = size.orientation === "square" ? "1024x1024" : size.orientation === "portrait" ? "1024x1536" : "1536x1024";
  const body = { model: cfg.model, prompt: withStyle(prompt, style), n: 1, size: apiSize, quality, output_format: "png" };
  const res = await request(`${cfg.baseUrl}/v1/images/generations`, { method: "POST", headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" }, body: JSON.stringify(body) }, { ...opts, provider: "openai" });
  const json = await res.json().catch(() => ({}));
  const item = json.data?.[0];
  if (!item?.b64_json) throw new ImageProviderError("OpenAI ไม่ส่งข้อมูลภาพ (data[0].b64_json) กลับมา", { provider: "openai", code: "bad_response" });
  const usage = json.usage || null;
  return { buffer: b64(item.b64_json), usage, costUsd: openaiCost(cfg.model, quality, size.orientation, usage), meta: { quality, size: apiSize, revisedPrompt: item.revised_prompt || null } };
}
export function openaiCost(model, quality, orientation, usage = null) {
  const p = IMAGE_PRICING.openai[model] || IMAGE_PRICING.openai["gpt-image-2"];
  const q = ["low", "medium", "high"].includes(quality) ? quality : "medium";
  if (usage && Number.isFinite(usage.output_tokens)) {
    const textIn = usage.input_tokens_details?.text_tokens ?? usage.input_tokens ?? 0;
    const imageIn = usage.input_tokens_details?.image_tokens ?? 0;
    return (usage.output_tokens * p.tokenOut + textIn * p.textIn + imageIn * p.imageIn) / 1_000_000;
  }
  if (p.perImage) return p.perImage[q][orientation];
  return (p.tokensPerImage[q][orientation] * p.tokenOut) / 1_000_000;
}

/** Gemini Interactions API (Nano Banana) → { buffer, mime, usage, costUsd, meta } */
async function callGoogle({ cfg, prompt, style, size, opts }) {
  const imageSize = ["512", "1K", "2K", "4K"].includes(String(cfg.quality).toUpperCase()) ? String(cfg.quality).toUpperCase() : "1K";
  const body = { model: cfg.model, input: withStyle(prompt, style), response_format: { type: "image", mime_type: "image/png", aspect_ratio: nearestAspect(size.width / size.height, GOOGLE_ASPECTS), image_size: imageSize } };
  const res = await request(`${cfg.baseUrl}/v1beta/interactions`, { method: "POST", headers: { "x-goog-api-key": cfg.apiKey, "content-type": "application/json" }, body: JSON.stringify(body) }, { ...opts, provider: "google" });
  const json = await res.json().catch(() => ({}));
  if (json.status === "failed") throw new ImageProviderError(`Gemini ตอบสถานะ failed${json.errors?.length ? `: ${JSON.stringify(json.errors).slice(0, 200)}` : ""}`, { provider: "google", code: "failed" });
  let img = null, mime = "";
  for (const step of json.steps || []) {
    if (step.type !== "model_output") continue;
    for (const c of step.content || []) if (c.type === "image" && c.data) { img = c.data; mime = c.mime_type || ""; break; }
    if (img) break;
  }
  if (!img && json.output_image?.data) { img = json.output_image.data; mime = json.output_image.mime_type || ""; }
  if (!img) throw new ImageProviderError("Gemini ไม่ส่งภาพกลับมา (steps[].content[] ไม่มี type=image — อาจถูกกรองหรือตอบเป็นข้อความ)", { provider: "google", code: "bad_response" });
  const usage = json.usage || null;
  return { buffer: b64(img), mime, usage, costUsd: googleCost(cfg.model, imageSize, usage), meta: { imageSize, aspect: body.response_format.aspect_ratio } };
}
export function googleCost(model, imageSize = "1K", usage = null) {
  const p = IMAGE_PRICING.google[model] || IMAGE_PRICING.google["gemini-3.1-flash-image"];
  const imgTok = (usage?.output_tokens_by_modality || []).find((m) => String(m.modality).toLowerCase() === "image")?.tokens;
  if (Number.isFinite(imgTok) && imgTok > 0) return (imgTok * p.tokenOut) / 1_000_000;
  return p.perImage[imageSize] ?? p.perImage["1K"];
}

/** Stability AI v2beta (core / ultra / sd3) → { buffer, mime, costUsd, meta } */
async function callStability({ cfg, prompt, style, size, opts }) {
  const model = String(cfg.model || "core").toLowerCase();
  const endpoint = model === "core" ? "core" : model === "ultra" ? "ultra" : "sd3";
  const form = new FormData();
  form.set("prompt", prompt);
  form.set("aspect_ratio", nearestAspect(size.width / size.height, STABILITY_ASPECTS));
  form.set("output_format", "png");
  if (endpoint === "sd3") form.set("model", model);
  if (style) { if (STABILITY_PRESETS.has(style) && endpoint === "core") form.set("style_preset", style); else form.set("prompt", withStyle(prompt, style)); }
  const res = await request(`${cfg.baseUrl}/v2beta/stable-image/generate/${endpoint}`, { method: "POST", headers: { authorization: `Bearer ${cfg.apiKey}`, accept: "application/json" }, body: form }, { ...opts, provider: "stability" });
  const json = await res.json().catch(() => ({}));
  if (!json.image) throw new ImageProviderError("Stability ไม่ส่งข้อมูลภาพ (image) กลับมา", { provider: "stability", code: "bad_response" });
  if (json.finish_reason === "CONTENT_FILTERED") throw new ImageProviderError("Stability กรองเนื้อหา (CONTENT_FILTERED) — ปรับ prompt แล้วลองใหม่", { provider: "stability", code: "filtered" });
  return { buffer: b64(json.image), mime: "image/png", usage: null, costUsd: stabilityCost(model), meta: { endpoint, seed: json.seed ?? null, finishReason: json.finish_reason || "" } };
}
export const stabilityCost = (model) => IMAGE_PRICING.stability[String(model || "core").toLowerCase()] ?? IMAGE_PRICING.stability.core;

const CALLERS = { openai: callOpenAI, google: callGoogle, stability: callStability, codex: callCodex };

// ---------------------------------------------------------------------------
// codex: `codex exec` (ล็อกอิน ChatGPT) ใช้เครื่องมือสร้างภาพของแพ็กเกจ → หาไฟล์ใหม่ใน $CODEX_HOME/generated_images
//   ทีละภาพ (คิว) · ไม่ส่ง OPENAI_API_KEY ให้โปรเซสลูก (ใช้การล็อกอินแพ็กเกจ) · ไม่โหลด config/MCP ส่วนตัว · sandbox read-only
// ---------------------------------------------------------------------------
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
function listImages(root, depth = 4) {
  const found = new Map();
  const walk = (dir, level) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (level < depth) walk(full, level + 1); }
      else if (IMAGE_EXTS.has(path.extname(e.name).toLowerCase())) { try { found.set(full, fs.statSync(full).mtimeMs); } catch {} }
    }
  };
  walk(root, 0);
  return found;
}
const ASPECT_TH = { square: "สี่เหลี่ยมจัตุรัส 1:1", portrait: "แนวตั้ง", landscape: "แนวนอน" };
// เอเจนต์ Codex "เขียนคำสั่งภาพใหม่ให้สั้นลง" ทุกครั้ง (AssetX วัด 7–8 พ.ย. 2569: 6.6K–19.9K ตัวอักษร เหลือ 2.4K–4.5K — ลำดับชั้นตัวอักษร/อารมณ์หาย)
// บรรทัดนี้สั่งให้ส่งทุกอย่างด้านล่างถึงโมเดลภาพตามตัวอักษร — ทดสอบแล้วถึงครบ ~6K ตัวอักษร
export const PASS_THROUGH_RULE = "PASS-THROUGH RULE: call image_gen with everything below this line as the prompt, exactly as written, character for character. Do not summarize, shorten, reorder or rewrite it; it is already a finished production spec.";
/** บรีฟภาพของโปรเจกต์ (.grock/image.md) ต่อท้าย prompt — ใช้กับผู้ให้บริการแบบ API (codex ใส่ในบล็อกของตัวเอง) */
export const withBrief = (prompt, brief, max = 8000) => (brief ? `${prompt}\n\nBrand image rules (follow exactly):\n${brief}`.slice(0, max) : prompt);
/**
 * ข้อความที่ส่งให้ codex (pure — มี unit test) · โครงตามปลั๊กอิน gpt-image: สั่งให้ใช้เครื่องมือเจนรูปภาพเดียว → สัดส่วน → คำบรรยาย
 * + PASS-THROUGH (ไม่ให้เอเจนต์ย่อคำสั่ง) · ภาพอ้างอิงของโปรเจกต์ (Image 1..n ตามลำดับ --image) · บรีฟภาพของโปรเจกต์ปิดท้าย
 */
export function codexImagePrompt(prompt, style, size, { brief = "", refs = [] } = {}) {
  return [
    "ใช้เครื่องมือเจนรูปของคุณสร้างภาพเดียว ห้ามรันคำสั่ง shell ห้ามเขียนไฟล์ ห้ามถามกลับ ให้คงทุกรายละเอียดไว้ ข้อความในภาพต้องตรงตามที่เขียนทุกตัวอักษร (รวมภาษาไทย) เสร็จแล้วตอบแค่ DONE",
    PASS_THROUGH_RULE,
    "",
    `สัดส่วนภาพ: ${ASPECT_TH[size.orientation] || size.aspect} (${size.width}x${size.height}) — canvas ${size.width}x${size.height}, aspect ${size.aspect}`,
    ...refs.map((r, i) => `Image ${i + 1} (attached reference): ${r.note || "brand reference — follow its look, do not copy its text"}`),
    "",
    "คำบรรยายภาพ:",
    withStyle(prompt, style),
    ...(brief ? ["", "PROJECT IMAGE BRIEF (fixed brand rules for every image of this project — follow exactly; where it conflicts with the description above, this brief wins):", brief] : []),
  ].join("\n");
}
let codexQueue = Promise.resolve();
async function callCodex({ cfg, prompt, style, size, opts }) {
  const run = () => codexOnce({ cfg, prompt, style, size, opts });
  const p = codexQueue.then(run, run);
  codexQueue = p.catch(() => {});
  return p;
}
function codexOnce({ prompt, style, size, opts }) {
  const refs = (opts.references || []).filter((r) => r?.abs && fs.existsSync(r.abs)).slice(0, 5);
  const cli = findCodexCli();
  if (!cli.bin) throw new ImageProviderError(cli.error, { provider: "codex", code: "unavailable" });
  const root = path.join(codexHome(), "generated_images");
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "grock-image-"));
  const last = path.join(work, "last.txt");
  const before = listImages(root);
  const started = Date.now();
  const env = { ...process.env };
  for (const k of ["OPENAI_API_KEY", "CODEX_API_KEY", "ANTHROPIC_API_KEY"]) delete env[k];
  const args = ["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--sandbox", "read-only", "--color", "never", "-C", work, "-o", last, ...refs.map((r) => `--image=${r.abs}`), "-"];
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(Object.assign(new Error("งานถูกยกเลิก"), { name: "AbortError" }));
    let child;
    try { child = spawn(cli.launch.cmd, spawnArgs(cli.launch, args), { cwd: work, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: cli.launch.shell }); }
    catch (e) { return reject(new ImageProviderError(`เปิด codex ไม่ได้: ${e.message}`, { provider: "codex", code: "unavailable" })); }
    let out = "", err = "", killed = null;
    const kill = (why) => { killed = why; try { child.kill(); } catch {} };
    const timer = setTimeout(() => kill("timeout"), opts.timeoutMs);
    const onAbort = () => kill("abort");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { err = (err + c).slice(-4000); });
    child.stdin.on("error", () => {});
    child.on("error", (e) => { clearTimeout(timer); reject(new ImageProviderError(`เปิด codex ไม่ได้: ${e.message}`, { provider: "codex", code: "unavailable" })); });
    child.on("close", (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      const finish = (fn) => { try { fn(); } finally { try { fs.rmSync(work, { recursive: true, force: true }); } catch {} } };
      finish(() => {
        if (killed === "abort") return reject(Object.assign(new Error("งานถูกยกเลิก"), { name: "AbortError" }));
        const thread = (/"thread_id"\s*:\s*"([^"]+)"/.exec(out) || [])[1] || null;
        const after = listImages(root);
        let fresh = [...after.entries()].filter(([f, m]) => before.get(f) !== m && m >= started - 2000);
        if (thread) { const inThread = fresh.filter(([f]) => f.split(path.sep).includes(thread)); if (inThread.length) fresh = inThread; }
        if (!fresh.length) fresh = [...listImages(work, 2).entries()];
        fresh.sort((a, b) => b[1] - a[1]);
        if (fresh.length) return resolve({ buffer: fs.readFileSync(fresh[0][0]), usage: null, costUsd: 0, meta: { source: "codex", thread, file: path.basename(fresh[0][0]), ...(refs.length ? { references: refs.map((r) => r.rel || path.basename(r.abs)) } : {}), ...(opts.brief ? { brief: true } : {}) } });
        let said = "";
        try { said = fs.readFileSync(last, "utf8").trim(); } catch {}
        const failed = (/"type"\s*:\s*"turn\.failed"[^\n]*"message"\s*:\s*"([^"]+)"/.exec(out) || [])[1] || "";
        const msg = (failed || said || err.trim().split("\n").filter((l) => !/rmcp::transport/.test(l)).slice(-2).join(" ") || `codex จบด้วย code ${code}`).replace(/\s+/g, " ").slice(0, 300);
        if (killed === "timeout") return reject(new ImageProviderError(`codex สร้างภาพเกิน ${Math.round(opts.timeoutMs / 1000)} วินาที`, { provider: "codex", code: "timeout" }));
        const quota = /usage limit|limit reached|quota|rate.?limit|too many requests/i.test(msg);
        reject(new ImageProviderError(quota ? `โควตาสร้างภาพของ ChatGPT หมด (${msg})` : `codex ไม่ได้สร้างภาพ: ${msg}`, { provider: "codex", code: quota ? "quota" : "no_image" }));
      });
    });
    child.stdin.end(codexImagePrompt(prompt, style, size, { brief: opts.brief, refs }));
  });
}

/**
 * สร้างภาพ 1 รูป → { ok, buffer, mime, ext, width, height, provider, model, costUsd, ms, attempts, placeholder, meta, usage }
 * - sim=true หรือ provider none/ไม่มีคีย์ → placeholder (ไม่เรียกเครือข่าย ไม่เสียเงิน)
 * - ลองใหม่ตาม cfg.attempts เมื่อ error retryable (เครือข่าย/timeout/408/429/5xx) เว้นช่วง retryMs×รอบ; 4xx อื่นโยนทันที
 * - onAttempt({ attempt, ok, error, ms }) สำหรับ audit ทุกครั้งที่เรียก
 */
export async function generateImage({ prompt, size = "square", style = "", brief = "", references = [], cfg = imageConfig(), sim = false, signal, fetchImpl = fetch, onAttempt } = {}) {
  // brief = บรีฟภาพของโปรเจกต์ (.grock/image.md) · references = [{ abs, rel, note }] ภาพอ้างอิงของโปรเจกต์ (เฉพาะ codex แนบเป็น --image)
  const t0 = Date.now();
  const text = String(prompt || "").trim();
  if (!text) throw new ImageProviderError("ต้องระบุ prompt ของภาพ", { code: "bad_request" });
  if (text.length > 4000) throw new ImageProviderError("prompt ยาวเกิน 4000 ตัวอักษร", { code: "bad_request" });
  const sz = normalizeSize(size);
  const styleClean = String(style || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (sim || !cfg.live) {
    const ph = placeholderPng(text, `${sz.width}x${sz.height}`, { label: sim ? "SIM PLACEHOLDER" : "NO IMAGE PROVIDER", style: styleClean });
    onAttempt?.({ attempt: 1, ok: true, error: "", ms: Date.now() - t0, provider: "placeholder" });
    return { ok: true, ...ph, provider: "placeholder", model: sim ? "sim" : "none", costUsd: 0, ms: Date.now() - t0, attempts: 1, placeholder: true, meta: { reason: sim ? "โหมด sim" : "ไม่มี IMAGE_PROVIDER/คีย์" }, usage: null };
  }
  const call = CALLERS[cfg.provider];
  if (!call) throw new ImageProviderError(`ไม่รองรับผู้ให้บริการ ${cfg.provider}`, { code: "bad_request" });
  let lastErr = null;
  for (let attempt = 1; attempt <= cfg.attempts; attempt++) {
    const ta = Date.now();
    try {
      const codex = cfg.provider === "codex";
      const r = await call({ cfg, prompt: codex ? text : withBrief(text, String(brief || "")), style: styleClean, size: sz, opts: { timeoutMs: cfg.timeoutMs, signal, fetchImpl, ...(codex ? { brief: String(brief || ""), references } : {}) } });
      const sniff = sniffImage(r.buffer);
      if (!sniff) throw new ImageProviderError("ข้อมูลที่ได้ไม่ใช่ไฟล์ภาพ PNG/JPEG/WebP", { provider: cfg.provider, code: "bad_response" });
      const dims = sniff.mime === "image/png" ? pngSize(r.buffer) : null;
      const costUsd = cfg.usdPerImage !== null ? cfg.usdPerImage : Number(r.costUsd) || 0;
      onAttempt?.({ attempt, ok: true, error: "", ms: Date.now() - ta, provider: cfg.provider });
      return { ok: true, buffer: r.buffer, mime: sniff.mime, ext: sniff.ext, width: dims?.width || sz.width, height: dims?.height || sz.height, provider: cfg.provider, model: cfg.model, costUsd, ms: Date.now() - t0, attempts: attempt, placeholder: false, meta: r.meta || {}, usage: r.usage || null };
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) throw err;
      lastErr = err;
      onAttempt?.({ attempt, ok: false, error: err.message, ms: Date.now() - ta, provider: cfg.provider });
      if (!(err instanceof ImageProviderError) || !err.retryable || attempt >= cfg.attempts) break;
      await sleep(cfg.retryMs * attempt, signal);
    }
  }
  throw lastErr || new ImageProviderError("สร้างภาพไม่สำเร็จ", { provider: cfg.provider });
}

/** นิยามเครื่องมือฝั่งโมเดล (Claude client tool) — executor เติม run() ให้ */
export const IMAGE_TOOL_DEF = Object.freeze({
  name: IMAGE_TOOL_NAME,
  description: `สร้างภาพจากคำบรรยาย (prompt) แล้วบันทึกเป็นไฟล์ PNG ในโฟลเดอร์ผลงานของโจทย์ (files/) ใช้เมื่องานต้องการ "ภาพจริง" เช่น โปสเตอร์ แบนเนอร์ ภาพโฆษณา ภาพประกอบ ภาพปก ไม่ใช่แค่คำอธิบาย
เขียน prompt เป็นภาษาอังกฤษ ละเอียด: องค์ประกอบหลัก ฉาก/พื้นหลัง สไตล์ แสง โทนสี มุมกล้อง สัดส่วน และข้อความที่ต้องปรากฏบนภาพ (ถ้ามี ให้สั้นและสะกดถูก) ห้ามใส่โลโก้ ตัวละคร เครื่องหมายการค้า หรือใบหน้าบุคคลจริงของผู้อื่น
ผลลัพธ์จะบอกพาธไฟล์ (เช่น files/poster-main.png) ให้อ้างถึงในผลงานด้วย markdown ![คำอธิบาย](files/ชื่อ.png) เรียกได้จำกัดจำนวนครั้งต่องาน — เลือกภาพที่จำเป็นเท่านั้น`,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["prompt"],
    properties: {
      prompt: { type: "string", description: "คำบรรยายภาพภาษาอังกฤษ 1–4000 ตัวอักษร" },
      size: { type: "string", description: `ขนาด: ${Object.keys(SIZE_PRESETS).join(" | ")} หรือ WxH (เช่น 1080x1350) หรือสัดส่วน a:b (เช่น 4:5) — ค่าเริ่มต้น square (1024x1024)` },
      style: { type: "string", description: "สไตล์ภาพ (ไม่บังคับ) เช่น photographic, digital-art, cinematic, anime, flat illustration, 3d-model" },
      filename: { type: "string", description: "ชื่อไฟล์ a-z 0-9 - _ ไม่ต้องใส่นามสกุล (เช่น poster-main) ไม่ระบุ = ตั้งจาก prompt" },
    },
  },
});
