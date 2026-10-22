// test-image.mjs — unit: เครื่องมือสร้างภาพ (server/adapters/image.js + deliverables.js + การเปิดต่อตำแหน่ง/โปรเจกต์)
// PNG encoder (CRC/IDAT ถอดกลับได้), placeholder, ขนาด, imageConfig, ราคา, adapter กับ fake server ของ openai/google/stability (สำเร็จ/ล้มเหลว/ลองใหม่/timeout/ยกเลิก),
// บันทึกไฟล์ + manifest + resolveJobFile กันพาธหลุด, จำกัดจำนวนต่องาน (createImageTool), สิทธิ์ต่อตำแหน่ง/โปรเจกต์ (imageToolAllowed, buildSystem, project.json tools)
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

process.env.LOG_EVENTS = "0";
process.env.IMAGE_PROVIDER = "none";
delete process.env.IMAGE_TOOL_ROLES; delete process.env.IMAGE_TOOL; delete process.env.IMAGE_MAX_PER_TASK; delete process.env.TOOLS_ENABLED;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "grock-image-unit-"));
process.env.GROCK_DATA_DIR = path.join(TMP, "data");
const I = await import(new URL("../../server/adapters/image.js", import.meta.url).href);
const D = await import(new URL("../../server/deliverables.js", import.meta.url).href);
const A = await import(new URL("../../server/agents.js", import.meta.url).href);
const P = await import(new URL("../../server/projects.js", import.meta.url).href);
const E = await import(new URL("../../server/executor.js", import.meta.url).href);
const ST = await import(new URL("../../server/state.js", import.meta.url).href);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1) PNG encoder ----------
{
  const w = 5, h = 3, rgb = Buffer.alloc(w * h * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 37) % 256;
  const png = I.encodePng(w, h, rgb);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual(I.pngSize(png), { width: 5, height: 3 });
  let off = 8, idat = null; const types = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off), type = png.toString("ascii", off + 4, off + 8);
    const crc = png.readUInt32BE(off + 8 + len);
    assert.equal(crc, I.crc32(png.subarray(off + 4, off + 8 + len)), `CRC ของ chunk ${type} ต้องถูก`);
    if (type === "IDAT") idat = png.subarray(off + 8, off + 8 + len);
    types.push(type); off += 12 + len;
  }
  assert.deepEqual(types, ["IHDR", "IDAT", "IEND"]);
  const raw = zlib.inflateSync(idat);
  assert.equal(raw.length, (w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { assert.equal(raw[y * (w * 3 + 1)], 0, "filter byte 0"); assert.ok(raw.subarray(y * (w * 3 + 1) + 1, (y + 1) * (w * 3 + 1)).equals(rgb.subarray(y * w * 3, (y + 1) * w * 3))); }
  assert.equal(I.crc32(Buffer.from("123456789")), 0xcbf43926, "crc32 ตรง test vector มาตรฐาน");
  assert.throws(() => I.encodePng(2, 2, Buffer.alloc(5)), /ขนาดบัฟเฟอร์ไม่ตรง/);
  assert.deepEqual(I.sniffImage(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)])), { mime: "image/jpeg", ext: "jpg" });
  assert.equal(I.sniffImage(Buffer.from("not an image at all")), null);
  assert.deepEqual(I.sniffImage(png), { mime: "image/png", ext: "png" });
  console.log("✅ PNG encoder: signature/IHDR/IDAT(zlib)/IEND + CRC ถูกต้อง, ถอดกลับได้พิกเซลเดิม, sniffImage");
}

// ---------- 2) placeholder + ขนาด ----------
{
  const a = I.placeholderPng("Poster for selling Pokemon TCG cards ขายการ์ด", "portrait", { style: "digital-art" });
  assert.equal(a.width, 1024); assert.equal(a.height, 1536); assert.equal(a.mime, "image/png");
  assert.deepEqual(I.pngSize(a.buffer), { width: 1024, height: 1536 });
  assert.ok(a.buffer.length < 200 * 1024, `ไฟล์ placeholder ควรเล็ก (${a.buffer.length} ไบต์)`);
  const b = I.placeholderPng("Poster for selling Pokemon TCG cards ขายการ์ด", "portrait", { style: "digital-art" });
  assert.ok(a.buffer.equals(b.buffer), "prompt เดิม → ไฟล์เดิม (deterministic)");
  assert.ok(!I.placeholderPng("another prompt", "portrait").buffer.equals(a.buffer), "prompt ต่าง → ภาพต่าง");
  assert.deepEqual(I.pngSize(I.placeholderPng("x", "1080x1350").buffer), { width: 1080, height: 1350 });
  assert.deepEqual(I.normalizeSize("story"), { width: 1080, height: 1920, aspect: "9:16", orientation: "portrait" });
  assert.deepEqual(I.normalizeSize("16:9"), { width: 1536, height: 864, aspect: "16:9", orientation: "landscape" });
  assert.deepEqual(I.normalizeSize("1024x1024"), { width: 1024, height: 1024, aspect: "1:1", orientation: "square" });
  assert.deepEqual(I.normalizeSize("garbage"), { width: 1024, height: 1024, aspect: "1:1", orientation: "square" });
  assert.equal(I.normalizeSize("99999x10").width, 4096, "กันขนาดเกิน");
  assert.equal(I.nearestAspect(1080 / 1350), "4:5"); assert.equal(I.nearestAspect(1920 / 823), "21:9");
  assert.deepEqual(I.wrapText("hello world this is a test", 11, 2), ["hello world", "this is a…"]);
  console.log("✅ placeholder PNG ขนาดจริง (deterministic, เล็ก) + normalizeSize/nearestAspect/wrapText");
}

// ---------- 3) imageConfig + ราคา ----------
{
  const none = I.imageConfig({});
  assert.equal(none.provider, "none"); assert.equal(none.live, false); assert.equal(none.enabled, true); assert.equal(none.maxPerTask, 4); assert.deepEqual(none.roles, ["marketer", "engineer"]);
  const bad = I.imageConfig({ IMAGE_PROVIDER: "dalle" });
  assert.equal(bad.provider, "none"); assert.match(bad.errors[0], /ไม่รู้จัก/);
  const nokey = I.imageConfig({ IMAGE_PROVIDER: "openai" });
  assert.equal(nokey.live, false); assert.match(nokey.errors[0], /OPENAI_API_KEY/);
  const ok = I.imageConfig({ IMAGE_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-00000000", IMAGE_TOOL_ROLES: " marketer, coder ", IMAGE_MAX_PER_TASK: "99", IMAGE_USD_PER_IMAGE: "0.02", IMAGE_QUALITY: "high" });
  assert.equal(ok.live, true); assert.equal(ok.model, "gpt-image-2"); assert.deepEqual(ok.roles, ["marketer", "coder"]); assert.equal(ok.maxPerTask, 20); assert.equal(ok.usdPerImage, 0.02); assert.equal(ok.quality, "high");
  assert.equal(I.imageConfig({ IMAGE_MAX_PER_TASK: "0" }).maxPerTask, 4);
  assert.equal(I.imageConfig({ IMAGE_USD_PER_IMAGE: "abc" }).usdPerImage, null);
  assert.equal(I.imageConfig({ TOOLS_ENABLED: "0" }).enabled, false); assert.equal(I.imageConfig({ IMAGE_TOOL: "0" }).enabled, false);
  assert.equal(I.imageConfig({ IMAGE_PROVIDER: "google", GOOGLE_API_KEY: "g-key-000000" }).model, "gemini-3.1-flash-image");
  assert.equal(I.imageConfig({ IMAGE_PROVIDER: "stability", STABILITY_API_KEY: "sk-stab-000000", IMAGE_MODEL: "ultra" }).model, "ultra");
  // ราคา (ตามหน้า pricing ทางการ 2026-10-21)
  assert.equal(I.openaiCost("gpt-image-2", "medium", "portrait"), 0.041);
  assert.equal(I.openaiCost("gpt-image-2", "low", "square"), 0.006);
  assert.ok(Math.abs(I.openaiCost("gpt-image-1", "high", "landscape") - (6208 * 40) / 1e6) < 1e-9);
  assert.ok(Math.abs(I.openaiCost("gpt-image-2", "medium", "square", { output_tokens: 1000, input_tokens: 50, input_tokens_details: { text_tokens: 50, image_tokens: 0 } }) - (0.03 + 0.00025)) < 1e-9, "คิดจาก usage เมื่อ API ตอบโทเคน");
  assert.equal(I.googleCost("gemini-3-pro-image", "4K"), 0.24); assert.equal(I.googleCost("gemini-3.1-flash-image", "1K"), 0.067);
  assert.ok(Math.abs(I.googleCost("gemini-3.1-flash-image", "1K", { output_tokens_by_modality: [{ modality: "IMAGE", tokens: 1290 }] }) - 0.0774) < 1e-9);
  assert.equal(I.stabilityCost("core"), 0.03); assert.equal(I.stabilityCost("sd3.5-large-turbo"), 0.04); assert.equal(I.stabilityCost("unknown"), 0.03);
  console.log("✅ imageConfig (provider/คีย์/ตำแหน่ง/จำกัด/ราคาบังคับ) + ตารางราคา openai/google/stability");
}

// ---------- 4) generateImage: sim / none → placeholder ไม่เรียกเครือข่าย ----------
{
  let fetched = 0;
  const r = await I.generateImage({ prompt: "poster", size: "wide", sim: true, fetchImpl: async () => { fetched++; throw new Error("ห้ามเรียก"); } });
  assert.equal(fetched, 0); assert.equal(r.placeholder, true); assert.equal(r.provider, "placeholder"); assert.equal(r.costUsd, 0); assert.equal(r.width, 1920); assert.equal(r.height, 1080); assert.equal(r.ext, "png");
  const n = await I.generateImage({ prompt: "poster", cfg: I.imageConfig({ IMAGE_PROVIDER: "openai" }), fetchImpl: async () => { fetched++; throw new Error("ห้ามเรียก"); } });
  assert.equal(fetched, 0); assert.equal(n.placeholder, true); assert.match(n.meta.reason, /IMAGE_PROVIDER/);
  await assert.rejects(I.generateImage({ prompt: "   ", sim: true }), /ต้องระบุ prompt/);
  console.log("✅ generateImage: โหมด sim / ไม่มีผู้ให้บริการ → placeholder โดยไม่เรียกเครือข่าย");
}

// ---------- 5) fake server ของผู้ให้บริการทั้งสาม: สำเร็จ / ลองใหม่ / 4xx ไม่ลองใหม่ / timeout / ยกเลิก ----------
{
  const pngB64 = I.placeholderPng("fake provider image", "square").buffer.toString("base64");
  const plan = []; // คิวคำตอบ: { status, body (object|string), delayMs }
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c;
    const ct = String(req.headers["content-type"] || "");
    seen.push({ path: req.url, headers: req.headers, ct, raw, json: ct.startsWith("application/json") ? JSON.parse(raw || "{}") : null });
    const r = plan.shift() || { status: 200, body: {} };
    if (r.delayMs) await sleep(r.delayMs);
    res.writeHead(r.status, { "content-type": "application/json" });
    res.end(typeof r.body === "string" ? r.body : JSON.stringify(r.body));
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const cfgOf = (env) => I.imageConfig({ IMAGE_API_BASE: base, IMAGE_ATTEMPTS: "3", IMAGE_RETRY_MS: "10", IMAGE_TIMEOUT_MS: "2000", ...env });
  const openai = cfgOf({ IMAGE_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-00000000" });
  try {
    // openai สำเร็จ + คิดราคาจาก usage
    plan.push({ status: 200, body: { data: [{ b64_json: pngB64, revised_prompt: "rp" }], usage: { input_tokens: 10, output_tokens: 1056, input_tokens_details: { text_tokens: 10, image_tokens: 0 } } } });
    const attempts = [];
    const r = await I.generateImage({ prompt: "poster", size: "portrait", style: "cinematic", cfg: openai, onAttempt: (a) => attempts.push(a) });
    assert.equal(r.provider, "openai"); assert.equal(r.model, "gpt-image-2"); assert.equal(r.mime, "image/png"); assert.equal(r.width, 1024); assert.equal(r.attempts, 1);
    assert.ok(Math.abs(r.costUsd - (1056 * 30 + 10 * 5) / 1e6) < 1e-9); assert.equal(r.meta.revisedPrompt, "rp");
    const q = seen.at(-1);
    assert.equal(q.path, "/v1/images/generations"); assert.equal(q.headers.authorization, "Bearer sk-test-00000000");
    assert.equal(q.json.model, "gpt-image-2"); assert.equal(q.json.size, "1024x1536"); assert.equal(q.json.quality, "medium"); assert.equal(q.json.output_format, "png"); assert.equal(q.json.n, 1);
    assert.match(q.json.prompt, /^poster\n\nStyle: cinematic$/);
    assert.deepEqual(attempts.map((a) => a.ok), [true]);
    // openai: 500, 503 แล้วสำเร็จ → ลองใหม่ 3 ครั้ง (audit ทุกครั้ง)
    plan.push({ status: 500, body: { error: { message: "boom" } } }, { status: 503, body: "oops" }, { status: 200, body: { data: [{ b64_json: pngB64 }] } });
    attempts.length = 0;
    const r2 = await I.generateImage({ prompt: "poster", cfg: openai, onAttempt: (a) => attempts.push(a) });
    assert.equal(r2.attempts, 3); assert.deepEqual(attempts.map((a) => a.ok), [false, false, true]); assert.match(attempts[0].error, /HTTP 500: boom/);
    assert.equal(r2.costUsd, 0.053, "ไม่มี usage → ตารางราคา gpt-image-2 medium square");
    // 400 → ไม่ลองใหม่ (คำขอผิด), 401 → auth
    plan.push({ status: 400, body: { error: { message: "bad prompt" } } });
    await assert.rejects(I.generateImage({ prompt: "p", cfg: openai }), (e) => e instanceof I.ImageProviderError && e.code === "bad_request" && /HTTP 400: bad prompt/.test(e.message));
    assert.equal(plan.length, 0);
    plan.push({ status: 401, body: { error: { message: "no" } } });
    await assert.rejects(I.generateImage({ prompt: "p", cfg: openai }), (e) => e.code === "auth" && e.status === 401);
    // ข้อมูลไม่ใช่ภาพ / ไม่มี b64
    plan.push({ status: 200, body: { data: [{ b64_json: Buffer.from("hello").toString("base64") }] } });
    await assert.rejects(I.generateImage({ prompt: "p", cfg: cfgOf({ IMAGE_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-00000000", IMAGE_ATTEMPTS: "1" }) }), /ไม่ใช่ไฟล์ภาพ/);
    plan.push({ status: 200, body: { data: [] } });
    await assert.rejects(I.generateImage({ prompt: "p", cfg: cfgOf({ IMAGE_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-00000000", IMAGE_ATTEMPTS: "1" }) }), /b64_json/);
    // ราคาบังคับ IMAGE_USD_PER_IMAGE
    plan.push({ status: 200, body: { data: [{ b64_json: pngB64 }] } });
    assert.equal((await I.generateImage({ prompt: "p", cfg: cfgOf({ IMAGE_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-00000000", IMAGE_USD_PER_IMAGE: "0.5" }) })).costUsd, 0.5);
    // timeout → ลองใหม่จนครบแล้วล้ม (code timeout)
    const fast = cfgOf({ IMAGE_PROVIDER: "openai", OPENAI_API_KEY: "sk-test-00000000", IMAGE_TIMEOUT_MS: "1000", IMAGE_ATTEMPTS: "2" });
    plan.push({ status: 200, delayMs: 1500, body: {} }, { status: 200, delayMs: 1500, body: {} });
    attempts.length = 0;
    const t0 = Date.now();
    await assert.rejects(I.generateImage({ prompt: "p", cfg: fast, onAttempt: (a) => attempts.push(a) }), (e) => e.code === "timeout" && /หมดเวลารอ/.test(e.message));
    assert.equal(attempts.length, 2); assert.ok(Date.now() - t0 < 4000);
    await sleep(1600); plan.length = 0; // รอให้ fake server ตอบคำขอที่ค้างทิ้งไป
    // ยกเลิกกลางคัน → AbortError (ไม่ลองใหม่)
    plan.push({ status: 200, delayMs: 800, body: {} });
    const ac = new AbortController(); setTimeout(() => ac.abort(), 50);
    await assert.rejects(I.generateImage({ prompt: "p", cfg: openai, signal: ac.signal }), (e) => e.name === "AbortError");
    await sleep(900); plan.length = 0;
    console.log("✅ openai adapter: คำขอ/คีย์/ขนาด/สไตล์, ราคาจาก usage+ตาราง, ลองใหม่ 5xx, 400/401 ไม่ลองใหม่, ข้อมูลไม่ใช่ภาพ, timeout, ยกเลิก");

    // google (Interactions API)
    const google = cfgOf({ IMAGE_PROVIDER: "google", GOOGLE_API_KEY: "g-key-000000000" });
    plan.push({ status: 200, body: { status: "completed", steps: [{ type: "thought", content: [{ type: "text", text: "..." }] }, { type: "model_output", content: [{ type: "text", text: "here" }, { type: "image", mime_type: "image/png", data: pngB64 }] }], usage: { output_tokens_by_modality: [{ modality: "image", tokens: 1120 }] } } });
    const g = await I.generateImage({ prompt: "poster", size: "wide", cfg: google });
    assert.equal(g.provider, "google"); assert.equal(g.mime, "image/png"); assert.ok(Math.abs(g.costUsd - 1120 * 60 / 1e6) < 1e-9);
    const gq = seen.at(-1);
    assert.equal(gq.path, "/v1beta/interactions"); assert.equal(gq.headers["x-goog-api-key"], "g-key-000000000");
    assert.equal(gq.json.model, "gemini-3.1-flash-image"); assert.equal(gq.json.input, "poster");
    assert.deepEqual(gq.json.response_format, { type: "image", mime_type: "image/png", aspect_ratio: "16:9", image_size: "1K" });
    plan.push({ status: 200, body: { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "ตอบเป็นข้อความ" }] }] } });
    await assert.rejects(I.generateImage({ prompt: "p", cfg: cfgOf({ IMAGE_PROVIDER: "google", GOOGLE_API_KEY: "g-key-000000000", IMAGE_ATTEMPTS: "1" }) }), (e) => e.code === "bad_response");
    plan.push({ status: 200, body: { status: "failed", errors: [{ message: "blocked" }] } });
    await assert.rejects(I.generateImage({ prompt: "p", cfg: cfgOf({ IMAGE_PROVIDER: "google", GOOGLE_API_KEY: "g-key-000000000", IMAGE_ATTEMPTS: "1" }) }), /failed/);
    plan.push({ status: 429, body: { error: { message: "slow down" } } }, { status: 200, body: { status: "completed", steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: pngB64 }] }] } });
    const g2 = await I.generateImage({ prompt: "p", cfg: cfgOf({ IMAGE_PROVIDER: "google", GOOGLE_API_KEY: "g-key-000000000", IMAGE_MODEL: "gemini-3-pro-image", IMAGE_QUALITY: "4K" }) });
    assert.equal(g2.attempts, 2); assert.equal(g2.costUsd, 0.24); assert.equal(seen.at(-1).json.response_format.image_size, "4K");
    console.log("✅ google adapter: Interactions API (response_format image, steps[].content[] image), ราคาจากโทเคน/ตาราง, 429 ลองใหม่, ไม่มีภาพ/failed");

    // stability (multipart)
    const stab = cfgOf({ IMAGE_PROVIDER: "stability", STABILITY_API_KEY: "sk-stab-00000000" });
    plan.push({ status: 200, body: { image: pngB64, finish_reason: "SUCCESS", seed: 42 } });
    const s = await I.generateImage({ prompt: "poster", size: "landscape", style: "anime", cfg: stab });
    assert.equal(s.provider, "stability"); assert.equal(s.costUsd, 0.03); assert.equal(s.meta.seed, 42); assert.equal(s.meta.endpoint, "core");
    const sq = seen.at(-1);
    assert.equal(sq.path, "/v2beta/stable-image/generate/core"); assert.equal(sq.headers.authorization, "Bearer sk-stab-00000000"); assert.equal(sq.headers.accept, "application/json");
    assert.ok(sq.ct.startsWith("multipart/form-data"), "ต้องส่ง multipart: " + sq.ct);
    assert.match(sq.raw, /name="prompt"\r\n\r\nposter\r\n/); assert.match(sq.raw, /name="aspect_ratio"\r\n\r\n3:2\r\n/); assert.match(sq.raw, /name="output_format"\r\n\r\npng\r\n/); assert.match(sq.raw, /name="style_preset"\r\n\r\nanime\r\n/);
    plan.push({ status: 200, body: { image: pngB64, finish_reason: "CONTENT_FILTERED", seed: 1 } });
    await assert.rejects(I.generateImage({ prompt: "p", cfg: cfgOf({ IMAGE_PROVIDER: "stability", STABILITY_API_KEY: "sk-stab-00000000", IMAGE_ATTEMPTS: "1" }) }), (e) => e.code === "filtered");
    plan.push({ status: 200, body: { image: pngB64, finish_reason: "SUCCESS" } });
    const s2 = await I.generateImage({ prompt: "p", cfg: cfgOf({ IMAGE_PROVIDER: "stability", STABILITY_API_KEY: "sk-stab-00000000", IMAGE_MODEL: "sd3.5-large-turbo" }) });
    assert.equal(s2.costUsd, 0.04); assert.equal(seen.at(-1).path, "/v2beta/stable-image/generate/sd3"); assert.match(seen.at(-1).raw, /name="model"\r\n\r\nsd3\.5-large-turbo\r\n/);
    plan.push({ status: 403, body: { id: "x", name: "content_moderation", errors: ["flagged"] } });
    await assert.rejects(I.generateImage({ prompt: "p", cfg: stab }), (e) => e.status === 403 && /flagged/.test(e.message));
    console.log("✅ stability adapter: multipart core/sd3 (prompt/aspect/style_preset/model), accept json, CONTENT_FILTERED, 403 moderation");
  } finally {
    server.closeAllConnections?.();
    await new Promise((ok) => server.close(ok));
  }
}

// ---------- 6) deliverables: บันทึกไฟล์ + manifest + เสิร์ฟอย่างปลอดภัย (workspace และโปรเจกต์) ----------
{
  const job = { id: "job-unit-1", project: null, goal: "ขายการ์ด" };
  const task = { id: "task-1", title: "สร้างภาพโปสเตอร์" }, agent = { id: "mkt-1", name: "ริน" };
  const buf = I.placeholderPng("a", "square").buffer;
  const e1 = D.saveDeliverable({ job, task, agent, buffer: buf, ext: "png", name: "Poster Main!!", prompt: "a poster", size: "square", provider: "placeholder", model: "sim", placeholder: true, width: 1024, height: 1024 });
  const e2 = D.saveDeliverable({ job, task, agent, buffer: buf, ext: "png", name: "poster-main", prompt: "second" });
  assert.equal(e1.path, "files/poster-main.png"); assert.equal(e2.path, "files/poster-main-2.png", "ชื่อซ้ำ → ต่อ -2");
  assert.equal(e1.url, "/api/jobs/job-unit-1/files/files/poster-main.png"); assert.equal(e1.mime, "image/png"); assert.equal(e1.bytes, buf.length); assert.equal(e1.sha256.length, 64); assert.equal(e1.taskId, "task-1"); assert.equal(e1.agentName, "ริน");
  const out = D.jobOutDir(job);
  assert.equal(out.kind, "workspace"); assert.ok(out.abs.startsWith(path.join(TMP, "data")));
  assert.ok(fs.existsSync(path.join(out.abs, "files", "poster-main.png")));
  const m = D.readManifest(out.abs);
  assert.equal(m.jobId, "job-unit-1"); assert.deepEqual(m.files.map((f) => f.path), ["files/poster-main.png", "files/poster-main-2.png"]); assert.equal(m.files[0].sha256, e1.sha256); assert.equal(m.files[0].url, undefined);
  assert.equal(D.listDeliverables(job).length, 2);
  const f = D.resolveJobFile(job, "files/poster-main.png");
  assert.equal(f.contentType, "image/png"); assert.equal(f.size, buf.length);
  assert.equal(D.resolveJobFile(job, "manifest.json").contentType, "application/json; charset=utf-8");
  for (const bad of ["../x", "files/../../../x", "C:/x", "/etc/passwd", "files\\..\\..\\x"]) assert.throws(() => D.resolveJobFile(job, bad), (e) => e.status === 400, "ต้องปฏิเสธ: " + bad);
  assert.throws(() => D.resolveJobFile(job, ".env"), (e) => e.status === 403);
  assert.throws(() => D.resolveJobFile(job, "files/none.png"), (e) => e.status === 404);
  assert.throws(() => D.resolveJobFile(job, "files"), (e) => e.status === 404, "โฟลเดอร์ไม่ใช่ไฟล์");
  assert.throws(() => D.resolveJobFile({ id: "job-none", project: null }, "x"), (e) => e.status === 404);
  assert.equal(D.safeFileName("โปสเตอร์ Pokémon!.png"), "pokemon"); assert.equal(D.safeFileName("   "), "file"); assert.equal(D.nameFromPrompt("Promotional poster for Pokemon TCG card sale 20% off"), "promotional-poster-for-pokemon-tcg-card");
  assert.throws(() => D.saveDeliverable({ job, buffer: Buffer.alloc(0) }), /ไม่มีข้อมูล/);
  // โปรเจกต์ (ไม่มี job context → คำนวณจาก pack ที่ลงทะเบียน)
  const root = path.join(TMP, "ImgProj"); fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, "README.md"), "# ImgProj\n", "utf8");
  P.initPack(root, { id: "imgproj", register: true });
  const pj = { id: "job-unit-2", project: "imgproj", goal: "g" };
  const pe = D.saveDeliverable({ job: pj, buffer: buf, ext: "png", name: "banner" });
  assert.ok(fs.existsSync(path.join(root, ".grock", "out", "job-unit-2", "files", "banner.png")));
  assert.equal(D.jobOutDir(pj).kind, "project"); assert.equal(D.resolveJobFile(pj, pe.path).size, buf.length);
  assert.equal(D.jobOutDir({ id: "job-unit-9", project: "no-such-project" }), null);
  const md = D.deliverablesMarkdown([e1]);
  assert.match(md, /^## ไฟล์ที่สร้าง\n\n!\[poster-main\.png\]\(files\/poster-main\.png\)/); assert.match(md, /placeholder \(sim\)/); assert.match(md, /prompt: a poster/);
  console.log("✅ deliverables: files/ + manifest.json (ชื่อปลอดภัย/ไม่ซ้ำ), resolveJobFile กัน ../ ไดรฟ์ ไฟล์ค่าลับ, workspace (data/out) และโปรเจกต์ (.grock/out)");
}

// ---------- 7) createImageTool: จำกัดจำนวนต่องาน + audit ผ่าน onProgress ----------
{
  const agent = { id: "mkt-1", name: "ริน", nick: "ริน", role: "marketer", model: "claude-sonnet-5-5", toolsEnabled: true, duties: "d" };
  const task = { id: "task-u1", jobId: "job-unit-3", title: "สร้างภาพโปสเตอร์", role: "marketer" };
  const progress = [];
  const tool = E.createImageTool({ agent, task, context: { goal: "ขายการ์ด" }, onProgress: (p) => progress.push(p), sim: true, cfg: { ...I.imageConfig({}), maxPerTask: 2 } });
  assert.equal(tool.def.name, "generate_image"); assert.ok(tool.def.input_schema.properties.prompt);
  const r1 = await tool.def.run({ prompt: "a poster", size: "portrait", filename: "poster-1" }, {});
  assert.ok(!r1.is_error); assert.equal(r1.data.file.path, "files/poster-1.png"); assert.match(r1.content, /บันทึกภาพแล้ว: files\/poster-1\.png \(1024×1536/); assert.match(r1.content, /placeholder/); assert.match(r1.content, /1\/2 ภาพ/);
  const r2 = await tool.def.run({ prompt: "b", size: "wide" }, {});
  assert.ok(!r2.is_error); assert.equal(r2.data.file.width, 1920);
  const r3 = await tool.def.run({ prompt: "c" }, {});
  assert.equal(r3.is_error, true); assert.match(r3.content, /ครบ 2 ภาพแล้ว \(นับรวมรอบก่อน\)/);
  assert.equal((await tool.def.run({ prompt: "" }, {})).is_error, true);
  assert.equal(tool.files.length, 2); assert.equal(tool.count, 2); assert.deepEqual(tool.usage(), { requests: 2, imageUsd: 0 });
  const fileNotes = progress.filter((p) => p.toolFile);
  assert.equal(fileNotes.length, 2); assert.match(fileNotes[0].note, /สร้างภาพ "a poster" → files\/poster-1\.png/); assert.equal(fileNotes[0].toolFile.jobId, "job-unit-3");
  assert.ok(progress.some((p) => p.level === "warn" && /เกินจำนวน 2 ภาพต่องาน/.test(p.note)), "ปฏิเสธเกินโควตาต้องลง audit");
  assert.ok(fs.existsSync(path.join(TMP, "data", "out", "job-unit-3", "files", "poster-1.png")));
  console.log("✅ createImageTool: จำกัด IMAGE_MAX_PER_TASK, audit note + toolFile, ไฟล์ลง data/out/<jobId>/files");
}

// ---------- 8) สิทธิ์ต่อตำแหน่ง/คน/โปรเจกต์: imageToolAllowed, buildSystem, project.json tools ----------
{
  const mk = (role, extra = {}) => ({ id: `${role}-x`, name: role, nick: role, role, model: "claude-sonnet-5-5", toolsEnabled: true, duties: "d", ...extra });
  const proj = (pack) => ({ pack, name: pack.name, system: "brief", brief: "brief", roleInstructions: "", placement: "user", data: "", qa: pack.config.qa, files: [] }); // รูปเดียวกับ orchestrator.projectFor
  const task = { id: "t", jobId: "j", title: "สร้างภาพ", role: "marketer" };
  assert.equal(A.imageToolAllowed("marketer"), true); assert.equal(A.imageToolAllowed("engineer"), true); assert.equal(A.imageToolAllowed("researcher"), false); assert.equal(A.imageToolAllowed("reviewer"), false);
  const s1 = E.buildSystem(mk("marketer"), task, { goal: "g" });
  assert.equal(s1.imageTool, true); assert.ok(JSON.stringify(s1.blocks).includes("generate_image"), "system prompt ต้องมีคำแนะนำเครื่องมือสร้างภาพ"); assert.deepEqual(s1.tools.map((t) => t.name), ["web_search", "web_fetch"]);
  const s2 = E.buildSystem(mk("researcher"), { ...task, role: "researcher" }, { goal: "g" });
  assert.equal(s2.imageTool, false); assert.ok(!JSON.stringify(s2.blocks).includes("generate_image"));
  assert.equal(E.buildSystem(mk("marketer", { toolsEnabled: false }), task, { goal: "g" }).imageTool, false, "ปิดเครื่องมือต่อคน (⚙ ตั้งค่า AI)");
  // allowlist เฉพาะโปรเจกต์ (toolAllow จาก effectiveAgent)
  const s3 = E.buildSystem(mk("marketer", { toolAllow: ["generate_image"] }), task, { goal: "g" });
  assert.equal(s3.imageTool, true); assert.deepEqual(s3.tools, [], "allowlist ไม่มี web_* → ตัด server tools ออก");
  assert.equal(E.buildSystem(mk("marketer", { toolAllow: ["web_search"] }), task, { goal: "g" }).imageTool, false);
  assert.equal(E.buildSystem(mk("coder", { toolAllow: ["code_execution", "generate_image"] }), { ...task, role: "coder" }, { goal: "g" }).imageTool, true, "เปิดให้ตำแหน่งอื่นผ่าน roles.<role>.tools ได้");
  // env: IMAGE_TOOL_ROLES / IMAGE_TOOL=0
  process.env.IMAGE_TOOL_ROLES = "engineer";
  assert.equal(A.imageToolAllowed("marketer"), false); assert.equal(A.imageToolAllowed("engineer"), true);
  delete process.env.IMAGE_TOOL_ROLES;
  process.env.IMAGE_TOOL = "0";
  assert.equal(A.imageToolAllowed("marketer"), false); assert.equal(E.buildSystem(mk("marketer"), task, { goal: "g" }).imageTool, false);
  delete process.env.IMAGE_TOOL;
  // project.json: tools.image=false ปิดทั้งโปรเจกต์, roles.<role>.tools allowlist (+ คีย์/ชื่อที่ไม่รู้จักถูกเตือนและข้าม)
  const root = path.join(TMP, "ToolProj"); fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, "README.md"), "# T\n", "utf8");
  P.initPack(root, { id: "toolproj", register: true });
  const write = (cfg) => { fs.writeFileSync(path.join(root, ".grock", "project.json"), JSON.stringify(cfg), "utf8"); return P.loadPack("toolproj", { force: true }); };
  const pk = write({ tools: { image: false, foo: 1 }, roles: { marketer: { tools: ["web_search", "generate_image", "bogus"] }, coder: { tools: "x" } } });
  assert.equal(pk.config.tools.image, false); assert.deepEqual(pk.config.roles.marketer.tools, ["web_search", "generate_image"]); assert.equal(pk.config.roles.coder.tools, undefined);
  assert.ok(pk.warnings.some((w) => /tools: ไม่รู้จักคีย์ "foo"/.test(w)) && pk.warnings.some((w) => /bogus/.test(w)) && pk.warnings.some((w) => /roles\.coder: tools ต้องเป็นอาร์เรย์/.test(w)), JSON.stringify(pk.warnings));
  assert.equal(A.imageToolAllowed("marketer", pk), false, "tools.image=false ปิดแม้ roles อนุญาต");
  assert.equal(E.buildSystem(P.effectiveAgent(mk("marketer"), pk), task, { goal: "g", project: proj(pk) }).imageTool, false);
  const pk2 = write({ roles: { marketer: { tools: ["web_fetch"] }, coder: { tools: ["generate_image"] } }, tools: { image: true } });
  assert.equal(pk2.config.tools.image, true);
  const effM = P.effectiveAgent(mk("marketer"), pk2);
  assert.deepEqual(effM.toolAllow, ["web_fetch"]); assert.ok(effM.projectOverrides.includes("tools"));
  const sm = E.buildSystem(effM, task, { goal: "g", project: proj(pk2) });
  assert.equal(sm.imageTool, false); assert.deepEqual(sm.tools.map((t) => t.name), ["web_fetch"]);
  assert.equal(E.buildSystem(P.effectiveAgent(mk("coder"), pk2), { ...task, role: "coder" }, { goal: "g", project: proj(pk2) }).imageTool, true);
  assert.equal(A.imageToolAllowed("marketer", pk2), false); assert.equal(A.imageToolAllowed("engineer", pk2), true, "ตำแหน่งที่ไม่ได้ตั้ง allowlist ใช้ค่ากลาง");
  const pk3 = write({ tools: "nope" });
  assert.equal(pk3.config.tools.image, true); assert.ok(pk3.warnings.some((w) => /tools ต้องเป็น object/.test(w)));
  assert.equal(JSON.stringify(E.simPlanTasks("ช่วยสร้างรูปโปสเตอร์ขายการ์ด")).includes("สร้างภาพโปสเตอร์"), true, "แผนจำลองเพิ่มงานสร้างภาพเมื่อโจทย์ต้องการภาพ");
  assert.equal(JSON.stringify(E.simPlanTasks("วางแผนนำ AI มาใช้ในฝ่ายบริการลูกค้า")).includes("สร้างภาพ"), false);
  console.log("✅ สิทธิ์: IMAGE_TOOL_ROLES / IMAGE_TOOL=0 / ปิดต่อคน / project.json tools.image + roles.<role>.tools (allowlist ตัด server tools ด้วย) / แผนจำลองเพิ่มงานภาพ");
}

// ---------- 9) โหมด SIM: คำขอภาพอย่างเดียว → แผนสั้น, ชนิดภาพ → prompt/ขนาด/ไฟล์, ลิขสิทธิ์, ภาพจำลองไม่มีกล่อง ▮ ----------
{
  // แผนสั้น: นักการตลาดสร้างภาพ 1 งาน + QA ตรวจงานนั้น
  for (const [goal, kind] of [["สร้างภาพการ์ตูน โปรเกมอนหนึ่งภาพ", "การ์ตูน"], ["วาดภาพแมวนอนบนโซฟา", "การ์ตูน"], ["ช่วยสร้างรูปโปสเตอร์สำหรับขายสินค้า Card Pokemon TCG", "โปสเตอร์"], ["ออกแบบโลโก้ร้านกาแฟ", "โลโก้"], ["ทำแบนเนอร์เว็บร้านขนม", "แบนเนอร์"], ["สร้างภาพประกอบบทความเรื่องฝน", null], ["Draw a cute robot mascot", "การ์ตูน"]]) {
    const t = E.simPlanTasks(goal);
    if (kind === null) { assert.ok(t.length > 2, `"${goal}" มีคำว่าบทความ → ไม่ใช่ภาพอย่างเดียว`); continue; }
    assert.deepEqual(t.map((x) => x.role), ["marketer", "reviewer"], `แผนสั้นของ "${goal}": ${t.map((x) => x.title).join(" | ")}`);
    assert.ok(t[0].title.startsWith(`สร้างภาพ${kind}:`), t[0].title); assert.ok(E.IMAGE_INTENT_RE.test(t[0].title), "ชื่องานต้องเข้า IMAGE_INTENT_RE ให้เครื่องมือทำงาน");
    assert.equal(t[1].reviewOf, 0); assert.deepEqual(t[1].dependsOn, [0]); assert.equal(t[0].assignee, "mkt-1");
    assert.equal(E.isImageOnlyGoal(goal), true);
  }
  for (const goal of ["วางแผนการตลาดและทำโปสเตอร์โปรโมทร้านกาแฟ", "วิเคราะห์คู่แข่งแล้วออกแบบโลโก้", "ทำเว็บไซต์ขายของพร้อมแบนเนอร์"]) {
    const t = E.simPlanTasks(goal);
    assert.equal(E.isImageOnlyGoal(goal), false, goal);
    assert.ok(t.length >= 5 && t.some((x) => x.role === "researcher") && t.some((x) => /^สร้างภาพ/.test(x.title) && x.role === "marketer"), `คำขอผสมยังได้แผนเต็ม + งานภาพ: ${goal}`);
  }
  assert.equal(E.isImageOnlyGoal("วางแผนนำ AI มาใช้ในฝ่ายบริการลูกค้า"), false);
  // ชนิดภาพ
  assert.equal(E.imageKindOf("สร้างภาพการ์ตูน"), "cartoon"); assert.equal(E.imageKindOf("โปสเตอร์/แบนเนอร์"), "poster"); assert.equal(E.imageKindOf("ปกเพจเฟซบุ๊ก"), "banner");
  assert.equal(E.imageKindOf("โลโก้การ์ตูน"), "logo"); assert.equal(E.imageKindOf("ภาพวิวทะเล"), "illustration"); assert.equal(E.imageKindOf("anime girl"), "cartoon");
  const spec = (goal) => E.simImagePrompt(goal, E.simPlanTasks(goal)[0]);
  const c = spec("สร้างภาพการ์ตูน โปรเกมอนหนึ่งภาพ");
  assert.equal(c.kind, "cartoon"); assert.equal(c.size, "square"); assert.equal(c.style, "cartoon"); assert.equal(c.filename, "cartoon-main");
  assert.match(c.prompt, /^cute cartoon illustration of:/); assert.ok(!/price tag|call-to-action/i.test(c.prompt), "การ์ตูนต้องไม่มีป้ายราคา/CTA");
  assert.match(c.prompt, /ORIGINAL character design/); assert.match(c.prompt, /not an existing copyrighted/);
  const cat = spec("วาดภาพแมวนอนบนโซฟา");
  assert.ok(!/ORIGINAL/.test(cat.prompt) && /no third-party logos or characters$/.test(cat.prompt), "ไม่มีชื่อแฟรนไชส์ → ข้อความกันลิขสิทธิ์แบบปกติ");
  const p = spec("ช่วยสร้างรูปโปสเตอร์สำหรับขายสินค้า Card Pokemon TCG");
  assert.equal(p.kind, "poster"); assert.equal(p.size, "portrait"); assert.equal(p.filename, "poster-main"); assert.match(p.prompt, /^promotional poster for:.*price tag/); assert.match(p.prompt, /ORIGINAL/);
  assert.deepEqual([spec("ออกแบบโลโก้ร้านกาแฟ").size, spec("ออกแบบโลโก้ร้านกาแฟ").filename], ["square", "logo-main"]);
  assert.deepEqual([spec("ทำแบนเนอร์เว็บร้านขนม").size, spec("ทำแบนเนอร์เว็บร้านขนม").filename], ["wide", "banner-main"]);
  // ภาพจำลอง: ข้อความไทย → [TH], เครื่องหมายพิมพ์ → ASCII, ไม่มีอักขระนอก ASCII เหลือ
  const d = I.displayText("cute cartoon of: สร้างภาพการ์ตูน โปรเกมอนหนึ่งภาพ — bold, Pokémon’s “café” … 2–3 colors ฿99");
  assert.equal(d.thai, true);
  assert.equal(d.text, "cute cartoon of: [TH] - bold, Pokemon's \"cafe\" ... 2-3 colors THB99");
  assert.ok(/^[\x20-\x7e]*$/.test(d.text));
  assert.deepEqual(I.displayText("plain ascii"), { text: "plain ascii", thai: false });
  assert.equal(I.displayText("ภาษาไทย English ภาษาไทยอีก").text, "[TH] English [TH]", "แต่ละช่วงภาษาไทยเป็น [TH] หนึ่งครั้ง");
  const ph1 = I.placeholderPng(c.prompt, c.size, { style: c.style });
  assert.deepEqual(I.pngSize(ph1.buffer), { width: 1024, height: 1024 });
  assert.ok(I.placeholderPng(c.prompt, c.size, { style: c.style }).buffer.equals(ph1.buffer), "ยัง deterministic");
  console.log("✅ SIM: คำขอภาพอย่างเดียว → นักการตลาด + QA, คำขอผสม → แผนเต็ม + งานภาพ, ชนิดภาพ → prompt/ขนาด/สไตล์/ไฟล์, แฟรนไชส์ → ORIGINAL, displayText ไทย → [TH] ไม่มีกล่อง");
}

// ---------- 10) ทำใหม่หลัง QA: นับภาพรวมทุกรอบ, ใช้ภาพเดิม, QA เห็นภาพจริง, ผลตรวจจำลองของงานภาพ ----------
{
  const cfg2 = { ...I.imageConfig(), maxPerTask: 2 };
  const job = ST.createJob("สร้างภาพการ์ตูนแมว");
  const task = { id: "task-redo-1", jobId: job.id, title: "สร้างภาพการ์ตูน: แมว", role: "marketer", deliverables: [] };
  const agent = { id: "mkt-1", name: "ริน" };
  // รอบแรกสร้าง 1 ภาพ → ไฟล์จริง + task.deliverables (ผู้ประสานงานต่อท้ายให้ในระบบจริง)
  const t1 = E.createImageTool({ agent, task, context: { goal: job.goal }, sim: true, cfg: cfg2 });
  const r1 = await t1.def.run({ prompt: "cute cartoon cat, original character", size: "square", filename: "cat" });
  assert.ok(!r1.is_error); task.deliverables.push(r1.data.file);
  assert.match(r1.content, /ใช้ไปแล้ว 1\/2 ภาพ \(รวมทุกรอบของงานนี้\)/); assert.deepEqual(t1.usage(), { requests: 1, imageUsd: 0 });
  // MCP ภาพไม่นับ
  task.deliverables.push({ kind: "image", provider: "mcp:playwright", path: "files/shot.png" });
  assert.deepEqual(E.imageFilesOf(task).map((f) => f.path), [r1.data.file.path]);
  // รอบที่ 2: เครื่องมือใหม่เริ่มนับจาก 1 → สร้างได้อีก 1 แล้วเกิน
  const t2 = E.createImageTool({ agent, task, context: { goal: job.goal }, sim: true, cfg: cfg2 });
  assert.equal(t2.count, 1);
  const r2 = await t2.def.run({ prompt: "cute cartoon cat v2", size: "square", filename: "cat" });
  assert.ok(!r2.is_error); assert.match(r2.content, /ใช้ไปแล้ว 2\/2/);
  const r3 = await t2.def.run({ prompt: "cute cartoon cat v3", size: "square" });
  assert.equal(r3.is_error, true); assert.match(r3.content, /ครบ 2 ภาพแล้ว \(นับรวมรอบก่อน\)/);
  assert.deepEqual(t2.usage(), { requests: 1, imageUsd: 0 }, "ค่าใช้จ่ายรอบนี้นับเฉพาะภาพที่สร้างในรอบนี้");
  task.deliverables.push(r2.data.file);
  // นโยบาย
  const base = { deliverables: [r1.data.file] };
  assert.equal(E.imagePolicy(base, cfg2).reason, "first", "ยังไม่มี feedback = รอบปกติ");
  assert.equal(E.imagePolicy({ deliverables: [] , feedback: "x" }, cfg2).reason, "first", "ไม่มีภาพเดิม → สร้างได้");
  let p = E.imagePolicy({ ...base, feedback: "1. ควรเสนอแคปชัน", review: { redoImage: false } }, cfg2);
  assert.equal(p.allowNew, false); assert.equal(p.reason, "reuse"); assert.equal(p.prior.length, 1);
  p = E.imagePolicy({ ...base, feedback: "1. ควรเสนอแคปชัน", review: { redoImage: true } }, cfg2);
  assert.equal(p.reason, "redo"); assert.equal(p.remaining, 1); assert.equal(p.allowNew, true);
  assert.equal(E.imagePolicy({ ...base, feedback: "1. โทนสีจืดเกินไป", review: { score: 50 } }, cfg2).reason, "redo", "ไม่มี redoImage → ดูคำใน feedback (สี = เกี่ยวกับภาพ)");
  assert.equal(E.imagePolicy({ ...base, feedback: "1. ควรเพิ่มแคปชันอีก 2 แบบ", review: {} }, cfg2).reason, "reuse", "feedback ไม่เกี่ยวกับภาพ → ใช้ภาพเดิม");
  p = E.imagePolicy({ deliverables: [r1.data.file, r2.data.file], feedback: "x", review: { redoImage: true } }, cfg2);
  assert.equal(p.reason, "quota"); assert.equal(p.allowNew, false);
  assert.equal(E.feedbackNeedsNewImage({ feedback: "background too busy" }), true); assert.equal(E.feedbackNeedsNewImage({ feedback: "add a caption" }), false);
  // QA เห็นภาพจริง
  const ib = E.reviewImageBlocks(job, [r1.data.file, r2.data.file, { path: "files/none.png", mime: "image/png", width: 1, height: 1 }, { path: "files/x.svg", mime: "image/svg+xml" }]);
  assert.deepEqual(ib.used, [r2.data.file.path], "max 3 ล่าสุด: ตัดภาพแรก, ไฟล์ไม่มี/ชนิดไม่รองรับถูกข้าม");
  assert.equal(ib.skipped.length, 2); assert.ok(ib.skipped.some((s) => /svg/.test(s.reason)) && ib.skipped.some((s) => s.path === "files/none.png"));
  const ib2 = E.reviewImageBlocks(job, [r1.data.file]);
  assert.equal(ib2.blocks.length, 2); assert.equal(ib2.blocks[0].type, "text"); assert.match(ib2.blocks[0].text, /^ภาพ files\/cat/);
  assert.equal(ib2.blocks[1].type, "image"); assert.equal(ib2.blocks[1].source.type, "base64"); assert.equal(ib2.blocks[1].source.media_type, "image/png");
  assert.ok(Buffer.from(ib2.blocks[1].source.data, "base64").subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "เป็น PNG จริงจากดิสก์");
  assert.deepEqual(E.reviewImageBlocks(job, [r1.data.file], { maxBytes: 100 }).used, [], "ไฟล์ใหญ่เกิน → ข้าม");
  assert.deepEqual(E.reviewImageBlocks(null, [r1.data.file]).blocks, []);
  // ผลตรวจจำลองของงานภาพ
  process.env.SIM_QA_PASS = "0"; process.env.SIM_QA_REDO_IMAGE = "0";
  let rv = E.simReview({ reviewTarget: { title: "สร้างภาพการ์ตูน", attempts: 1, files: [r1.data.file] } });
  assert.equal(rv.approved, false); assert.equal(rv.redoImage, false); assert.match(rv.summary, /ตรวจจากภาพ files\/cat/); assert.match(rv.summary, /ใช้ภาพเดิมได้/);
  assert.ok(!/สี|องค์ประกอบ|พื้นหลัง/.test(rv.feedback), "เหตุผลแบบแก้ข้อความ: " + rv.feedback);
  process.env.SIM_QA_REDO_IMAGE = "1";
  rv = E.simReview({ reviewTarget: { title: "x", attempts: 1, files: [r1.data.file] } });
  assert.equal(rv.redoImage, true); assert.match(rv.summary, /ต้องวาดภาพใหม่/);
  rv = E.simReview({ reviewTarget: { title: "x", attempts: 1 } });
  assert.equal(rv.redoImage, false, "งานไม่มีภาพ → redoImage false");
  process.env.SIM_QA_PASS = "1";
  assert.equal(E.simReview({ reviewTarget: { title: "x", attempts: 1, files: [r1.data.file] } }).approved, true);
  delete process.env.SIM_QA_PASS; delete process.env.SIM_QA_REDO_IMAGE;
  console.log("✅ ทำใหม่หลัง QA: เพดานภาพรวมทุกรอบ (usage นับเฉพาะรอบนี้), imagePolicy first/redo/reuse/quota, QA ได้ภาพจริง (base64 PNG, ล่าสุด 3, ข้ามไฟล์ใหญ่/ไม่มี/ไม่รองรับ), simReview redoImage + SIM_QA_PASS/SIM_QA_REDO_IMAGE");
}

console.log("\ntest-image ผ่านทั้งหมด");
