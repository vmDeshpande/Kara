# Kara Kokoro TTS sidecar

Local CPU inference for Kokoro-82M. The service binds to `127.0.0.1:8765` only and never exposes itself to the LAN.

## Install (isolated environment, no global packages)

Windows PowerShell:

```powershell
cd C:\Projects\Kara
npm run install:kokoro
```

This creates `kokoro_tts/.venv` (Python 3.11 preferred, falling back to an available Python 3) and installs dependencies into it. Kokoro and PyTorch are installed inside that venv only.

`requirements.txt` pins `torch>=2.6,<2.7`. Kokoro 0.9.4 uses `torch.jit.script`, which the PyTorch 2.16 wheel removed, and Transformers 5.x requires PyTorch 2.6+. Installing a newer torch produces `module 'torch.jit' has no attribute 'script'` or `CustomAlbert requires PyTorch >= 2.6`.

The first synthesis request downloads the Kokoro-82M weights from Hugging Face into the local Hugging Face cache. After that, inference works offline when the cache is present and the network is unavailable.

## Run

```powershell
npm run dev:kokoro
```

Or directly:

```powershell
kokoro_tts\.venv\Scripts\python.exe -m uvicorn kokoro_tts.server:app --host 127.0.0.1 --port 8765 --workers 1
```

One pipeline and one model instance are loaded for the life of the process. Requests are serialized to avoid duplicate/overlapping model work and RAM spikes.

## Endpoints

- `GET /health` — readiness, model, device, voice list, limits, load error.
- `GET /voices` — the five audition voices: `af_heart`, `af_bella`, `af_sarah`, `bf_emma`, `bf_isabella`.
- `POST /tts` — JSON `{ "text": "...", "voice": "af_heart", "speed": 1.0 }`; returns `audio/wav` (24 kHz mono PCM16). Text is bounded by `KOKORO_MAX_TEXT_CHARS` (default 8000) and speed is clamped to 0.5–2.0.
- `POST /tts/stream` — same request, returned as chunked WAV after synthesis. The desktop provider uses `/tts` for reliable first-audio behavior; this endpoint is available for custom clients.
- `GET /metrics` — request count, last/average synthesis latency, last error.

## Hardware notes

Start with CPU. The service never selects CUDA. Keep only one sidecar process and one model instance; when Gemma 4 is running, Kokoro's CPU/RAM footprint and the model cache are the main shared resources. The sidecar serializes requests (`KOKORO_MAX_CONCURRENT_REQUESTS` is reserved for future tuning; current implementation processes one synthesis at a time).

## Integration

The desktop provider uses `http://127.0.0.1:8765` by default. If the sidecar is unavailable, Kara falls back to browser SpeechSynthesis and shows the provider status. No cloud TTS is used.

## Tests/sample generation and benchmarks

`npm run test:kokoro-samples` generates short WAV samples for all five voices into `samples/kokoro/` when the sidecar is running. The sidecar writes 24 kHz mono PCM16 WAVs; the generated files were checked with Python's `wave` module.

`npm run bench:kokoro` runs one warm-up plus three measured requests per voice and writes `samples/kokoro/benchmark-steady.json` with latency, RTF, peak RSS, and peak CPU. See `docs/development/kokoro-benchmarks.md` for methodology, measured results, cold-start behavior, and Gemma 4 concurrency guidance.