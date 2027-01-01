# Kokoro benchmarks and verification

This document covers the local Kokoro-82M sidecar. Kokoro runs on CPU by default and never uses CUDA. The desktop app keeps browser SpeechSynthesis as a fallback when the sidecar is unavailable.

## Prerequisites

```powershell
cd C:\Projects\Kara
npm run install:kokoro
npm run dev:kokoro
```

`npm run dev` also starts the sidecar along with the backend and desktop; use `dev:kokoro` when you want the sidecar in its own terminal/log stream. The install script creates `kokoro_tts/.venv` with Python 3.11 (or an available Python 3), installs `kokoro`, CPU PyTorch, FastAPI/uvicorn, numpy, and psutil, and pins `torch>=2.6,<2.7`. The pin is required: Kokoro 0.9.4 uses `torch.jit.script`, and the newer PyTorch 2.16 wheel removed it. Transformers 5.x also requires PyTorch 2.6+.

Check readiness:

```powershell
Invoke-RestMethod http://127.0.0.1:8765/health
```

Expected `ready: true` with voices `af_heart`, `af_bella`, `af_sarah`, `bf_emma`, and `bf_isabella`.

## Generate samples and benchmark steady state

```powershell
npm run test:kokoro-samples
npm run bench:kokoro
```

`test:kokoro-samples` writes one WAV per voice plus `samples/kokoro/benchmark.json`. `bench:kokoro` writes `samples/kokoro/benchmark-steady.json` after one warm-up request and three measured requests per voice.

Methodology:

- Same text for every voice: `Kara here. This is a short sample so you can compare these voices.`
- Speed `1.0`, voice selected from the five supported IDs.
- Latency is the full HTTP request/response time, including JSON, WAV encoding, and network overhead.
- RTF is audio duration divided by request latency. Values above `1.0` mean synthesis is slower than real time.
- Peak RSS and peak CPU are sampled from `/metrics` while measured requests run. CPU is process-wide percent across all logical cores.

Measured environment for the results below: Windows, 12 logical cores, 16 GB RAM, NVIDIA RTX 3050 6 GB laptop GPU, CPU-only Kokoro, Python 3.11, Kokoro 0.9.4, PyTorch 2.6.0+cpu, Transformers 5.27.1.

## Steady-state results

| Voice | Median latency | Audio duration | RTF | Peak RSS | Peak CPU |
| --- | ---: | ---: | ---: | ---: | ---: |
| af_heart | 2943 ms | 4.53 s | 1.54 | 697.2 MB | 716.7% |
| af_bella | 2965 ms | 4.80 s | 1.62 | 704.3 MB | 645.1% |
| af_sarah | 3040 ms | 5.03 s | 1.65 | 708.5 MB | 554% |
| bf_emma | 2825 ms | 4.45 s | 1.58 | 697.6 MB | 645.1% |
| bf_isabella | 2752 ms | 4.47 s | 1.63 | 692.5 MB | 639.2% |

Summary: median RTF 1.62, peak RSS 708.5 MB, peak CPU 716.7%.

These results show that Kokoro is local and usable, but on this 12-core/16 GB CPU-only machine it is slower than real time for a 4.5 s passage. RTF above 1.0 is expected for the sidecar architecture: the full audio must be synthesized before the WAV is returned. Short utterances will feel faster, while long passages queue behind the model. The desktop provider has no chunk-level streaming yet; `/tts/stream` currently returns the fully synthesized WAV as chunked HTTP bytes. Peak RSS was about 0.71 GB in this run; an earlier run showed a 1.5 GB allocator high-water mark, so report RSS as an approximate sidecar footprint rather than a fixed constant.

## Cold start and first request

After a fresh sidecar start (model loaded at startup, no synthesis yet), the first `af_heart` request took 2996 ms for the 4.53 s sample, while the next two requests took 2461 ms and 2354 ms. Process RSS moved from about 1026 MB before synthesis to about 1331 MB after three requests; later steady-state runs peaked at about 708.5 MB. The first-request overhead is graph/thread warm-up plus allocator growth, not model download after the first startup.

Treat cold-start numbers as indicative: restart timing, disk cache state, and background load change them.

## Gemma 4 concurrency

Gemma 4 is installed locally in this environment (`ollama list` shows `gemma4:latest`, 6.6 GB) and was loaded on its GPU for the comparison below. Both runs use the same text, one warm-up, and three measured requests per voice; the clean baseline is `benchmark-steady.json` and the Gemma run is `benchmark-gemma-3.json`.

| Voice | Clean median | Gemma 4 median | Delta |
| --- | ---: | ---: | ---: |
| af_heart | 2943 ms | 3061 ms | +118 ms (+4.0%) |
| af_bella | 2965 ms | 3240 ms | +275 ms (+9.3%) |
| af_sarah | 3040 ms | 3419 ms | +379 ms (+12.5%) |
| bf_emma | 2825 ms | 2971 ms | +146 ms (+5.2%) |
| bf_isabella | 2752 ms | 3210 ms | +458 ms (+16.6%) |

Gemma's sidecar peak RSS stayed at 689–706.7 MB with 596.6–673.7% CPU, versus 692.5–708.5 MB and 554–716.7% without it. The Gemma runner itself was about 386 MB on the RTX 3050. Latency rose roughly 4–17% while Gemma was loaded, with the largest changes for af_sarah and bf_isabella; both benchmarks are sequential runs, so this includes normal run-to-run variance. There was no material memory-pressure problem on the 16 GB machine. Kokoro serializes synthesis, so concurrent requests do not improve throughput.

To reproduce the concurrency test:

```powershell
ollama run gemma4:latest "ready"
ollama ps
$env:KOKORO_BENCHMARK_OUTPUT="benchmark-gemma-3.json"
$env:KOKORO_BENCHMARK_REPEATS="3"
npm run bench:kokoro
ollama stop gemma4:latest
```

If the combined footprint approaches the 16 GB limit or Kokoro latency rises sharply, load Gemma 4 on the GPU or reduce Kokoro concurrency.

## Troubleshooting

- `module 'torch.jit' has no attribute 'script'`: PyTorch is too new. Keep `torch>=2.6,<2.7` in `kokoro_tts/requirements.txt` and reinstall the venv.
- `CustomAlbert requires PyTorch >= 2.6`: the sidecar is using an older PyTorch. Reinstall with the pinned requirements.
- `Address already in use` on port 8765: a previous sidecar is still running, or `npm run dev` owns the port with its sidecar. Check `Invoke-RestMethod http://127.0.0.1:8765/health`; stop the old process or use the existing instance. Do not start a second sidecar.
- First request is slow after startup: expected warm-up; run the benchmark's warm-up or send a short request before measuring.
- WAV validation: every generated file must be 24 kHz, mono, 16-bit PCM. The sample script writes exactly that format via the sidecar's `/tts` response.
- `/tts/stream` is chunked HTTP delivery after full synthesis, not true first-audio streaming. Implement chunk-level Kokoro output if sub-second first audio is required.