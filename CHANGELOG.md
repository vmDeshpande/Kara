# Changelog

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
-- Documented capture privacy, configured provider sharing, image limits, and browser/runtime limitations.
## Milestone 12 – Memory management and retrieval experience

- Added offset pagination to memory listing and SQLite FTS5 keyword search without changing response array shapes.
- Exposed opt-in memory context configuration through `KARA_MEMORY_CONTEXT_JSON`; retrieval remains disabled by default and degrades to no supplemental context on memory service failure.
- Added a desktop Memory section for active/archived browsing, keyword search, explicit memory creation, editing, detail inspection, and confirmed deletion.
- Kept memory titles derived for display because the existing persistent schema has no title field; did not add a migration or automatic memory extraction.
- Added API, persistence-after-reopen, context authority/budget/failure, and desktop memory client/rendering tests.
- Documented memory search behavior, context configuration, explicit user controls, privacy limits, and local trust boundaries.

## Milestone 11 – Desktop application foundation

- Replaced the empty desktop mount with a responsive dark React assistant interface for conversations, history, approvals, and settings.
- Added typed REST and WebSocket v1 clients for conversation persistence, streamed text, tool activity, approval decisions, cancellation, and backend status.
- Added safe text-based Markdown/code rendering, accessible controls, connection interruption messaging, and no automatic retries.
- Added deterministic desktop tests for rendering, REST envelopes/errors, streaming protocol validation, requests, and cancellation.
- Documented desktop architecture, backend URL setup, API limitations, and combined development workflow.
- Model and persona settings remain read-only because the backend does not expose desktop selection/update operations.

All notable project changes are documented here. No release dates or published versions are implied by this milestone history.

## [Unreleased]

- Repository documentation and GitHub contribution/readiness materials are being prepared. This work does not add assistant functionality.
- Selected the MIT License for Kara.

## Completed foundation milestones

### Milestone 8 — Persistent storage and long-term memory

- Added SQLite persistence through `better-sqlite3` and Drizzle with versioned migrations, foreign keys, WAL for file databases, and explicit lifecycle management.
- Added persistent conversation/message/turn storage and immutable persona revision persistence.
- Added explicit episodic, semantic, preference, and procedural memory operations, deduplication, and SQLite FTS5 keyword retrieval.
- Added optional memory context supplementation and a provider-agnostic memory plugin.

### Milestone 7 — Persona and conversation engine

- Added validated fixed persona configuration and revision tracking.
- Added conversation, message, and turn contracts, conversation management, context building, streaming/cancellation support, and typed lifecycle events.
- Added an in-memory store behind a persistence-oriented interface, later implemented by the SQLite store in Milestone 8.

### Milestone 6 — LLM orchestration and capability routing

- Added capability-aware model routing, selection preferences, specialist delegation, configurable retries/fallback, streaming execution, cancellation, leases, and typed events.
- Required capabilities are checked against verified capability declarations; model names are not used to infer them.

### Milestone 5 — Model registry and scheduler

- Added a Kara-global model registry separate from provider registration, provider catalog discovery, explicit capability metadata, and model availability tracking.
- Added model loading lifecycle tracking, configured resource admission, leases, LRU eviction, and scheduler events.

### Milestone 4 — Model provider infrastructure

- Added the provider-neutral inference contract and registry.
- Added HTTP adapters for Ollama and configurable OpenAI-compatible chat completion endpoints, including incremental streaming and request cancellation.

### Milestone 3 — Plugin management infrastructure

- Added manifest discovery and validation, dependency resolution, plugin registry and manager, lifecycle handling, capability tracking, events, and allowlisted permission declarations.

### Milestone 2 — Core contracts

- Added shared plugin, provider, model, tool, and structured error contracts with Zod configuration schemas.

### Milestone 1 — Project foundation

- Established the npm workspace monorepo with TypeScript backend and React/Vite desktop workspaces, baseline scripts, and initial project structure.

## Release policy

The milestones above describe repository implementation history, not a versioned public release. Versioning and release entries will be added when a release process is established.
# Milestone 9

- Added a secure in-process tool registry, validator, catalog, runtime, calculator, and date/time tools.
- Added bounded non-streaming conversation tool-call execution and persistent tool messages.
- Documented application permission boundaries and runtime limitations.

### Milestone 9.1

- Added one-shot approval decisions bound to the validated input digest, with expiry, revocation, denial, and cancellation.
- Added bounded streaming tool-call accumulation, validation, execution, ordered persistence, and continuation to a final response.
- Tightened output result validation and kept concurrency slots reserved while tools that ignore cancellation remain unsettled.
- Added deterministic tests for approval lifecycle, byte boundaries, concurrency, timeout, cancellation, malformed results, and streaming tool calls.

### Milestone 10

- Added validated local-first application composition with SQLite, providers/models, conversations, persona, memory, tools, and approvals.
- Added versioned REST endpoints and a version 1 WebSocket conversation protocol with bounded requests, cancellation, tool status, and approval events.
- Added centralized environment validation, redacted HTTP request logging, CORS/security headers, and graceful shutdown.
- Added HTTP/WebSocket integration tests using a mocked orchestrator and persistent database services.
# Milestone 13 – Vision and screen observation

- Added bounded transient PNG/JPEG attachments to conversation, orchestration, REST, WebSocket, and provider request contracts. Conversation persistence stores only a small image attachment marker.
- Added model-neutral vision routing that requires verified `vision` plus explicit image format/count support. Ollama and OpenAI-compatible adapters serialize images using their respective request shapes.
- Added native opt-in Windows screen capture and display enumeration, bounded transient image attachments, verified model image routing, and a desktop visual observation view with browser fallback.
- Added image validation and integration tests for attachment validation, persistence exclusion, and both provider serializers.
- Documented capture privacy, configured provider sharing, image limits, and browser/runtime limitations.
