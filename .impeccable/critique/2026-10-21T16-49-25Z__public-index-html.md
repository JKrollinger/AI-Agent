---
target: แดชบอร์ดหลัก public/index.html
total_score: 21
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:C:\\Projects\\AI Agent\\Grock Agent\\public\\index.html"
target_fingerprint: "sha256:c097b35287ab3a6a6ae7b2880e9b803893fe5d9635dc9de991d7b0b9f711b370"
target_path: "C:\\Projects\\AI Agent\\Grock Agent\\public\\index.html"
timestamp: 2026-10-21T16-49-25Z
slug: public-index-html
---
Method: dual-agent (A: workflow agent "A: design review" · B: workflow agent "B: detector + browser") — run wf_a8e8c007-d85, 2026-10-21, target public/index.html (ทดสอบบนสำเนา sim ชั่วคราว http://127.0.0.1:3799)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | จุดแข็งที่สุด: phase + % + tool chip กระพริบ + strip 5 ขั้น + badge การเชื่อมต่อ; แต่ toast หลัง submit เล็ก (156×41) ห่างช่องโจทย์ 840px หายใน 4.2 วิ, กล้อง 3 มิติค้างซูมหลังปิด drawer |
| 2 | Match System / Real World | 3 | ป้ายไทยเป็นธรรมชาติ แต่ jargon รั่ว: "SIM · จำลอง/LIVE · Claude", model id ดิบ, effort low/xhigh, "โทเคนเข้า/ออก · แคช", ต้นทุน $0.1337 ทศนิยม 4 ตำแหน่ง |
| 3 | User Control and Freedom | 2 | Esc ปิดได้ แต่ไม่มี undo/confirm สำหรับยกเลิกงาน/หยุดชั่วคราว, ปิด ⚙ ตั้งค่า ทิ้งค่าที่แก้เงียบ ๆ, ยุบเวที 3 มิติไม่ได้ |
| 4 | Consistency and Standards | 2 | สิ่งที่คลิกได้ (roster-row, scard, task, result head) หน้าตาเหมือนคลิกไม่ได้; #modeBadge เป็น status pill แต่เป็นปุ่ม; count "(18)" vs "3"; emoji 33 ตัวเป็นระบบไอคอน |
| 5 | Error Prevention | 1 | #modeBadge 77×21px คลิกเดียว SIM→LIVE (เสียเงินจริง) ไม่มี confirm; ยกเลิก/หยุดยิงทันที; ⚙ ตั้งค่า 7 ปุ่มบันทึกแยก ไม่มี dirty state |
| 6 | Recognition Rather Than Recall | 3 | ตัวเลือกหลักเห็นหมด, empty state บอกขั้นต่อไป; แต่ต้องจำว่าแถว/การ์ดคลิกได้ และคำสั่งกล้องอยู่ใน tooltip |
| 7 | Flexibility and Efficiency | 2 | Enter/Esc/speed slider เท่านั้น; ไม่มี keyboard nav ถึงการ์ด (focusable 11 ตัวทั้งหน้า), ไม่มี filter/search งาน 18 รายการ, ไม่มี bulk, state ไม่ persist |
| 8 | Aesthetic and Minimalist Design | 2 | เวที 3 มิติ 760×602 (53%×67% ของจอ) ขณะงานจริงถูกบีบใน panel 400px ตัวหนังสือ 11px; KPI 7 ตัวน้ำหนักเท่ากัน; progress งานเดียวกันวาด 4 ที่; ทุกอย่างขยับพร้อมกัน |
| 9 | Error Recovery | 2 | toast แดงโยน e.message ดิบ ("HTTP 500") 4.2 วิ แล้วหาย; job.failed บอกแค่ "ล้มเหลว"; ด้านดี: reconnect อัตโนมัติ, ปุ่มทำใหม่, 401 พาไป login |
| 10 | Help and Documentation | 1 | ความช่วยเหลือทั้งหมดอยู่ใน title tooltip (มือถือมองไม่เห็น); ไม่มี ?/help; ไม่อธิบาย "ความลึก" หรือ "QA 87/100" |
| **Total** | | **21/40** | **พอใช้ (Acceptable)** |

## Design Specificity Verdict

**LLM assessment:** เฉพาะบางส่วน — เอา iframe ฉาก 3 มิติออก shell ที่เหลือ (navy + accent เหลืองสีเดียว, การ์ด radius 12, 3 คอลัมน์ 280/1fr/400, tabs ขีดเส้นใต้, chip pill) คือ dark-dashboard template ที่ crypto exchange หรือ DevOps console ใช้ได้ทันที สิ่งที่เป็นของผลิตภัณฑ์นี้จริง: (1) เวที 3 มิติที่ตัวละครเดินตามสถานะงาน = signature move (2) timeline 5 ขั้น "สั่งงาน → รับงาน → กำลังทำ → ตรวจ QA → เสร็จ" (3) สีประจำตำแหน่ง + ใบหน้าจากโมเดล 3 มิติ (4) สำเนาภาษาไทยที่เป็นธรรมชาติ ธีม Ragnarok/มอร็อคไม่อยู่ใน shell เลย (มีแค่ ⚔️ ที่โลโก้) type = Noto Sans Thai มาตรฐาน, palette = navy+amber ที่ทุก dashboard ใช้, density = admin ทั่วไป — ตามกติกา Operate ("world ให้ type, palette, density และ one signature move") ผลิตภัณฑ์นี้ได้ move มาแล้วแต่ world ยังไม่จ่าย type/palette/density

**Deterministic scan:** markup scan (public/index.html) 3 findings: tiny-text ×2 (กฎ 11px ใน styles.css: .badge .kpi .l .r-line2 .chip .task .sub .job-head .meta ฯลฯ), cramped-padding ×1 (.badge padding 1px 8px). URL scan ล้มเหลว 2 ครั้ง (navigation timeout 30 วิ — หน้าเปิด SSE ค้างและ iframe 3 มิติโหลด >160 requests) จึงใช้ตัวตรวจในหน้า (detect.js) แทน: 60 องค์ประกอบถูกติดป้าย / 90 findings = tiny-text 25, undersized-ui-text 15 (.s-step 9.5px ×13, .s-meta 10.5px ×2), side-tab 18 + nested-cards 18 (การ์ดงานทุกใบใน .job: border-left 3px สีตำแหน่ง + radius 10 + การ์ดซ้อนการ์ด), low-contrast 1 (placeholder ช่องโจทย์ #757575 บน #151d2e = 3.7:1 ไม่มีกฎ ::placeholder), border-accent-on-rounded 1, text-occluded 12 น่าจะ false positive: span ใน #strip ที่เลื่อนแนวนอนถูก clip ไม่ได้ถูกทับ · side-tab/nested บน .task มีจริงแต่สี border-left เป็น data encoding (สีผู้รับงาน) ไม่ใช่แค่ตกแต่ง — ตัดสินใจระดับระบบ: เก็บความหมายไว้ ย้ายไปเป็นจุด/ชิป/อวาตาร์แทนแถบ · ที่ผู้ตรวจอัตโนมัติจับได้แต่สายตาพลาด: placeholder contrast 3.7:1 และ .badge cramped padding

**Visual overlays:** ฉีด overlay สำเร็จในแท็บของผู้ตรวจ (เห็นป้าย TINY BODY TEXT / SIDE-TAB / NESTED CARDS บนการ์ดงาน) แต่แท็บถูกปิดเมื่อจบงานตามกติกา ตอนนี้ไม่มี overlay ค้างให้ดู

## Overall Impression

สัญชาตญาณเรื่อง "สถานะสด" ถูกต้องและแข็งแรงกว่า dashboard ทั่วไป และเวที 3 มิติทำให้รู้สึกมีทีมจริงใน 2 วินาทีแรก แต่หลังจากนั้นหน้าไม่บอกว่าควรมองอะไรก่อน งานจริงถูกบีบไว้ขวาสุดด้วยตัวหนังสือ 11px ขณะของเล่นได้ครึ่งจอ และปุ่มที่อันตรายที่สุด (SIM→LIVE) เป็นปุ่มที่เล็กที่สุด โอกาสใหญ่ที่สุดคือ ทำให้หน้านี้ "อ่านได้ในพริบตา" แล้วให้ธีมมอร็อคจ่าย type/palette/density ให้ shell ไม่ใช่แค่ฉาก

## What's Working

- **สถานะระบบสดและอ่านได้จริง:** phase text + % ต่องาน, tool chip กระพริบขณะใช้เครื่องมือ, timeline 5 ขั้นที่ขั้นปัจจุบัน pulse, caret ▍ บน live stream, badge เชื่อมต่อ/reconnect, toast พร้อมเวลาและต้นทุน — ระดับที่ Operate surface ควรเป็น
- **ระบบการ์ดงานเป็นหนึ่งเดียวทุกจุด:** สีประจำตำแหน่ง + chip สถานะที่สีคงความหมาย (queued น้ำเงิน, running เขียว, review ส้ม, failed แดง) + ยุบ/ขยายกลุ่มโจทย์ — เรียนรู้ครั้งเดียวใช้ได้ทั้ง tasks, strip, drawer, roster
- **⚙ ตั้งค่า AI บนมือถือคิดมาจริง:** ตาราง 7 คอลัมน์กลายเป็นการ์ดต่อคน ปุ่มบันทึกเต็มแถว และ hint ใต้ช่องหน้าที่ ("กัปตันใช้เลือกคนทำงาน และ AI เห็นหน้าที่นี้ใน prompt")

## Priority Issues

1. **[P1] คีย์บอร์ดและ screen reader เข้าถึงแกนหลักไม่ได้** — ทั้งหน้ามี focusable 11 ตัว; roster-row ×7, scard ×7, task ×18, job-head ×3, result head, agent-card ×7 เป็น div รับ click อย่างเดียว ไม่มี tabindex/role/:focus-visible; #tabs ไม่มี role=tablist; เปิด drawer/settings แล้ว focus ยังอยู่ที่ body ไม่ trap ไม่คืน; .bar ไม่มี role=progressbar
   - ทำไมสำคัญ: ผู้ใช้คีย์บอร์ดเปิดรายละเอียด agent/งานไม่ได้เลย = ทำงานหลักไม่ได้
   - แก้: render แถว/การ์ดเป็น button (หรือ tabindex=0 role=button + Enter/Space) พร้อม :focus-visible outline 2px accent; tabs → role=tablist/tab/aria-selected + tabpanel; dialog → ย้าย focus เข้า, trap, คืนให้ trigger, aria-label; .bar → progressbar aria-valuenow
   - คำสั่ง: /impeccable audit public/index.html public/app.js
2. **[P1] การกระทำที่เสียเงินหรือย้อนไม่ได้ไม่มีด่านกัน** — #modeBadge (77×21px ใน subtitle หน้าตาเป็น status pill) คลิกเดียวสลับ SIM→LIVE เรียก Claude API จริง; "ยกเลิกงานนี้" และ "หยุดชั่วคราว" ยิง POST ทันที; ⚙ ตั้งค่า มีปุ่มบันทึกแยก 7 ปุ่ม ไม่มี dirty state ปิดด้วย Esc แล้วค่าหายเงียบ
   - ทำไมสำคัญ: คลิกพลาดบนปุ่ม 21px = ค่าใช้จ่ายจริง; ยกเลิกผิดใบคืนไม่ได้; แก้หน้าที่ 7 คนแล้วกด Esc = งานหาย
   - แก้: ย้ายสวิตช์โหมดเข้า ⚙ ตั้งค่า เป็น toggle จริง + confirm บอกโมเดล/ประมาณค่าใช้จ่ายต่อโจทย์; ยกเลิก/หยุด → confirm ระบุชื่องาน หรือ toast พร้อม "เลิกทำ" 6 วิ; ตั้งค่า → dirty ต่อแถว + "บันทึกทั้งหมด" + ถามก่อนปิด
   - คำสั่ง: /impeccable harden public/app.js
3. **[P2] ตัวหนังสือไทยเล็กเกินอ่านและไม่มี type scale** — จาก 175 ข้อความบน desktop: 9.5px ×30 (.s-step), 10.5px ×7, 11px ×77 (chip, r-line2, task .sub, kpi .l, meta); 8 ขนาดใน 473 บรรทัด CSS; placeholder ช่องโจทย์ 3.7:1; .badge padding 1px; contrast คู่สีอื่นผ่าน AA (ต่ำสุด 5.20:1) แต่ขนาดทำลายมันเอง
   - ทำไมสำคัญ: อักษรไทยมีสระบน-ล่าง ต่ำกว่า 12px อ่านยากบนจอ 1x; metadata ที่ผู้ควบคุมต้องอ่านทุกนาที (ใครทำ · นานเท่าไร · QA เท่าไร) อยู่ที่ 11px ทั้งหมด
   - แก้: type scale 4 ขั้น (11 เฉพาะ chip/badge, 12 metadata, 13 body ใน panel, 14 drawer) ลบ 9.5/10.5; ::placeholder สี muted; .badge padding 3px 8px; ป้ายในฉาก 3 มิติ 12px พื้นทึบ
   - คำสั่ง: /impeccable typeset public/styles.css
4. **[P2] ลำดับความสำคัญกลับหัวและความหนาแน่นผิดที่** — .stage 760×602 (53%×67% ของ 1440×900) ขณะงาน 18 รายการอยู่ใน panel 400px; KPI 7 ตัว 18px/700 เท่ากันหมด; งานที่รอ "การตัดสินใจของมนุษย์" (patch/push) ซ่อนเป็นป้าย 11px บน tab; progress งานเดียวกันวาด 4 ที่; detector: nested-cards 18 + side-tab 18 (การ์ดงานซ้อนในกลุ่มโจทย์ด้วยแถบสีซ้าย)
   - ทำไมสำคัญ: Operate surface ต้องอ่านได้ในพริบตา — สายตาไปที่ฉากก่อน งานทีหลัง และสิ่งที่ต้องการมนุษย์ที่สุดเล็กที่สุด
   - แก้: จำกัด .stage ~42vh + ปุ่มยุบ/ขยาย (จำใน localStorage); panel ≥480px ที่ ≥1440; headline 3 ตัว (รอการอนุมัติ / กำลังทำ / ต้นทุนวันนี้ + sparkline) ที่เหลือไปแท็บตัวชี้วัด; เอา bar ออกจาก roster; การ์ดงานใน .job เป็นแถวในรายการ (ไม่ซ้อนการ์ด) โดยคงสีตำแหน่งเป็นจุด/อวาตาร์
   - คำสั่ง: /impeccable layout public/index.html (ตามด้วย /impeccable distill แท็บตัวชี้วัด)
5. **[P2] มือถือ 390px ใช้งานลำบาก** — topbar สูง 259px (31% ของจอ) ปุ่มหลักอยู่นอก thumb zone, roster ถูกซ่อนโดยไม่มีสิ่งทดแทน (เหลือแค่ป้ายชื่อในฉากที่ทับกัน), tap target ต่ำกว่า 44px ทั้งหมด (tabs 41, badge 21, .btn.small 30, × 25×35), ⟲ มุมกล้อง เลยขอบขวา, ปัดเพื่อเลื่อนหน้าบนเวทีกลายเป็นหมุนกล้อง; ผู้ตรวจ A พบหน้าถูกย่อ ~85% (scrollWidth 459) แต่ผู้ตรวจ B วัดซ้ำที่ 375 แล้ว innerWidth ยังเป็น 459 → น่าจะเป็น artifact ของ browser pane ที่ใช้ทดสอบ ต้องยืนยันบนมือถือจริงก่อน (แก้เชิงป้องกันราคาถูก: .layout > * { min-width: 0 } แล้วตรวจ scrollWidth === clientWidth)
   - ทำไมสำคัญ: ผู้ใช้ที่เปิดจากมือถือผ่านโดเมนจะกดพลาด (รวมปุ่ม LIVE) และไม่เห็นว่าใครทำอะไร
   - แก้: ย่อ topbar (brand 1 บรรทัด, KPI เลื่อนแนวนอน), roster แบบ chips แนวนอนบนมือถือ, tap target ≥44, เวทีสูง ≤40vh และ scroll หน้าได้เหนือเวที, ย้าย ⟲ เข้า safe area
   - คำสั่ง: /impeccable adapt public/styles.css

## Persona Red Flags

**Alex (power user, เดิน: พิมพ์โจทย์ → Enter → ตามไปจนถึงผลงาน):** ไม่มี shortcut focus ช่องโจทย์; หลัง submit ถ้าอยู่แท็บอื่นเห็นแค่ count เปลี่ยน; หาผลงานต้องเดาว่าหัวการ์ดคลิกได้ (ไม่มี chevron) แล้วได้ข้อความ markdown ดิบใน pre + ปุ่มคัดลอกทั้งก้อน ไม่มี download/render; 18 งานไม่มี filter ตามคน/สถานะ, log 37+ บรรทัดไม่มี search, ส่งต่องานทีละใบผ่าน drawer; Tab ไปไม่ถึงการ์ดใดเลย = mouse-only; toast 4.2 วิ ปิดเองไม่ได้ ข้อความ error ดิบ

**Sam (NVDA + คีย์บอร์ด):** ลำดับ Tab: modeBadge → goalInput → 3 ปุ่ม → ⟲ → speed → 4 tabs → จบ; เปิด drawer ไม่ได้ = งานหลักทำไม่ได้; tabs ประกาศเป็น "button" ธรรมดา; dialog เปิดแล้ว focus ไม่ย้าย ไม่มี aria-label; % ที่เปลี่ยนไม่ถูกประกาศ (ไม่มี progressbar); ป้ายในฉาก 10.5–11px บนพื้นสว่างอ่านไม่ออก; zoom 200% เวทีถูกบีบจนป้ายทับกัน

**Casey (มือถือ มือเดียว 3G):** topbar กิน 31% ของจอ รายการงานเริ่มที่ y≈850 ต้องเลื่อนเต็มจอ; roster หาย; ทุก tap target <44px และ modeBadge 21px กดพลาด = LIVE; เวที 415px กินนิ้ว (ปัดเลื่อนหน้า = หมุนกล้อง); state ไม่ persist, iframe โหลดโมเดล 3 มิติใหม่ทุกครั้ง; toast ล่างกลางจอถูกคีย์บอร์ดบัง

## Minor Observations

- count บน tab ไม่ตรงกัน ("งาน (18)" vs "ผลงาน 3"); .result .head ไม่มี ▾/▸ ขณะ .job-head มี; ผลงานแสดงเป็น pre 12px ไม่ render markdown
- ต้นทุน $0.1337 ทศนิยม 4 ตำแหน่งใน UI ไทย (ควร $0.13 หรือ ฿ + tooltip ค่าเต็ม); KPI "1/6 พนักงานกำลังทำ" ติดกับ "1 กำลังทำ" (คน vs งาน) สับสน
- @media ≤1280 ซ่อน .r-line2 เงียบ ๆ; @media ≤1500 ทำ topbar 2 แถวตั้งแต่โน้ตบุ๊ก 1440 ทั่วไป
- emoji 33 ตัวเป็นระบบไอคอน render ต่างกันทุก OS; ⚙ (ตั้งค่า) กับ ⚙️ (รันโค้ด) glyph เดียวสองความหมาย → ใช้ line-icon 16px เก็บ emoji ไว้เป็น avatar fallback
- model id "claude-opus-5-5" และ effort "xhigh" ไม่แปลใน ⚙ ตั้งค่า; title หน้าเป็นอังกฤษ ไม่มี favicon
- ปิด drawer แล้วกล้องค้างซูม ต้องกด ⟲ เอง; mini-list ใน drawer สลับไปมุมมองงานโดยไม่มีปุ่มย้อนกลับ
- ปุ่ม "ลองงานตัวอย่าง" ยืนเท่าปุ่มตั้งค่าตลอดเวลา — ควรอยู่เฉพาะ empty state
- .bar สูง 5px สี fill = สีตำแหน่ง 7 สี แยกไม่ออกและไม่สื่อเสร็จ/ยังไม่เสร็จ; legend "ไทม์ไลน์: สั่งงาน → …" ปลอมเป็น subtitle 11px
- ไม่มี prefers-reduced-motion; animation วิ่งพร้อมกันตลอด (ตัวละคร, chip, step pulse, นาฬิกา, ต้นทุน)
- title tooltip บรรจุคำสั่งสำคัญ (คำสั่งกล้อง, ความหมาย SIM/LIVE, วิธี logout) ซึ่ง touch มองไม่เห็น

## Questions to Consider

- ถ้าลบฉาก 3 มิติออกวันนี้ ผู้ควบคุมจะเสีย "ข้อมูล" อะไรที่ไม่มีอยู่ใน roster/strip/tasks? ถ้าคำตอบคือไม่มี มันสมควรได้ครึ่งจอหรือไม่ — signature move ของผลิตภัณฑ์คือ "ตัวละครเดิน" หรือ "timeline 5 ขั้นที่ไม่มีใครทำ"?
- ตัวเลขเดียวที่เจ้าของทีมต้องเห็นก่อนปิดจอคืออะไร — ต้นทุนวันนี้ หรือจำนวนงานที่รอการตัดสินใจของมนุษย์? ทำไม KPI 7 ตัวเท่ากันหมด และสิ่งที่ต้องการมนุษย์ที่สุดถึงเล็กที่สุด?
- ถ้า world มอร็อคให้ได้แค่ type, palette, density และ one move: ตอนนี้มันจ่ายอะไรให้ shell นอกจาก ⚔️ ตัวเดียว? เอา job-class ออกจากชื่อตำแหน่งแล้วคนจะรู้ไหมว่าเป็นเกมเดียวกับฉาก?
- เส้นแบ่งระหว่าง "ดู" กับ "ควบคุม" ควรอยู่ที่ไหน — ทำไมต้องเปิด drawer เพื่อยกเลิกหรือส่งต่อ ทั้งที่สถานะอยู่บนการ์ดแล้ว และทำไมการควบคุมที่อันตรายที่สุดถึงเป็นปุ่มที่เล็กและใกล้มือที่สุด?
