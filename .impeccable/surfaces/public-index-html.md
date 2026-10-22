---
version: 1
slug: "public-index-html"
primary_target: "public/index.html"
related_targets: ["public/styles.css","public/app.js"]
---

# Surface brief: แดชบอร์ดหลัก (public/index.html + styles.css + app.js)

- Scope: redesign ของหน้าเดียวที่เป็นทั้งผลิตภัณฑ์ — shell, roster, KPI, ฉาก 3 มิติ (ฝัง), ตารางงาน, แท็บตัวชี้วัด/บันทึก/ผลงาน, drawer, ตั้งค่า AI, หน้าจอการทำงาน, toast
- Visitor mode: Operate (ผู้ควบคุมทำงานจริง: สั่ง เฝ้า ตัดสินใจ)
- Audience/job: เจ้าของทีม AI คนเดียว นั่งเฝ้าบนเดสก์ท็อประหว่างโจทย์วิ่ง; งานหลัก = รู้ว่าอะไรรอการตัดสินใจ ใครทำอะไรอยู่ วันนี้ใช้เงินเท่าไร แล้วสั่ง/อนุมัติ/ยกเลิก/ส่งต่อ
- Content/proof: ข้อมูลจริงจาก SSE เท่านั้น (ดู PRODUCT.md) — ไม่มีการแต่งสถานะ
- Constraints: vanilla HTML/CSS/JS; ห้ามแตะ server/ และสัญญา API/SSE/postMessage; ฉาก office3d ไม่ออกแบบใหม่ (ปรับขนาด/ยุบ/theme=light); ตัวหนังสือ ≥ 12px; คีย์บอร์ด/screen reader ครบ; มือถือ 390/360 ไม่มี scroll แนวนอน; ไม่แสดงชื่ออาชีพ RO
- Chosen direction: ผู้ใช้เลือก "standing exit" = มาตรฐานหมวดเล่นตรง ๆ — Tabler (preview.tabler.io) + Tremor Planner (planner.tremor.so) เป็นระดับฝีมือที่ต้องถึง; world ให้แค่ type/palette/density + one signature move
- Memorable moment: ไทม์ไลน์ 5 ขั้นในทุกแถวงาน จุดปัจจุบันเต้นเบา ๆ แล้วเลื่อนไปทีละขั้นตาม event จริง ขณะที่ตัวละครในออฟฟิศเดินไปรับ/ส่งงานพร้อมกัน
- Direction round: concept-seed assigned index 5 (ของรายการ grounded) + challengers 6 ใบ (vertical video feed, warm consumer app, cassette j-card, zoo guide map, manual acetate tab board, variable font specimen) — ทุกใบ declined บนหน้าควบคุมที่ต้องอ่านตารางสถานะ; สิ่งที่หยิบมาเป็นวินัย: action-only accent (สีน้ำเงินเฉพาะสิ่งที่กดได้ — จาก warm consumer app), ขนาดตัวหนังสือเดียวทำงานหนัก + tab rail มีจำนวนกำกับ (จาก manual acetate), สีแบน ๆ ไม่ไล่เฉดสำหรับสีประจำตำแหน่ง (จาก zoo map) — brief ที่ผู้ใช้ปักไว้ชนะ roll
- Unresolved: การแปล effort/model id เป็นไทย (คงค่าดิบ); หน้า /login ฝั่ง server ยังเป็นธีมมืด (นอกขอบเขต)

## Direction contract

THESIS: หน้าควบคุมที่อ่านจากบนลงล่างได้ในพริบตา — สิ่งที่รอผู้ควบคุม (อนุมัติ/ต้นทุน) ใหญ่ที่สุด, ทีมในออฟฟิศ 3 มิติเป็น "การ์ดหนึ่งใบ" ไม่ใช่ทั้งหน้า, และงานทุกชิ้นเป็นแถวในตารางที่พกไทม์ไลน์ 5 ขั้นของตัวเอง ปฏิเสธ dark ops-console (navy + amber, เวทีครึ่งจอ, การ์ดซ้อนการ์ด, อีโมจิเป็นไอคอน)

OWN-WORLD: Tabler light — พื้นหน้า #f6f8fb, การ์ดขาว ขอบ 1px #e6e7e9 เงา 0 2px 4px rgba(35,46,60,.04), รัศมี 4–6px; Noto Sans Thai: body 14/1.5, label/meta 12, title 16, ตัวเลข KPI 24 (4 ขั้นเท่านั้น); น้ำเงินหลัก #0054a6 เฉพาะปุ่มหลัก/ลิงก์/สิ่งที่เลือก; สีสถานะเขียว/ส้ม/แดง/ฟ้าเฉพาะที่มีความหมาย; สีประจำตำแหน่ง 7 สีจากเซิร์ฟเวอร์ปรากฏเป็นวงอวาตาร์ จุด และ fill ของแถบเท่านั้น; ไอคอน Tabler เส้น 2px 16px ชุดเดียว ไม่มีอีโมจิในโครงหน้า (อีโมจิเหลือเป็น fallback ของอวาตาร์เท่านั้น)

STORY: เปิดหน้า → เห็น 3 ตัวเลข (รอการอนุมัติของคุณ / กำลังทำ / ต้นทุนวันนี้ + กราฟย้อนหลัง) → เห็นทีมในออฟฟิศ 3 มิติและรายชื่อซ้าย → ตารางโจทย์→งาน ที่แต่ละแถวบอกขั้น ไทม์ไลน์ % และ QA → พิมพ์โจทย์ ดูแถวเลื่อนขั้น เปิดแถวดูรายละเอียด อนุมัติ patch/push; เปลี่ยนเป็น LIVE ได้เฉพาะในตั้งค่าและต้องยืนยันพร้อมประมาณการค่าใช้จ่าย

FIRST VIEWPORT (1440×900): topbar 56px (ตราดาบ + ชื่อผลิตภัณฑ์, pill โหมด SIM/LIVE แสดงสถานะ, จุดการเชื่อมต่อ, นาฬิกา, ปุ่ม "ตั้งค่า AI", ออกจากระบบ) · ใต้มันคือแถบสั่งงานเป็นการ์ด: ช่องโจทย์ + เลือกโปรเจกต์ + ปุ่มหลัก "มอบหมายงาน" · ซ้าย rail 264px: รายชื่อ 7 คนเป็นปุ่มจริง (ใบหน้า 36px วงสีตำแหน่ง, ชื่อ, ตำแหน่ง, chip สถานะ, งานปัจจุบัน 1 บรรทัด) · main: แถว KPI 3 การ์ด (ตัวเลข 24px + ป้าย + sparkline ที่ต้นทุน) → การ์ดฉาก 3 มิติสูง 40vh (หัวการ์ด: ชื่อ, ความเร็วจำลอง, มุมกล้อง, ยุบ/ขยาย จำใน localStorage) → การ์ดแท็บ (งาน · ตัวชี้วัด · บันทึก · ผลงาน) โดย "งาน" เป็นตาราง Planner: คอลัมน์ งาน / ผู้รับ / สถานะ / ไทม์ไลน์ 5 ขั้น / ความคืบหน้า / QA · เครื่องมือ · ต้นทุน / รายละเอียด; แถวหัวโจทย์จัดกลุ่มงาน (ยุบได้), patch รออนุมัติขยายแถวย่อยพร้อม Apply/ปฏิเสธ · drawer เลื่อนเข้าจากขวาทับ main

FORM: category canon played straight (ผู้ใช้เลือก standing exit: Tabler + Tremor Planner เป็น bar) — ไม่ใช่ลำดับใดในรายการ grounded; assignment index 5 รับทราบแล้วและถูก brief ที่ปักไว้แทนที่; seed:6816366e976f6ef4

SIGNATURE INTERACTION + MOTION: ไทม์ไลน์ 5 ขั้นต่อแถว — จุดที่ผ่านแล้วเติมสี 200ms ease-out, จุดปัจจุบันเต้นเบา ๆ (ปิดเมื่อ prefers-reduced-motion), ถึง "เสร็จ" จุดสุดท้ายเขียวและแถบ % ยุบเป็นเครื่องหมายถูก; การเปลี่ยนสถานะอื่น 150–200ms ease-out เท่านั้น ไม่มี choreography ตอนโหลด

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
