# Architecture overview

Kara is a TypeScript npm-workspace repository with a React/Vite desktop shell and a modular backend. Its backend services are currently assembled by callers; `backend/src/index.ts` re-exports persona, conversation, database, and memory modules but does not create an HTTP server. The design keeps identity and user data concerns separate from provider-specific inference.

## System at a glance

```mermaid
flowchart TD
  UI[Desktop React shell] -. future API integration .-> App[Backend application composition: not yet implemented]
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
  PL[PluginManager] -. lifecycle/capabilities .-> App
```

The desktop/backend connection shown as future is not a working route. No model selection depends on hardcoded model names. Provider model identifiers are mapped at the provider boundary, and model capability claims distinguish declared from verified support.

## Subsystems

| Subsystem | Responsibility | Main code |
|---|---|---|
| Plugin system | Manifest validation, discovery, dependencies, lifecycle, capabilities, permission policy | `backend/src/plugins` |
| Providers | Provider identity, health, model catalogs, generate/stream, cancellation | `backend/src/providers` |
| Models | Model registry/discovery, resource lifecycle, leases, routing, orchestration | `backend/src/models` |
| Persona | Fixed validated identity with revisions | `backend/src/persona` |
| Conversations | Turn lifecycle, history, context construction, orchestration integration | `backend/src/conversations` |
| Persistence | SQLite lifecycle/migrations and repositories | `backend/src/database` |
| Memory | Explicit memory CRUD, FTS5 retrieval, optional context supplementation | `backend/src/memory` |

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
