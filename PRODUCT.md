# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

ผู้ใช้หลักคือเจ้าของทีม AI คนเดียว (ยืนยันโดยผู้ใช้ 22 ต.ค. 2026) — เป็นผู้ควบคุม (operator) ที่รู้ศัพท์ SIM/LIVE, โมเดล Claude, effort และต้นทุนโทเคนอยู่แล้ว ใช้ภาษาไทยเป็นหลัก
สถานการณ์ใช้งานที่บ่อยที่สุด: **นั่งเฝ้าบนเดสก์ท็อประหว่างที่โจทย์กำลังวิ่ง** — สั่งโจทย์แล้วดูทีมทำงานสด ๆ จนเสร็จ อ่านสถานะ/ผลงานทีละงาน และตัดสินใจเมื่อระบบต้องการมนุษย์ (อนุมัติ patch, อนุมัติ push, ส่งต่อ/ยกเลิก/ทำใหม่)
สถานการณ์รอง (จากเอกสาร docs/10, docs/11 — ผู้ใช้ไม่ได้เลือกเป็นสถานการณ์หลัก): เปิดจากมือถือผ่าน Cloudflare Tunnel + ล็อกอินโทเคน, สั่งโจทย์จาก Telegram ผ่าน Hermes แล้วมาดูผลย้อนหลัง

## Product Purpose

ศูนย์ควบคุมพนักงาน AI (AI Workforce Control Center) — หน้าเว็บเดียวที่ผู้ควบคุมมอบหมายโจทย์ให้ทีม AI 7 ตำแหน่ง (กัปตัน/ผู้จัดการโครงการ 1 + ผู้เชี่ยวชาญ 6: การตลาด, วิจัย, การเงิน/กลยุทธ์, วิศวกร AI, นักพัฒนา, QA & Compliance) แล้วเห็นทุกอย่างสด: กัปตันวางแผน แตกงาน มอบหมายตามหน้าที่ ทีมทำงานคู่ขนาน QA ตรวจและส่งกลับแก้ (≤ 3 รอบ) กัปตันรวบรวมผลลัพธ์สุดท้าย
สำเร็จ = ผู้ควบคุมรู้ในพริบตาว่าใครกำลังทำอะไร อะไรรอการตัดสินใจของตน วันนี้ใช้เงินไปเท่าไร และได้ผลงาน (result.md, tasks/*.md, ไฟล์ภาพ, patch) ที่เอาไปใช้ต่อได้

## Positioning

- ทุกการเคลื่อนไหวบนหน้า (รวมตัวละครในออฟฟิศ 3 มิติ) มาจาก event จริงของเซิร์ฟเวอร์ ไม่มีพฤติกรรมสุ่ม — ฉากคือมุมมองของสถานะ ไม่ใช่ของเล่น
- 1 พนักงาน = 1 งาน ณ เวลาหนึ่ง จึงเห็นคอขวดและคนว่างได้ทันที; งานมี dependency, QA เป็นด่านคุณภาพ, ส่งต่อ (handoff) ทั้งอัตโนมัติและด้วยมือ
- ไทม์ไลน์ 5 ขั้นต่องาน "สั่งงาน → รับงาน → กำลังทำ → ตรวจ QA → เสร็จ" คือภาษาสถานะเดียวที่ใช้ทั้งหน้า
- ใช้ได้ทันทีในโหมดจำลอง (sim) โดยไม่มีคีย์ และสลับเป็น live (เรียก Claude จริง มีค่าใช้จ่าย) ได้
- "เครื่องมือที่แตะของจริงต้องมีด่านอนุมัติ": Developer แก้ไฟล์จริงผ่าน Claude Code headless ใน sandbox → patch รออนุมัติ; ผลงานขึ้น GitHub เป็น branch `grock/<jobId>` ต่อเมื่อผู้ควบคุมกด Push

## Operating Context

- เซิร์ฟเวอร์ Node 24 ESM (`server/`) รันบนเครื่องผู้ใช้ พอร์ต 3789 (เซิร์ฟเวอร์จริง มีล็อกอิน `DASHBOARD_TOKEN`) — แดชบอร์ดคือ `public/index.html` + `styles.css` + `app.js` (vanilla ไม่มี framework) รับเหตุการณ์ SSE จาก `/api/events` และเรียก REST `/api/*`
- ฉากออฟฟิศ 3 มิติ `public/office3d/` (three.js, ตัวละคร Mixamo ไม่เข้า git) ฝังเป็น iframe `?embed=1&theme=…` คุยกับหน้าแม่ด้วย postMessage (select/screen/portraits/ready) และต่อ SSE ของตัวเอง
- ภาพแทนตัวของแต่ละคน = ใบหน้าที่ฉาก 3 มิติเรนเดอร์จากโมเดล (หรือไฟล์ `office3d/portraits/<jobId>.png` ที่ผู้ใช้วาง) — ไม่มีทั้งสองอย่างจึงใช้อีโมจิประจำตำแหน่ง
- โหมด `sim`: จำลองเฟส/เครื่องมือ/คะแนน QA ปรับความเร็วได้ · โหมด `live`: Anthropic SDK streaming + server tools (web search, web fetch, code execution) + client tool `generate_image`; ราคาโมเดลใน `server/agents.js` (`PRICING`) และต้นทุนต่อโจทย์แสดงสด; งบต่อโจทย์ `budget.maxUsdPerJob` / `MAX_USD_PER_JOB`
- Project Pack (`.grock/` ในโปรเจกต์อื่น): เลือกโปรเจกต์ข้างช่องโจทย์ → ผลงานไปอยู่ที่ `<โปรเจกต์>/.grock/out/<jobId>/`; ไม่มีโปรเจกต์ → `data/out/<jobId>/`
- ออนไลน์: ล็อกอินโทเคน (`/login`, คุกกี้; 401 จาก API → พาไปหน้า login), ผลงานขึ้น R2/S3, สถานะถาวร SQLite (โจทย์ที่ค้างตอนรีสตาร์ตกลายเป็น failed พร้อมป้าย "หลังรีสตาร์ต"), webhook แจ้งผลไป Hermes/Telegram
- ตั้งค่าต่อคน (ชื่อ, ชื่อเล่น, หน้าที่, โมเดล, ความลึก, เครื่องมือ) บันทึกลง `data/team.json` ผ่าน `POST /api/agents/:id/config` — ชื่อมีผลทันที โมเดล/ความลึก/เครื่องมือมีผลกับงานถัดไป (โหมด live)

## Capabilities and Constraints

- หน้าเว็บต้องคงสัญญาเดิมทั้งหมด: SSE handlers, `api()` และ endpoint ที่เรียก (jobs, demo, mode, settings, agents/:id/config|pause|resume, tasks/:id/cancel|retry|handoff|apply|reject, jobs/:id/push|push/reject, portraits, logout), การฝัง iframe office3d + postMessage — ฝั่ง `server/` และ `public/office3d/` ไม่ถูกออกแบบใหม่
- ข้อมูลที่หน้าเว็บมี (จาก snapshot/event): agents (id, name, nick, role, roleLabel, color, emoji, jobId, model, effort, toolsEnabled, tools, duties, status, currentTaskId, phase, activeTool, metrics, computed), tasks (status, assignedTo, progress, phase, history, review, usage, toolCalls, patch, deliverables), jobs (goal, status, taskIds, result, costUsd, durationMs, outputDir, project, source, requestedBy, storage, git, webhook, deliverables), totals, settings.speed, mode, online.auth, allowedModels, projects
- ข้อมูลที่ **ไม่มี** และห้ามแต่ง: ต้นทุนรายวันจากเซิร์ฟเวอร์ (คำนวณฝั่ง client จากโจทย์ที่สร้างวันนี้), ประวัติต้นทุนย้อนหลัง (เก็บตัวอย่างฝั่ง client), ค่าใช้จ่ายจริงของโหมด live กับ API จริง (README ระบุว่ายังไม่เคยทดสอบกับ API จริง — ตัวเลขประมาณการต่อโจทย์มาจาก docs/08 §5: กัปตัน Opus ≈ $0.3–0.6 + งานละ $0.1–0.4 บน Sonnet, QA ส่งกลับได้ถึง 3 รอบ; แม่แบบตั้งงบ $1.5–3)
- คำศัพท์: โจทย์ (job), งาน (task), มอบหมาย/ส่งต่อ (handoff), ตรวจ QA, patch รออนุมัติ, push, SIM/LIVE, กัปตัน, หน้าที่ (duties), ความลึก (effort)
- เทสต์ `npm test` (unit + e2e โหมด sim) ไม่พึ่ง DOM ของหน้าเว็บ แต่พึ่ง API/ไฟล์ผลงาน
- ยังไม่ตัดสินใจ: การแปลป้าย effort/model id เป็นคำไทย (คงค่าดิบตาม API)

## Brand Commitments

- ชื่อผลิตภัณฑ์: **AI Workforce Control Center — ศูนย์ควบคุมพนักงาน AI** (โฟลเดอร์/ชื่อเล่น "Grock Agent" ไม่ใช่ชื่อบนหน้า)
- ธีม Ragnarok Online อยู่ที่ **ตัวละคร 3 มิติเท่านั้น** (โมเดล Mixamo ที่แต่งตามอาชีพ Lord Knight/Sniper/Stalker/Professor/High Wizard/Whitesmith/High Priest) — ผู้ใช้ตัดชื่ออาชีพเกมและแผนที่มอร็อค 2 มิติออกจากหน้าแล้ว (22 ต.ค. 2026): `agent.jobId` (lord-knight, sniper, …) เป็นคีย์ภายในสำหรับไฟล์โมเดล/ภาพใบหน้าเท่านั้น **ห้ามแสดงเป็นป้ายบนแดชบอร์ด**
- สีประจำตำแหน่ง 7 สีจาก `server/agents.js`: กัปตัน #f5b942, การตลาด #4fa3ff, วิจัย #9b7dff, การเงิน #ff7eb6, วิศวกร AI #6cc4e0, นักพัฒนา #3dd598, QA #ffa552 — ใช้เป็นจุด/วงอวาตาร์/สีข้อมูล ไม่ใช่สีตัวอักษรบนพื้นขาว
- อวาตาร์ = ใบหน้าตัวละคร 3 มิติ; ฉากออฟฟิศ 3 มิติต้องยังอยู่ในหน้าหลัก (ย่อ/ยุบได้)
- ไทม์ไลน์ 5 ขั้น "สั่งงาน → รับงาน → กำลังทำ → ตรวจ QA → เสร็จ" เป็นท่าประจำ (signature) ของหน้า
- สำเนาภาษาไทยธรรมชาติ (ปุ่มบอกการกระทำ ข้อผิดพลาดบอกวิธีแก้) ตามที่มีอยู่
- ข้อจำกัดทางภาพที่ผู้ใช้ผูกไว้ (บันทึกโดยไม่ขยายความ): โทนสว่างแบบ Tabler (preview.tabler.io) — พื้นขาว/เทาอ่อน การ์ดขาว เส้นขอบบาง เงาเบา ไอคอนเส้นชุดเดียว (Tabler Icons) ตารางงานแบบ Planner ของ Tremor

## Evidence on Hand

- `docs/screenshot-overview.jpg` ภาพรวมหน้าเดิม (ธีมมืด) · รายงานวิจารณ์ `.impeccable/critique/2026-10-21T16-49-25Z__public-index-html.md` คะแนน 21/40
- โหมด sim สร้างโจทย์ตัวอย่างจริง (`POST /api/demo`) พร้อม patch จำลองและภาพ placeholder — ใช้เป็นข้อมูลสาธิตได้ ไม่ต้องแต่ง
- ไม่มี: ภาพหน้าจอโหมด live กับ API จริง, ตัวเลขต้นทุนจริง, ลูกค้า/คำรับรอง — ห้ามอ้าง

## Product Principles

1. สิ่งที่ต้องการมนุษย์ต้องใหญ่ที่สุด — patch/push ที่รออนุมัติ งานที่ล้มเหลว และต้นทุนวันนี้ มาก่อนตัวชี้วัดอื่น
2. ไม่แต่งสถานะ — ทุกตัวเลข ป้าย และการเคลื่อนไหวย้อนไปหา event จริงได้
3. อันตราย = ตั้งใจ — การกระทำที่เสียเงิน (LIVE) หรือย้อนไม่ได้ (ยกเลิก/หยุด/ปฏิเสธ) ต้องผ่านด่านยืนยันที่บอกผลลัพธ์
4. คุ้นมือก่อนสวย — รูปแบบแอดมินมาตรฐาน (แถบบน รายชื่อซ้าย แท็บ ตาราง drawer) แบรนด์อยู่ในรายละเอียด (อาชีพ RO, สี, ใบหน้า, ไทม์ไลน์ 5 ขั้น, ฉาก 3 มิติ)
5. อ่านได้ในพริบตาและด้วยคีย์บอร์ด — ทุกสิ่งที่คลิกได้ต้องโฟกัสได้ ตัวหนังสือ ≥ 12px ภาษาไทยอ่านออกบนจอ 1x

## Accessibility & Inclusion

ผู้ควบคุมต้องทำงานหลักได้ด้วยคีย์บอร์ดและ screen reader: เปิดรายละเอียดคน/งาน สลับแท็บ อนุมัติ/ยกเลิก ตั้งค่า (แถว/การ์ดเป็นปุ่มจริง, tabs ตาม ARIA pattern, dialog ย้าย/ขัง/คืนโฟกัส, progress มี role=progressbar) · อักษรไทย ≥ 12px · contrast ≥ 4.5:1 รวม placeholder · เคารพ prefers-reduced-motion · tap target ≥ 44px บนมือถือ
