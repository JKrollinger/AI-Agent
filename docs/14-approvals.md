# 14 — ขออนุญาตก่อนใช้เครื่องมือ · AI ถามคนกลางงาน · กล่อง "รอคุณ" · net-guard

ระยะ 1 ของแผนพัฒนาจาก BotTeam (งานค้าง `[BotTeam ระยะ 1]`): ให้คนคุมการกระทำที่มีผลข้างเคียงของ AI ได้ทันเวลา และปิดช่อง SSRF ที่ผลตรวจความปลอดภัย run-1 พบ
โค้ดหลัก: `server/approvals.js`, `server/net-guard.js` · เทสต์: `tools/tests/test-approvals.mjs`, `tools/tests/e2e-approvals.mjs`

## 1. ภาพรวม

```
AI เรียกเครื่องมือ (client tool: MCP / generate_image)
  └─ gateTool: กฎของเครื่องมือนี้ = "ask"?
        ├─ ไม่ใช่ → เรียกเลย (เหมือนเดิม)
        └─ ใช่ → เปิดคำขอ (approvals.request) → task.waiting = { kind: "approval", tool }
                 ├─ แดชบอร์ด: การ์ดใต้แถวงาน + KPI "รอการอนุมัติของคุณ" + แจ้งเตือนเบราว์เซอร์
                 ├─ Telegram: webhook "inbox.waiting" (ผ่าน Hermes) รวมหลายเรื่องเป็นข้อความเดียว
                 └─ คนตอบ: อนุญาตครั้งนี้ → เรียกจริง · อนุญาตเสมอ → ตั้งกฎ allow + เรียก · ไม่อนุญาต/หมดเวลา → ไม่เรียก (โมเดลได้ผลว่าไม่อนุญาตแล้วทำต่อ)
AI ขาดข้อมูลสำคัญ → เครื่องมือ ask_human(question, choices?) → task.waiting = { kind: "question" } → คนตอบ → คำตอบกลับไปที่โมเดล
```

- สถานะงานยังเป็น `running` ระหว่างรอ (ตัวจัดคิว/งบ/ยกเลิกทำงานเหมือนเดิม) — ใช้ฟิลด์ `task.waiting` / `agent.waiting` บอกว่ารอคน
- ยกเลิกงานระหว่างรอ = คำขอหายจากกล่อง (AbortError) · เซิร์ฟเวอร์รีสตาร์ต = งานที่กำลังทำถูกยกเลิกตามเดิม และ `task.waiting` ถูกล้าง
- server tools ของ Claude (web_search / web_fetch / code_execution) ทำงานฝั่ง Anthropic — ขออนุญาตก่อนไม่ได้ (ปิดต่อตำแหน่งได้ตามเดิม)
- QA ไม่ได้รับ `ask_human` (ตอบเป็น JSON)

## 2. กฎอนุมัติ (`data/approval-rules.json`)

| กฎ | ความหมาย |
|---|---|
| ไม่มีกฎ (ปกติ) | ใช้ได้ตามสิทธิ์ตำแหน่ง/โปรเจกต์ — เหมือนก่อนมีระบบนี้ |
| `ask` — ต้องขออนุญาต | หยุดรอคนอนุญาตก่อนทุกครั้ง |
| `allow` — อนุญาตเสมอ | ไม่ถาม (ใช้ทับกฎทั้งระบบได้) |

- คีย์: ชื่อเครื่องมือรายตัว (`playwright__browser_navigate`, `generate_image`, `remember` = จดความจำข้ามงาน — docs/17) หรือทั้งระบบภายนอก (`mcp:playwright`) — **ชื่อรายตัวมาก่อน**
- ตั้งที่หน้า **เชื่อมต่อ → กฎอนุมัติเครื่องมือ** (`/settings#rules`) · ปุ่ม **ใช้ชุดแนะนำ** = `ask` ให้ระบบที่เปิดเว็บ/เขียนไฟล์/ส่งข้อความ/แก้ข้อมูลภายนอก (`playwright`, `chrome-devtools`, `fetch`, `filesystem`, `git`, `github`, `line`, `mcp-toolbox` ที่ลงทะเบียนไว้)
- ปุ่ม **อนุญาตเสมอ** บนการ์ด = ตั้งกฎ `allow` ของเครื่องมือนั้น (ถามยืนยันก่อนทุกครั้ง)

## 3. REST API (ผู้ดูแลเท่านั้น — โทเคน `jobs` ได้ 403)

| method | path | ทำอะไร |
|---|---|---|
| GET | `/api/inbox` | `{ requests, rules }` เรื่องที่รอคนทั้งหมด |
| POST | `/api/inbox/:id/answer` | approval: `{ decision: "once" \| "always" \| "deny" }` · question: `{ answer: "ข้อความ" }` หรือ `{ choice: 0 }` → 404 เมื่อตอบไปแล้ว/หมดเวลา/งานถูกยกเลิก |
| GET | `/api/approval-rules` | `{ rules, tools }` (tools = รายการที่ตั้งกฎได้) |
| PUT | `/api/approval-rules` | `{ key, effect: "ask" \| "allow" \| "default" }` (`default` = ลบกฎ) |
| POST | `/api/approval-rules/recommended` | ใช้ชุดแนะนำ → `{ rules, applied }` |

event (SSE): `inbox.updated { action: added|resolved|cancelled|expired, request, requests }` · `approvals.rules { rules }` · snapshot ของ SSE มี `requests` (โทเคน jobs ไม่ได้รับ `/api/events` และ `/api/state` ไม่มีรายการนี้)

## 4. แจ้งเตือน

- **เบราว์เซอร์**: ปุ่ม 🔔 บนแถบบน (แสดงเมื่อยังไม่เคยอนุญาต) → แจ้งเตือนเฉพาะตอนแท็บไม่อยู่หน้าจอ · หลายเรื่องใกล้กันรวมเป็น "N เรื่องรอคุณ" (หน่วง 4–12 วินาที) · คลิก → แดชบอร์ดที่ตัวกรอง "รอคุณ"
- **Telegram (ผ่าน Hermes)**: POST ไปที่ `JOB_WEBHOOK_URL` ด้วย `event: "inbox.waiting"` (เซ็นลายเซ็นเหมือน webhook ผลโจทย์) — ใช้ช่อง `goal` (= "N เรื่องรอคุณ"), `summary` (รายการ), `resultPath` (ลิงก์ `DASHBOARD_URL/#inbox`) จึงแสดงด้วย route `grock` เดิมได้โดยไม่ต้องแก้ config ของ Hermes
- ลิงก์ลึก: `/#inbox` เปิดแท็บงานที่ตัวกรอง "รอคุณ" แล้วเลื่อนไปการ์ดแรก

## 5. net-guard (`server/net-guard.js`)

ตรวจปลายทางของคำขอขาออกที่มาจากการตั้งค่า/ผู้เรียก ก่อนส่งทุกครั้ง (แนวทางเดียวกับ Rakazo — Apache-2.0)

1. URL: `http(s)` เท่านั้น · ห้ามชื่อผู้ใช้/รหัสผ่านใน URL · ห้ามชื่อโฮสต์ภายใน (`localhost`, `*.local`, `*.internal`, `*.lan`, metadata)
2. DNS: resolve ทุกที่อยู่ — มีอันใดเป็น loopback / LAN / link-local / CGNAT / metadata / multicast (รวม IPv4-mapped, NAT64, รูปฐานสิบหก) → ปฏิเสธ
3. ข้อยกเว้นตั้งชื่อชัด: `โฮสต์` (ทุกพอร์ต) หรือ `โฮสต์:พอร์ต`

| ใช้ที่ | ข้อยกเว้น |
|---|---|
| HTTP MCP (`server/mcp.js`: ทุก POST + DELETE ปิดเซสชัน) | `MCP_ALLOW_PRIVATE=127.0.0.1:9000,mcp.lan` · ไม่ตามรีไดเรกต์ · body ≤ 50 MB (เท่า stdio) |
| `webhookUrl` ที่มากับโจทย์ | โฮสต์ที่เขียนตรงตัวใน `WEBHOOK_ALLOWED_HOSTS` (ไม่นับแบบ `.โดเมน`) · ห้ามพอร์ตของศูนย์ควบคุมเองบนเครื่องนี้เสมอ |
| ทุก webhook (รวม `JOB_WEBHOOK_URL`) | ไม่ตามรีไดเรกต์ (3xx = ล้มเหลว) — `JOB_WEBHOOK_URL` จาก .env ไม่ผ่านการตรวจที่อยู่ (ผู้ดูแลตั้งเอง เช่น Hermes ที่ 127.0.0.1:8644) |

ข้อจำกัดที่เหลือ: ตรวจก่อนส่งแล้ว `fetch` resolve ซ้ำเอง — DNS ที่เปลี่ยนคำตอบระหว่างสองครั้ง (rebinding) ยังเป็นความเสี่ยงที่เหลือ

## 6. ตัวแปร `.env`

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `APPROVAL_TIMEOUT_MIN` | 60 | ไม่มีคนตอบคำขออนุญาตภายในเวลา = ไม่อนุญาต |
| `ASK_HUMAN` | 1 | 0 = ไม่ให้ AI ถามกลางงาน |
| `ASK_HUMAN_TIMEOUT_MIN` | 30 | ไม่มีคนตอบคำถามภายในเวลา = AI ทำต่อด้วยสมมติฐาน (ระบุในผลงาน) |
| `ASK_HUMAN_MAX` | 2 | คำถามสูงสุดต่องาน 1 รอบ |
| `INBOX_NOTIFY` | 1 | 0 = ไม่แจ้ง "เรื่องรอคุณ" ไปที่ `JOB_WEBHOOK_URL` |
| `INBOX_NOTIFY_DELAY_MS` | 10000 | รวมเรื่องที่เข้ามาใกล้กันก่อนแจ้ง |
| `DASHBOARD_URL` | — | ลิงก์ในข้อความ Telegram เช่น `https://aiworkforce-center.com` |
| `MCP_ALLOW_PRIVATE` | — | HTTP MCP ที่อยู่ในเครื่อง/LAN ที่อนุญาต |

## 7. ทดสอบ

- `node tools/tests/run.mjs approvals` — unit (net-guard, กฎ, gateTool, ask_human, แจ้ง Telegram) + e2e (เซิร์ฟเวอร์ LIVE กับ fake-anthropic + fake MCP: ask → ปฏิเสธไม่เรียกจริง, อนุญาตเสมอ → กฎ allow, ask_human ด้วยตัวเลือก, ยกเลิกระหว่างรอ, โทเคน jobs 403, webhook inbox.waiting)
