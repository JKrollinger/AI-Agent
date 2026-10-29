# stt_worker.py — ตัวแปลงเสียงเป็นข้อความในเครื่อง (faster-whisper) สำหรับ server/stt.js — docs/22-voice.md
# รับ/ส่ง JSON ทีละบรรทัดทาง stdin/stdout:
#   {"id": 1, "cmd": "warm"}                                                     → {"id": 1, "ok": true, "ms": 4200, "model": "...", "device": "cuda"}
#   {"id": 2, "cmd": "transcribe", "path": "...", "lang": "th", "prompt": "..."} → {"id": 2, "ok": true, "text": "...", "duration": 3.2, "ms": 900, "model": "...", "device": "cpu"}
# prompt = คำเฉพาะของธุรกิจ "ก, ข, ค" ส่งเป็น hotwords ของ faster-whisper (อยู่ในบริบททุกช่วง 30 วินาที) ให้สะกดคำเหล่านั้นถูก · โมเดลโหลดครั้งเดียวแล้วค้างไว้ (เซิร์ฟเวอร์ปิด worker เองเมื่อว่างนาน)
# ครั้งแรกดาวน์โหลดโมเดลจาก Hugging Face (large-v3-turbo ≈ 1.6 GB · small ≈ 460 MB)
# ติดตั้ง: pip install faster-whisper · การ์ดจอ NVIDIA (ไม่บังคับ): pip install nvidia-cublas-cu12 nvidia-cudnn-cu12
# ตั้งค่า: STT_MODEL (large-v3-turbo | small | medium | large-v3 | ชื่อ/โฟลเดอร์โมเดล CTranslate2), STT_DEVICE (auto | cpu | cuda), STT_COMPUTE, STT_BEAM
import json
import os
import sys
import time

sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")

MODEL = os.environ.get("STT_MODEL") or "large-v3-turbo"  # small ฟังภาษาไทยพลาดมาก (ธุรกิจ → ทุรกิจ) — turbo ผิดน้อยกว่าราวครึ่งหนึ่ง
DEVICE = (os.environ.get("STT_DEVICE") or "auto").lower()  # auto = การ์ดจอเมื่อพร้อม ไม่งั้น CPU
COMPUTE = os.environ.get("STT_COMPUTE") or ""  # ว่าง = cuda → float16 · cpu → int8
BEAM = max(1, min(10, int(os.environ.get("STT_BEAM") or 5)))
_model = None
_device = None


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


def _cuda_dll_dirs():
    # pip install nvidia-cublas-cu12 nvidia-cudnn-cu12 วาง DLL ไว้ที่ site-packages/nvidia/*/bin — ctranslate2 บน Windows ไม่หาเอง
    try:
        import nvidia
    except ImportError:
        return
    for base in list(getattr(nvidia, "__path__", [])):
        for sub in sorted(os.listdir(base)):
            d = os.path.join(base, sub, "bin")
            if os.path.isdir(d):
                os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
                if hasattr(os, "add_dll_directory"):
                    os.add_dll_directory(d)


def _open(device):
    from faster_whisper import WhisperModel
    m = WhisperModel(MODEL, device=device, compute_type=COMPUTE or ("float16" if device == "cuda" else "int8"))
    if device == "cuda":
        # ไลบรารี CUDA (cublas/cudnn) ขาด = ล้มตอน encode ไม่ใช่ตอนโหลด → ลองแปลงเสียงเงียบ 1 วินาทีก่อนใช้จริง
        import numpy as np
        segs, _ = m.transcribe(np.zeros(16000, dtype=np.float32), language="th", beam_size=1, vad_filter=False, max_new_tokens=1)
        list(segs)
    return m


def load(force_cpu=False):
    global _model, _device
    if _model is None or (force_cpu and _device != "cpu"):
        _av_compat()
        _model = None
        if DEVICE == "cpu" or force_cpu:
            _model, _device = _open("cpu"), "cpu"
        elif DEVICE == "cuda":
            _cuda_dll_dirs()
            _model, _device = _open("cuda"), "cuda"
        else:
            import ctranslate2
            if ctranslate2.get_cuda_device_count() > 0:
                _cuda_dll_dirs()
                try:
                    _model, _device = _open("cuda"), "cuda"
                except Exception as e:  # noqa: BLE001 — ไลบรารีไม่ครบ/หน่วยความจำการ์ดจอไม่พอ → ใช้ CPU
                    sys.stderr.write("[stt] การ์ดจอใช้ไม่ได้ ใช้ CPU แทน: %s\n" % str(e)[:200])
                    sys.stderr.flush()
            if _model is None:
                _model, _device = _open("cpu"), "cpu"
    return _model


def run(path, lang, prompt):
    segments, info = load().transcribe(path, language=lang or None, vad_filter=True, beam_size=BEAM, hotwords=prompt or None)  # initial_prompt ทำให้เว้นวรรค/ใส่ , ตามรายการคำ — hotwords ได้ข้อความเป็นธรรมชาติกว่า
    text = "".join(s.text for s in segments).strip()
    if prompt and text.startswith(prompt):  # เสียงไม่ชัดแล้วโมเดลพูดคำใบ้ซ้ำ → ทิ้งส่วนนั้น
        text = text[len(prompt):].strip()
    return text, info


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
            reply({"id": rid, "ok": True, "ms": int((time.time() - t0) * 1000), "model": MODEL, "device": _device})
        elif req.get("cmd") == "transcribe":
            prompt = str(req.get("prompt") or "")[:400]
            try:
                text, info = run(req["path"], req.get("lang"), prompt)
            except Exception as e:  # noqa: BLE001
                if _device != "cuda" or DEVICE != "auto":
                    raise
                sys.stderr.write("[stt] การ์ดจอแปลงไม่สำเร็จ สลับไป CPU: %s\n" % str(e)[:200])  # เช่น หน่วยความจำการ์ดจอเต็มเพราะงานสร้างภาพ
                sys.stderr.flush()
                load(force_cpu=True)
                text, info = run(req["path"], req.get("lang"), prompt)
            reply({"id": rid, "ok": True, "text": text, "duration": round(info.duration, 2), "ms": int((time.time() - t0) * 1000), "model": MODEL, "device": _device})
        else:
            reply({"id": rid, "ok": False, "error": "unknown cmd"})
    except Exception as e:  # noqa: BLE001 — ส่งข้อความผิดพลาดกลับให้เซิร์ฟเวอร์แทนการล้มทั้งโปรเซส
        reply({"id": rid, "ok": False, "error": str(e)[:300]})
