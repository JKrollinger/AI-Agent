# เชื่อมเครื่องมือภายนอกผ่าน MCP และหน้าตั้งค่าการเชื่อม API

> หน้าตั้งค่า: `http://127.0.0.1:3789/settings` (ปุ่ม "เชื่อมต่อ API" บนแถบบนของแดชบอร์ด) · โค้ด: `server/mcp.js`, `server/integrations.js`, `server/secrets.js`, `server/integrations-catalog.js`, `public/settings.html` + `settings.js` · ทดสอบ: `node tools/tests/run.mjs integrations`

## 1. เครื่องมือของทีม AI มี 3 ชั้น

| ชั้น | ตัวอย่าง | รันที่ไหน | ตั้งค่าที่ไหน |
|---|---|---|---|
| **server tools ของ Claude** | `web_search`, `web_fetch`, `code_execution` | ฝั่ง Anthropic (เราแค่ส่ง `tools` ไปกับคำขอ) | `ROLES[role].tools` ใน `server/agents.js` (docs/02 §8.1) |
| **client tools ในตัว** | `generate_image` (adapters/image.js), Claude Code headless (apply.js) | ฝั่งเรา โค้ดเฉพาะทางต่อเครื่องมือ | `.env` (`IMAGE_PROVIDER`, `OPENAI_API_KEY` …) |
| **เครื่องมือภายนอกผ่าน MCP** *(เอกสารนี้)* | GitHub, Playwright, ระบบไฟล์, ฐานข้อมูล, ERP/CRM ที่มี MCP server | โปรเซส/บริการ MCP แยกต่างหาก — ศูนย์ควบคุมเป็น **MCP client** | หน้า `/settings` → `data/integrations.json` + คีย์ใน `data/secrets.json` |

MCP (Model Context Protocol) คือมาตรฐานกลางที่เครื่องมือภายนอกประกาศ "เครื่องมือ" (ชื่อ คำอธิบาย JSON schema ของ input) แล้วรับคำสั่งเรียกผ่าน JSON-RPC 2.0
ศูนย์ควบคุมต่อกับ MCP server ได้ 2 แบบ:

- **stdio** — รันคำสั่งบนเครื่องที่รันเซิร์ฟเวอร์ (เช่น `npx -y @playwright/mcp@latest`) คุยผ่าน stdin/stdout บรรทัดละ 1 ข้อความ
- **http** — ต่อไปยัง URL (Streamable HTTP) เช่น `https://api.githubcopilot.com/mcp/` ใส่คีย์ในหัว `Authorization`

ไม่มี dependency เพิ่ม: `server/mcp.js` พูด JSON-RPC เองเหมือน `tools/mcp-server.mjs` (ซึ่งเป็นฝั่ง *server* ให้ Hermes/Claude Code สั่งงานเรา — ตอนนี้เรามีทั้งสองฝั่ง)

## 2. ภาพรวมการไหล

```
ผู้ดูแลเปิด /settings
  → เพิ่มระบบภายนอก (จากแคตตาล็อกหรือกรอกเอง) → ใส่คีย์ลงคลัง → "ทดสอบ" (initialize + tools/list) → เลือกตำแหน่งที่ใช้ได้ → เปิดใช้
      ↓ บันทึก data/integrations.json (คีย์อยู่ใน data/secrets.json แยกต่างหาก อ้างด้วย ${secret:NAME})

กัปตันมอบหมายงานให้พนักงาน (โหมด LIVE)
  → executor.liveRun → integrations.createMcpTools({ role, agent, task })
      → เลือก integration ที่ enabled และ roles มีตำแหน่งนี้ (+ allowlist ของโปรเจกต์/ต่อคน)
      → ต่อ MCP server (pool ต่อ integration ใช้ร่วมกันทุกงาน, ตัดเมื่อว่างเกิน INTEGRATIONS_IDLE_MS)
      → tools/list → แปลงเป็น client tools ชื่อ "<integrationId>__<toolName>" ส่งให้ Claude ร่วมกับ server tools และ generate_image
  → โมเดลตอบ stop_reason "tool_use" → llm.js tool-use loop (เดิม) → run() ของเครื่องมือนั้น
      → integrations.callIntegration → tools/call ที่ MCP server (timeout ต่อครั้ง, จำกัดครั้งต่องาน)
      → ผลเป็นข้อความ (ตัดที่ MCP_RESULT_CAP) ส่งกลับเป็น tool_result · ภาพที่ server ส่งกลับถูกบันทึกเป็นไฟล์ผลงาน files/
      → audit: event "integration.call" (logs/events.jsonl + ประวัติในหน้า /settings) + บรรทัดในแท็บ "บันทึก" + task.history
  → แดชบอร์ด/ออฟฟิศ 3 มิติ เห็นไอคอน 🔌 "กำลังใช้ <ชื่อระบบ> (<เครื่องมือ>)" เหมือนเครื่องมืออื่น (task.progress toolStep start → input → result)
```

โหมด **SIM** ไม่เรียก MCP server (ไม่มีโมเดลตัดสินใจ และกันผลข้างเคียงกับระบบจริง) แต่ปุ่ม "ทดสอบ" บนหน้า `/settings` เรียกของจริงเสมอ
กัปตัน (วางแผน/รวมผล) และ QA (ตอบเป็น JSON) ไม่ได้รับเครื่องมือภายนอก เช่นเดียวกับ `generate_image`

## 3. โมเดลข้อมูล

### 3.1 `data/integrations.json` (โฟลเดอร์ `GROCK_DATA_DIR`, ไม่เข้า git)

```json
{
  "savedAt": "2026-10-22T10:00:00.000Z",
  "servers": {
    "playwright": {
      "id": "playwright",
      "name": "Playwright (เบราว์เซอร์)",
      "transport": "stdio",
      "command": "npx",
      "args": ["-y", "@playwright/mcp@latest", "--headless"],
      "cwd": "",
      "env": {},
      "url": "",
      "headers": {},
      "roles": ["researcher", "marketer"],
      "tools": null,
      "maxCallsPerTask": 10,
      "timeoutMs": 60000,
      "enabled": true,
      "note": "",
      "createdAt": 1760000000000,
      "updatedAt": 1760000000000,
      "lastTest": { "at": 1760000000000, "ok": true, "server": { "name": "playwright", "version": "0.0.40" }, "tools": 25, "ms": 2400, "error": "" }
    },
    "github": {
      "id": "github", "name": "GitHub", "transport": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${secret:GITHUB_TOKEN}" },
      "roles": ["coder", "researcher"], "tools": ["search_repositories", "get_file_contents", "list_issues"],
      "maxCallsPerTask": 10, "timeoutMs": 60000, "enabled": true
    }
  }
}
```

| ฟิลด์ | ความหมาย |
|---|---|
| `id` | `a-z 0-9 _ -` ไม่เกิน 32 ตัว ใช้เป็นคำนำหน้าชื่อเครื่องมือ (`github__search_repositories`) และใน allowlist ของโปรเจกต์ (`mcp:github`) |
| `transport` | `stdio` (ต้องมี `command`) หรือ `http` (ต้องมี `url` http/https ไม่มี user:pass ใน URL) |
| `command` / `args` / `cwd` / `env` | โปรเซสที่รัน (stdio) — บน Windows `npx`/`uvx` ถูกเรียกผ่าน `cmd.exe` ให้เอง; `args` และ `env` อ้างคีย์ได้ด้วย `${secret:NAME}` / `${env:NAME}` |
| `url` / `headers` | ปลายทาง http — `headers` อ้างคีย์ได้เหมือน `env` (มักเป็น `Authorization: Bearer ${secret:NAME}`) |
| `roles` | ตำแหน่งที่ใช้ได้: `marketer researcher finance engineer coder` (ว่าง = ไม่มีใครใช้; `reviewer`/`captain` ใส่ไม่ได้) |
| `tools` | `null` = ทุกเครื่องมือที่ server ประกาศ · อาร์เรย์ชื่อ = allowlist (เลือกจากรายการหลังกดทดสอบ) |
| `maxCallsPerTask` | จำนวนครั้งสูงสุดที่งาน 1 ชิ้นเรียกระบบนี้ (1–100, ค่าเริ่มต้น 10) เกินแล้ว tool_result แจ้งโมเดลว่าหมดโควตา |
| `timeoutMs` | เวลารอต่อการเรียก 1 ครั้ง (1,000–600,000) การเชื่อมต่อครั้งแรกรออย่างน้อย 90 วิ (npx ดาวน์โหลดแพ็กเกจรอบแรก) |
| `lastTest` | ผลปุ่ม "ทดสอบ" ล่าสุด (เซิร์ฟเวอร์บันทึกให้) |

ค่าใน `env`/`headers`/`args` ที่ **เป็นคีย์ตรง ๆ** (ชื่อมี token/key/secret/password/auth หรือหัว Authorization/X-Api-Key/Cookie) จะไม่ถูกส่งกลับหน้าเว็บ (เห็นเป็น `••••••`) — ส่งกลับมาเป็น `••••••` = คงค่าเดิม แนะนำให้ใช้ `${secret:NAME}` แทนการวางคีย์ตรง ๆ

### 3.2 `data/secrets.json` (คลังคีย์ลับ)

```json
{ "savedAt": "…", "secrets": { "GITHUB_TOKEN": { "value": "ghp_…", "updatedAt": 1760000000000 } } }
```

- ชื่อแบบตัวแปร env: `A-Z 0-9 _` ขึ้นต้นด้วยตัวอักษร ไม่เกิน 64 ตัว · ค่าไม่เกิน 4,000 ตัวอักษร ไม่มีอักขระควบคุม
- API ส่งกลับเฉพาะชื่อ + คำใบ้ (`••••` + 4 ตัวท้ายเมื่อยาว ≥ 12) + เวลาแก้ล่าสุด + รายชื่อ integration ที่อ้างถึง — **ไม่ส่งค่ากลับ** และไม่พิมพ์ลง log
- ไฟล์ถูกเขียนด้วยสิทธิ์ 0600 (Linux/macOS; Windows ใช้ ACL ของโฟลเดอร์) และอยู่ใน `data/` ซึ่ง `.gitignore` กันไว้แล้ว — สำรอง `data/` และ `.env` ด้วยกัน
- **ผู้ให้บริการในตัว**: คีย์ชื่อ `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_API_KEY`, `STABILITY_API_KEY`, `BRAVE_API_KEY` ฯลฯ ที่ตั้งจากหน้านี้จะถูกใส่เข้า `process.env` ให้ **เฉพาะเมื่อ `.env` ไม่ได้ตั้งไว้** (`.env` มาก่อนเสมอ) · Anthropic/ภาพมีผลทันที (`liveAvailable()` และ `imageConfig()` อ่าน env ทุกครั้ง) · คลาวด์/webhook/Telegram อ่านตอนสตาร์ต → ต้องรีสตาร์ต

### 3.3 การตั้งค่าในโปรเจกต์ (`.grock/project.json`)

```json
{ "tools": { "image": true, "mcp": false },
  "roles": { "coder": { "tools": ["code_execution", "mcp:github"] } } }
```

- `tools.mcp: false` ปิดเครื่องมือภายนอกทั้งโปรเจกต์
- `roles.<role>.tools` / `agents.<id>.tools` = allowlist ชื่อเครื่องมือ: ชื่อ `mcp:<id>` อนุญาตทั้งระบบนั้น, `mcp:<id>/<tool>` อนุญาตเฉพาะเครื่องมือเดียว, `mcp:*` อนุญาตทุกระบบที่ตำแหน่งนี้มีสิทธิ์อยู่แล้ว (allowlist นี้มีผลกับ server tools และ `generate_image` ด้วย ตามเดิม)
- ปิดต่อคนด้วย ⚙ ตั้งค่า AI (`toolsEnabled=false`) เหมือนเครื่องมืออื่น

## 4. สิทธิ์และความปลอดภัย

| เรื่อง | กติกา |
|---|---|
| ใครแก้ได้ | ทุก endpoint ต้องเป็นผู้ดูแล (ล็อกอินแดชบอร์ด / `DASHBOARD_TOKEN` / Basic / เครื่องเดียวกันเมื่อ `AUTH=none`) — โทเคนสิทธิ์ `jobs` (Hermes/Telegram) เรียกไม่ได้ (403) |
| stdio = รันคำสั่งบนเครื่อง | เพิ่ม/แก้ integration แบบ stdio และปุ่ม "เรียกเครื่องมือเอง" ทำได้ **จาก localhost เท่านั้น** (เหมือนการลงทะเบียนโปรเจกต์) ผ่าน tunnel/โดเมนได้เฉพาะแบบ http และการจัดการคีย์ — ยกเว้นตั้ง `INTEGRATIONS_REMOTE_STDIO=1` |
| environment ของโปรเซส MCP | ไม่สืบทอด `process.env` ทั้งก้อน (ซึ่งมีคีย์จาก `.env` ทุกตัว) ส่งเฉพาะตัวแปรระบบพื้นฐาน (PATH, HOME/USERPROFILE, TEMP, APPDATA …) + `env` ที่ตั้งไว้ใน integration นั้น |
| ปลายทาง http | ต้องเป็น `http(s)://` ไม่มี user:pass; ถ้าเป็น `http://` ไปนอก localhost หน้าเว็บเตือน (คีย์เดินทางไม่เข้ารหัส) · **net-guard** ตรวจทุกคำขอ: ปลายทางที่ resolve เป็น loopback/LAN/link-local/metadata ถูกปฏิเสธ เว้นแต่อยู่ใน `MCP_ALLOW_PRIVATE` · ไม่ตามรีไดเรกต์ · body ≤ 50 MB ([14-approvals.md §5](14-approvals.md)) |
| ขีดจำกัด | ต่อครั้ง `timeoutMs`, ต่องาน `maxCallsPerTask` ต่อระบบ + `TOOL_MAX_ROUNDS` (รอบ tool_use รวมทุกเครื่องมือ), ผลลัพธ์ตัดที่ `MCP_RESULT_CAP` ตัวอักษร (ค่าเริ่มต้น 20,000) เพื่อคุมโทเคน |
| ข้อมูลที่เครื่องมือเห็น | input ของเครื่องมือมาจากโมเดลล้วน ๆ (โมเดลเห็นบรีฟ/ไฟล์โปรเจกต์ที่ redact แล้ว) — ระบบไม่ส่งไฟล์โปรเจกต์ให้ MCP server เอง |
| ผลลัพธ์จาก MCP = ข้อมูล ไม่ใช่คำสั่ง | ข้อความที่ MCP server ส่งกลับไปถึงโมเดลใน `tool_result` เท่านั้น (ไม่ถูกตีความโดยระบบ) และถูกตัดอักขระควบคุมก่อนลง log |
| audit | ทุกการเรียก: event `integration.call` `{ id, tool, agentId, taskId, jobId, ok, ms, args (ย่อ/ปิดบังคีย์), error }` → `logs/events.jsonl`, ประวัติ 50 รายการล่าสุดต่อระบบในหน้า `/settings`, บรรทัดในแท็บ "บันทึก" + `task.history` (ดูใน drawer ของงาน) |
| ปิดทั้งหมด | `INTEGRATIONS=0` (ยังจัดการ/ทดสอบบนหน้า /settings ได้ แต่ทีมไม่ได้รับเครื่องมือ) · `TOOLS_ENABLED=0` ปิดทุกเครื่องมือ |

ข้อควรรู้: MCP server ที่ **เขียน** ระบบจริงได้ (สร้าง issue, แก้ไฟล์, ส่งข้อความ) ทำงานตามที่โมเดลสั่งทันทีเป็นค่าเริ่มต้น
ถ้าต้องการให้มนุษย์อนุมัติก่อน ตั้งกฎ "ต้องขออนุญาต" ให้ระบบนั้นหรือเครื่องมือรายตัวที่ `/settings#rules` (ปุ่ม **ใช้ชุดแนะนำ** ตั้งให้ระบบที่เสี่ยงทั้งหมด) — งานจะหยุดรอการ์ดอนุมัติในแดชบอร์ด ([14-approvals.md](14-approvals.md))
หรือจำกัด `tools` เฉพาะตัวอ่าน (เช่น `search_*`, `get_*`, `list_*`) / ใช้โทเคนของระบบปลายทางที่มีสิทธิ์อ่านอย่างเดียว

## 5. หน้าตั้งค่า `/settings`

หน้าแยกจากแดชบอร์ด (ไม่มี roster/ฉาก 3 มิติ) โทนสว่างแบบ Tabler ชุดเดียวกับ `DESIGN.md` ใช้ `styles.css` ร่วมกัน + `settings.js` ของตัวเอง เปิดได้หลังล็อกอิน

1. **ผู้ให้บริการในตัว** — ตาราง Anthropic (โหมด LIVE), เครื่องมือสร้างภาพ (`IMAGE_PROVIDER`), คลาวด์ (S3/R2), webhook, Telegram: สถานะ "ตั้งแล้ว (.env)" / "ตั้งแล้ว (คลัง)" / "ยังไม่ตั้ง", ตัวแปรที่เกี่ยวข้อง, ปุ่ม "ใส่คีย์" (เปิดกล่องเพิ่มคีย์โดยใส่ชื่อให้) และหมายเหตุว่ามีผลทันทีหรือหลังรีสตาร์ต
2. **ระบบภายนอก (MCP)** — ตาราง ชื่อ · ประเภท · ตำแหน่งที่ใช้ได้ · ทดสอบล่าสุด (✅ n เครื่องมือ / ❌ สาเหตุ / ยังไม่ทดสอบ) · สวิตช์เปิดใช้ · ปุ่ม ทดสอบ / แก้ไข / ประวัติ / ลบ
   ปุ่ม "เพิ่มจากแคตตาล็อก" (เลือกรายการ → ฟอร์มถูกเติมให้ พร้อมบอกคีย์ที่ต้องมี) และ "เพิ่มเอง"
   ฟอร์ม: id (ตั้งจากชื่อให้อัตโนมัติ), ชื่อ, ประเภท stdio/http, คำสั่ง + อาร์กิวเมนต์ (บรรทัดละ 1), โฟลเดอร์, env (บรรทัดละ `KEY=value`), URL + headers (บรรทัดละ `Name: value`), ตำแหน่งที่ใช้ได้ (checkbox 5 ตำแหน่ง), เครื่องมือที่อนุญาต (ว่าง = ทั้งหมด; หลังทดสอบจะแสดง checkbox รายชื่อจริง), จำกัดครั้ง/งาน, timeout, หมายเหตุ
   กด "ทดสอบ" ในฟอร์มได้ก่อนบันทึก (ส่งค่าที่กรอกไปทดสอบโดยไม่บันทึก) → แสดงชื่อ/เวอร์ชันของ server และรายการเครื่องมือพร้อมคำอธิบาย
3. **คลังคีย์ลับ** — ตาราง ชื่อ · คำใบ้ · แก้ล่าสุด · ที่มา (.env / คลัง) · ใช้โดย · ปุ่ม เปลี่ยน / ลบ; ปุ่ม "เพิ่มคีย์" (ช่องรหัสผ่าน ไม่แสดงค่า) และคำอธิบาย `${secret:NAME}` / `${env:NAME}`

การกระทำที่ย้อนไม่ได้ (ลบระบบ/ลบคีย์) และการเรียกเครื่องมือเอง ต้องยืนยันในกล่องโต้ตอบก่อน (ตาม docs/06 §3)

## 6. REST API (ผู้ดูแลเท่านั้น)

| Method · path | ทำอะไร |
|---|---|
| `GET /api/integrations` | `{ servers: [...], secrets: [...], providers: [...], catalog: [...], enabled, remoteStdio }` — servers ผ่าน `publicView` (ปิดบังคีย์), secrets ไม่มีค่า |
| `POST /api/integrations` | เพิ่ม (body = ฟิลด์ใน §3.1) → 201 `{ server }` · ตรวจค่าไม่ผ่าน → 400 พร้อมข้อความไทย · id ซ้ำ → 409 |
| `PUT /api/integrations/:id` | แก้ (ส่งทั้งก้อน; `••••••` = คงค่าเดิม) → `{ server }` |
| `DELETE /api/integrations/:id` | ลบ + ปิดการเชื่อมต่อที่ค้าง → `{ ok: true }` |
| `POST /api/integrations/:id/test` | initialize + tools/list ด้วยการเชื่อมต่อใหม่ → `{ ok, server: {name, version}, tools: [{ name, description }], ms, error }` และบันทึก `lastTest` |
| `POST /api/integrations/test` | ทดสอบจากค่าที่ส่งมาใน body โดยไม่บันทึก (ใช้ในฟอร์มก่อนบันทึก) |
| `POST /api/integrations/:id/call` | เรียกเครื่องมือเองเพื่อทดสอบ `{ tool, args }` → `{ ok, content, ms }` (localhost เท่านั้น, ลง audit ว่า `by: "dashboard"`) |
| `GET /api/integrations/:id/calls` | ประวัติการเรียกล่าสุด (สูงสุด 50) |
| `PUT /api/secrets/:name` | `{ value }` ตั้ง/เปลี่ยนคีย์ → `{ secret: { name, hint, updatedAt } }` |
| `DELETE /api/secrets/:name` | ลบ → `{ ok: true }` (ถ้ามี integration อ้างถึงอยู่ ตอบ 409 พร้อมรายชื่อ เว้นแต่ `?force=1`) |

การเปลี่ยน integration/คีย์ มีผลกับ **งานถัดไป** ทันที (ไม่ต้องรีสตาร์ต) — การเชื่อมต่อที่ค้างในพูลของ integration ที่ถูกแก้จะถูกปิดและต่อใหม่ด้วยค่าล่าสุด
รายชื่อเครื่องมือของพนักงานบนแดชบอร์ด (`agent.tools`) ถูกคำนวณใหม่ (มี `mcp:<id>` ต่อท้าย) และส่ง `agent.updated` ให้หน้าเว็บ

## 7. ตัวแปร `.env`

```
INTEGRATIONS=1                 # 0 = ทีมไม่ได้รับเครื่องมือภายนอก (หน้า /settings ยังใช้ได้)
INTEGRATIONS_REMOTE_STDIO=0    # 1 = ยอมให้เพิ่ม/แก้ integration แบบ stdio และเรียกเครื่องมือเองจากนอกเครื่อง (เสี่ยง: เท่ากับรันคำสั่งบนเซิร์ฟเวอร์ได้)
INTEGRATIONS_IDLE_MS=300000    # ปิดการเชื่อมต่อ MCP ที่ไม่ได้ใช้เกินเวลานี้ (ms)
MCP_RESULT_CAP=20000           # ตัวอักษรสูงสุดของผลลัพธ์ที่ส่งกลับให้โมเดลต่อการเรียก 1 ครั้ง
MCP_CONNECT_TIMEOUT_MS=90000   # เวลารอการเชื่อมต่อ/initialize (npx รอบแรกต้องดาวน์โหลด)
MCP_ALLOW_PRIVATE=             # HTTP MCP ในเครื่อง/LAN ที่อนุญาต: โฮสต์ หรือ โฮสต์:พอร์ต คั่นด้วย , (เช่น 127.0.0.1:9000) — ค่าเริ่มต้นปฏิเสธที่อยู่ภายในทั้งหมด
```

## 8. แคตตาล็อกเริ่มต้น (`server/integrations-catalog.js`)

| id | ชื่อ | ประเภท | ต้องมี | เหมาะกับ |
|---|---|---|---|---|
| `github` | GitHub (remote MCP ของ GitHub) | http `https://api.githubcopilot.com/mcp/` | คีย์ `GITHUB_TOKEN` (Personal Access Token) | coder, researcher — ค้น repo/อ่านไฟล์/issue |
| `playwright` | Playwright (เบราว์เซอร์จริง) | stdio `npx -y @playwright/mcp@latest --headless` | Node.js + ดาวน์โหลดเบราว์เซอร์รอบแรก | researcher, marketer — เปิดหน้าเว็บที่ต้อง JS/ล็อกอิน, จับภาพหน้าจอ |
| `filesystem` | ระบบไฟล์ (โฟลเดอร์ที่กำหนด) | stdio `npx -y @modelcontextprotocol/server-filesystem <โฟลเดอร์>` | ระบุโฟลเดอร์ใน args | coder, engineer — อ่าน/เขียนไฟล์ในโฟลเดอร์นั้น (ระวัง: เขียนได้จริง) |
| `fetch` | ดึงหน้าเว็บเป็น markdown | stdio `uvx mcp-server-fetch` | Python + uv | researcher — ทางเลือกของ web_fetch เมื่อปิด server tools |
| `brave-search` | ค้นเว็บด้วย Brave | stdio `npx -y @brave/brave-search-mcp-server` | คีย์ `BRAVE_API_KEY` | researcher, marketer |
| `context7` | เอกสารไลบรารีล่าสุด (Context7) | stdio `npx -y @upstash/context7-mcp` | — (คีย์ `CONTEXT7_API_KEY` ไม่บังคับ) | coder, engineer |
| `memory` | ความจำแบบกราฟความรู้ | stdio `npx -y @modelcontextprotocol/server-memory` | — | ทุกตำแหน่ง — จดข้อเท็จจริงข้ามโจทย์ |
| `sequential-thinking` | คิดเป็นขั้น | stdio `npx -y @modelcontextprotocol/server-sequential-thinking` | — | engineer, finance |
| `chrome-devtools` | Chrome DevTools (ของ Google) 59 เครื่องมือ: ควบคุมหน้า, console/network, performance trace, Lighthouse, heap snapshot | stdio `npx -y chrome-devtools-mcp@latest --headless --isolated` | Google Chrome ในเครื่อง | coder, engineer, researcher — ตรวจ/ดีบักเว็บของตัวเอง |
| `duckduckgo` | ค้นเว็บ DuckDuckGo ไม่ต้องมีคีย์ (community) | stdio `uvx duckduckgo-mcp-server` | Python + uv | researcher, marketer |
| `line` | LINE Official Account (Messaging API, ของ LINE, preview) | stdio `npx -y @line/line-bot-mcp-server` | คีย์ `LINE_CHANNEL_ACCESS_TOKEN` | marketer — push/broadcast/Flex, rich menu, โควตา (broadcast ส่งจริงทันที จำกัด tools) |
| `mcp-toolbox` | MCP Toolbox for Databases (ของ Google) | stdio `npx -y @toolbox-sdk/server --prebuilt=postgres --stdio` + env `POSTGRES_*` | คีย์ `POSTGRES_PASSWORD` (ผู้ใช้ read-only) | finance, coder — list_tables/execute_sql หรือ query ที่ล็อกใน tools.yaml |
| `git` | Git ของ repository ที่กำหนด (reference, Python) | stdio `uvx mcp-server-git --repository <พาธ>` | Python + uv | coder, engineer (มีเครื่องมือเขียน — จำกัด tools ถ้าต้องการแค่อ่าน) |
| `time` | เวลาปัจจุบัน/แปลงโซนเวลา (reference, Python) | stdio `uvx mcp-server-time --local-timezone Asia/Bangkok` | Python + uv | ทุกตำแหน่ง |

ติดตั้ง uv (ให้มีคำสั่ง `uvx`) บน Windows: `powershell -c "irm https://astral.sh/uv/install.ps1 | iex"` (ไปอยู่ที่ `%USERPROFILE%\.local\bin` และถูกเพิ่มใน PATH ของผู้ใช้ — รีสตาร์ตเซิร์ฟเวอร์ให้เห็น PATH ใหม่)

แคตตาล็อกเป็นเพียงค่าเริ่มต้นให้กรอกน้อยลง — ชื่อแพ็กเกจ/URL ของผู้ให้บริการเปลี่ยนได้ ปุ่ม "ทดสอบ" คือตัวตัดสินว่าใช้ได้จริง
MCP server อื่นจาก GitHub: ดู README ของแพ็กเกจนั้นว่ารันด้วยคำสั่งอะไร (ส่วนใหญ่เป็น `npx -y <package>` หรือ `uvx <package>`) และต้องการตัวแปร env ชื่ออะไร แล้วกรอกในฟอร์ม "เพิ่มเอง"

## 9. เครื่องมือที่ไม่มี MCP (REST API ธรรมดา) — รูปแบบที่แนะนำ

1. **ห่อเป็น MCP server เล็ก ๆ** (แนะนำ): เขียนสคริปต์ Node ~100 บรรทัดแบบ `tools/mcp-server.mjs` (JSON-RPC stdio ไม่ต้องมี dependency) ที่ประกาศเครื่องมือ 2–3 ตัวแล้วเรียก REST API ปลายทาง → ลงทะเบียนเป็น integration แบบ stdio ด้วย `command: node`, `args: [พาธสคริปต์]`, `env: { API_KEY: "${secret:…}" }` — ได้สิทธิ์ต่อตำแหน่ง/ขีดจำกัด/audit/หน้าตั้งค่าครบโดยไม่ต้องแตะโค้ดศูนย์ควบคุม
2. **adapter ในตัว** (เมื่อต้องการ UI/ไฟล์ผลงานเฉพาะทาง): ทำแบบ `server/adapters/image.js` → นิยาม tool def + `run()` แล้วต่อใน `executor.liveRun` (`clientTools`) ดู docs/02 §8.2

ตำแหน่งที่งาน "จับต้องได้" ต้องการเครื่องมือแบบไหน (ต่อยอดจาก docs/02 §9):

| ตำแหน่ง | เครื่องมือที่เติมได้ผ่าน MCP | ผลงานที่จะได้ |
|---|---|---|
| marketer | Playwright (ดูหน้าคู่แข่ง), Brave Search, Canva/Figma MCP (ถ้ามี), `generate_image` (ในตัว) | ภาพ/ข้อมูลตลาดจริง ไม่ใช่แค่บทความ |
| researcher | Brave Search, fetch, Playwright, ฐานข้อมูล (read-only) | ข้อมูลจากระบบจริงพร้อมแหล่งอ้างอิง |
| finance | ฐานข้อมูล/บัญชี (read-only), Google Sheets MCP | ตัวเลขจากข้อมูลจริง + `code_execution` คำนวณ |
| engineer / coder | GitHub, filesystem (โฟลเดอร์ที่กำหนด), Context7 | โค้ดที่อ้างอิงเอกสารล่าสุด, issue/PR จริง (ร่วมกับ Claude Code headless ของ Phase 2) |

## 10. ทดสอบ

- `node tools/tests/run.mjs test-integrations` — unit: ตรวจค่า/ปิดบังคีย์/อ้างอิง `${secret:}`, MCP client กับ `fake-mcp-server.mjs` (stdio: initialize/list/call/ping/timeout/exit) และ fake http (JSON + SSE), การเลือกเครื่องมือต่อตำแหน่ง/โปรเจกต์, ชื่อเครื่องมือ, env ที่ส่งให้โปรเซสถูกกรอง
- `node tools/tests/run.mjs e2e-integrations` — เซิร์ฟเวอร์จริง: CRUD ผ่าน API, ทดสอบการเชื่อมต่อ, สิทธิ์ (โทเคน jobs → 403, stdio จากภายนอก → 403), โจทย์โหมด LIVE กับ API จำลอง (`fake-anthropic.mjs`) ที่โมเดลเรียกเครื่องมือ MCP → ผลไปถึง `tool_result`, event `integration.call`, `agent.tools` มี `mcp:<id>`
- ด้วยมือ: เพิ่ม `playwright` จากแคตตาล็อก → ทดสอบ (รอบแรก ~1 นาที) → เปิดใช้ให้ researcher → โหมด LIVE สั่ง "เปิด https://example.com แล้วสรุปหัวข้อหลัก" → แท็บบันทึกมี 🔌 และ drawer ของงานมีประวัติการเรียก
