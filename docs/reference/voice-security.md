# Voice security and privacy

Microphone capture requires an explicit user action. Kara shows an active recording state and provides stop/cancel controls. Capture does not start on page load and Kara does not implement always-listening or wake-word behavior.

Browser recognition and synthesis providers are outside Kara's process. Browser speech recognition may use a remote recognition service, and output voice availability differs by browser/OS. The optional OpenAI-compatible voice adapter sends configured audio/text to that endpoint. Kara does not claim that remote voice providers process data locally.

Audio payloads are bounded by `maxRecordingMs` and `maxAudioBytes`. Capture streams and MediaRecorder tracks are stopped after recording. Recognition and synthesis operations use cooperative AbortSignals and are released after completion or cancellation. Kara does not claim AbortSignal can terminate a non-cooperative provider.

Audio is not stored in SQLite or ordinary conversation messages. A recognized transcription is submitted through the normal conversation pipeline. Tool permissions and approvals remain unchanged; voice input does not grant privileges. No audio or transcript is unnecessarily logged.
