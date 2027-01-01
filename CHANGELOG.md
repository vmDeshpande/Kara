# Changelog

## [Unreleased]

- Refreshed documentation and audited `.gitignore` for the current Milestone 18 implementation. No assistant behavior, provider routing, synthesis, or workflow execution changes were introduced.
- Documented the unified backend/desktop/Kokoro startup, independent service commands, active-model selection, workflow proposals, voice auto-speak/fallback, and the tracked/generated-file boundary.
- This entry describes repository preparation only; no release date or published version is implied.

## Milestone 18 – Kokoro local female voice

- Added a localhost-only FastAPI Kokoro-82M sidecar with five female English voices (`af_heart`, `af_bella`, `af_sarah`, `bf_emma`, `bf_isabella`), 24 kHz mono PCM16 WAV output, request limits, metrics, and serialized synthesis.
- Unified `npm run dev` to start the backend, desktop, and Kokoro sidecar together; `dev:backend` and `dev:desktop` remain available individually, and `dev:all` is equivalent to `dev`. The desktop polls sidecar health and switches back to Kokoro when it becomes ready, while retaining browser fallback when it is unavailable.
- Added the desktop Kokoro provider, provider manager, persisted engine/voice settings, speech-text normalization/chunking, and a Voice settings panel; Kokoro is the default when ready, with browser SpeechSynthesis fallback.
- Added isolated Python dependencies, install/run/sample/benchmark scripts, regenerable 24 kHz mono PCM16 samples, and a steady-state benchmark. Sample/benchmark outputs are generated artifacts and are not committed.
- Pinned PyTorch to 2.6.x because Kokoro 0.9.4 requires `torch.jit.script` and Transformers 5.x requires PyTorch 2.6+.
- Documented setup, measured CPU latency/RTF/RAM/CPU, cold-start behavior, Gemma 4 concurrency guidance, and limitations. CPU synthesis is slower than real time on the verified 12-core/16 GB machine; `/tts/stream` returns fully synthesized WAV as chunked HTTP bytes, so there is no chunk-level first-audio streaming yet.

## Milestone 17 – System integration and reliability

- Added persisted active-model selection with backend validation and desktop controls.
- Added a dedicated backend integration suite for conversation, vision, reminder/workflow proposals, duplicate confirmation, and WebSocket disconnect cleanup.
- Fixed tool cancellation precedence when cancellation races a timeout.
- Added voice-provider disposal and workflow shutdown cleanup.
- Added integration architecture and Windows 11 manual hardware verification documentation.

## Milestone 16 – Conversational workflow authoring

- Added structured reminder/workflow intent recognition and bounded proposal schemas.
- Added pending proposal persistence, explicit confirm/reject actions, expiry, and duplicate-confirmation protection.
- Added backend revalidation of proposed tools, Zod inputs, dependencies, permissions, schedules, and step limits.
- Added IANA timezone/DST resolution with explicit ambiguous/nonexistent local-time behavior and injectable clocks.
- Added workflow execution-step persistence, interrupted-workflow review, acknowledge, and safe rerun.
- Added desktop proposal preview, confirmation/rejection, interruption review, retryability, approval references, and timezone display.
- Documented proposal security, DST behavior, recovery classification, and remaining natural-language limitations.

## Milestone 15 – Personal assistant workflows

- Added persisted reminders with explicit timezone, due state, completion, deletion, and daily/weekly recurrence.
- Added persisted workflows with bounded steps, schedules, execution history, concurrency, cancellation, and startup recovery.
- Reused the existing ToolExecutionRuntime and one-shot approval lifecycle for workflow operations.
- Added due-reminder, workflow lifecycle, approval-required, and in-app notification records.
- Added Workflows and Reminders desktop views with list, create, run/cancel/disable/delete, status, history, and notification summaries.
- Added deterministic backend and desktop workflow/reminder tests.
- Documented timezone assumptions, duplicate prevention, interrupted-execution recovery, and safe resumption limitations.

## Milestone 14 – Voice interface

- Added provider-neutral backend STT/TTS interfaces, a voice provider registry, session limits, cancellation, concurrency, and voice status/transcribe/synthesize API routes.
- Added browser push-to-talk capture with microphone enumeration, MediaRecorder capture, configurable duration, stop/cancel, and device-disconnection cleanup.
- Added browser SpeechRecognition and SpeechSynthesis fallbacks, plus an optional OpenAI-compatible STT/TTS adapter for configured endpoints.
- Added a desktop Voice section that submits recognized text through the existing conversation WebSocket and speaks completed assistant responses.
- Added deterministic voice provider/session and desktop REST/session tests.
- Documented browser recognition/synthesis privacy, remote-compatible processing, temporary audio lifecycle, and hardware verification limits.

## Milestone 13 – Vision and screen observation

- Added bounded transient PNG/JPEG attachments to conversation, orchestration, REST, WebSocket, and provider request contracts. Conversation persistence stores only a small image attachment marker.
- Added model-neutral vision routing that requires verified `vision` plus explicit image format/count support. Ollama and OpenAI-compatible adapters serialize images using their respective request shapes.
- Added native, opt-in Windows display enumeration and one-shot selected/primary/region capture with a clean provider interface and bounded backend concurrency.
- Kept browser-mediated capture as a desktop fallback and added display selection, refresh, preview, cancellation, processing status, and per-conversation cleanup.
- Added image validation and integration tests for attachment validation, persistence exclusion, and both provider serializers.
- Documented capture privacy, configured provider sharing, image limits, and browser/runtime limitations.

## Milestone 12 – Memory management and retrieval experience

- Added offset pagination to memory listing and SQLite FTS5 keyword search without changing response array shapes.
- Exposed opt-in memory context configuration through `KARA_MEMORY_CONTEXT_JSON`; retrieval remains disabled by default and degrades to no supplemental context on memory service failure.
- Added a desktop Memory section for active/archived browsing, keyword search, explicit memory creation, editing, detail inspection, and confirmed deletion.
- Kept memory titles derived for display because the persistent schema has no title field; did not add a migration or automatic memory extraction.
- Added API, persistence-after-reopen, context authority/budget/failure, and desktop memory client/rendering tests.
- Documented memory search behavior, context configuration, explicit user controls, privacy limits, and local trust boundaries.

## Milestone 11 – Desktop application foundation

- Replaced the empty desktop mount with a responsive dark React assistant interface for conversations, history, approvals, and settings.
- Added typed REST and WebSocket v1 clients for conversation persistence, streamed text, tool activity, approval decisions, cancellation, and backend status.
- Added safe text-based Markdown/code rendering, accessible controls, connection interruption messaging, and no automatic retries.
- Added deterministic desktop tests for rendering, REST envelopes/errors, streaming protocol validation, requests, and cancellation.
- Documented desktop architecture, backend URL setup, API limitations, and combined development workflow.

## Milestone 10 – Local-first application composition

- Added validated local-first application composition with SQLite, providers/models, conversations, persona, memory, tools, and approvals.
- Added versioned REST endpoints and a version 1 WebSocket conversation protocol with bounded requests, cancellation, tool status, and approval events.
- Added centralized environment validation, redacted HTTP request logging, CORS/security headers, and graceful shutdown.
- Added HTTP/WebSocket integration tests using a mocked orchestrator and persistent database services.

## Milestone 9.1 – Approval lifecycle and streaming tool calls

- Added one-shot approval decisions bound to the validated input digest, with expiry, revocation, denial, and cancellation.
- Added bounded streaming tool-call accumulation, validation, execution, ordered persistence, and continuation to a final response.
- Tightened output result validation and kept concurrency slots reserved while tools that ignore cancellation remain unsettled.
- Added deterministic tests for approval lifecycle, byte boundaries, concurrency, timeout, cancellation, malformed results, and streaming tool calls.

## Milestone 9 – Tool execution

- Added a secure in-process tool registry, validator, catalog, runtime, calculator, and date/time tools.
- Added bounded non-streaming conversation tool-call execution and persistent tool messages.
- Documented application permission boundaries and runtime limitations.

## Milestone 8 – Persistent storage and long-term memory

- Added SQLite persistence through `better-sqlite3` and Drizzle with versioned migrations, foreign keys, WAL for file databases, and explicit lifecycle management.
- Added persistent conversation/message/turn storage and immutable persona revision persistence.
- Added explicit episodic, semantic, preference, and procedural memory operations, deduplication, and SQLite FTS5 keyword retrieval.
- Added optional memory context supplementation and a provider-agnostic memory plugin.

## Milestone 7 – Persona and conversation engine

- Added validated fixed persona configuration and revision tracking.
- Added conversation, message, and turn contracts, conversation management, context building, streaming/cancellation support, and typed lifecycle events.
- Added an in-memory store behind a persistence-oriented interface, later implemented by the SQLite store in Milestone 8.

## Milestone 6 – LLM orchestration and capability routing

- Added capability-aware model routing, selection preferences, specialist delegation, configurable retries/fallback, streaming execution, cancellation, leases, and typed events.
- Required capabilities are checked against verified capability declarations; model names are not used to infer them.

## Milestone 5 – Model registry and scheduler

- Added a Kara-global model registry separate from provider registration, provider catalog discovery, explicit capability metadata, and model availability tracking.
- Added model loading lifecycle tracking, configured resource admission, leases, LRU eviction, and scheduler events.

## Milestone 4 – Model provider infrastructure

- Added the provider-neutral inference contract and registry.
- Added HTTP adapters for Ollama and configurable OpenAI-compatible chat completion endpoints, including incremental streaming and request cancellation.

## Milestone 3 – Plugin management infrastructure

- Added manifest discovery and validation, dependency resolution, plugin registry and manager, lifecycle handling, capability tracking, events, and allowlisted permission declarations.

## Milestone 2 – Core contracts

- Added shared plugin, provider, model, tool, and structured error contracts with Zod configuration schemas.

## Milestone 1 – Project foundation

- Established the npm workspace monorepo with TypeScript backend and React/Vite desktop workspaces, baseline scripts, and initial project structure.

## Release policy

The milestones above describe repository implementation history, not a versioned public release. Versioning and release entries will be added when a release process is established.
