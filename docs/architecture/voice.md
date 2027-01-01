# Voice interface architecture

Voice is a desktop-first, push-to-talk subsystem that reuses the existing `ConversationEngine` and WebSocket protocol. A recording never starts during page load or automatically after a response. The user presses Start recording, then Stop & transcribe or Cancel recording. Voice messages do not create separate conversation histories, and audio/transcripts are not appended to ordinary conversation text or persisted.

## Components

- `apps/desktop/src/voice/browser-capture-provider.ts` enumerates microphones and captures `MediaRecorder` audio with a configurable maximum duration.
- `browser-speech-provider.ts` provides browser speech recognition as a provider fallback.
- `browser-tts-provider.ts` provides browser `SpeechSynthesis` playback, including delayed voice discovery and female/voice preference.
- `kokoro-tts-provider.ts` calls the optional local Kokoro-82M sidecar at `127.0.0.1:8765`, validates WAV/RIFF responses, chunks text, plays 24 kHz mono PCM16 WAV, and aborts in-flight work on stop/cancel.
- `voice-provider-manager.ts` selects Kokoro when it is ready and preferred, otherwise browser synthesis. It re-initializes/health-checks Kokoro on refresh and falls back only when Kokoro is unavailable/unready; a ready-but-failing synthesis error is rethrown.
- `voice-settings.ts` persists the selected engine/voice/language/rate/pitch/volume/auto-speak under `kara.voice.settings.v1` (legacy `kara.voice.settings`) and defaults to Kokoro with `af_heart`.
- `speech-text.ts` normalizes Markdown/emoji/links/code for speech and plans sentence-aware chunks (default 360 characters, with a minimum merge threshold).
- `VoiceSettingsPanel.tsx` exposes engine, voice, status, preview, and parameter controls.
- `voice-session-manager.ts` coordinates capture, transcription, playback, duplicate suppression, stop, and cancellation.
- `backend/src/voice` defines provider-neutral STT/TTS contracts, a provider registry, session limits, and cancellation.
- `OpenAICompatibleVoiceProvider` can add remote-compatible STT `/audio/transcriptions` and TTS `/audio/speech` adapters for configured backends.

## Conversation flow

1. The user explicitly starts recording.
2. The desktop captures one bounded temporary audio buffer.
3. Browser recognition or a configured backend STT provider produces text.
4. The desktop submits the text once through `ConversationStreamClient`.
5. `ConversationEngine` uses the same persona, history, tools, approvals, and orchestration as text.
6. When the assistant completes, the desktop speaks the final message if auto-speak is enabled, using the selected TTS engine/provider.
7. Stop speaking cancels playback where the provider supports cancellation; cancelling a turn or switching contexts can stop active speech.

Voice input does not grant tool permissions or approvals. A voice transcript is submitted like any other user message, so the normal tool/approval policy applies.

## Kokoro local voice

Kokoro is the primary engine when its sidecar is running and the user has not selected browser synthesis. The sidecar is a localhost-only FastAPI service in `kokoro_tts/` that loads one CPU Kokoro-82M pipeline and serves the five female English voices. Run `npm run install:kokoro` once (Python 3.11+), then start it with `npm run dev:kokoro`; `npm run dev` starts the backend, desktop, and sidecar together, and `npm run dev:all` is equivalent. If you start only `dev:backend` and `dev:desktop`, the sidecar is unavailable and the desktop uses browser SpeechSynthesis. When the sidecar starts later, the desktop polls `/health` on the Voice section and switches back to Kokoro within about five seconds if Kokoro remains preferred; explicitly choosing browser keeps the browser engine.

The desktop provider uses `http://127.0.0.1:8765` by default and rejects non-local base URLs. It sends normalized text, the selected voice, and a speed clamped to 0.5–2.0, and requires a 24 kHz mono PCM16 WAV (`RIFF`/`WAVE`) response. If the sidecar is unavailable, Kara uses browser SpeechSynthesis and shows the provider status. If Kokoro is ready but synthesis fails, the manager rethrows rather than silently switching to a different voice or provider. Start with CPU; the sidecar never selects CUDA.

The sidecar exposes `GET /health`, `GET /voices`, `POST /tts`, `POST /tts/stream`, and `GET /metrics`. `POST /tts` accepts text, voice, and speed and returns a complete WAV. `/tts/stream` currently synthesizes the full WAV and returns it as chunked HTTP bytes; it is not true first-audio streaming. The desktop provider uses `/tts` for reliable full-audio playback and plans sentence-aware chunks, but each chunk is still a full sidecar request; there is no chunk-level Kokoro output or sub-second first-audio guarantee.

On the verified 12-core/16 GB machine, steady-state latency was roughly 2.75–3.04 s for a 4.45–5.03 s sample (RTF about 1.54–1.65), with peak RSS near 0.7 GB. That is slower than real time; see `docs/development/kokoro-benchmarks.md` for measurements, cold start, Gemma 4 concurrency guidance, and troubleshooting. Kokoro is serialized and CPU-only; memory can show allocator high-water marks and concurrent Gemma 4 use changes the shared-resource picture.

## Preview, auto-speak, and settings

The Voice panel previews the selected voice/text, shows Kokoro/browser readiness and errors, and exposes language/rate/pitch/volume controls. Settings are persisted in the browser under `kara.voice.settings.v1` (legacy `kara.voice.settings`) and are not sent to the backend or stored in SQLite. Auto-speak defaults to true and is driven by the `assistant.completed` WebSocket event; disabling it prevents speaking completed assistant responses. The desktop provider manager switches Kokoro/browser based on health and the selected engine. Engine switching and health recovery are handled by the manager/polling; voice/rate/pitch/volume preferences are persisted UI state. Verify the desired parameters in the target browser if you rely on changes made while a response is streaming.

The desktop voice tests use fake `fetch`, fake WAV audio players, and fake Web Speech globals. They cover provider selection/fallback/recovery, WAV validation, cancellation, settings persistence/clamping, normalization/chunking, duplicate suppression, and session-manager behavior. They do not verify a physical microphone, browser recognition backend, browser voice, or Kokoro audio playback. Real hardware/listening checks are documented in `docs/operations/windows-manual-verification.md`.

## Provider privacy

Browser recognition is not guaranteed to run locally; browser implementations may send audio to a recognition service. Browser SpeechSynthesis is generally local/device-dependent but provider voices vary. The optional OpenAI-compatible backend adapter explicitly sends audio/text to the configured endpoint. Kara never claims remote voice processing is local. The Kokoro sidecar is localhost-only and uses the local model; it does not send synthesis text to a cloud TTS service.

## Limits

Default voice settings allow a 60-second recording and 10 MiB audio buffer, with two concurrent voice operations. Provider and conversation timeouts remain bounded. Audio is released after recording, transcription, synthesis, or playback cancellation. Kokoro is CPU-only, serialized, slower than real time for longer passages, and has no chunk-level first-audio streaming. Browser recognition/synthesis availability and privacy vary by browser/OS. There is no always-listening, wake-word, or autonomous voice control.