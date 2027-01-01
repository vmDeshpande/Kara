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

The architecture supports local inference through Ollama and configurable compatible endpoints. A remote provider may still require network access, so Kara does not claim complete offline operation. The backend exposes loopback-first REST and WebSocket APIs, and the React desktop now provides a functional conversation, streaming, approvals, and settings experience.

## Implemented capabilities

| Area | In this repository |
|---|---|
| Plugin infrastructure | Manifest discovery and validation, dependency resolution, registration, lifecycle events, capability tracking, and permission declarations. Plugins run in-process; declarations are not sandboxing. |
| Inference providers | Provider-neutral contract, HTTP Ollama adapter, and configurable OpenAI-compatible adapter with incremental streaming and cancellation. |
| Models | Provider-associated model definitions with distinct Kara and provider IDs; catalog discovery; configured resource admission, leases, and LRU eviction. |
| Orchestration | Capability-aware routing, one-shot specialist delegation, configured retry/fallback, streaming, cancellation, and model lease cleanup. |
| Persona and conversations | Validated fixed persona revisions, conversation and turn lifecycle, context building, and incremental conversation responses. |
| Persistence and memory | Drizzle access over SQLite, versioned migrations, explicit memory CRUD and desktop management, paged SQLite FTS5 keyword search, and optional bounded conversation context. |
| Backend API | Validated `/api/v1` REST endpoints, WebSocket streaming, approval operations, environment validation, request limits, and graceful shutdown. |
| Desktop | React 19 and Vite interface for persisted conversations, WebSocket responses, one-shot tool approvals, explicit memory management, and read-only model/persona/status settings. |

Model capabilities are never inferred from model names. Declared and verified capabilities are distinct. Discovery does not load models or claim unverified context, resource, or capability information. Memory creation is explicit; messages are not automatically promoted into memory.

## Architecture

```mermaid
flowchart LR
  Desktop[React desktop app] -->|REST and WebSocket v1| Backend[Backend API]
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

The backend uses Express and `ws` for its local HTTP and WebSocket transports.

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
git clone https://github.com/vmDeshpande/Kara
cd Kara
npm ci
npm run typecheck
npm test
npm run build
```

### Development commands

```bash
npm run dev           # Vite desktop application
npm run dev:desktop   # Same desktop workspace command
npm run dev:backend   # Start the backend API with the TypeScript watcher
npm run start:backend # Build and start the backend API
npm run typecheck
npm test
npm run build
```

Run `npm run dev:backend` and `npm run dev:desktop` in separate terminals. The backend listens on `127.0.0.1:4318` by default; the desktop connects there unless `VITE_KARA_API_URL` is set. See [desktop architecture](docs/architecture/desktop.md), [backend API docs](docs/architecture/backend-api.md), [configuration](docs/development/configuration-reference.md), and [first run](docs/getting-started/first-run.md).

The desktop's Visual observation section captures one screen frame after an explicit click. Native Windows capture can enumerate displays and capture a selected/primary display when `KARA_SCREEN_CAPTURE_ENABLED=true`; it falls back to the browser/OS picker when native capture is disabled. It submits the compressed screenshot only with a message and does not persist image bytes. Configure models with verified vision capability and supported image formats to use this feature. Actual Windows 11 hardware capture is not claimed until tested on the target machine. See [vision architecture](docs/architecture/vision.md) and [vision security](docs/reference/vision-security.md).
The desktop also provides a push-to-talk Voice section. It enumerates microphones, records only after explicit action, sends recognized text through the existing conversation pipeline, and speaks completed responses using browser synthesis or a configured compatible provider. Browser recognition/synthesis behavior and remote processing are described in [voice architecture](docs/architecture/voice.md) and [voice security](docs/reference/voice-security.md).
The desktop now also includes Workflows and Reminders views. Workflows execute bounded tool steps through the existing permission and approval runtime, while reminders use persisted timezone-aware schedules and in-app notifications.

## Configuration

The centralized environment loader validates host, port, database, request limits, WebSocket settings, CORS, providers, models, persona, tool limits, and tool permission allowlists at startup. Provider API keys are read from configured environment variables and are not part of API responses or logs. See the [configuration reference](docs/development/configuration-reference.md).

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

Milestones 1–13 describe the implemented backend foundation, API, desktop workflow, explicit memory management, and vision/screen-observation contracts. They do not mean the product is production-ready or that every planned integration is complete. Authenticated remote access and native hardware hardening remain future work. The [roadmap](docs/reference/roadmap.md) tracks the current boundaries.

## License

Kara is released under the [MIT License](LICENSE). Contributions are submitted under the same MIT licensing terms; no separate contributor agreement is required.

---

Kara is an independent project. Its architecture does not include Arcon cognitive architecture, self-learning, pattern recognition, or personality development systems.
# Tool execution

Kara includes a bounded in-process tool runtime with a registry, Zod input validation, application permission checks, optional injectable approvals, execution limits, and calculator/date-time built-ins. Tool execution is not an OS sandbox. See [tool execution architecture](docs/architecture/tool-execution.md) and [tool security](docs/reference/tool-security.md).
