# Voice security and privacy

Microphone capture requires an explicit user action. Kara shows an active recording state and provides stop/cancel controls. Capture does not start on page load and Kara does not implement always-listening or wake-word behavior.

Audio payloads are bounded by `maxRecordingMs` and `maxAudioBytes`. Capture streams and MediaRecorder tracks are stopped after recording. Recognition and synthesis operations use cooperative AbortSignals and are released after completion or cancellation. Kara does not claim AbortSignal can terminate a non-cooperative provider.

## Kokoro and auto-speak

The Kokoro sidecar is localhost-only (`127.0.0.1:8765`) and CPU-only; it does not send synthesis text to a cloud TTS service. The desktop Kokoro client validates 24 kHz mono PCM16 WAV responses and rejects non-local base URLs. Synthesis is full-WAV per request; chunking is bounded text, not chunk-level audio streaming, and there is no first-audio guarantee. If the sidecar is unavailable, browser SpeechSynthesis is used; if it is ready but a request fails, Kara rethrows rather than silently changing voice/engine. Auto-speak uses the final `assistant.completed` text when enabled, and stop/cancellation stops playback where the provider supports it. Voice preferences are local localStorage state and are not sent to the backend or stored in SQLite.

Browser recognition and synthesis providers are outside Kara's process. Browser speech recognition may use a remote recognition service, and output voice availability differs by browser/OS. The optional OpenAI-compatible voice adapter sends configured audio/text to that endpoint. Kara does not claim that remote voice providers process data locally. The Kokoro sidecar is local and uses the local model; it is not an external TTS endpoint.

Audio payloads are bounded by `maxRecordingMs` and `maxAudioBytes`. Capture streams and MediaRecorder tracks are stopped after recording. Recognition and synthesis operations use cooperative AbortSignals and are released after completion or cancellation. Kara does not claim AbortSignal can terminate a non-cooperative provider.

Audio is not stored in SQLite or ordinary conversation messages. A recognized transcription is submitted through the normal conversation pipeline. Tool permissions and approvals remain unchanged; voice input does not grant privileges. No audio or transcript is unnecessarily logged.
