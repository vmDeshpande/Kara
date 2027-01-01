# Glossary

| Term | Meaning in Kara |
|---|---|
| Kara model ID | Globally unique internal model definition ID. |
| Provider model ID | Identifier understood by a specific provider; kept separate from the Kara ID. |
| Declared capability | Configured assertion that a model can do something; not sufficient for hard routing requirements. |
| Verified capability | Capability explicitly established as supported and used for required routing constraints. |
| Provider | Implementation of inference operations and provider model catalog access. |
| Plugin | Dynamically loaded component with metadata, lifecycle, capabilities, and optional permission declarations. |
| Model lease | Scheduler handle preventing unload/eviction while a caller uses a loaded model. |
| Turn | One user request and its assistant outcome within a conversation, including failed/cancelled states. |
| Persona revision | Validated fixed persona snapshot; conversations retain the revision they were created with. |
| Conversation history | Ordered messages for a conversation, distinct from long-term memory. |
| Memory | Explicitly created persistent record in episodic, semantic, preference, or procedural category. |
| FTS5 | SQLite full-text search extension used for keyword-based memory retrieval. |
| Active model preference | Persisted Kara model ID used as a routing preference by the conversation engine; not a per-conversation model or capability override. |
| Workflow | Bounded ordered tool-step definition with optional schedule, dependencies, timeouts, and execution history. |
| Reminder | Persisted timezone-aware recurring/none-time due item with delivery state and recurrence. |
| Workflow proposal | Pending, expiry-limited interpretation of natural-language workflow/reminder text; requires explicit confirmation before persistence. |
| Interrupted workflow | Workflow/execution marked after startup recovery because an uncertain side effect was not resumed; requires review/acknowledgment or safe rerun. |
| Safe rerun | New execution allowed only when no uncertain workflow step requires review. |
| Tool approval | One-shot decision bound to a call ID and validated input digest; consumed before execution and fails closed when revoked/expired. |
| Kokoro sidecar | Separate localhost FastAPI Kokoro-82M CPU process exposing `/tts`, `/tts/stream`, `/health`, `/voices`, and `/metrics`. |
| SpeechSynthesis fallback | Browser/Web Speech TTS path used when Kokoro is unavailable or the user explicitly selects it. |
| WAV/24 kHz/PCM16 | Kokoro output audio format; mono 16-bit PCM at 24 kHz. |
| RTF | Real-time factor: audio duration divided by synthesis latency; values above 1.0 mean slower than real time. |
| Chunking | Splitting text into bounded synthesis chunks; current Kokoro chunks are full requests, not chunk-level stream output. |
| First-audio streaming | Delivering the first audio before full synthesis; not implemented for Kokoro because synthesis is full-WAV. |

Related: [architecture overview](../architecture/overview.md), [limitations](limitations.md).
