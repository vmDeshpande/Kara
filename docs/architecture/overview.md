# Architecture overview

Kara is a TypeScript npm-workspace repository with a React/Vite desktop app and a modular backend. `backend/src/app` composes services behind a local REST and WebSocket API; `backend/src/server.ts` is the runnable entry point. The design keeps identity and user data concerns separate from provider-specific inference.

## System at a glance

```mermaid
flowchart TD
  UI[Desktop React app] -->|REST and WebSocket v1| App[Backend application API]
  App --> CM[ConversationManager / Engine]
  CM --> PM[PersonaManager]
  CM --> CB[ContextBuilder]
  CB -. optional .-> MC[MemoryContextProvider]
  MC --> ME[MemoryEngine]
  CM --> OE[OrchestrationEngine]
  OE --> MR[ModelRouter]
  OE --> MS[ModelScheduler]
  MR --> MReg[ModelRegistry]
  OE --> PReg[ProviderRegistry]
  PReg --> O[OllamaProvider]
  PReg --> C[OpenAI-compatible provider]
  CM --> DB[(SQLite via Drizzle)]
  PM --> DB
  ME --> DB
  CM --> Tools[Tool runtime and approvals]
  Tools --> DB
  WF[Workflow engine and proposals] --> DB
  Rem[Reminder scheduler] --> DB
  Capture[Screen observation] --> CM
  Kokoro[Kokoro sidecar :8765] --> UI
  PL[PluginManager] -. lifecycle/capabilities .-> App
```

The desktop/backend connection uses the implemented local API. The backend API is runnable. The backend exposes a persisted active-model preference through `GET/PUT /api/v1/models/active`; it is used as a routing preference and does not support per-conversation model selection. No model selection depends on hardcoded model names. Provider model identifiers are mapped at the provider boundary, and model capability claims distinguish declared from verified support.

## Subsystems

| Subsystem | Responsibility | Main code |
|---|---|---|
| Plugin system | Manifest validation, discovery, dependencies, lifecycle, capabilities, permission policy | `backend/src/plugins` |
| Providers | Provider identity, health, model catalogs, generate/stream, cancellation | `backend/src/providers` |
| Models | Model registry/discovery, resource lifecycle, leases, routing, orchestration | `backend/src/models` |
| Persona | Fixed validated identity with revisions | `backend/src/persona` |
| Conversations | Turn lifecycle, history, context construction, orchestration integration | `backend/src/conversations` |
| Persistence | SQLite lifecycle/migrations and repositories, including workflow/reminder/proposal/execution/notification tables and active-model settings | `backend/src/database` |
| Memory | Explicit memory CRUD, FTS5 retrieval, optional context supplementation | `backend/src/memory` |
| Tools and approvals | Registry/catalog, Zod validation, execution runtime, permission checks, one-shot input-digest approvals, limits | `backend/src/tools` |
| Workflows and reminders | Reminder scheduler, bounded workflow execution/history, authoring proposals, interrupted review, notifications | `backend/src/workflows` |
| Voice | Provider-neutral STT/TTS contracts, provider registry, session limits, cancellation, OpenAI-compatible adapter | `backend/src/voice` |
| Observation | Opt-in Windows display enumeration and one-shot bounded capture | `backend/src/observation` |
| Desktop voice/TTS | Browser capture/recognition/synthesis, Kokoro HTTP provider, provider manager, settings/chunking | `apps/desktop/src/voice` |

## Request boundary

A conversation turn builds system and conversation context, then gives a request to `OrchestrationEngine`. The orchestrator routes against registered model definitions, uses the scheduler and lease, and invokes the associated provider. Provider adapters do not own model selection, persona, or memory. The conversation layer persists completed output and records failed/cancelled turns.

## More detail

- [System design and boundaries](system-design.md)
- [Backend](backend.md) and [desktop](desktop.md)
- [Plugin system](plugin-system.md)
- [Inference providers](inference-providers.md)
- [Model registry and scheduler](model-registry-scheduler.md)
- [Orchestration](orchestration.md)
- [Persona and conversations](persona-conversations.md)
- [Persistent storage and memory](persistent-storage-memory.md)
- [Data flow diagrams](data-flow.md)
