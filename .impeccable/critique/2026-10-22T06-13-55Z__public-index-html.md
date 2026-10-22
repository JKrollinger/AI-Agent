---
target: แดชบอร์ดหลัก public/index.html (หลังออกแบบใหม่ Tabler light)
total_score: 31
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:C:\\Projects\\AI Agent\\Grock Agent\\.worktrees\\dashboard-tabler\\public\\index.html"
target_fingerprint: "sha256:c61fe35467e4e38fddad5176f3ae7cbcc862c59c174dbb6d05a7245c0bbe0efe"
target_path: "C:\\Projects\\AI Agent\\Grock Agent\\.worktrees\\dashboard-tabler\\public\\index.html"
timestamp: 2026-10-22T06-13-55Z
slug: public-index-html
---
Method: dual-agent (A: "A5: final scoring review" general-purpose agent · B: "B2: detector + browser evidence" general-purpose agent + in-page re-scan by the parent after the last fixes) — target public/index.html บน branch feat/dashboard-tabler (commit 39ecdcf) ทดสอบบนสำเนา sim ชั่วคราว http://127.0.0.1:3796 (LOG_EVENTS=0, STATE_DB=0) ที่ 1440×900 · 1009×609 (ขนาดจริงของเจ้าของ) · 390/375 มือถือ; รอบก่อนหน้า 4 รอบ (A1–A4 ระหว่างแก้) ได้ 27 / 28 / 27 / 28

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | pill โหมด/การเชื่อมต่อ, KPI 3 ใบ, chip ต่อแถว, progressbar, live region ครบ; toast ตอบ KPI อยู่มุมขวาบนห่างจุดกด 400–750px, `#liveStatus` ประกาศเฉพาะ log |
| 2 | Match System / Real World | 3 | สำเนาไทยธรรมชาติ แต่คนเดียวกันมี 3 ป้าย 2 ภาษา (ไทย/roleLabel อังกฤษ/ชื่อเล่น), ตั้งค่าแสดง id ภายใน (`dev-1`), empty state บันทึกอ้าง env var, คีย์ลัด `/` `?` ผูกแป้นอังกฤษ |
| 3 | User Control and Freedom | 3 | Esc/คลิกนอก/Back ของเครื่องปิด drawer ได้ ทุก confirm ยกเลิกได้; แต่ drawer วาดใหม่ทั้งก้อนทุก task.* → `details` หุบเอง โฟกัสบน `<summary>` หาย scroll กลับบน |
| 4 | Consistency and Standards | 3 | token มีวินัย (chip soft/text, ไอคอนชุดเดียว); หัวการ์ดฉากตกบรรทัดเมื่อ drawer ดันที่ 1280–1520, summary ไม่มี marker บน touch, `#helpBtn` 36px |
| 5 | Error Prevention | 4 | ด่านยืนยันครบและตรวจจริง: สวิตช์ LIVE ไม่พลิกก่อนยืนยัน + โมเดล/ประมาณการ $1–3/เพดาน/key, ปุ่ม warn; ทำใหม่/ส่งต่อ/patch/push/ยกเลิก/หยุด/ปิดตั้งค่าที่แก้ค้าง |
| 6 | Recognition Rather Than Recall | 3 | legend ขั้น + title + help ดี แต่ในกล่อง ≤1000px (drawer เปิด / จอ 1009) ป้ายไทม์ไลน์หายทั้ง legend และ tl-label เหลือจุดไร้คำกำกับ |
| 7 | Flexibility and Efficiency | 3 | ตัวกรอง 4 ใบ + ยุบ/ขยายโจทย์ที่เสร็จ + KPI นำทาง + จำสถานะ; ตัวกรอง "รอคุณ" นับเฉพาะ patch ไม่นับ push, ไม่มีกรองตามคน, คีย์ลัดผูกแป้นอังกฤษ |
| 8 | Aesthetic and Minimalist Design | 3 | สะอาด สีเฉพาะที่มีความหมาย; ที่ 1440×900 หัวตารางอยู่ที่ y≈860 (ฉาก 32vh) ไม่มีแถวงานใน first viewport, hint ฉากค้างเมื่อยุบ, สรุปตัวชี้วัด 7 ช่องบน grid 4 คอลัมน์ขอบแหว่ง |
| 9 | Error Recovery | 3 | ข้อความ API บอกทางแก้, 401→login, fail-mark + "เปิดงานเพื่อสั่งทำใหม่", ลอง push ใหม่; error อยู่ใน toast 9 วิ ไม่มีที่ย้อนอ่านเมื่อไม่เก็บบันทึก |
| 10 | Help and Documentation | 3 | help dialog 6 หมวด + tooltip ทั่วหน้า; ไม่มีทางเข้า help จากบริบท (หัวคอลัมน์/chip QA), `?` เปิดไม่ได้บนแป้นไทย |
| **Total** | | **31/40** | **ดี (Good)** — ก่อนปรับ 21/40 |

## Design Specificity Verdict

**LLM assessment:** เฉพาะผลิตภัณฑ์ — ผ่านแบบ "category canon played straight" ตาม direction contract: ชั้นผิวเป็น Tabler light โดยตั้งใจ (ขนาดตัวอักษรที่ปรากฏจริงมีแค่ 12/14/18/24, น้ำเงินเฉพาะสิ่งที่กดได้) แต่โมเดลเนื้อหายกไปใช้กับผลิตภัณฑ์อื่นไม่ได้: roster 7 คนพร้อมใบหน้าจากฉาก 3 มิติ + วงสีตำแหน่ง, ตาราง โจทย์→งาน ที่ทุกแถวพกไทม์ไลน์ 5 ขั้น, chip "เสร็จ · 15.3 วิ", คอลัมน์ "ความคืบหน้า · ผล" (QA · เครื่องมือ · ต้นทุน), ด่านอนุมัติ patch/push, pill SIM/LIVE + กล่องยืนยันที่บอกค่าใช้จ่าย ข้อแม้: signature move "พูด" เฉพาะตอนงานวิ่ง — ในสถานะที่ทุกอย่างเสร็จ ตารางคือจุดเขียว 8px ซ้ำกัน และเมื่อ drawer ดัน main ป้ายของไทม์ไลน์หาย

**Deterministic scan:** `impeccable detect --json public/index.html` (รวม `--scope type` และ `--scope layout`) → `[]` exit 0 ทุกรอบหลังแก้; ตัวตรวจในหน้า (detect.js ผ่าน live-server) ที่ 1024×768 และ 1009 → "No anti-patterns found" 0 findings 0 overlays (รอบแรกก่อนแก้พบ low-contrast ×9 — muted #667382 บน #eef1f5 = 4.3:1 — และ flat-type-hierarchy ×1 h1/h2 16 vs body 14; แก้เป็น muted #5f6b7a (4.8:1) และหัวข้อ 18px แล้ว); scrollWidth === clientWidth ที่ 1440 / 1200 / 1009 / 390 / 375 / 360; องค์ประกอบที่ยื่นเกินขอบมีเฉพาะชิป roster ภายใน `overflow-x:auto` (false positive); ขนาดตัวอักษรที่ปรากฏ: 12/14/18/24 (+22 บนมือถือ); role=tab 4 / tabpanel 4 / dialog 1 + `<dialog>` 4; iframe ฉาก tabindex=-1; tap target บนมือถือ ≥44px ทุกปุ่ม/แท็บ/ชิป

**Visual overlays:** ฉีด detect.js ในแท็บของผู้ตรวจแล้ว ไม่มี overlay เพราะไม่มี finding; แท็บถูกปิดตามกติกา

## Overall Impression

จาก dark ops-console ที่เวที 3 มิติกินครึ่งจอและงานจริงถูกบีบไว้ 400px กลายเป็นหน้าควบคุมสว่างที่อ่านจากบนลงล่าง: 3 ตัวเลขที่ต้องรู้ → ทีม → ตาราง Planner ที่แต่ละแถวพกไทม์ไลน์ 5 ขั้น ด่านยืนยันเป็นระดับอ้างอิง (เสียเงิน/ย้อนไม่ได้ต้องผ่านกล่องที่บอกผลลัพธ์) และคีย์บอร์ด/screen reader ทำงานหลักได้จริง โอกาสที่เหลือ: drawer ที่วาดใหม่ทั้งก้อนระหว่างโจทย์วิ่ง และท่าประจำที่เงียบเมื่อทุกอย่างเสร็จหรือเมื่อ drawer ดัน main

## What's Working

- **สถาปัตยกรรมด่านยืนยัน** — ทุกการกระทำที่เสียเงิน/ย้อนไม่ได้ผ่าน `confirmDialog` ที่บอกผลลัพธ์ โฟกัสเริ่มที่ปุ่มปลอดภัย โทนปุ่มสื่อความเสี่ยง (warn/danger.solid/primary); สวิตช์ LIVE ไม่พลิกจนกว่าเซิร์ฟเวอร์ตอบ
- **ท่อคีย์บอร์ด/screen reader ที่ทนการวาดใหม่** — ปุ่มจริงทุกที่, aria-pressed บนตัวกรอง, tablist ใช้ลูกศร, dialog/drawer คืนโฟกัสให้ผู้เปิด, roster วาดใหม่กลางทางยังคืนโฟกัส (ทดสอบ 5 วิ), Back ของเครื่องปิด drawer บนจอแคบ, 44px บน coarse, ตัวอักษรต่ำสุด 12px จริง
- **กลยุทธ์ตารางแบบ container query** — ตารางยังเป็นตารางเมื่อ drawer ดัน main (table-layout fixed, ข้อมูล QA·เครื่องมือ·ต้นทุนไม่หาย) แล้วค่อยเป็นบล็อกที่ ≤700px; ไม่มี scroll แนวนอนทุกขนาด

## Priority Issues

1. **[P1] drawer วาดใหม่ทั้งก้อนลบสถานะและโฟกัสของผู้ใช้** — `renderDrawer()` แทน innerHTML ทุก `task.*`/`agent.updated`: `details.more` หุบเอง, โฟกัสบน `<summary>` ตกไป body, `.d-body.scrollTop` กลับ 0
   - ทำไมสำคัญ: ฉากหลักคือนั่งเฝ้าระหว่างโจทย์วิ่งที่ event มาทุกไม่กี่วินาที
   - แก้: ข้ามการวาดเมื่อสถานะที่เลือกไม่เปลี่ยน; เก็บ/คืน `details[open]`, scrollTop และโฟกัสบน summary; หรือ patch เฉพาะ section
   - คำสั่ง: /impeccable harden
2. **[P1] ไทม์ไลน์ 5 ขั้นไร้คำกำกับในกล่อง ≤1000px** — container query ซ่อนทั้ง legend และ tl-label → ที่ 1440+drawer และจอ 1009 เหลือ 5 จุดไร้คำ (มีเฉพาะ title/aria-label)
   - ทำไมสำคัญ: brief ประกาศว่านี่คือภาษาสถานะเดียวของหน้า
   - แก้: คง legend สั้นในหัวคอลัมน์ หรือแสดง tl-label เฉพาะแถวที่ยังไม่เสร็จ; ในบล็อก ≤700 ใส่คำของขั้นปัจจุบันใต้จุด
   - คำสั่ง: /impeccable clarify
3. **[P2] first viewport 1440×900 ไม่มีแถวงาน** — ฉาก 32vh (288px) + หัว + KPI → thead ที่ y≈860 (จอเจ้าของ 1009×609 รอดเพราะยุบอัตโนมัติ)
   - แก้: ฉาก `clamp(180px, 24vh, 300px)` เมื่อจอสูง <960 หรือยุบอัตโนมัติเมื่อมีโจทย์วิ่ง
   - คำสั่ง: /impeccable layout
4. **[P2] touch สูญ affordance ของ disclosure และเป้าแตะไม่ครบ** — summary ไม่มี marker บน coarse, `#helpBtn` 36×44, หัว drawer บนมือถือสูง ~150px
   - แก้: chevron ใน summary หมุนเมื่อเปิด; `#helpBtn` 44×44; จัด order หัว drawer; ซ่อน hint เมื่อฉากยุบ
   - คำสั่ง: /impeccable polish
5. **[P3] ศัพท์ของผู้พัฒนาและสองภาษา** — roleLabel อังกฤษ + ชื่อไทย + ชื่อเล่น, id ภายในในตั้งค่า, empty state อ้าง LOG_EVENTS, ตัวกรอง "รอคุณ" ไม่นับ push
   - แก้: map roleLabel เป็นไทย, ย้าย id ไป title, เขียน empty state ใหม่, ให้ "รอคุณ" รวม push
   - คำสั่ง: /impeccable clarify แล้ว /impeccable distill

## Persona Red Flags

**Alex (power user, เฝ้า LIVE):** drawer วาดใหม่ทุก event (details หุบ, เด้งขึ้นบน); toast ซ้อนหัว drawer 5–9 วิ; KPI "กำลังทำ" พาไปแถวแรกเท่านั้น; ตัวกรอง "รอคุณ" ≠ KPI เมื่อมี push รอ; ไม่มีมาตรต้นทุนเทียบ maxUsdPerJob ระหว่างโจทย์วิ่ง; `/` `?` ต้องแป้นอังกฤษ

**Sam (NVDA + คีย์บอร์ด):** โฟกัสบน `<summary>` ใน drawer ตกไป body เมื่อวาดใหม่; `#liveStatus` ประกาศเฉพาะ log; `#modeBadge` กดได้แต่เป็น span (มี `#settingsBtn` ทดแทน); wrapper ตารางตัวชี้วัดเลื่อนข้างไม่มี tabindex; ข้อดี: `.tl[role=img]` label ขั้น n/5, aria-pressed/expanded, dialog คืนโฟกัส, outline 2px

**Casey (มือถือ มือเดียว 3G):** summary ไม่มี marker, `#helpBtn` 36px, `.job-goal` nowrap ตัดชื่อโจทย์ในบล็อก, หัว drawer 2 แถว, ใบหน้า 3 มิติเป็นอีโมจิเมื่อฉากยุบ (iframe โหลดเมื่อขยาย), `.table-tools` สูง 113px; ข้อดี: ปุ่มปิด 44×44, h2 2 บรรทัด, ไม่มี scroll แนวนอน, KPI แถวเตี้ย, pill การเชื่อมต่อเป็นจุด

## Minor Observations

- สรุปตัวชี้วัด 7 ช่องบน grid auto-fit → ช่องที่ 8 ว่างขอบแหว่ง; หัวการ์ดฉากตกบรรทัดที่ 1280–1520 เมื่อ drawer เปิด; hint ฉากค้างเมื่อยุบ
- "ย้อนหลัง N นาที" ใน KPI ต้นทุนไม่บอกว่าเป็นช่วงของ sparkline; sparkline aria-hidden ไม่มีคำบรรยาย
- toast ข้อมูล 3.5 วิ ไกลจากจุดกด; บน ≤600 แบรนด์เหลือ "AI Workf…"
- `.stream.live` เคอร์เซอร์กะพริบเป็น animation infinite ตัวที่สองนอกจาก tlpulse (ขัด Don't ใน DESIGN.md เล็กน้อย — เป็นตัวบอกสถานะสด)
- empty state บันทึกไม่มีไอคอน; "ยุบโจทย์ที่เสร็จ (2)" อ่านเหมือน "ยุบได้อีก 2"

## Questions to Consider

- ถ้า signature move พูดได้เฉพาะตอนงานวิ่ง แล้ว 95% ของเวลาที่เจ้าของมองงานที่จบแล้ว หน้านี้ "พูด" ด้วยอะไร — ควรให้แถวเสร็จยุบไทม์ไลน์เข้า chip แล้วคืนพื้นที่ให้สิ่งที่แปรผัน (QA, ต้นทุน, เวลา) หรือไม่?
- ฉาก 3 มิติกิน 32vh ในตำแหน่ง hero แต่จอจริงของเจ้าของยุบมันเองตั้งแต่ครั้งแรก — ฉากเป็นพลเมืองของ first viewport หรือ "จอที่สอง"? แถบใบหน้า 7 คนที่บอกท่าทาง (เดิน/พิมพ์/ว่าง) จะทำหน้าที่ "ทีมมีอยู่จริง" ได้โดยไม่เก็บภาษีเลื่อนหรือไม่?
- ในโหมด LIVE ตัวเลขที่เจ้าของจ้องจริง ๆ คือ "โจทย์นี้ใช้ไปเท่าไรเทียบเพดาน" — ถ้า KPI ต้นทุนกลายเป็นมาตร costUsd / maxUsdPerJob ของโจทย์ที่กำลังวิ่ง ความกังวลตอนเฝ้าจะหายไปแค่ไหน?
