from __future__ import annotations

import io
import os
import time
import wave
from contextlib import asynccontextmanager
from typing import AsyncIterator

import numpy as np
import psutil
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

SAMPLE_RATE = 24000
MAX_TEXT_CHARS = int(os.getenv("KOKORO_MAX_TEXT_CHARS", "8000"))
MAX_CONCURRENT_REQUESTS = int(os.getenv("KOKORO_MAX_CONCURRENT_REQUESTS", "1"))

VOICES = {
    "af_heart": {"name": "Af Heart", "language": "en", "gender": "female"},
    "af_bella": {"name": "Af Bella", "language": "en", "gender": "female"},
    "af_sarah": {"name": "Af Sarah", "language": "en", "gender": "female"},
    "bf_emma": {"name": "Bf Emma", "language": "en", "gender": "female"},
    "bf_isabella": {"name": "Bf Isabella", "language": "en", "gender": "female"},
}

_pipeline = None
_ready = False
_error: str | None = None
_lock = None
_process = psutil.Process()
_cpu_percent = 0.0
_requests = 0
_total_latency_ms = 0.0
_last_latency_ms: float | None = None
_last_error: str | None = None


def _load_pipeline():
    global _pipeline, _ready, _error
    if _pipeline is not None:
        return _pipeline
    from kokoro import KPipeline

    _pipeline = KPipeline(lang_code="a")
    _ready = True
    _error = None
    return _pipeline


def _audio_array(value) -> np.ndarray:
    if hasattr(value, "detach"):
        value = value.detach().cpu().numpy()
    return np.asarray(value, dtype=np.float32)


def _wav_bytes(audio: np.ndarray) -> bytes:
    pcm = np.clip(np.asarray(audio, dtype=np.float32), -1.0, 1.0)
    pcm = (pcm * 32767.0).astype(np.int16)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(SAMPLE_RATE)
        writer.writeframes(pcm.tobytes())
    return buffer.getvalue()


def _synthesize(text: str, voice: str, speed: float) -> bytes:
    global _requests, _total_latency_ms, _last_latency_ms, _last_error
    started = time.perf_counter()
    try:
        if _lock is not None:
            _lock.acquire()
        try:
            pipeline = _load_pipeline()
            chunks: list[np.ndarray] = []
            for result in pipeline(text, voice=voice, speed=speed):
                audio = _audio_array(result[-1])
                if audio.size == 0:
                    continue
                chunks.append(audio)
            if not chunks:
                raise ValueError("Kokoro returned no audio")
            audio = np.concatenate(chunks)
            payload = _wav_bytes(audio)
        finally:
            if _lock is not None:
                _lock.release()
        _requests += 1
        _last_latency_ms = (time.perf_counter() - started) * 1000.0
        _total_latency_ms += _last_latency_ms
        _last_error = None
        return payload
    except Exception as cause:
        _last_error = str(cause)
        raise HTTPException(status_code=500, detail=f"Kokoro synthesis failed: {cause}") from cause


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)
    voice: str
    speed: float = Field(default=1.0, ge=0.5, le=2.0)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _lock
    try:
        import threading

        _lock = threading.Lock()
        _process.cpu_percent(interval=None)
        _load_pipeline()
    except Exception as cause:
        global _error
        _error = str(cause)
        _ready = False
    yield


app = FastAPI(title="Kara Kokoro TTS", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return JSONResponse(
        {
            "status": "ok" if _ready else "loading",
            "ready": _ready,
            "model": "kokoro-82m",
            "device": "cpu",
            "voices": list(VOICES),
            "max_text_chars": MAX_TEXT_CHARS,
            "error": _error,
        }
    )


@app.get("/voices")
async def voices():
    return {"voices": [{"id": key, **value} for key, value in VOICES.items()]}


@app.post("/tts")
async def tts(request: TTSRequest):
    global _ready
    if not _ready:
        raise HTTPException(status_code=503, detail=_error or "Kokoro model is still loading.")
    if request.voice not in VOICES:
        raise HTTPException(status_code=422, detail=f"Unknown voice: {request.voice}")
    if not request.text.strip():
        raise HTTPException(status_code=422, detail="Text must not be empty.")
    payload = await run_in_threadpool(_synthesize, request.text, request.voice, request.speed)
    return Response(content=payload, media_type="audio/wav", headers={"X-Kara-Voice": request.voice})


@app.post("/tts/stream")
async def tts_stream(request: TTSRequest):
    if not _ready:
        raise HTTPException(status_code=503, detail=_error or "Kokoro model is still loading.")
    if request.voice not in VOICES:
        raise HTTPException(status_code=422, detail=f"Unknown voice: {request.voice}")
    if not request.text.strip():
        raise HTTPException(status_code=422, detail="Text must not be empty.")

    async def chunks() -> AsyncIterator[bytes]:
        payload = await run_in_threadpool(_synthesize, request.text, request.voice, request.speed)
        yield payload[:44]
        for offset in range(44, len(payload), 65536):
            yield payload[offset : offset + 65536]

    return StreamingResponse(chunks(), media_type="audio/wav")


@app.get("/metrics")
async def metrics():
    return {
        "requests": _requests,
        "last_latency_ms": _last_latency_ms,
        "average_latency_ms": (_total_latency_ms / _requests) if _requests else None,
        "last_error": _last_error,
        "ready": _ready,
        "rss_mb": round(_process.memory_info().rss / 1024 / 1024, 1),
        "cpu_percent": round(_process.cpu_percent(interval=None), 1),
    }