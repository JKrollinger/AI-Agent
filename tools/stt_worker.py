# stt_worker.py — ตัวแปลงเสียงเป็นข้อความในเครื่อง (faster-whisper) สำหรับ server/stt.js — docs/22-voice.md
# รับ/ส่ง JSON ทีละบรรทัดทาง stdin/stdout:
#   {"id": 1, "cmd": "warm"}                                   → {"id": 1, "ok": true, "ms": 4200}
#   {"id": 2, "cmd": "transcribe", "path": "...", "lang": "th"} → {"id": 2, "ok": true, "text": "...", "duration": 3.2, "ms": 900}
# โมเดลโหลดครั้งเดียวแล้วค้างไว้ (เซิร์ฟเวอร์ปิด worker เองเมื่อว่างนาน) · ครั้งแรกดาวน์โหลดโมเดลจาก Hugging Face (small ≈ 460 MB)
# ติดตั้ง: pip install faster-whisper · ตั้งค่า: STT_MODEL (small | medium | large-v3-turbo), STT_DEVICE (cpu | cuda), STT_COMPUTE (int8 | float16)
import json
import os
import sys
import time

sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")

MODEL = os.environ.get("STT_MODEL", "small")
DEVICE = os.environ.get("STT_DEVICE", "cpu")
COMPUTE = os.environ.get("STT_COMPUTE", "int8")
_model = None


def _av_compat():
    # PyAV รุ่นใหม่ (19) ตัด av.open(metadata_errors=...) ออก แต่ faster-whisper 1.2.x ยังส่งมา → ตัดอาร์กิวเมนต์นั้นทิ้งเมื่อไม่รองรับ
    import av
    if getattr(av.open, "_grock_compat", False):
        return
    _open = av.open

    def open_compat(*args, **kwargs):
        try:
            return _open(*args, **kwargs)
        except TypeError as e:
            if "metadata_errors" not in kwargs or "metadata_errors" not in str(e):
                raise
            kwargs.pop("metadata_errors")
            return _open(*args, **kwargs)

    open_compat._grock_compat = True
    av.open = open_compat


def load():
    global _model
    if _model is None:
        _av_compat()
        from faster_whisper import WhisperModel
        _model = WhisperModel(MODEL, device=DEVICE, compute_type=COMPUTE)
    return _model


def reply(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


for line in sys.stdin:
    try:
        req = json.loads(line)
    except ValueError:
        continue
    rid = req.get("id")
    t0 = time.time()
    try:
        if req.get("cmd") == "warm":
            load()
            reply({"id": rid, "ok": True, "ms": int((time.time() - t0) * 1000)})
        elif req.get("cmd") == "transcribe":
            segments, info = load().transcribe(req["path"], language=req.get("lang") or None, vad_filter=True, beam_size=1)
            text = "".join(s.text for s in segments).strip()
            reply({"id": rid, "ok": True, "text": text, "duration": round(info.duration, 2), "ms": int((time.time() - t0) * 1000)})
        else:
            reply({"id": rid, "ok": False, "error": "unknown cmd"})
    except Exception as e:  # noqa: BLE001 — ส่งข้อความผิดพลาดกลับให้เซิร์ฟเวอร์แทนการล้มทั้งโปรเซส
        reply({"id": rid, "ok": False, "error": str(e)[:300]})
