# Backend architecture

The backend is TypeScript in `backend/src`, compiled by `backend/tsconfig.json` with NodeNext module settings. `backend/src/index.ts` exports backend modules and application factories. The runnable entry point is `backend/src/server.ts`; it loads validated environment configuration and starts the local HTTP/WebSocket application.

## Layers

- `core/types` and `core/errors` define shared contracts and diagnostic errors.
- `config/schemas` holds Zod schemas for untrusted or configurable inputs.
- `plugins` owns manifests, discovery, validation, dependency planning, lifecycle, events, and capability registration.
- `providers` implements the provider-neutral inference boundary and HTTP adapters.
- `models` owns provider-independent model definitions, discovery, scheduling, routing, orchestration, and persisted active-model selection.
- `persona` and `conversations` own fixed identity and turn/history behavior.
- `tools` owns the registry, catalog, execution runtime, approvals, and built-in tools.
- `workflows` owns reminder/workflow schemas, stores, scheduling/execution, intent recognition, proposal authoring, and timezone/DST resolution.
- `voice` defines provider-neutral STT/TTS contracts, the provider registry, session limits, cancellation, and the OpenAI-compatible adapter.
- `observation` owns the opt-in Windows screen-capture provider and bounded capture service.
- `database` implements SQLite-backed repositories and migration lifecycle, including workflow/reminder/proposal tables.
- `memory` owns explicit long-term memory operations and optional context lookup.

## Composition today

Constructors accept collaborators so tests and callers can inject registries, providers, repositories, fetch functions, and clocks. `backend/src/app/compose.ts` assembles persistent persona/conversation/memory services, the active-model manager, model/tool orchestration, workflow engine/authoring, voice registry/session, and screen-capture service; `BackendApplication` owns HTTP, WebSocket, and shutdown. Provider/model catalogs are environment configured and may be empty at startup. Active-model state is persisted in `application_settings`; workflow/reminder/proposal/execution/notification state is persisted in dedicated tables.

The desktop and backend are separate workspaces. The desktop consumes the versioned REST/WebSocket API and does not import backend modules into the browser bundle. Frontend details are in the [desktop architecture](desktop.md).

Related: [system design](system-design.md), [configuration reference](../development/configuration-reference.md), [deployment status](../operations/deployment.md).
