# Kara

**A local-first, model-independent foundation for a modular personal AI assistant.**

Kara keeps persona, conversations, memory, model management, providers, and plugins behind separate backend boundaries. Local and configurable remote inference can use the same provider contract. User data can be stored in a local SQLite database.

[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![SQLite](https://img.shields.io/badge/SQLite-local_storage-003B57?logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle-ORM-C5F74F)](https://orm.drizzle.team/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

<p>
  <a href="docs/README.md">Documentation</a> ·
  <a href="docs/getting-started/installation.md">Getting started</a> ·
  <a href="docs/architecture/overview.md">Architecture</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

## What Kara is

Kara is an independent TypeScript monorepo for building a personal assistant whose identity does not depend on a particular model. The backend currently contains plugin lifecycle infrastructure, Ollama and OpenAI-compatible HTTP adapters, model registration and scheduling, capability-based orchestration, persona and conversation services, and SQLite-backed conversation/persona/memory components.

The architecture supports local inference through Ollama and configurable compatible endpoints. A remote provider may still require network access, so Kara does not claim complete offline operation. The repository is an implementation foundation: the desktop is a minimal React shell, and there is not yet an Express API/server composition or a finished user-facing chat flow.

## Implemented capabilities

| Area | In this repository |
|---|---|
| Plugin infrastructure | Manifest discovery and validation, dependency resolution, registration, lifecycle events, capability tracking, and permission declarations. Plugins run in-process; declarations are not sandboxing. |
| Inference providers | Provider-neutral contract, HTTP Ollama adapter, and configurable OpenAI-compatible adapter with incremental streaming and cancellation. |
| Models | Provider-associated model definitions with distinct Kara and provider IDs; catalog discovery; configured resource admission, leases, and LRU eviction. |
| Orchestration | Capability-aware routing, one-shot specialist delegation, configured retry/fallback, streaming, cancellation, and model lease cleanup. |
| Persona and conversations | Validated fixed persona revisions, conversation and turn lifecycle, context building, and incremental conversation responses. |
| Persistence and memory | Drizzle access over SQLite, versioned migrations, persistent conversations and persona revisions, explicit long-term memory CRUD, and SQLite FTS5 keyword search. |
| Desktop | React 19 and Vite application shell. A complete desktop interaction flow is not implemented. |

Model capabilities are never inferred from model names. Declared and verified capabilities are distinct. Discovery does not load models or claim unverified context, resource, or capability information. Memory creation is explicit; messages are not automatically promoted into memory.

## Architecture

```mermaid
flowchart LR
  Desktop[React desktop shell] -->|UI not yet wired to backend| Backend[Backend modules]
  Backend --> Conversation[Conversation engine]
  Conversation --> Persona[Persona manager]
  Conversation --> Context[Context builder]
  Context -. optional retrieval .-> Memory[Memory engine]
  Conversation --> Orchestration[Orchestration engine]
  Orchestration --> Router[Model router]
  Router --> Registry[Model registry]
  Orchestration --> Scheduler[Model scheduler and leases]
  Orchestration --> Providers[Provider registry]
  Providers --> Ollama[Ollama adapter]
  Providers --> Compatible[OpenAI-compatible adapter]
  Conversation --> SQLite[(SQLite / Drizzle)]
  Persona --> SQLite
  Memory --> SQLite
  Plugins[Plugin manager] -. lifecycle and capabilities .-> Backend
```

See the [architecture overview](docs/architecture/overview.md) and the [data-flow diagrams](docs/architecture/data-flow.md) for subsystem boundaries and request lifecycles.

## Technology

| Layer | Technology |
|---|---|
| Language and runtime | TypeScript strict mode, Node.js 20+ |
| Workspace | npm workspaces |
| Backend libraries | Express.js dependency, Zod, Drizzle ORM, `better-sqlite3` |
| Desktop | React 19, Vite 6, Tailwind CSS 3 |
| Inference | Fetch-based Ollama and OpenAI-compatible HTTP adapters |
| Tests | Node test runner via `tsx --test` |

Express is present as a dependency, but the current backend entry module does not create an HTTP server or REST/WebSocket routes.

## Project structure

```text
apps/desktop/       React + Vite shell
backend/src/        Plugin, provider, model, orchestration, conversation, database, and memory modules
backend/tests/      Backend unit and integration-style tests
config/             Reserved configuration directories
data/               Local runtime data directories (contents ignored)
docs/               Architecture, setup, operations, and contributor documentation
plugins/            Reserved bundled plugin category directories
```

## Getting started

### Prerequisites

- Node.js 20 or newer and npm.
- A supported native build toolchain if `better-sqlite3` cannot download a matching prebuilt binary. The package contains a native Node addon.
- Ollama only if you want to manually exercise that provider against a local service. Tests use mocks and do not require Ollama or remote credentials.

### Install and verify

```bash
git clone <repository-url>
cd Kara
npm ci
npm run typecheck
npm test
npm run build
```

`<repository-url>` is intentionally left to the owner; this workspace has no Git remote or initialized repository. For a checkout without a lockfile, use `npm install` instead of `npm ci`.

### Development commands

```bash
npm run dev           # Vite desktop shell
npm run dev:desktop   # Same desktop workspace command
npm run dev:backend   # Backend TypeScript watcher; currently exports modules, no HTTP server
npm run typecheck
npm test
npm run build
```

The desktop dev server currently shows an empty Kara shell. Backend services are composed directly by consumers/tests; there is no application server to start yet. See [development setup](docs/getting-started/development-setup.md) and [first run](docs/getting-started/first-run.md).

## Configuration

`.env.example` lists `NODE_ENV`, `BACKEND_PORT`, `OLLAMA_BASE_URL`, and `DATABASE_PATH` as intended environment settings. The current services accept validated configuration objects; there is no centralized environment loader wiring those variables into a running app. Provider API keys can be injected into the OpenAI-compatible adapter or read from a configured environment variable, and are not part of provider metadata. See the [configuration reference](docs/development/configuration-reference.md).

SQLite files are not encrypted automatically. Treat local database paths and provider endpoints as trusted configuration, and review [the security policy](SECURITY.md) before running third-party plugins.

## Documentation

- [Documentation index](docs/README.md)
- [Installation and development setup](docs/getting-started/installation.md)
- [System architecture](docs/architecture/overview.md)
- [Plugin system](docs/architecture/plugin-system.md)
- [Inference providers](docs/architecture/inference-providers.md)
- [Model registry and scheduler](docs/architecture/model-registry-scheduler.md)
- [Orchestration and routing](docs/architecture/orchestration.md)
- [Persona and conversations](docs/architecture/persona-conversations.md)
- [Persistent storage and memory](docs/architecture/persistent-storage-memory.md)
- [Limitations](docs/reference/limitations.md)
- [Roadmap](docs/reference/roadmap.md)

## Status

Milestones 1–8 describe the implemented foundation and backend services. They do not mean every planned product integration is complete. REST/WebSocket application routes, a usable desktop conversation experience, tools, vision/screen observation, and voice remain future work. The [roadmap](docs/reference/roadmap.md) tracks the current boundaries.

## License

Kara is released under the [MIT License](LICENSE). Contributions are submitted under the same MIT licensing terms; no separate contributor agreement is required.

---

Kara is an independent project. Its architecture does not include Arcon cognitive architecture, self-learning, pattern recognition, or personality development systems.
