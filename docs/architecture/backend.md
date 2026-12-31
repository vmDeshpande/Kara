# Backend architecture

The backend is TypeScript in `backend/src`, compiled by `backend/tsconfig.json` with NodeNext module settings. `backend/src/index.ts` currently re-exports persona, conversation, database, and memory modules. It is not an Express app entry point even though Express is a dependency.

## Layers

- `core/types` and `core/errors` define shared contracts and diagnostic errors.
- `config/schemas` holds Zod schemas for untrusted or configurable inputs.
- `plugins` owns manifests, discovery, validation, dependency planning, lifecycle, events, and capability registration.
- `providers` implements the provider-neutral inference boundary and HTTP adapters.
- `models` owns provider-independent model definitions, discovery, scheduling, routing, and orchestration.
- `persona` and `conversations` own fixed identity and turn/history behavior.
- `database` implements SQLite-backed repositories and migration lifecycle.
- `memory` owns explicit long-term memory operations and optional context lookup.

## Composition today

Constructors accept collaborators so tests and callers can inject registries, providers, repositories, fetch functions, and clocks. Persistent helpers in `backend/src/database/persistent-components.ts` assemble the persistent persona/conversation path. The memory plugin can own its own database connection. There is no app-level composition root, config loader, API router, socket server, or process shutdown coordinator yet.

The desktop and backend are separate workspaces. Do not import backend modules directly into the browser bundle; future communication should cross a defined API boundary.

Related: [system design](system-design.md), [configuration reference](../development/configuration-reference.md), [deployment status](../operations/deployment.md).
