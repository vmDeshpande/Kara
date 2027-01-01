# System design and boundaries

## Repository and workspaces

The root `package.json` declares npm workspaces `apps/desktop` and `backend`. Shared TypeScript defaults are strict and use ES2022; the backend overrides module resolution for NodeNext and emits `dist`, while the desktop uses Vite's bundler resolution and React JSX. Workspace `package.json` files own build, typecheck, test, and dev commands.

## Dependency direction

Shared model/provider/plugin contracts live in `backend/src/core`. Providers depend on those contracts. The model layer composes provider and registry contracts. Conversation code composes persona and orchestration abstractions. Persistence implements repository interfaces; it is not the memory engine or orchestration engine. This keeps SQLite and provider wire formats from becoming core conversation concepts.

```mermaid
flowchart LR
  Core[Core types and errors] --> Plugins[Plugin infrastructure]
  Core --> Providers[Provider adapters]
  Core --> Models[Model registry / router / scheduler / orchestration]
  Models --> Conversations[Conversation services]
  Persona[Persona manager] --> Conversations
  Conversations --> Persistence[Repository interfaces]
  Memory[Memory engine] --> MemoryRepo[Memory repository / retriever]
  Persistence --> SQLite[SQLite implementation]
  MemoryRepo --> SQLite
```

The graph is conceptual; source-level imports are the authority. `backend/src/app/compose.ts` is the current application composition root and wires the database, services, registries, orchestration, tools, workflows, voice, and observation; `BackendApplication` owns the HTTP/WebSocket lifecycle.

## Identity, model, and provider boundaries

Persona configuration is independent of models and providers. Model definitions use a Kara-global ID plus `providerId` and `providerModelId`; provider catalogs are not the Kara model registry. Routing can use only the capability metadata available to it and requires verified capability support for hard constraints.

## Plugin boundary

Manifest discovery reads and validates metadata without importing JavaScript. The entry point is imported later as part of loading/initialization. Plugins currently share the backend process; permission policy checks declarations but does not create an OS sandbox. Plugins are not coupled to provider classes.

## Persistence boundary

`ConversationStore`, persona revision repository, memory repository/retriever, workflow/reminder stores, proposal store, and execution-step stores allow service code to operate through contracts. SQLite implementations are selected explicitly by composition helpers. `KaraDatabase` and `composeBackendServices` provide the application startup path, including environment-driven data paths and migration execution.

## Design constraints

- No Arcon-related cognitive, pattern-learning, or personality-development systems.
- No automatic capability inference from model names.
- No automatic conversion of all messages into memory.
- Tool execution, vision/screen-observation, push-to-talk voice, reminders, and bounded workflows are implemented; wake-word/always-listening and autonomous computer control are not.
- Active-model selection is a persisted routing preference, not a per-conversation model override or capability bypass.
- Workflow/reminder requests from conversation text create proposals that require explicit confirmation; model output is never executed directly.
- The optional Kokoro sidecar is a separate localhost CPU process; browser synthesis remains the fallback when it is unavailable.
- No claims of local encryption, process isolation, or complete offline operation.

See [limitations](../reference/limitations.md) for the current product boundary.
