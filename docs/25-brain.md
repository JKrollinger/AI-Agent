# 25 — สมองของโหมด LIVE: API key หรือ CLI ที่ล็อกอินด้วยแพ็กเกจสมาชิก สลับได้ด้วยค่าตั้งเดียว

ทุกจุดที่เรียกโมเดล (กัปตันวางแผน · ทีมทำงาน · QA · รวมผล · ซักประวัติ · สรุปเรื่องที่รอ · ตรวจข้อเท็จจริง) ผ่าน `llm.streamText` → **ตัวเลือกสมอง** เลือกผู้ให้บริการตามลำดับใน `BRAIN` แล้วสลับไปตัวถัดไปเองเมื่อโควตาหมด
โค้ดหลัก: `server/brain.js` (เลือก/พัก/เรียก CLI), `server/brain-bridge.js` (เครื่องมือฝั่งเราผ่าน MCP), `server/clis.js` (หาโปรแกรม), `streamText` ใน `server/llm.js` · เทสต์: `tools/tests/test-brain.mjs`, `tools/tests/e2e-brain.mjs` (CLI จำลอง `fake-brain-claude.mjs`, `fake-brain-codex.mjs`)

## 1. ผู้ให้บริการ

| ค่าใน `BRAIN` | คืออะไร | ค่าใช้จ่าย | ต้องมี |
|---|---|---|---|
| `api` (ค่าเริ่มต้น) | Anthropic API ตรง | ตามโทเคน (คุมด้วย `MAX_USD_PER_JOB`) | `ANTHROPIC_API_KEY` |
| `claude-cli` | Claude Code `claude -p` ที่ล็อกอินด้วยบัญชี claude.ai | โควตาแพ็กเกจ (Pro/Max) ไม่คิดเงินเพิ่ม | ติดตั้ง Claude Code + ล็อกอิน (`claude auth status` = loggedIn) · **Opus 5.5 ต้องใช้ Claude Code ≥ 2.1.280** (`claude update`) |
| `codex-cli` | Codex `codex exec` ที่ล็อกอินด้วย ChatGPT | โควตาแพ็กเกจ ChatGPT | ติดตั้ง Codex + `codex login` |

ตัวอย่าง `.env`:

```
BRAIN=claude-cli,codex-cli        # ช่วงนำร่อง: ใช้แพ็กเกจ Claude ก่อน หมดโควตาแล้วใช้ Codex
# BRAIN=api                       # วันที่ใส่ API key แล้ว: เปลี่ยนบรรทัดเดียว ไม่ต้องรื้อระบบ
# BRAIN=api,claude-cli            # API เป็นหลัก แพ็กเกจเป็นสำรองเมื่อ API ถูกจำกัดอัตรา
# BRAIN=auto                      # = api,claude-cli,codex-cli
```

- `MODE=auto` = เริ่มเป็น LIVE เมื่อมีสมองที่ใช้ได้อย่างน้อยหนึ่งตัว (เดิมดูแค่ API key) · ปุ่ม "ตั้งค่า AI" สลับ SIM/LIVE ได้เหมือนเดิม — กล่องยืนยันบอกว่าเป็นโควตาแพ็กเกจหรือคิดเงินตามโทเคน
- ป้ายบนแถบบนบอกสมองที่ใช้อยู่ (`LIVE · Claude แพ็กเกจ` / `LIVE · Codex`) · ชี้ค้างเห็นสถานะทุกตัว (พร้อม/พักถึงกี่โมง/ใช้ไม่ได้เพราะอะไร)
- ตรวจ CLI และการล็อกอินตอนเริ่มเซิร์ฟเวอร์ แล้วทุก 5 นาที · log ตอนเริ่มมีบรรทัด `🧠 สมอง (BRAIN=…)`
- ลองเองได้: `node --env-file-if-exists=.env tools/smoke-brain.mjs` (ตามลำดับ) หรือ `… tools/smoke-brain.mjs codex-cli` (ตัวเดียว) — ใช้โควตานิดเดียว

## 2. สลับเมื่อโควตาหมด

| เหตุการณ์ | ทำอะไร |
|---|---|
| claude แจ้ง `rate_limit_event` สถานะ rejected / ข้อความ "usage limit", "limit reached", 429 ฯลฯ | พักตัวนั้นถึง **เวลารีเซ็ตที่ CLI บอก** (ไม่มี = `BRAIN_COOLDOWN_MIN` นาที) แล้วทำคำขอเดิมต่อด้วยตัวถัดไป |
| codex "Try again in 2 hours 5 minutes" | พักถึงเวลานั้น |
| ล็อกอินหลุด ("Not logged in", 401 …) | ข้ามตัวนั้นจนกว่าการตรวจรอบถัดไป (≤ 5 นาที) จะเห็นว่าล็อกอินแล้ว |
| API (ตัวเดียวในลำดับ) ถูกจำกัดอัตรา | พฤติกรรมเดิม — แจ้ง error ไม่พัก · มีตัวอื่นต่อท้าย = พัก API 1 นาทีแล้วใช้ตัวถัดไป |
| CLI รุ่นเก่าไม่รู้จักโมเดล ("does not support this model") | ใช้ตัวถัดไป**เฉพาะคำขอนั้น** (ไม่พัก ไม่ปิด — โมเดลอื่นยังใช้ได้) + ข้อความบอกให้ `claude update` |
| ผิดพลาดแบบอื่น (คำขอผิด โมเดลปฏิเสธ) | ไม่สลับ — แจ้ง error ตามปกติ |
| ทุกตัวพักอยู่ | งานล้มพร้อมบอกเวลาพักของแต่ละตัว · โหมดยังเป็น LIVE (พักชั่วคราว ≠ ปิด) |

ทุกครั้งที่พัก/กลับมา/ล็อกอินหลุด: บันทึกกิจกรรม (`🧠 Claude (แพ็กเกจ) โควตาหมด — พักถึง …`) + event `brain.updated` (แดชบอร์ดเปลี่ยนป้ายทันที)

## 3. ความต่างจากโหมด API

| | API | claude-cli | codex-cli |
|---|---|---|---|
| ค้นเว็บ / อ่านเว็บ | `web_search` / `web_fetch` | WebSearch / WebFetch ของ Claude Code | ค้นเว็บของ Codex (`web_search="live"`) |
| `code_execution` (นักวิเคราะห์/นักพัฒนา) | มี | ไม่มี (ไม่เปิด Bash ให้) | ไม่มี (sandbox read-only และสั่งห้ามรันคำสั่ง) |
| เครื่องมือฝั่งเรา: สร้างภาพ, `ask_human`, `remember`, ระบบภายนอก (MCP) | tool-use loop | ผ่าน MCP ชั่วคราว (§4) | ผ่าน MCP ชั่วคราว (§4) |
| ด่านอนุมัติ (docs/14) | ใช้ | ใช้ (เครื่องมือเดิม ด่านเดิม) | ใช้ |
| ภาพแนบ / ภาพที่ QA ตรวจ | content block | content block (`--input-format stream-json`) | ไฟล์ชั่วคราว + `--image` |
| PDF แนบ | อ่านได้ | อ่านได้ | อ่านไม่ได้ (บอกในโจทย์ให้โมเดลแจ้งผู้สั่ง) |
| ตอบเป็น JSON ตามโครง (แผน/ผลตรวจ/การซักประวัติ) | `output_config.format` | `--json-schema` → `structured_output` | `--output-schema` |
| โมเดล | ตามที่ตั้งต่อคน | ตามที่ตั้งต่อคน (`claude-opus-5-5` ฯลฯ) หรือ `BRAIN_CLAUDE_MODEL` บังคับทั้งทีม | ค่าเริ่มต้นของ Codex หรือ `CODEX_MODEL` |
| ความลึก (effort) | ตามที่ตั้ง | `--effort` | `model_reasoning_effort` (xhigh/max → high) |
| ต้นทุนที่บันทึก | ตามโทเคน × ราคา | **$0** (เก็บ `notional_usd` = มูลค่าถ้าคิดราคา API ไว้เทียบ) | **$0** |
| งบต่อโจทย์ `MAX_USD_PER_JOB` | ใช้ | ไม่มีผล (ไม่มีเงินให้นับ) | ไม่มีผล |

## 4. ความปลอดภัย

- โปรเซสลูก **ไม่ได้รับ** `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `OPENAI_API_KEY` — CLI จึงใช้การล็อกอินแพ็กเกจเสมอ ไม่เผลอคิดเงินตามโทเคน
- ทำงานในโฟลเดอร์ชั่วคราวว่าง ๆ (`grock-brain-*` ลบทันทีหลังจบ) ไม่เห็นไฟล์โปรเจกต์
- claude: `--setting-sources ""` (ไม่โหลด settings/hook ของผู้ใช้) · `--strict-mcp-config` (ไม่โหลด MCP ส่วนตัว) · `--disable-slash-commands` · `--tools` เฉพาะ WebSearch/WebFetch · system prompt ของศูนย์ควบคุมแทน prompt ของ Claude Code (`--system-prompt-file`) · `--permission-mode dontAsk` + `--allowedTools` เฉพาะที่ให้
- codex: `--ignore-user-config` (ไม่โหลด config/MCP ส่วนตัว — การล็อกอินยังใช้ได้) · `--sandbox read-only` · `--ephemeral`
- เครื่องมือฝั่งเรา: HTTP server แยกบน **127.0.0.1 พอร์ตสุ่ม** (ไม่ใช่พอร์ตแดชบอร์ด tunnel จากอินเทอร์เน็ตเข้าไม่ถึง) · แต่ละคำขอได้ URL `/mcp/<โทเคนสุ่ม 128 บิต>` ที่ใช้ได้เฉพาะระหว่างคำขอนั้น · รันผ่าน `gateTool` เดิม (กฎ "ต้องขออนุญาต" ยังหยุดถามคน) · codex ตั้ง `default_tools_approval_mode="approve"` ให้ server นี้ เพราะด่านอนุมัติอยู่ฝั่งเราแล้ว
- เครื่องมือที่รอคนตอบ/อนุมัติรอได้ถึง `BRAIN_TOOL_TIMEOUT_MIN` · CLI ที่เงียบเกิน `BRAIN_TIMEOUT_MIN` (และไม่ได้รอเครื่องมือ) ถูกหยุด
- กติกา: Anthropic ไม่อนุญาตให้นักพัฒนานำการล็อกอิน claude.ai ไปให้ผู้อื่นใช้ในผลิตภัณฑ์ (ยกเว้นได้รับอนุมัติ) — ใช้ `claude-cli` / `codex-cli` เป็นการใช้งานส่วนตัวบนเครื่องของเจ้าของบัญชีเท่านั้น · ส่งมอบให้ธุรกิจอื่น/ลูกค้า → แต่ละรายใช้ `BRAIN=api` กับคีย์ของตัวเอง

## 5. ตัวแปร `.env`

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `BRAIN` | api | ลำดับสมอง คั่นด้วย `,` (`api` · `claude-cli` · `codex-cli` · `auto`) |
| `BRAIN_COOLDOWN_MIN` | 30 | พักกี่นาทีเมื่อโควตาหมดแต่ CLI ไม่บอกเวลารีเซ็ต |
| `BRAIN_TIMEOUT_MIN` | 20 | CLI เงียบนานเท่านี้ (ไม่ได้รอเครื่องมือ) = หยุด |
| `BRAIN_TOOL_TIMEOUT_MIN` | 240 | เครื่องมือฝั่งเรา (รอคนอนุมัติ/ตอบ) รอได้นานสุด |
| `BRAIN_CLI_CONCURRENCY` | 3 | คำขอพร้อมกันต่อ CLI (ที่เหลือต่อคิว) — ลดลงถ้าโควตาหมดเร็ว |
| `BRAIN_CLAUDE_MODEL` | (ว่าง) | บังคับโมเดลของ claude-cli ทั้งทีม เช่น `claude-sonnet-5-5` ประหยัดโควตา Opus |
| `CODEX_MODEL` | (ว่าง) | โมเดลของ codex-cli (ว่าง = ค่าเริ่มต้นของ Codex) |
| `CLAUDE_BIN` / `CODEX_BIN` | (หาเอง) | ตำแหน่งโปรแกรม ถ้าไม่อยู่ใน PATH / npm global |

## 6. API

- `GET /api/health` และ `GET /api/state` (`online.brain`) → `{ order, active, providers: [{ id, label, available, reason, detail, coolingUntil, coolingReason }] }`
- event SSE `brain.updated` `{ brain }` เมื่อพัก/กลับมา/ล็อกอินหลุด/ผลตรวจเปลี่ยน
- `POST /api/mode { mode: "live" }` → 409 ถ้าไม่มีสมองที่ใช้ได้เลย

## 7. ยังไม่มี

- นับโควตาคงเหลือ/แสดงเป็นเปอร์เซ็นต์ (CLI บอกแค่ "ยังใช้ได้" หรือ "หมดแล้ว รีเซ็ตเมื่อไร")
- Developer แก้ไฟล์จริง (docs/07) ใช้ `claude -p` อยู่แล้ว แยกจากตัวเลือกสมองนี้

## 8. สร้างภาพผ่าน Codex (`IMAGE_PROVIDER=codex`)

เครื่องมือ `generate_image` ของทีม (นักการตลาด/วิศวกร AI) สร้าง **ภาพจริง** ได้โดยไม่ต้องมีคีย์ OpenAI/Google — ใช้ Codex CLI ที่ล็อกอินด้วย ChatGPT (ต้องมี `image_generation` ใน `codex features list`)
โค้ด: `callCodex` ใน `server/adapters/image.js` · เทสต์: `tools/tests/test-image-codex.mjs`

- `codex exec` (sandbox read-only · ไม่โหลด config/MCP ส่วนตัว · ไม่ส่ง `OPENAI_API_KEY`) สั่งให้ใช้เครื่องมือเจนรูปสร้าง 1 ภาพตาม prompt + สัดส่วน → ระบบหยิบไฟล์ **ใหม่** จาก `$CODEX_HOME/generated_images/<thread>/` (ไม่หยิบภาพเก่า) → บันทึกใน `files/` ของโจทย์เหมือนผู้ให้บริการอื่น
- ทีละภาพ (คิว) · ไม่ลองซ้ำเอง (`IMAGE_ATTEMPTS=1` — กินโควตาภาพ) · รอได้ 6 นาที (`IMAGE_TIMEOUT_MS`) · ต้นทุนบันทึก $0 (โควตาภาพของแพ็กเกจ ChatGPT)
- ทดสอบจริง 2026-11-14: โปสเตอร์แนวตั้ง 1024×1536 ใน 34 วินาที ข้อความภาษาไทยสะกดถูกทั้งพาดหัวและบรรทัดรอง
- ไม่ได้ภาพ (นโยบาย/โควตาหมด/ไม่ได้ล็อกอิน) → เครื่องมือตอบ error พร้อมข้อความของ codex ให้โมเดลเปลี่ยนแผน (ไม่ล้มทั้งงาน)
- เมื่อผู้ให้บริการภาพพร้อม คำแนะนำในระบบบอกทีมว่าโจทย์ที่ขอ "รูป/ภาพ/โปสเตอร์" ต้องได้ไฟล์ภาพจริง ไม่ใช่แค่ prompt
- ข้อควรระวัง: โมเดลภาพอาจใส่ตราราชการ/ครุฑบนภาพเอกสาร — ใส่ข้อห้ามใน brief ของโปรเจกต์ และตรวจภาพก่อนเผยแพร่เสมอ
- prompt มี `PASS-THROUGH RULE` บรรทัดที่สอง (เอเจนต์ Codex จะย่อคำสั่งภาพเองถ้าไม่สั่งห้าม) · ชุดภาพของโปรเจกต์ (`.grock/image.md`, ภาพอ้างอิงแนบเป็น `--image`, ขนาดเริ่มต้น, ขั้นหลังเจน) ใช้ให้อัตโนมัติ — docs/07 §9.1.1
- กัปตันรู้ว่าตำแหน่งไหนมี `generate_image` และระบบย้ายงาน "เจน/สร้างภาพ" ที่มอบผิดตำแหน่ง (เช่น coder) ไปตำแหน่งที่มีเครื่องมือ (docs/02 ตารางเครื่องมือสร้างภาพ)
