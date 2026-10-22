# งานค้าง (Backlog): สรุปสิ่งที่ยังไม่เสร็จ ติ๊กได้ และส่งต่อให้ทีม AI ทำ

> หน้า: `http://127.0.0.1:3789/backlog` (ปุ่ม "งานค้าง" บนแถบบนของแดชบอร์ด มีตัวเลขจำนวนที่ค้าง) · โค้ด: `server/backlog.js`, `public/backlog.html` + `backlog.js` · ข้อมูล: `data/backlog.json` · ทดสอบ: `node tools/tests/run.mjs backlog`

## 1. แนวคิด

สมุดงานค้างหนึ่งเล่มต่อศูนย์ควบคุม แยกหน้าตามโปรเจกต์ (Project Pack) และ "ไม่ระบุโปรเจกต์" (workspace) แต่ละรายการคือสิ่งที่ยังต้องทำ
ซึ่งมาจาก 3 ทาง:

| ที่มา (`source.type`) | เกิดเมื่อ | ตัวอย่าง |
|---|---|---|
| `manual` | ผู้ใช้พิมพ์เพิ่มบนหน้า /backlog | "เพิ่ม Cloudflare Access หน้า /login" |
| `qa` | QA ไม่ผ่านครบรอบแล้วกัปตัน "รับพร้อมหมายเหตุ" (`task.review` accepted=true) → ระบบสร้างรายการ "แก้ตาม QA: <ชื่องาน>" พร้อม feedback | แก้ตาม QA: ร่างแผนการตลาด |
| `job` | ผู้ใช้กด "เพิ่มงานค้างจากผลงาน" ที่โจทย์ที่เสร็จแล้ว → ดึงหัวข้อย่อยใต้ "ขั้นตอนถัดไป / ข้อเสนอแนะ / สิ่งที่ยังค้าง / Next steps" ในผลลัพธ์มาเป็นรายการ | "ทดสอบ A/B หัวข้อโฆษณา 2 แบบ" |

ทุกรายการมีปุ่ม **"ให้ทีม AI ทำต่อ"** → สร้างโจทย์ใหม่ (`submitJob`) ด้วยชื่อ + รายละเอียดของรายการนั้น ในโปรเจกต์เดียวกัน
รายการเปลี่ยนเป็น "กำลังทำ" ผูกกับ jobId; โจทย์เสร็จ → "รอตรวจ" (ลิงก์ไปผลงาน) ให้ผู้ใช้ติ๊กว่าเสร็จจริง; โจทย์ล้มเหลว → กลับเป็น "ค้าง" พร้อมเหตุผล

## 2. โมเดลข้อมูล (`data/backlog.json`, ไม่เข้า git)

```json
{ "savedAt": "…", "items": { "bl-m2x1k9-1": {
  "id": "bl-m2x1k9-1", "project": null, "title": "เพิ่ม Cloudflare Access หน้า /login", "detail": "ใช้ Zero Trust …",
  "role": "engineer", "priority": "normal", "status": "open",
  "source": { "type": "manual" }, "jobId": null, "lastError": "",
  "createdAt": 1760000000000, "updatedAt": 1760000000000, "doneAt": null } } }
```

| ฟิลด์ | ค่า |
|---|---|
| `project` | `null` = ไม่ระบุโปรเจกต์ (workspace) หรือ id ของ Project Pack ที่ลงทะเบียน |
| `title` / `detail` | 1–200 / 0–2000 ตัวอักษร (ตัดอักขระควบคุม) |
| `role` | `""` หรือ `marketer researcher finance engineer coder` = คำใบ้ตำแหน่งที่ควรรับงาน (ใส่ต่อท้ายโจทย์ให้กัปตัน) |
| `priority` | `normal` \| `high` (สูง = ขึ้นก่อน) |
| `status` | `open` ค้าง → `doing` กำลังทำ (มี `jobId`) → `review` รอตรวจ (โจทย์เสร็จ) → `done` เสร็จ · ผู้ใช้ตั้งได้เฉพาะ `open`/`done` |
| `source` | `{ type: "manual" }` \| `{ type: "qa", jobId, taskId, label }` \| `{ type: "job", jobId, label }` |

API ส่งรายการพร้อมฟิลด์คำนวณ `job` = `{ id, status, progress, goal, resultReady }` ของโจทย์ที่ผูกอยู่ (ถ้ามีในหน่วยความจำ) และ `projectName`

## 3. REST API (ผู้ดูแล; โทเคนสิทธิ์ `jobs` อ่านไม่ได้)

| Method · path | ทำอะไร |
|---|---|
| `GET /api/backlog` | `{ items: [Item], projects: [{ id, name, counts }], counts: { open, doing, review, done } }` — `projects` มี `{ id: "", name: "ไม่ระบุโปรเจกต์" }` เป็นตัวแรกเสมอ เรียง: สูงก่อน → ใหม่ก่อน |
| `POST /api/backlog` `{ title, detail?, project?, role?, priority? }` | เพิ่ม → 201 `{ item }` (400 เมื่อไม่มีชื่อ/โปรเจกต์ไม่รู้จัก) |
| `PUT /api/backlog/:id` `{ title?, detail?, project?, role?, priority?, status? }` | แก้ → `{ item }` · `status` รับเฉพาะ `open` (ยกเลิกติ๊ก/ดึงกลับจากรอตรวจ) หรือ `done` (ติ๊กเสร็จ) · แก้ระหว่าง `doing` ได้เฉพาะ title/detail/priority |
| `DELETE /api/backlog/:id` | ลบ → `{ ok: true }` (รายการที่กำลังทำ ลบได้ แต่โจทย์ยังเดินต่อ) |
| `POST /api/backlog/:id/run` | ส่งให้ทีม AI → 202 `{ item, job }` · 409 ถ้ากำลังทำอยู่แล้ว · โหมด LIVE มีค่าใช้จ่ายเหมือนสั่งโจทย์ปกติ |
| `POST /api/backlog/from-job/:jobId` | ดึงรายการจากผลลัพธ์ของโจทย์ที่เสร็จ → `{ items: [สร้างใหม่], found, skipped }` (ข้ามชื่อซ้ำที่ยังค้างในโปรเจกต์เดียวกัน) |

เหตุการณ์ SSE: `backlog.updated` `{ action: "created"|"updated"|"deleted"|"run"|"review"|"failed", item, counts }` — หน้า /backlog และป้ายตัวเลขบนแดชบอร์ดใช้ตัวนี้

## 4. หน้า `/backlog`

โครงเหมือน "สมุด": ซ้าย = รายชื่อโปรเจกต์ (ทั้งหมด / ไม่ระบุโปรเจกต์ / แต่ละ Project Pack พร้อมจำนวนค้าง) + ช่องค้น; ขวา = หน้าของโปรเจกต์ที่เลือก:
สรุปตัวเลข (ค้าง / กำลังทำ / รอตรวจ / เสร็จ), ฟอร์มเพิ่มรายการ (ชื่อ, รายละเอียด, ตำแหน่งที่ควรรับ, ความสำคัญ), รายการค้าง (checkbox + ชื่อ + ที่มา + ชิปสถานะ + ปุ่ม "ให้ทีม AI ทำต่อ" / แก้ไข / ลบ),
รายการ "รอตรวจ" (ลิงก์ไปผลงานบนแดชบอร์ด), และ "เสร็จแล้ว" ยุบได้ ติ๊ก = เสร็จทันที (optimistic, คืนค่าเมื่อผิดพลาด) · ส่งให้ทีม AI ต้องยืนยัน (โหมด LIVE แจ้งค่าใช้จ่าย)

บนแดชบอร์ดหลัก: ปุ่ม "งานค้าง" บนแถบบนพร้อมตัวเลขค้าง และในแท็บผลงาน ปุ่ม "เพิ่มงานค้างจากผลงาน" ต่อโจทย์ที่เสร็จ

## 5. ทดสอบ

- `node tools/tests/run.mjs test-backlog` — unit: ตรวจค่า/CRUD/เรียงลำดับ, `extractFollowUps` จาก markdown, การผูกโจทย์ (run → doing → review/failed), รายการจาก QA
- `node tools/tests/run.mjs e2e-backlog` — เซิร์ฟเวอร์จริงโหมด sim: เพิ่ม → ส่งให้ทีม AI → โจทย์เสร็จ → รอตรวจ → ติ๊กเสร็จ, from-job จากผลลัพธ์จำลอง (มี "ขั้นตอนถัดไป"), event backlog.updated, สิทธิ์โทเคน jobs → 403
