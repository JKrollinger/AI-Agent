---
name: AI Workforce Control Center — ศูนย์ควบคุมพนักงาน AI
description: หน้าควบคุมโทนสว่างแบบ Tabler ที่อ่านจากบนลงล่างได้ในพริบตา — ตารางงานแบบ Planner แต่ละแถวพกไทม์ไลน์ 5 ขั้นของตัวเอง
colors:
  page-bg: "#f6f8fb"
  card: "#ffffff"
  card-2: "#f8fafc"
  line: "#e6e7e9"
  line-2: "#d5dae1"
  text: "#182433"
  muted: "#5f6b7a"
  primary: "#0054a6"
  primary-hover: "#004a92"
  primary-soft: "#e6eef7"
  ok: "#2fb344"
  ok-text: "#1d7a31"
  ok-soft: "#e9f7eb"
  warn: "#f76707"
  warn-text: "#a8420a"
  warn-soft: "#fdeee4"
  bad: "#d63939"
  bad-text: "#b02a2a"
  bad-soft: "#fbe9e9"
  info: "#4299e1"
  info-text: "#1d5fa0"
  info-soft: "#e8f1fb"
  yellow: "#f59f00"
  yellow-text: "#8a5300"
  yellow-soft: "#fef4e0"
  chip-neutral: "#eef1f5"
  track: "#e6e9ee"
  stage-floor: "#dfe3e8"
  dot-slate: "#8b97ad"
  warn-hover: "#fbe0cf"
  role-captain: "#f5b942"
  role-marketing: "#4fa3ff"
  role-research: "#9b7dff"
  role-finance: "#ff7eb6"
  role-ai-engineer: "#6cc4e0"
  role-developer: "#3dd598"
  role-reviewer: "#ffa552"
typography:
  kpi-number:
    fontFamily: "Noto Sans Thai, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.15
  title:
    fontFamily: "Noto Sans Thai, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Noto Sans Thai, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Noto Sans Thai, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: "18px"
    letterSpacing: "0.02em"
  mono:
    fontFamily: "ui-monospace, Cascadia Mono, Consolas, Courier New, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "18px"
  top-h: "56px"
  rail-w: "264px"
components:
  button-default:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: "6px 14px"
    height: "36px"
    typography: "{typography.body}"
  button-default-hover:
    backgroundColor: "{colors.card-2}"
    textColor: "{colors.text}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.card}"
    rounded: "{rounded.sm}"
    padding: "6px 14px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.card}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.sm}"
    padding: "6px 14px"
    height: "36px"
  button-ghost-hover:
    backgroundColor: "{colors.card-2}"
    textColor: "{colors.text}"
  button-danger:
    backgroundColor: "{colors.card}"
    textColor: "{colors.bad-text}"
    rounded: "{rounded.sm}"
    padding: "6px 14px"
    height: "36px"
  button-danger-hover:
    backgroundColor: "{colors.bad-soft}"
    textColor: "{colors.bad-text}"
  button-danger-solid:
    backgroundColor: "{colors.bad}"
    textColor: "{colors.card}"
    rounded: "{rounded.sm}"
  button-warn:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn-text}"
    rounded: "{rounded.sm}"
    padding: "6px 14px"
    height: "36px"
  button-warn-hover:
    backgroundColor: "{colors.warn-hover}"
    textColor: "{colors.warn-text}"
  button-small:
    rounded: "{rounded.sm}"
    padding: "4px 10px"
    height: "30px"
    typography: "{typography.label}"
  input:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
    height: "36px"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
  card-head:
    padding: "10px 16px"
    height: "48px"
  kpi:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.md}"
    padding: "14px 16px"
  kpi-icon:
    backgroundColor: "{colors.card-2}"
    textColor: "{colors.muted}"
    rounded: "{rounded.lg}"
    size: "32px"
  pill:
    backgroundColor: "{colors.card-2}"
    textColor: "{colors.muted}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
    typography: "{typography.label}"
  pill-sim:
    backgroundColor: "{colors.info-soft}"
    textColor: "{colors.info-text}"
  pill-live:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn-text}"
  pill-off:
    backgroundColor: "{colors.bad-soft}"
    textColor: "{colors.bad-text}"
  chip:
    backgroundColor: "{colors.chip-neutral}"
    textColor: "{colors.muted}"
    rounded: "{rounded.sm}"
    padding: "2px 8px"
    typography: "{typography.label}"
  chip-running:
    backgroundColor: "{colors.info-soft}"
    textColor: "{colors.info-text}"
  chip-queued:
    backgroundColor: "{colors.chip-neutral}"
    textColor: "{colors.muted}"
  chip-done:
    backgroundColor: "{colors.ok-soft}"
    textColor: "{colors.ok-text}"
  chip-planning:
    backgroundColor: "{colors.yellow-soft}"
    textColor: "{colors.yellow-text}"
  chip-review:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn-text}"
  chip-failed:
    backgroundColor: "{colors.bad-soft}"
    textColor: "{colors.bad-text}"
  chip-proj:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
  tool-chip:
    backgroundColor: "{colors.info-soft}"
    textColor: "{colors.info-text}"
    rounded: "{rounded.pill}"
    padding: "1px 8px"
    typography: "{typography.label}"
  tab:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    padding: "12px 14px"
    height: "44px"
  tab-selected:
    textColor: "{colors.primary}"
  table-head:
    backgroundColor: "{colors.card-2}"
    textColor: "{colors.muted}"
    padding: "8px 12px"
    typography: "{typography.label}"
  table-cell:
    padding: "10px 12px"
  roster-row:
    backgroundColor: "transparent"
    rounded: "{rounded.md}"
    padding: "8px"
  roster-row-hover:
    backgroundColor: "{colors.card-2}"
  roster-row-current:
    backgroundColor: "{colors.primary-soft}"
  drawer:
    backgroundColor: "{colors.card}"
    width: "480px"
  drawer-narrow:
    width: "400px"
  modal-dialog:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    width: "1040px"
  modal-confirm:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
    width: "460px"
  modal-help:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
    width: "600px"
  filter-button-on:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
    rounded: "{rounded.sm}"
    padding: "4px 10px"
    height: "30px"
    typography: "{typography.label}"
  kbd:
    backgroundColor: "{colors.card-2}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: "1px 6px"
    typography: "{typography.mono}"
  toast:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
    width: "380px"
  switch:
    backgroundColor: "{colors.line-2}"
    rounded: "{rounded.pill}"
    width: "48px"
    height: "26px"
  switch-on:
    backgroundColor: "{colors.ok}"
  progress:
    backgroundColor: "{colors.track}"
    rounded: "3px"
    height: "6px"
---

# Design System: AI Workforce Control Center

## Overview

**Creative North Star: "The Planner Desk"**

หน้าควบคุมพนักงาน AI เล่นตามมาตรฐานหมวดแอดมินแบบตรง ๆ: โทนสว่างแบบ Tabler (พื้นเทาฟ้าอ่อน การ์ดขาว เส้นขอบบาง เงาเบา) บวกตารางงานแบบ Planner ของ Tremor ผู้ควบคุมนั่งเฝ้าบนเดสก์ท็อประหว่างโจทย์วิ่ง จึงต้องอ่านจากบนลงล่างได้ในพริบตา — สิ่งที่รอการตัดสินใจและต้นทุนวันนี้มาก่อน ฉากออฟฟิศ 3 มิติเป็น "การ์ดหนึ่งใบ" ในหน้า ไม่ใช่ทั้งหน้า และงานทุกชิ้นเป็นแถวในตารางที่พกไทม์ไลน์ 5 ขั้นของตัวเอง

ระบบนี้ประหยัดสีอย่างตั้งใจ: น้ำเงินหลักปรากฏเฉพาะบนสิ่งที่กดได้หรือสิ่งที่กำลังถูกเลือก สีสถานะ (เขียว/ส้ม/แดง/ฟ้า/เหลือง) ปรากฏเฉพาะที่สีนั้นมีความหมาย และสีประจำตำแหน่ง 7 สีที่มาจากเซิร์ฟเวอร์เป็นสีข้อมูล (วงอวาตาร์ จุด แถบ) ไม่ใช่สีตกแต่ง ตัวอักษรมี 4 ขนาดเท่านั้น และขนาดเดียว (14px) ทำงานหนักที่สุด ความเคลื่อนไหวมีท่าเดียวที่แต่งไว้คือจุดปัจจุบันบนไทม์ไลน์เต้นเบา ๆ นอกนั้นเป็นการเปลี่ยนสถานะ 180ms แบบ ease-out

สิ่งที่ระบบนี้ปฏิเสธและยืนยันแล้วในโค้ด: dark ops-console (navy + amber), เวทีครึ่งจอ, การ์ดซ้อนการ์ด, อีโมจิแทนไอคอน, ชื่ออาชีพ Ragnarok บนหน้า

**Key Characteristics:**
- การ์ดขาวขอบ 1px เงาแทบมองไม่เห็น บนพื้น #f6f8fb — ความลึกมาจากเส้นขอบและพื้นสองระดับ ไม่ใช่เงา
- น้ำเงินหลักเฉพาะปุ่มหลัก ลิงก์ แท็บที่เลือก แถวที่เลือก จุดปัจจุบันของไทม์ไลน์ และแถบความคืบหน้า
- สถานะทุกอย่างเป็น chip พื้นอ่อน + ตัวอักษรเข้มของโทนเดียวกัน (soft/text คู่กันเสมอ)
- ไอคอนเส้น Tabler 16px stroke 2 ชุดเดียวผ่าน SVG sprite ในหน้า
- ไทม์ไลน์ 5 ขั้นในทุกแถวงานคือภาษาสถานะเดียวของทั้งหน้า
- ตัวอักษร 4 ขนาด: 12 / 14 / 18 / 24 ไม่มีขนาดอื่น

## Colors

จานสีเป็นเทาฟ้าเย็นของ Tabler: ข้อความเกือบดำอมน้ำเงิน พื้นผิวขาวสองระดับ และ accent น้ำเงินเข้มหนึ่งสีที่หายากโดยตั้งใจ

### Primary
- **Tabler Blue** (`primary`): ปุ่มหลัก "มอบหมายงาน", ลิงก์, แท็บที่เลือก (ตัวอักษร + เส้นใต้ 2px), ตรา brand-mark, จุดปัจจุบันของไทม์ไลน์, fill ของแถบความคืบหน้าและเส้น sparkline, outline ของ focus-visible, เส้นขอบ input ตอนโฟกัส (พร้อมแสง 3px ที่ความทึบ 15%)
- **Tabler Blue Pressed** (`primary-hover`): hover ของปุ่มหลักเท่านั้น
- **Blue Tint** (`primary-soft`): พื้นของแถวที่เลือก (roster-row ที่ aria-current, task-row `.selected` ซึ่งปุ่มชื่องานถือ aria-current), chip โปรเจกต์, พื้นที่ใต้ sparkline, สีไฮไลต์ข้อความ (::selection)

### Secondary — สีสถานะ (แต่ละโทนมี 3 ระดับ: solid / -text / -soft)
- **Working Green** (`ok` / `ok-text` / `ok-soft`): "เสร็จ" เท่านั้นในหมู่สถานะงาน (chip done พร้อมไอคอน check และเวลา); จุดสถานะคนที่กำลังทำงาน; จุดไทม์ไลน์ที่ผ่านแล้ว (ใช้ `ok-text` ไม่ใช่ `ok` เพื่อ contrast ≥ 3:1 บนขาว; แถวที่เสร็จแล้วจุดเล็กลงเป็น 8px แทนการจางสี); switch ที่เปิด; pill "เชื่อมต่อแล้ว"; คะแนน QA ปกติ; ปุ่ม ok (นำ patch เข้าโปรเจกต์ / Push)
- **Attention Orange** (`warn` / `warn-text` / `warn-soft` + `warn-hover`): โหมด LIVE (pill ขอบ #f5c9a8 — โหมดที่เสียเงินจึงเป็นสีเตือน), ปุ่มยืนยัน "เปิด LIVE" (hover = `warn-hover`), KPI รอการอนุมัติเมื่อมีโจทย์ล้มเหลว, ตรวจ QA, หยุดชั่วคราว, patch รออนุมัติ (กล่อง patch-inline ขอบ #f5c9a8), KPI "รอการอนุมัติ" เมื่อมีของรอ, warn-note ในกล่องยืนยัน (รวมหมายเหตุค่าใช้จ่ายเมื่อ LIVE), toast ประเภท warn
- **Failure Red** (`bad` / `bad-text` / `bad-soft`): ล้มเหลว, ยกเลิกแบบย้อนไม่ได้, pill การเชื่อมต่อหลุด, ปุ่ม danger (ขอบ #f0bcbc), จุดไทม์ไลน์ที่พัง, บรรทัดลบใน diff
- **Queue Blue** (`info` / `info-text` / `info-soft`): โหมด SIM (pill ขอบ #bcd6f1), งานกำลังทำ/มอบหมายแล้ว/คนที่กำลังทำงาน (chip running/assigned/working), แหล่งที่มา (src), tool-chip เครื่องมือที่กำลังใช้ (ขอบ #bcd6f1), chip คลาวด์, บรรทัด hunk ใน diff — "กำลังเกิดขึ้น" เป็นฟ้า "เสร็จแล้ว" จึงเป็นเขียว
- **Planning Amber** (`yellow` / `yellow-text` / `yellow-soft`): กำลังวางแผน/รวบรวม (chip planning/synthesizing), แถวตั้งค่าที่แก้แล้วยังไม่บันทึก (dirty, ขอบ #f7dfa6)

### Tertiary — สีประจำตำแหน่ง 7 สี (มาจาก `server/agents.js` เป็น inline style)
- **Captain Gold** (`role-captain`), **Marketing Sky** (`role-marketing`), **Research Violet** (`role-research`), **Finance Rose** (`role-finance`), **AI-Engineer Aqua** (`role-ai-engineer`), **Developer Mint** (`role-developer`), **Reviewer Tangerine** (`role-reviewer`): ปรากฏเป็น `border-color` ของวงอวาตาร์ (2px) และ `background` ของแถบ utilization เท่านั้น ไม่เคยเป็นสีตัวอักษรหรือพื้นการ์ด สีเหล่านี้สว่างเกินกว่าจะอ่านบนพื้นขาว จึงเป็นสีข้อมูลโดยธรรมชาติ

### Neutral
- **Page Mist** (`page-bg`): พื้นหลังทั้งหน้า
- **Card White** (`card`): การ์ด topbar roster drawer dialog toast และพื้น input
- **Card Shade** (`card-2`): ระดับที่สองภายในการ์ด — หัวตาราง, แถวหัวโจทย์, hover ของแถว/ปุ่มทั่วไป, กล่อง duty/stream/review, ท้าย modal, พื้นของกล่องไอคอน KPI
- **Hairline** (`line`): เส้นขอบการ์ด เส้นคั่นแถว เส้นขอบอวาตาร์เริ่มต้น
- **Control Line** (`line-2`): เส้นขอบปุ่มและ input (เข้มกว่า hairline หนึ่งขั้นเพื่อบอกว่ากดได้), เส้นเชื่อมไทม์ไลน์, พื้น switch ที่ปิด
- **Ink** (`text`): ข้อความหลัก, hover ของปุ่ม ghost
- **Slate** (`muted`): ป้าย เมตา หัวตาราง ไอคอนปกติ ตัวเลข KPI ที่เป็นศูนย์ ปุ่ม ghost ตอนพัก
- **Chip Grey** (`chip-neutral`): พื้น chip สถานะกลาง (รอคิว/ว่าง/ยกเลิก/ถูกแทนที่) และตัวนับบนแท็บ — Slate บนพื้นนี้ผ่าน 4.8:1
- **Track** (`track`): รางของแถบความคืบหน้าและแถบ utilization
- **Stage Floor** (`stage-floor`): พื้นหลังของกรอบฉาก 3 มิติขณะโหลด
- **Dot Slate** (`dot-slate`): ขอบจุดไทม์ไลน์ที่ยังไม่ถึง (เทาอมฟ้าที่ผ่าน 3:1 บนขาว — `line-2` ไม่ผ่าน) และสีสำรองของตำแหน่งที่ไม่รู้จัก (ROLE_FALLBACK)

### Named Rules
**The Action-Only Blue Rule.** น้ำเงินหลักปรากฏเฉพาะบนสิ่งที่กดได้ (ปุ่มหลัก ลิงก์) สิ่งที่ถูกเลือก (แท็บ แถว) และตัวชี้ความคืบหน้า (จุดปัจจุบัน แถบ % sparkline) ไม่เคยเป็นพื้นการ์ด หัวข้อ หรือไอคอนตกแต่ง

**The Soft/Text Pair Rule.** สีสถานะบนพื้นขาวมาเป็นคู่เสมอ: พื้น `-soft` กับตัวอักษร `-text` สี solid (`ok` `warn` `bad`) ใช้ได้เฉพาะจุดเล็ก ๆ ที่ไม่มีตัวอักษร (จุดสถานะ จุดไทม์ไลน์ switch ไอคอน toast ปุ่ม danger.solid) ห้ามใช้ solid เป็นสีตัวอักษร

**The Role-Color-Is-Data Rule.** สีประจำตำแหน่งทั้ง 7 มาจากเซิร์ฟเวอร์เป็น inline style และใช้ได้เพียง 3 ที่: วงอวาตาร์ จุด และ fill ของแถบ ไม่ใช่สีตัวอักษร ไม่ใช่พื้น ไม่ใช่แถบข้างการ์ด

## Typography

**Display Font:** Noto Sans Thai (with system-ui, -apple-system, Segoe UI, sans-serif)
**Body Font:** Noto Sans Thai (ตระกูลเดียวกัน)
**Label/Mono Font:** ui-monospace, Cascadia Mono, Consolas, Courier New (เฉพาะ path ไฟล์ โค้ด diff และเทอร์มินัลใน "หน้าจอการทำงานจริง")

**Character:** ตระกูลเดียว น้ำหนักสาม (400/600/700) ขนาดสี่ ตัวเลขเป็น tabular-nums ทั้งหน้า (ตั้งที่ body) เพื่อให้ต้นทุน เวลา และ % เรียงหลักกันในตาราง หัวข้อใช้ text-wrap: balance

### Hierarchy
- **KPI Number** (700, 24px, 1.15): ตัวเลขหลักสามตัวบนแถว KPI และคะแนน QA ใน review-box เท่านั้น หน่วย (" งาน" — เว้นวรรคในข้อความ ไม่ใช้ margin) ต่อท้ายที่ 14px/600 สี muted; บนจอ ≤ 600px ลดเป็น 22px
- **Title** (600, 18px, 1.3): ชื่อผลิตภัณฑ์ใน topbar, หัวการ์ด, หัว drawer/dialog, ตัวเลขสรุปในแท็บตัวชี้วัด (700), h3 ใน markdown ผลงาน (ลำดับหัวข้อ markdown: h3 18/600 → h4 14/700 → h5 12 uppercase 0.04em muted)
- **Body** (400, 14px, 1.5): ข้อความทั่วไป ชื่องาน ชื่อคน ปุ่ม input stream; ชื่อแถวที่กดได้และชื่อคนใน roster เป็น 600; markdown ผลงานบรรทัด 1.6 กว้างสุด 80ch ไม่จำกัดความสูง (ไม่มี scroll ซ้อน ทั้งในแท็บผลงาน drawer และหน้าจอการทำงาน)
- **Label** (600, 12px, 18px line, 0.02em): ป้าย KPI และหัวตาราง (uppercase), chip, pill, tool-chip, tl-label, ตัวนับบนแท็บ, ปุ่ม small; ป้ายหมวดใน drawer (section h3) uppercase 0.04em; เมตาทั้งหมด (r-sub, r-line2, job-meta, c-meta, prog-meta, timeline-list) เป็น 400 สี muted ที่ขนาดเดียวกัน
- **Mono** (400, 12px, 1.6): โค้ด diff path ไฟล์ และเทอร์มินัลพื้นเข้ม #1d2430 ตัวอักษร #d8e3f0

### Named Rules
**The Four-Step Rule.** ขนาดตัวอักษรมี 12 / 14 / 18 / 24 เท่านั้น (ข้อยกเว้นเดียวที่มีอยู่: KPI 22px บนจอ ≤ 600px) ไม่มีอะไรต่ำกว่า 12px — อักษรไทยต้องอ่านออกบนจอ 1x

**The Uppercase-Is-Structure Rule.** ตัวพิมพ์ใหญ่ 12px สี muted ใช้เฉพาะป้ายโครงสร้าง (หัวตาราง ป้าย KPI ป้ายหมวดใน drawer) ไม่ใช้กับหัวข้อ ชื่องาน หรือ chip

## Layout

โครงเป็นแอดมินมาตรฐาน: topbar sticky สูง 56px (48px บนโทรศัพท์) → shell เป็น grid สองคอลัมน์ `264px | minmax(0, 1fr)` โดย rail ซ้ายเป็นรายชื่อทีม sticky สูงเต็มจอใต้ topbar (เลื่อนในตัวเอง scrollbar บาง) และ main เป็นคอลัมน์เดียว gap 16px padding 16px ลำดับใน main ตายตัว: แถบสั่งงาน (การ์ด) → KPI 3 ใบ (grid 3 คอลัมน์ gap 16) → การ์ดฉาก 3 มิติ (สูงตามขนาดที่ผู้ใช้เลือกที่หัวการ์ด — กลาง `clamp(300px, 52vh, 620px)` เป็นค่าเริ่มต้น · เล็ก `clamp(200px, 32vh, 420px)` · ใหญ่ `clamp(360px, calc(100vh - 148px), 1100px)`; ครั้งแรกที่เปิดบนจอที่ innerHeight < 720 หรือจอสัมผัส (`pointer: coarse`) จะยุบอัตโนมัติ และจำสถานะใน localStorage `grock.stage`; เมื่อยุบ ตัวเลือกความเร็วจำลองซ่อนไปด้วย) → การ์ดแท็บ (งาน · ตัวชี้วัด · บันทึก · ผลงาน) ความกว้างไม่จำกัด (fluid) ทุกคอลัมน์ใช้ `minmax(0, …)` เพื่อไม่ให้ตารางดันหน้า

จังหวะระยะเป็นทวีคูณของ 4: 4 (gap ในเมตา), 6 (gap ไอคอน-ข้อความ, gap ปุ่มในแถว), 8 (gap ควบคุม, padding แถว roster), 10 (padding หัวตาราง/แถว, gap ภายในแถว), 12 (padding แถบสั่งงาน/drawer head/toast), 14–16 (padding การ์ดและ body ของ drawer/modal, gap ระหว่างการ์ด) ตารางใช้ padding 8×12 ที่หัวและ 10×12 ที่เซลล์; ตารางงานบีบเหลือ 10 ซ้าย-ขวา

ชั้นซ้อน (z-index): topbar 30 → drawer 40 (fixed ขวา กว้าง `min(480px, 100vw)` ใต้ topbar; ที่ ≥ 1280px `body.drawer-open` ดัน `.main` ด้วย margin-right เท่าความกว้าง drawer `--drawer-w` แทนการทับ — 360px ที่ 1000–1279 (ค่าคงที่ และในสถานะนั้น KPI 3 ใบซ้อนเป็นแถวเตี้ยแบบเดียวกับ ≤ 600 ส่วนชื่อการ์ดกินเต็มแถวโดยซ่อนคำอธิบาย), 400px ที่ 1280–1520 และ 480px เหนือ 1520 — จึงยังอ่านตารางเป็นตารางได้ขณะ drawer เปิด) → toasts 60 (fixed ขวาบน กว้าง `min(380px, 100vw − 32px)`) → `<dialog>` อยู่บน top layer ของเบราว์เซอร์ skip-link 100

Breakpoints ที่มีจริง (max-width ทั้งหมด) และ container query หนึ่งตัว:
- **1400px**: legend ขั้นไทม์ไลน์ในหัวตารางสลับจากแบบเต็ม "สั่งงาน → รับงาน → …" เป็นแบบสั้น `th-legend.short` "สั่ง · รับ · ทำ · QA · เสร็จ"
- **1280px**: rail แคบเป็น 224px; ชื่อคนใน roster ตัดได้ 2 บรรทัด chip สถานะตกบรรทัด; ตารางงานเลิกบังคับ min-width 760; คอลัมน์ความคืบหน้าแคบเป็น 130px
- **@container panel (max-width: 1000px)** — `.tab-body` เป็น container (`container-name: panel`) ขั้นแรก: ตารางงาน 5 คอลัมน์เป็น `table-layout: fixed` แบ่งเป็นเปอร์เซ็นต์ 32 / 17 / 17 / 15 / 19 (งาน / ผู้รับ / สถานะ / ไทม์ไลน์ / ความคืบหน้า · ผล) ซ่อนป้ายข้อความของไทม์ไลน์ (`tl-label ของแถวที่เสร็จแล้ว (แถวที่ยังเดินอยู่คงป้ายขั้นไว้)`) และ legend ทั้งสองแบบ (หัวคอลัมน์ถือคำอธิบายไว้ใน `title`) ชื่อผู้รับตัดได้ 2 บรรทัด เซลล์ตัดด้วย … และ `.c-meta-inline` ห่อบรรทัดได้ — ตารางยังเป็นตารางและไม่เสียข้อมูลใด
- **@container panel (max-width: 700px)** — ขั้นสอง: ตารางงานเปลี่ยนเป็นรายการบล็อกตามความกว้างของกล่อง ไม่ใช่ viewport (ซ่อน thead; แต่ละแถวเป็น grid พื้นที่ `title status / who / tl / prog` padding 12 คั่นด้วย hairline; QA · เครื่องมือ · ต้นทุนอยู่ใต้แถบ % ใน prog และห่อบรรทัดได้; เมตาหัวโจทย์ลงมาเต็มแถว) จึงเกิดทั้งบนจอแคบและเมื่อ drawer ดัน main ให้แคบ
- **1100px**: ซ่อนชื่อรอง นาฬิกาวันที่ และคำอธิบายหัวการ์ด
- **900px**: shell เหลือคอลัมน์เดียว; roster กลายเป็นแถบชิปแนวนอนเหนือเนื้อหา (แต่ละคนเป็น pill 999px สูง ≥ 44px มีอวาตาร์ 28px + ชื่อ ซ่อนตำแหน่ง/งาน) เลื่อนข้างได้ไม่โชว์ scrollbar; main padding/gap 12; ฉาก `min(46vh, 480px)` (เล็ก `min(32vh, 360px)` · ใหญ่ `min(72vh, 760px)`; ≤ 600: ขนาดเดียว `min(32vh, 320px)` ซ่อนตัวเลือกขนาด); แถบ roster มี mask จางขอบขวา 28px บอกว่าเลื่อนต่อได้; drawer เต็มจอกว้างจากขอบบน (หัว h2 ตัดได้ 2 บรรทัด) และการเปิด drawer ดัน history entry หนึ่งรายการ ปุ่ม Back ของเครื่องจึงปิด drawer/dialog ชั้นบนสุดก่อน; สรุปตัวชี้วัด (grid `repeat(auto-fit, minmax(150px, 1fr))`) เหลือ 2 คอลัมน์; ฉาก 3 มิติบนจอสัมผัสโหลด iframe (`data-src`) เมื่อขยายครั้งแรกเท่านั้น เดสก์ท็อปโหลดทันที
- **600px**: topbar 48px — `.brand` ยืดหด (flex 1) ส่วน `.topbar-status` ไม่หด (flex none) ชื่อผลิตภัณฑ์ 14px จึงตัดด้วย … และ pill การเชื่อมต่อย่อเป็นจุด 10×10 จริง (ตัวอักษรซ่อน สีคงเดิม) ซ่อนนาฬิกาและข้อความบนปุ่มตั้งค่า (ปุ่มเป็น 44×44); แถบสั่งงาน input/select/ปุ่มสูง 44 ปุ่มหลักเหลือไอคอน 44×44 ปุ่มตัวอย่างเต็มแถว; KPI เป็นคอลัมน์เดียวแบบแถวเตี้ย (ป้าย 12px ไม่ uppercase ซ้าย ตัวเลข 22px ขวา ซ่อนไอคอน/sparkline); แท็บแบ่งเท่ากันเต็มแถว; dialog กว้าง `100vw − 16px`; toast ยืดเต็มความกว้าง; mode-row ในตั้งค่าเป็นคอลัมน์เดียว; ตารางตั้งค่าต่อคนกลายเป็นการ์ดต่อคน (ป้ายคอลัมน์มาจาก `data-label`)
- **pointer: coarse**: ปุ่ม แท็บ แถว roster หัวผลงาน mini-row สูง ≥ 44px; ปุ่มชื่องาน `row-btn` 44px (flex, ไม่มี margin ลบ); ปุ่มปิด drawer/dialog 44×44; summary ของ `details.more` 44px; ปุ่มยุบ/ขยายโจทย์ `job-toggle` 44px; ปุ่ม small (รวมปุ่มกรองงาน) 44; ปุ่มปิด toast 44×44; ฉาก 3 มิติยุบไว้ก่อนเมื่อเปิดครั้งแรก

### Named Rules
**The Human-First Order Rule.** ลำดับใน main ไม่สลับ: สิ่งที่รอผู้ควบคุม (KPI รอการอนุมัติ) อยู่ใต้ช่องสั่งงานทันที ฉาก 3 มิติเป็นการ์ดใบหนึ่งสูง 52vh เป็นค่าเริ่มต้น และผู้ใช้เลือกเองได้ที่หัวการ์ด (เล็ก 32vh · กลาง · ใหญ่เต็มจอ — เจ้าของขอให้ฉากใหญ่ขึ้นเมื่อ 14 พ.ย. 2026; ยุบเองบนจอเตี้ย) ไม่ใช่ครึ่งหน้า

**The No-Horizontal-Scroll Rule.** เมื่อกล่องตารางแคบกว่า 1000px ตารางงานทิ้งคอลัมน์ท้ายก่อน และแคบกว่า 700px (จอแคบหรือ drawer ดัน) จึงเป็นรายการบล็อก และที่ 390/360px ไม่มี scroll แนวนอนที่ระดับหน้า (ตารางอื่นเลื่อนในกรอบ tab-body ของตัวเอง)

## Elevation & Depth

ระบบนี้แบนโดยพื้นฐาน ความลึกของชั้นหลักมาจากเส้นขอบ 1px และพื้นสองระดับ (ขาว / card-2) ไม่ใช่เงา การ์ดบนพื้นหน้ามีเงา 4px ที่ความทึบ 4% ซึ่งแทบมองไม่เห็น — มีไว้แค่ให้ขอบการ์ดไม่แข็ง เงาที่เห็นชัดสงวนไว้สำหรับสิ่งที่ "ลอย" ทับหน้าเท่านั้น (toast, skip-link, drawer, dialog) และยิ่งลอยสูงยิ่งเงาใหญ่

### Shadow Vocabulary
- **Card Rest** (`box-shadow: 0 2px 4px rgba(35, 46, 60, 0.04)` = `--shadow`): การ์ดทุกใบบนพื้นหน้า รวม KPI และแถบสั่งงาน ไม่เปลี่ยนตอน hover (hover ของ KPI เปลี่ยนสีขอบเป็น #c3cad3 แทน)
- **Floating** (`box-shadow: 0 6px 20px rgba(24, 36, 51, 0.12)` = `--shadow-md`): toast และ skip-link ตอนโฟกัส — ของชั่วคราวที่ทับเนื้อหา
- **Overlay** (`box-shadow: 0 16px 48px rgba(24, 36, 51, 0.18)` = `--shadow-lg`): drawer และ `<dialog>` ทั้งสามตัว (ตั้งค่า / หน้าจอ / ยืนยัน) ร่วมกับ backdrop `rgba(24, 36, 51, 0.45)` เฉพาะ dialog (ที่ ≥ 1280 drawer ดัน main แทนการทับ แต่เงายังคงเดิม)
- **Focus Glow** (`box-shadow: 0 0 0 3px rgba(0, 84, 166, 0.15)`): input ตอนโฟกัส คู่กับขอบน้ำเงิน; ส่วนที่ไม่ใช่ input ใช้ `outline: 2px solid primary; outline-offset: 2px`
- **Pulse Ring** (`box-shadow: 0 0 0 0 → 0 0 0 6px rgba(0, 84, 166, 0.35 → 0)`): จุดปัจจุบันของไทม์ไลน์เท่านั้น (keyframes `tlpulse` 1.4s ease-out infinite)
- **Knob** (`box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25)`): ลูกบิดของ switch
- **Sticky Edge** (`box-shadow: 1px 0 0 #e6e7e9`): เส้นขอบปลอมของคอลัมน์แรกที่ sticky ในตารางตัวชี้วัด — ความหนา 1px สี hairline ไม่ใช่เงาจริง

### Named Rules
**The Three-Tier Shadow Rule.** เงามี 3 ระดับตามระยะจากหน้า: การ์ดพัก (4%) → ของลอยชั่วคราว (12%) → ชั้นทับหน้า (18%) ไม่มี hover ที่ยกการ์ดด้วยเงา

**The Border-Before-Shadow Rule.** จะแยกพื้นผิวให้ใช้เส้น hairline หรือพื้น card-2 ก่อน เงาเป็นทางเลือกสุดท้ายและใช้เฉพาะชั้นที่ลอยจริง

## Shapes

มุมโค้งเล็กแบบ Tabler สี่ค่า: **4px** (`sm`) สำหรับสิ่งที่กดหรือพิมพ์ได้ขนาดเล็ก — ปุ่ม input chip สี่เหลี่ยม mini-row note และ outline โฟกัส; **6px** (`md`) สำหรับพื้นผิวบรรจุ — การ์ด roster-row กล่องใน drawer (duty/stream/review/patch) ภาพย่อ toast กล่อง patch-inline และมุมล่างของฉาก 3 มิติ (มุมบนตรงเพราะต่อกับหัวการ์ด); **8px** (`lg`) สำหรับของที่ใหญ่หรือลอยสูงสุด — `<dialog>` ทั้งสาม, ตรา brand-mark 32px, กล่องไอคอน KPI 32px; **999px** (`pill`) สำหรับของที่เป็นเม็ดหรือสวิตช์ — pill โหมด/การเชื่อมต่อ, tool-chip, ตัวนับบนแท็บ, switch, และ roster-row เมื่อกลายเป็นชิปแนวนอน (≤ 900px) แถบความคืบหน้า/utilization สูง 6px โค้ง 3px (ครึ่งความสูง) และโค้ดใน markdown โค้ง 3px

วงกลมแท้ (50%) สงวนไว้สำหรับอวาตาร์ จุดสถานะ (11px ขอบขาว 2px ซ้อนมุมอวาตาร์) จุดไทม์ไลน์ 10px จุดนำหน้า pill 7px และลูกบิด switch 20px

เส้นขอบเป็น 1px เสมอ ยกเว้นวงอวาตาร์และจุดไทม์ไลน์ (2px) และเส้นใต้แท็บที่เลือก (2px ทับเส้นคั่น 1px ด้วย margin-bottom −1px) ไม่มีแถบสีข้าง (side stripe) บนการ์ดหรือแถวใด ๆ สีสถานะอยู่ใน chip ไม่ใช่ขอบ

### Named Rules
**The Chip-Not-Stripe Rule.** สถานะไม่เคยกลายเป็นแถบสีด้านซ้ายของการ์ด แถว หรือ toast — สถานะอยู่ใน chip/pill หรือไอคอนสี toast ใช้ไอคอนสีเป็นตัวบอกประเภทโดยขอบยังเป็น hairline

## Components

### Buttons
- **Character:** สี่เหลี่ยมเตี้ย ขอบชัด ไอคอน 16px นำหน้าข้อความ ไม่มีเงา ไม่มีการเลื่อน
- **Shape:** มุม 4px สูงขั้นต่ำ 36px (44 บน pointer: coarse) padding 6×14 น้ำหนัก 500
- **Default:** พื้นขาว ขอบ `line-2` ตัวอักษร Ink; hover พื้น card-2 ขอบ #c3cad3; active พื้น #eef2f6
- **Primary:** พื้น/ขอบ Tabler Blue ตัวอักษรขาว น้ำหนัก 600; hover `primary-hover` — ใช้ได้ใบเดียวต่อบริบท (มอบหมายงาน, บันทึก, ปุ่มยืนยันใน dialog)
- **Ghost:** โปร่ง ขอบโปร่ง ตัวอักษร Slate; hover พื้น card-2 ตัวอักษร Ink — ปุ่มใน topbar และ card-tools
- **Danger:** ขอบ #f0bcbc ตัวอักษร `bad-text` hover พื้น `bad-soft`; **Danger Solid** พื้นแดงตัวอักษรขาวใช้เฉพาะปุ่มยืนยันของการกระทำย้อนไม่ได้ใน confirm dialog
- **Ok:** ขอบ #bfe6c5 ตัวอักษร `ok-text` hover พื้น `ok-soft` (นำ patch เข้าโปรเจกต์ / Push)
- **Warn:** พื้น `warn-soft` ขอบ #f5c9a8 ตัวอักษร `warn-text` 600 hover #fbe0cf — ใช้ที่เดียวคือปุ่มยืนยัน "เปิด LIVE" (การกระทำที่เสียเงินยืนยันด้วยโทนเตือน ไม่ใช่ primary และไม่ใช่ danger)
- **Small:** สูง 30 padding 4×10 ตัวอักษร 12px/600; **Icon-only:** 36×36 (small 30×30) ต้องมี aria-label
- **States:** focus-visible outline 2px Blue offset 2; disabled opacity .5; loading opacity .7 และตัดการชี้
- **Transition:** background / border-color / color 180ms `cubic-bezier(0.2, 0.7, 0.2, 1)`

### Inputs / Fields
- **Style:** พื้นขาว ขอบ 1px `line-2` มุม 4px สูง 36 padding 6×12 ฟอนต์สืบทอด placeholder #6b7684 (ผ่าน 4.5:1)
- **Focus:** ตัด outline แล้วเปลี่ยนขอบเป็น Blue + แสง 3px ที่ 15% (180ms)
- **Select:** รูปร่างเดียวกัน appearance: auto; select ความเร็วจำลองเป็นรุ่นเตี้ย 30px ตัวอักษร 12px/600
- **Textarea หน้าที่:** สูงขั้นต่ำ 44 ย่อ/ขยายแนวตั้งได้

### Cards / Containers
- **Corner Style:** 6px
- **Background:** ขาว; ชั้นในใช้ card-2 (หัวตาราง, กล่องใน drawer, ท้าย modal)
- **Shadow Strategy:** Card Rest เท่านั้น (ดู Elevation)
- **Border:** 1px `line`
- **Card Head:** flex สูงขั้นต่ำ 48 padding 10×16 เส้นคั่นล่าง hairline; ชื่อ 18px/600 + ไอคอน 16 + คำอธิบาย 12px muted (ซ่อนที่ ≤ 1100); เครื่องมือชิดขวา gap 8
- **Nested:** ห้ามการ์ดซ้อนการ์ด — ภายในการ์ดใช้เส้นคั่น พื้น card-2 หรือกล่องขอบ hairline ไม่มีเงา

### KPI Card (3 ใบ)
- **Character:** ตัวเลขใหญ่หนึ่งตัวต่อใบ ป้าย uppercase ด้านบน บรรทัดอธิบายด้านล่าง ไอคอน 32px ในกล่อง card-2 มุม 8 หรือ sparkline 112×32 ชิดขวา
- **Shape/Padding:** การ์ด 6px padding 14×16 grid `1fr auto`
- **Interactive:** ทั้งสามใบเป็น `<button class="card kpi">` hover เปลี่ยนขอบเป็น #c3cad3 (ไม่มีเงา) — รอการอนุมัติพาไปแถว patch/push, กำลังทำพาไปแถวที่กำลังทำ, ต้นทุน (`data-kpi="cost"`) เปิดแท็บตัวชี้วัด; ไม่มีรายการให้ไปจะบอกด้วย toast
- **States:** `.attention` (มี patch/push รอ หรือมีโจทย์ล้มเหลว — คลิกพาไปแถว patch ก่อน ไม่มีก็ไปหัวโจทย์ที่ล้มเหลว) ตัวเลขและกล่องไอคอนเป็นโทน warn; `.busy` กล่องไอคอนโทน ok; `.zero` ตัวเลข Slate น้ำหนัก 600 — ศูนย์ไม่ต้องตะโกน
- **Sparkline:** polyline Blue 1.5px, polygon `primary-soft`, จุดสุดท้าย r 2.5 Blue; เก็บตัวอย่างหลังได้ snapshot แรกเท่านั้น และเริ่มชุดใหม่เมื่อค่าสะสมลดลง (ไม่มีตัวอย่างปลอมก่อนมีข้อมูล)
- **Mobile (≤ 600):** แถวเตี้ย 56px ป้ายซ้าย ตัวเลข 22px ขวา ซ่อนไอคอน/sparkline

### Pills (สถานะระบบใน topbar)
- **Style:** 999px padding 3×10 ตัวอักษร 12px/600 พื้น card-2 ขอบ hairline ตัวอักษร Slate จุดนำ 7px สี currentColor
- **Variants:** `mode.sim` โทน info ขอบ #bcd6f1 (จำลอง = ฟ้าเป็นกลาง); `mode.live` โทน warn ขอบ #f5c9a8 (เสียเงิน = เตือน); `conn.on` โทน ok ขอบ #bfe6c5; `conn.off` โทน bad ขอบ #f0bcbc; ที่ ≤ 600 `pill.conn` ย่อเป็นจุด 10px สีเดิม
- **Rule:** pill แสดงสถานะเท่านั้น ไม่ใช่ปุ่ม — การเปลี่ยนโหมดอยู่ในตั้งค่า

### Chips (สถานะงาน/โจทย์/คน และป้ายที่มา)
- **Style:** มุม 4px padding 2×8 ตัวอักษร 12px/600 line 18 ไอคอน 13px ขอบโปร่ง (ยกเว้น patch: ขอบ #f5c9a8 / applied #bfe6c5 / error #f0bcbc)
- **State mapping:** planning/synthesizing → yellow; running/assigned/working → info (กำลังเกิดขึ้น); done → ok (จบแล้ว); queued → chip-neutral + Slate (ยังไม่เริ่ม); review/paused → warn; failed → bad; cancelled/idle/rejected/superseded → chip-neutral + Slate; proj → primary-soft + Blue; src/cloud → info; git → warn (running info, done ok, failed bad)
- **Tool-chip:** 999px padding 1×8 โทน info ขอบ #bcd6f1 มีไอคอนเครื่องมือ 13px; `.still` (ไม่ได้ใช้แล้ว) เป็นเทา — ปรากฏใน prog-meta ขณะงานกำลังใช้เครื่องมือเท่านั้น

### Navigation
- **Topbar:** sticky 56px พื้นขาว เส้นล่าง hairline; ตรา brand-mark 32px มุม 8 พื้น Blue ไอคอนดาบ 18px ขาว; ชื่อ 18/600 + ชื่อไทย 12 muted; pills; นาฬิกา (ชั่วโมง 14/600 + วันที่ 12 muted); ปุ่ม ghost — ปุ่มช่วยเหลือ icon-only (ไอคอน info, เปิดด้วยคีย์ `?`) ก่อนปุ่ม "ตั้งค่า AI"
- **Rail (roster):** 264px พื้นขาว เส้นขวา hairline sticky; หัว "ทีม AI 7" 600 + ตัวนับ muted + สรุป 12px ชิดขวา
- **Tabs:** แถบ role=tablist เส้นล่าง hairline padding 4×8 ด้านบน; แต่ละแท็บโปร่ง สูง 44 padding 12×14 ตัวอักษร Slate 600 เส้นใต้ 2px โปร่ง; hover ตัวอักษร Ink; `aria-selected` ตัวอักษร + เส้นใต้ Blue; ตัวนับเป็นเม็ด 999px พื้น chip-neutral 12px (ซ่อนเมื่อว่าง) และ badge รอ (`pending-badge`) สี warn-text
- **Mobile:** ≤ 900 rail กลายเป็นแถบชิปแนวนอน; ≤ 600 แท็บแบ่งเท่ากัน ปุ่ม topbar เป็นไอคอน 44×44

### Roster Row (คนในทีม)
- **Shape:** grid `36px 1fr` gap 10 padding 8 มุม 6 ขอบโปร่ง เป็น `<button>` จริง
- **Content:** อวาตาร์ 36px (วงสีตำแหน่ง 2px) + จุดสถานะ 11px มุมล่างขวา (เทา #c3cad3 / working ok / paused warn); บรรทัด 1 ชื่อ 600 + chip สถานะ; บรรทัด 2 ตำแหน่ง · ชื่อเล่น 12 muted; บรรทัด 3 งานปัจจุบัน 12 + % muted
- **States:** hover/`.hl` พื้น card-2 ขอบ hairline; `aria-current="true"` พื้น primary-soft ขอบ #c9d9eb; `.paused` opacity .7
- **Avatar:** `<img class="avatar-face">` วงกลม ขอบ 2px สีตำแหน่ง พื้น radial-gradient เทาอ่อน; fallback `avatar-emoji` วงกลม card-2 ขอบสีตำแหน่ง อีโมจิประจำตำแหน่ง — ขนาดตามบริบท 40 (drawer) / 36 (roster) / 30 (ตารางคน) / 28 (ตั้งค่า, roster มือถือ) / 24 (ตารางงาน)

### Planner Table (ttable / tasks-table)
- **Toolbar (table-tools):** แถบเหนือตาราง padding 8×12 เส้นล่าง hairline: กลุ่มปุ่มกรอง `.seg` (ปุ่ม small 4 ใบ ทั้งหมด / กำลังทำ / รอคุณ / เสร็จแล้ว, `aria-pressed`, ใบที่เลือก `.on` = พื้น primary-soft ขอบ #c9d9eb ตัวอักษร Blue — ที่เดียวที่ปุ่มใช้ primary-soft เป็นสถานะเลือก; จำใน localStorage `grock.taskFilter`) และปุ่ม ghost small ชิดขวา ยุบ/ขยายโจทย์ที่จบแล้วทั้งหมด (`data-collapse-done`); หมวดว่างแสดง `.empty` ไอคอน filter
- **Head (5 คอลัมน์):** งาน / ผู้รับ / สถานะ / ไทม์ไลน์ / ความคืบหน้า · ผล — `th` 12px uppercase 600 0.02em Slate พื้น card-2 padding 8×12 เส้นล่าง hairline; หัวไทม์ไลน์มี legend "สั่งงาน → รับงาน → …" น้ำหนัก 400 ไม่ uppercase และแบบสั้น `th-legend.short` "สั่ง · รับ · ทำ · QA · เสร็จ" ที่สลับมาแทนเมื่อ ≤ 1400 (ทั้งสองซ่อนในกล่อง ≤ 1000 โดย th ถือข้อความไว้ใน `title`); หัวคอลัมน์สุดท้ายมี legend "QA · เครื่องมือ · ต้นทุน" กว้างขั้นต่ำ 150
- **Cell:** padding 10×12 (ตารางงาน 10 ซ้าย-ขวา) เส้นล่าง hairline แถวสุดท้ายไม่มี vertical-align middle ตัวเลข tabular
- **Job Row (หัวโจทย์):** td padding 0 พื้น card-2; ปุ่ม toggle (chevron หมุน −90° เมื่อยุบ, 180ms; มี `aria-expanded` อย่างเดียว ไม่มี aria-controls) + ชื่อโจทย์ 600 ตัดบรรทัดเดียว; เมตาชิดขวา 12 muted คั่นด้วย `·` สี line-2 + chip โปรเจกต์/ที่มา/สถานะ; โจทย์ที่จบแล้ว (เสร็จ/ล้มเหลว) ยุบอัตโนมัติครั้งเดียว ยกเว้นใบล่าสุดและใบที่ยังรอ push — การยุบ/ขยายด้วยมือชนะและไม่ถูกยุบทับอีก
- **Task Row:** คอลัมน์ งาน (ชื่อเป็น `row-btn` 600 hover Blue + บรรทัดรอง ตำแหน่ง · รอบที่) / ผู้รับ (อวาตาร์ 24 + ชื่อ 500) / สถานะ (chip) / ไทม์ไลน์ 5 ขั้น / ความคืบหน้า · ผล (150–220px: แถวที่กำลังเดินมีแถบ % แล้วตามด้วยบรรทัด `.c-meta-inline.sub-meta` QA · เครื่องมือ · ต้นทุน 12 muted ห่าง 4px; QA 600 ok-text หรือ warn-text เมื่อต่ำ) — ไม่มีคอลัมน์ QA แยกอีกต่อไป ข้อมูลผลอยู่ใต้หัวเดียวกับความคืบหน้า; hover พื้น card-2; `.selected` พื้น primary-soft โดยปุ่มชื่องานถือ `aria-current="true"` (ไม่ใช้ aria-selected บน tr); `.is-done` จุดไทม์ไลน์เล็กลงเป็น 8px ให้แถวที่กำลังเดินเด่นกว่าแถวที่จบแล้ว; cursor pointer
- **Patch Row:** แถวย่อยใต้งาน padding `0 12px 12px 48px` พื้น card-2 บรรจุกล่อง `patch-inline` (ขอบ #f5c9a8 พื้น warn-soft มุม 6 ข้อความ 12/600 warn-text + ปุ่ม "นำ patch เข้าโปรเจกต์" (btn ok) / ปฏิเสธ — นำเข้าต้องผ่านกล่องยืนยันที่ระบุไฟล์)
- **Done rows:** งานที่เสร็จบอกสถานะและเวลาในชิปเดียว — chip `done` โทน ok มีไอคอน check 14px + "เสร็จ · X วิ" ที่คอลัมน์สถานะ ส่วนช่อง "ความคืบหน้า · ผล" ใส่ QA · เครื่องมือ · ต้นทุน แบบบรรทัดเดียว (`.c-meta-inline` 12 muted) แทนแถบ %; ในบล็อก (≤ 700) แถวเสร็จซ่อนไทม์ไลน์ด้วย; งานที่ยังไม่เริ่มก็ใช้ `wait-mark`; งานที่ล้มเหลวแสดง `fail-mark` (circle-x + ข้อความผิดพลาด 12/600 bad-text) ในช่องความคืบหน้า
- **กล่องแคบกว่า 1000px / 700px:** ทิ้งคอลัมน์ QA · เครื่องมือ · ต้นทุนก่อน แล้วจึงเป็นรายการบล็อก ผ่าน container query (ดู Layout)

### Result Row (แท็บผลงาน)
- **Collapsed (ค่าเริ่มต้น):** สองบรรทัดต่อโจทย์ — ปุ่มหัว `.head` (chevron + ชื่อโจทย์ 600 ตัดที่ 2 บรรทัด + chip สถานะ) และบรรทัดข้อเท็จจริง `.meta` 12 muted (เวลา · ต้นทุน · จำนวนงานย่อย · จำนวนไฟล์ภาพ) + chip โปรเจกต์ + ปุ่ม ghost small "ดาวน์โหลด .md" ชิดขวา; chip ที่ขึ้นในแถวนี้มีเฉพาะสิ่งที่กำลังเกิดหรือล้มเหลว (กำลังอัปโหลด/อัปโหลดไม่สำเร็จ, กำลังแจ้งผล/แจ้งผลไม่สำเร็จ, กำลัง push, กำลังตรวจ/ตรวจข้อเท็จจริงไม่สำเร็จ) และกล่องอนุมัติ push ที่รอผู้ควบคุม (`.push-controls`) แสดงใต้แถวเสมอ — ของที่สำเร็จแล้วและที่มาของโจทย์ไม่ขึ้นจนกว่าจะกาง
- **Expanded (`.result.open` → `.res-body`):** grid gap 12 เยื้องเท่าตัวอักษรของชื่อโจทย์ (`--res-indent` 38px = padding 12 + chevron 16 + gap 10; ≤ 600: 12px) เรียงตามที่ใช้: แถวเครื่องมือ (ดาวน์โหลด .md เป็นปุ่ม default ใบเดียว · คัดลอกผลลัพธ์ / อ่านออกเสียง / ตรวจข้อเท็จจริง เป็น ghost · ปุ่ม ghost "เพิ่มเติม" (`aria-expanded`, chevron หมุน 180°) เปิดเครื่องมือที่ใช้นาน ๆ ครั้งต่อท้ายในแถวเดียวกัน: เพิ่มงานค้างจากผลงาน, คัดลอกพาธโฟลเดอร์) → กล่อง `.res-info` (พื้น card-2 ขอบ hairline มุม 6 padding 10×12: chip ที่มา/การแจ้งผล + แถวลิงก์คลาวด์ + สถานะ push ที่ไม่ได้รออนุมัติ) → ผลตรวจข้อเท็จจริง (`fc-box`) → ไฟล์ภาพ (ป้าย `.res-label` 12/600 muted + ภาพย่อ) → markdown ผลลัพธ์ (เส้นคั่นบน hairline)
- **Thumb (ใช้ร่วมกับ drawer และหน้าจอการทำงาน):** ภาพย่อ 120px (หน้าจอการทำงาน 150) มุม 6 ขอบ hairline; ใต้ภาพ 2 บรรทัด — ชื่อไฟล์ตัดด้วย … และขนาดภาพ · ขนาดไฟล์ 12 muted (ภาพจำลองต่อท้าย "· sim"); ปุ่มดาวน์โหลดเป็นไอคอน 28×28 ที่มุมขวาบนของภาพ (พื้นขาว ขอบ `line-2` มุม 4; 44×44 บน pointer: coarse) มี `aria-label`; พรอมป์ต์ ผู้ให้บริการ และต้นทุนอยู่ใน `title` ของภาพ
- **Rule:** ในแถวที่ยังไม่กาง ขึ้นได้เฉพาะสิ่งที่ผิดปกติ กำลังเกิด หรือรอผู้ควบคุม — รายการจึงไล่อ่านได้ทีละสองบรรทัด

### Timeline (tl — ท่าประจำของหน้า)
- **Structure:** `<span class="tl" role="img" aria-label="ไทม์ไลน์ ขั้น n/5: …">` บรรจุจุด 5 จุด (`<i class="tl-dot">`) ตามขั้น สั่งงาน → รับงาน → กำลังทำ → ตรวจ QA → เสร็จ และป้ายข้อความ 12/600 muted ห่าง 10px (ซ่อนได้)
- **Dot:** 10px วงกลม พื้นขาว ขอบ 2px `dot-slate` #8b97ad (≥ 3:1 บนขาว); ห่างกัน 14px เชื่อมด้วยเส้น 2px `line-2` (pseudo ::before ของจุดถัดไป)
- **States:** `.on` (ผ่านแล้ว) พื้น/ขอบ `ok-text` (เขียวเข้ม ≥ 3:1 — ไม่ใช่ `ok`) และเส้นเชื่อมระหว่างสอง `.on` เป็น ok-text; `.now` (ปัจจุบัน) พื้น/ขอบ Blue + `tlpulse` 1.4s ease-out infinite (วงแหวน 0→6px ที่ 35%→0); `.bad` พื้น/ขอบ bad และป้ายเป็น bad-text; เสร็จครบ 5 จุดเขียว ป้าย `done` เป็น ok-text ไม่มีจุดเต้น; ในแถว `.task-row.is-done` จุดเล็กลงเป็น 8px ขอบ 1.5px (สีคงเดิม จึงยังผ่าน 3:1) ให้แถวที่กำลังเดินเด่นกว่า; ในกล่อง ≤ 1000px ซ่อน `tl-label` เหลือจุดอย่างเดียว
- **Transition:** background / border-color 180ms ease-out เมื่อเลื่อนขั้น
- **Reduced motion:** `prefers-reduced-motion: reduce` ปิด animation และ transition ทั้งหน้า

### Progress (prog / util)
- **Bar:** สูง 6 มุม 3 ราง `track`; fill `<i>` Blue มุม 3 เปลี่ยนความกว้าง 200ms ease-out; `role="progressbar"` + aria-valuenow
- **Meta:** บรรทัดใต้แถบ 12 muted: % 600 Ink → tool-chip (ถ้ามี) → เฟสตัดบรรทัดเดียว
- **Utilization (แท็บตัวชี้วัด):** รูปเดียวกันกว้าง 90 inline; fill เป็นสีตำแหน่ง (inline) — ที่เดียวที่สีตำแหน่งเป็นแถบ
- **ตารางตัวชี้วัด (agent-table):** ลำดับคอลัมน์ พนักงาน · สถานะ · ต้นทุน · QA · เสร็จ/ล้ม · เวลาเฉลี่ย · อัตราใช้งาน · โทเคน · ส่งต่อ · เครื่องมือ · สำเร็จ (ต้นทุนอยู่คอลัมน์ 3 ให้ KPI ต้นทุนเลื่อนมาหาได้); คอลัมน์แรก sticky ซ้าย พื้นขาว (หัว card-2) ขอบขวาเป็น Sticky Edge; เวลาเฉลี่ยเป็น "—" เมื่อคนนั้นยังไม่มีงานเสร็จ (ไม่โชว์ 0 ms); แถบสรุปด้านบนเป็น grid `repeat(auto-fit, minmax(150px, 1fr))` คั่นด้วย hairline
- **Rule:** แถบความคืบหน้าปรากฏเฉพาะงานที่กำลังเดิน (assigned/running) และครั้งเดียวต่อบริบท (แถวงาน, drawer, หน้าจอการทำงาน); งานที่จบแล้วไม่วาดแถบ — ในตารางเป็น "—" และเวลาไปอยู่ใน chip สถานะ

### Drawer (รายละเอียดคน/งาน)
- **Shape:** fixed ขวา ใต้ topbar กว้าง `min(480px, 100vw)` พื้นขาว เส้นซ้าย hairline เงา Overlay; `role="dialog" aria-modal="false"` ปิดด้วย Esc / ปุ่ม / คลิกนอก (คลิกบน topbar, แท็บ, แถบกรอง, แถบสั่งงาน, KPI, เครื่องมือการ์ด, roster และการ์ดฉากไม่นับเป็น "นอก" — drawer คงอยู่ขณะสลับมุมมอง) หรือปุ่ม Back ของเครื่องบนจอ ≤ 900; ที่ ≥ 1000 เปิดแล้ว `body.drawer-open` ดัน main ขวาเท่าความกว้าง drawer (360 / 400 / 480 ตามช่วงจอ) ไม่ทับตาราง ต่ำกว่านั้นทับ
- **Enter:** keyframes `slide` 180ms (เลื่อนจาก 16px ขวา + fade)
- **Head:** padding 12×16 เส้นล่าง: อวาตาร์ 40 + h2 18/600 ตัดบรรทัดเดียว (≤ 900: 2 บรรทัด) + บรรทัดบทบาท 12 muted (ตำแหน่ง · โมเดล · chip สถานะ) + ปุ่ม ghost ชิดขวา
- **Body:** padding 14×16×24 grid gap 16 เลื่อนในตัว; แต่ละ `section` นำด้วย h3 ลูกโดยตรง (`.section > h3`) 12 uppercase 0.04em muted + ไอคอน — หัวข้อ markdown ที่ซ้อนอยู่ข้างในยังใช้ขนาดของ `.md`
- **Boxes inside:** duty / stream (pre-wrap สูงสุด 260, `.live` มีเคอร์เซอร์ ▍ สี ok — ใช้เฉพาะขณะกำลังทำ; งานที่จบแล้วแสดงผลงานเป็น markdown ใน `.md.compact` ขอบ hairline มุม 6 ไม่จำกัดความสูง) / `details.more` (summary 12/600 Slate hover Ink — ซ่อนการส่งต่อของงานที่จบแล้ว) / กล่องส่งต่อ (select เริ่มที่ตัวเลือก placeholder ปิดใช้งาน "เลือกคนที่จะรับงาน…" คนตำแหน่งเดียวกับงานขึ้นก่อน แล้วคนว่าง; ปุ่ม "ส่งต่องาน" disabled จนกว่าจะเลือกคน) / review-box (คะแนน 24/700 ok-text หรือ warn-text) / patch-box (ขอบ #f5c9a8) / kv (2 คอลัมน์ เส้นประ hairline) / timeline-list (60px | 1fr, 12px) / mini-row (ปุ่มขอบ hairline มุม 4 hover card-2) — ทั้งหมดพื้น card-2 ขอบ hairline มุม 6 ไม่มีเงา

### Modal Dialog (ตั้งค่า / หน้าจอการทำงาน / ยืนยัน)
- **Element:** `<dialog class="modal-dialog">` จริง padding 0 ไม่มีขอบ มุม 8 เงา Overlay backdrop `rgba(24,36,51,.45)`; กว้าง `min(1040px, 100vw − 32px)` (ตั้งค่า) / 900 (หน้าจอ) / 460 (`.confirm`, มี `aria-describedby="confirmBody"`) / 600 (`.help`) สูงสุด `100vh − 32px`
- **Help dialog:** เปิดจากปุ่ม info บน topbar หรือคีย์ `?`; body (`.help-body`) เป็น section ละหมวด gap 14 หัวข้อ 14/600 ข้อความ Ink; คีย์ลัดเป็น `dl` สองคอลัมน์ (`auto 1fr` gap 6×14) และปุ่มคีย์เป็น `kbd` — พื้น card-2 ขอบ 1px `line-2` ขอบล่าง 2px มุม 4 mono 12 กว้างขั้นต่ำ 22; เนื้อหาอธิบายไทม์ไลน์ 5 ขั้น คะแนน QA การอนุมัติ SIM/LIVE และฉาก 3 มิติ
- **Work screen terminal:** ขณะทำงาน `.scr-term` เป็นพื้นเข้ม #1d2430 ขอบ #2c3542 ตัวอักษร mono #d8e3f0; เมื่อจบ `.scr-term.done` ถอดพื้นเข้มและขอบออก แสดงผลงานเป็น `.md.compact` ไม่จำกัดความสูง ไม่มี scroll ซ้อน; หมวด QA ซ่อนเมื่อไม่มีรีวิวและงานไม่ได้กำลังทำ — พื้นเข้มมีความหมายว่า "กำลังสตรีม" เท่านั้น
- **Structure:** `.m-head` padding 12×16 เส้นล่าง (h2 18/600 + m-sub 12 muted + ปุ่มปิด ghost icon-only ชิดขวา) → `.m-body` padding 16 grid gap 16 เลื่อนในตัว → `.m-foot` padding 12×16 เส้นบน พื้น card-2 (ข้อความช่วย 12 ชิดซ้าย ปุ่มชิดขวา)
- **Confirm:** body grid gap 10 มี `ul` และ `warn-note` (พื้น warn-soft ตัวอักษร warn-text 12/500 มุม 6 ไอคอน alert) ปุ่มยืนยันเป็น primary หรือ danger.solid ตามความเสี่ยง โฟกัสเริ่มที่ปุ่ม "ยกเลิก" ใน `.m-foot` โดยปริยาย (ไม่ใช่ปุ่มปิดที่หัว); ด่านนี้กั้นทุกการกระทำที่เสียเงินหรือย้อนไม่ได้: เปิด LIVE, ยกเลิกงาน, หยุดคน, ปฏิเสธ patch/push, ทำใหม่ (retry), ส่งต่อ (handoff), นำ patch เข้าโปรเจกต์ — เมื่ออยู่ในโหมด LIVE กล่องแนบ warn-note ค่าใช้จ่าย
- **Settings mode-row:** grid `1fr auto 1fr` padding 12×16 ขอบ hairline มุม 6 พื้น card-2; ตัวเลือกที่เปิดอยู่ (`mode-opt.on`) ชื่อเป็น Blue; โฟกัสแรกของ dialog ตั้งค่าอยู่ที่ switch; ตารางตั้งค่าต่อคนใช้ ttable หัว sticky แถว dirty พื้น yellow-soft + chip "แก้แล้ว"

### Switch (SIM/LIVE)
- **Shape:** 48×26 999px ขอบ `line-2` พื้น #d5dae1; ลูกบิด 20px ขาวเงา Knob ที่ 2px
- **On:** `aria-checked="true"` พื้น/ขอบ ok ลูกบิดเลื่อน 22px (180ms); disabled opacity .5
- **Rule:** switch ตัวนี้มีที่เดียวคือใน dialog ตั้งค่า และการเปิด LIVE ต้องผ่าน confirmDialog ที่บอกค่าใช้จ่ายก่อน ไม่มีทางลัดบน topbar (pill โหมดแสดงสถานะเท่านั้น)

### Toasts
- **Shape:** การ์ดขาว ขอบ hairline มุม 6 เงา Floating padding 10×12 grid `auto 1fr auto` gap 10 กว้าง `min(380px, 100vw − 32px)` ซ้อนกันมุมขวาบนใต้ topbar 12px (สูงสุด 4 ใบ)
- **Kind:** ไอคอน 18px เป็นตัวบอกประเภท — ok circle-check เขียว / warn alert ส้ม / bad circle-x แดง / ปกติ info Slate; ข้อความ 14 Ink; ปุ่มปิด 28×28 ghost
- **Behavior:** keyframes `pop` 180ms (เลื่อนลง 6px + fade); อยู่ 5 วิ (bad 9 วิ) หยุดนับเมื่อ hover; `role="status"` (bad เป็น `alert`)

## Do's and Don'ts

### Do:
- **Do** ใช้ไอคอนจาก SVG sprite ในหน้า (`<svg class="i"><use href="#i-…"/></svg>`, Tabler Icons 16px stroke 2) สำหรับไอคอนทุกตัว — ขนาด `sm` 14 / ปกติ 16 / `lg` 20 เท่านั้น
- **Do** รักษาขนาดตัวอักษร 4 ขั้น 12 / 14 / 18 / 24 และไม่ลงต่ำกว่า 12px ไม่ว่าจอใด
- **Do** ให้สีสถานะมาเป็นคู่ `-soft` (พื้น) + `-text` (ตัวอักษร) บนพื้นขาว และใช้ solid เฉพาะจุด/ไอคอน/สวิตช์ที่ไม่มีตัวอักษร
- **Do** ใช้น้ำเงินหลัก #0054a6 เฉพาะปุ่มหลัก ลิงก์ สิ่งที่เลือก และตัวชี้ความคืบหน้า (The Action-Only Blue Rule)
- **Do** ให้ทุกงานพกไทม์ไลน์ 5 ขั้น (สั่งงาน → รับงาน → กำลังทำ → ตรวจ QA → เสร็จ) ในแถวของตัวเอง จุดปัจจุบันเต้นด้วย `tlpulse` และปิดเมื่อ `prefers-reduced-motion`
- **Do** เปลี่ยนสถานะด้วย transition 180ms `cubic-bezier(0.2, 0.7, 0.2, 1)` (ความกว้างแถบ % 200ms) ไม่มี choreography ตอนโหลด; การเลื่อนไปแถวใหม่ใช้ smooth scroll เฉพาะเมื่อไม่ได้ขอ reduced-motion
- **Do** ทำให้ของที่กดได้เป็น `<button>` จริง มี focus-visible outline 2px น้ำเงิน และสูง ≥ 44px บน pointer: coarse (รวมปุ่มชื่องานในตาราง ปุ่มปิด drawer/dialog 44×44 และ summary ของ details); iframe ฉาก 3 มิติอยู่นอก tab order (`tabindex=-1`), skip link พาไปที่ช่องสั่งงาน `#goalInput`, เหตุการณ์ที่มาถี่ประกาศผ่าน live region `#liveStatus` (sr-only, รวมทุก 2 วิ) และการวาดใหม่ทุกครั้งต้องไม่ทำให้โฟกัสคีย์บอร์ดหลุด (setHtml ข้ามเมื่อ HTML ไม่เปลี่ยน; flush คืนโฟกัสตามคีย์ data-agent / data-kpi / data-job / data-result / data-open-task / data-tab เมื่อ element เดิมถูกแทนที่)
- **Do** กั้นทุกการกระทำที่เสียเงินหรือย้อนไม่ได้ (LIVE, ยกเลิก, หยุด, ปฏิเสธ, ทำใหม่, ส่งต่อ, นำ patch เข้า) ด้วย confirm dialog ที่บอกผลลัพธ์และค่าใช้จ่าย
- **Do** แยกพื้นผิวภายในการ์ดด้วยเส้น hairline หรือพื้น card-2 (เช่น แถวหัวโจทย์ หัวตาราง กล่องใน drawer)
- **Do** ใช้สีประจำตำแหน่งจากเซิร์ฟเวอร์เป็น inline style เฉพาะ `border-color` ของอวาตาร์ จุด และ `background` ของแถบ utilization

### Don't:
- **Don't** ใช้อีโมจิเป็นไอคอนในโครงหน้า ปุ่ม chip หรือหัวข้อ — อีโมจิเหลือได้ที่เดียวคือ fallback ของอวาตาร์เมื่อไม่มีใบหน้า 3 มิติ
- **Don't** ใส่แถบสีด้านข้าง (side stripe) บนการ์ด แถว toast หรือกล่องใด ๆ — สถานะอยู่ใน chip/pill/ไอคอน
- **Don't** ใช้สีประจำตำแหน่ง 7 สีเป็นสีตัวอักษรหรือพื้นการ์ด (สีสว่างเกินสำหรับพื้นขาว)
- **Don't** เพิ่ม animation แบบ infinite ตัวที่สองนอกจาก `tlpulse` ของจุดปัจจุบันบนไทม์ไลน์
- **Don't** ซ้อนการ์ดในการ์ด (การ์ดที่มีขอบ + เงาอยู่ในการ์ดอีกใบ) — ใช้กล่อง card-2 ขอบ hairline ไม่มีเงาแทน
- **Don't** ใช้ตัวอักษรต่ำกว่า 12px หรือขนาดนอก 12 / 14 / 18 / 24
- **Don't** แสดงชื่ออาชีพ Ragnarok (lord-knight, sniper, …) หรือ `agent.jobId` เป็นป้ายบนหน้า — เป็นคีย์ภายในของไฟล์โมเดลเท่านั้น
- **Don't** วางสวิตช์ SIM/LIVE ไว้ที่ใดนอกจาก dialog ตั้งค่า และห้ามเปิด LIVE โดยไม่ผ่านกล่องยืนยันที่บอกค่าใช้จ่าย — pill โหมดบน topbar แสดงสถานะเท่านั้น
- **Don't** ใช้เงาเพื่อยกการ์ดตอน hover หรือใช้เงาเกิน 3 ระดับที่มี (`--shadow`, `--shadow-md`, `--shadow-lg`)
- **Don't** ใช้ gradient กับสีสถานะหรือสีประจำตำแหน่ง — ทุกสีแบน (gradient เดียวที่มีคือพื้นหลัง radial ของอวาตาร์ที่ยังไม่โหลด)
