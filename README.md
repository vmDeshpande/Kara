# Kara

**A local-first, model-independent foundation for a modular personal AI assistant.**

Kara keeps persona, conversations, memory, model management, providers, tools, workflows, and plugins behind separate backend boundaries. Local and configurable remote inference can use the same provider contract. User data can be stored in a local SQLite database. An optional local Kokoro-82M sidecar adds female English text-to-speech, with browser SpeechSynthesis as a fallback.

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

Kara is an independent TypeScript monorepo for building a personal assistant whose identity does not depend on a particular model. The backend contains plugin lifecycle infrastructure, Ollama and OpenAI-compatible HTTP adapters, model registration and scheduling, capability-based orchestration, a bounded tool/approval runtime, fixed persona revisions, conversation and turn lifecycle, SQLite persistence, explicit memory, reminders, scheduled workflows, conversational workflow proposals, and screen observation. The React desktop provides the corresponding UI, including push-to-talk voice and optional Kokoro text-to-speech.

The architecture supports local inference through Ollama and configurable compatible endpoints. A remote provider may still require network access, so Kara does not claim complete offline operation. The backend exposes loopback-first REST and WebSocket APIs, and the React desktop is a development web app rather than a packaged desktop runtime.

## Implemented capabilities

| Area | In this repository |
|---|---|
| Plugin infrastructure | Manifest discovery and validation, dependency resolution, registration, lifecycle events, capability tracking, and permission declarations. Plugins run in-process; declarations are not sandboxing. |
| Inference providers | Provider-neutral contract, HTTP Ollama adapter, and configurable OpenAI-compatible adapter with incremental streaming and cancellation. |
| Models | Provider-associated model definitions with distinct Kara and provider IDs; catalog discovery; configured resource admission, leases, LRU eviction; persisted active-model selection with availability/provider/resource validation. |
| Orchestration | Capability-aware routing, one-shot specialist delegation, configured retry/fallback, streaming, cancellation, and model lease cleanup. The configured active model is used as a preference and never overrides required capabilities. |
| Tools and approvals | Bounded in-process registry, Zod input validation, application permission checks, one-shot input-digest-bound approvals, execution limits, calculator/date-time built-ins, and ordered tool-result persistence. Tool execution is not an OS sandbox. |
| Persona and conversations | Validated fixed persona revisions, conversation and turn lifecycle, context building, incremental conversation responses, request-scoped vision attachments, and tool-call continuations. |
| Persistence, memory, workflows, and reminders | SQLite via Drizzle with versioned migrations; explicit memory CRUD and desktop management; paged SQLite FTS5 keyword search; optional bounded conversation context; persisted reminders; bounded scheduled workflows with execution history, approvals, notifications, interrupted-workflow review, and safe rerun. |
| Backend API | Validated `/api/v1` REST endpoints, WebSocket streaming, approval operations, workflow authoring/proposal endpoints, active-model selection, environment validation, request limits, redacted request logging, and graceful shutdown. |
| Desktop | React 19 and Vite interface for persisted conversations, WebSocket responses, one-shot tool approvals, explicit memory management, workflows and reminders, natural-language proposal previews, screen observation, push-to-talk voice, persistent model selection, and status/persona views. |
| Voice and TTS | Browser MediaRecorder/SpeechRecognition/SpeechSynthesis fallbacks, an optional OpenAI-compatible STT/TTS adapter, and a localhost-only Kokoro-82M sidecar with five female English voices. The desktop prefers Kokoro when ready and falls back to browser synthesis, with explicit browser selection, previews, cancellation, and auto-speak for completed responses. |

Model capabilities are never inferred from model names. Declared and verified capabilities are distinct. Discovery does not load models or claim unverified context, resource, or capability information. Memory creation is explicit; messages are not automatically promoted into memory. Natural-language workflow/reminder requests create pending proposals that require explicit confirmation; model output is never executed directly.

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
  Conversation --> Tools[Tool runtime and approvals]
  Tools --> SQLite[(SQLite / Drizzle)]
  Persona --> SQLite
  Memory --> SQLite
  Workflows[Workflow engine and authoring] --> SQLite
  Reminders[Reminder scheduler] --> SQLite
  Capture[Screen observation] --> Conversation
  Kokoro[Kokoro sidecar :8765] --> Desktop
  Plugins[Plugin manager] -. lifecycle and capabilities .-> Backend
```

See the [architecture overview](docs/architecture/overview.md) and the [data-flow diagrams](docs/architecture/data-flow.md) for subsystem boundaries and request lifecycles.

## Technology

| Layer | Technology |
|---|---|
| Language and runtime | TypeScript strict mode, Node.js 20+ (verified with Node 22.23.0) |
| Workspace | npm workspaces |
| Backend libraries | Express.js dependency, Zod, Drizzle ORM, `better-sqlite3`, `ws` |
| Desktop | React 19, Vite 6, Tailwind CSS 3 |
| Inference | Fetch-based Ollama and OpenAI-compatible HTTP adapters |
| Voice/TTS | Browser Web Speech APIs; optional Python FastAPI/uvicorn Kokoro-82M sidecar with CPU PyTorch |
| Tests | Node test runner via `tsx --test` |

The backend uses Express and `ws` for its local HTTP and WebSocket transports. The Kokoro sidecar is a separate Python process and is not bundled into the Node backend.

## Project structure

```text
apps/desktop/          React + Vite desktop UI, voice/vision clients, and desktop tests
backend/src/           Plugin, provider, model, orchestration, tool, workflow, voice, observation, conversation, database, and memory modules
backend/tests/         Backend unit, integration, and architecture-contract tests
kokoro_tts/            Isolated FastAPI Kokoro sidecar, Python requirements, and sidecar docs
scripts/               Kokoro install/run/sample/benchmark scripts
config/                Reserved configuration directories
data/                  Local runtime data directories (database contents ignored)
docs/                  Architecture, setup, operations, and reference documentation
plugins/               Reserved bundled plugin category directories
samples/kokoro/        Regenerable sample WAVs and benchmark JSON (not committed)
tests/                 Reserved top-level test directories
```

Root `package.json` declares the `apps/desktop` and `backend` npm workspaces and the unified `dev`, `dev:backend`, `dev:desktop`, `dev:kokoro`, `install:kokoro`, `test:kokoro-samples`, and `bench:kokoro` scripts. `package-lock.json` is the lockfile of record.

## Getting started

### Prerequisites

- Node.js 20 or newer and npm. The project was verified with Node.js 22.23.0 and npm 10.
- Git for cloning a repository.
- Python 3.11+ for the optional Kokoro sidecar, which `npm run dev` starts. Backend/desktop-only runs do not need Python for Kokoro.
- A supported native build toolchain if `better-sqlite3` cannot download a matching prebuilt binary. The package contains a native Node addon.
- Ollama only if you want to manually exercise that provider against a local service. Tests use mocks and do not require Ollama or remote credentials.

### Install and verify

```bash
git clone https://github.com/vmDeshpande/Kara
cd Kara
npm ci
npm run install:kokoro   # one-time; creates kokoro_tts/.venv and installs Python deps
npm run typecheck
npm test
npm run build
```

If `package-lock.json` is unavailable, use `npm install` instead of `npm ci`. `npm run install:kokoro` is idempotent and can be rerun after dependency changes. The Kokoro install requires Python 3.11+; on Windows the installer tries `py -3.11` first.

### Development commands

```bash
npm run dev            # Backend, desktop, and Kokoro sidecar
npm run dev:backend    # Backend API with the TypeScript watcher
npm run dev:desktop    # Vite desktop dev server
npm run dev:kokoro     # Kokoro TTS sidecar only
npm run start:backend  # Build and start the compiled backend API
npm run install:kokoro # One-time Kokoro virtualenv/dependencies
npm run test:kokoro-samples
npm run bench:kokoro
npm run typecheck
npm test
npm run build
```

`npm run dev` starts the backend on `127.0.0.1:4318`, the desktop on `http://localhost:5173`, and the Kokoro sidecar on `127.0.0.1:8765` together through `concurrently`. It requires a root `.env` and the one-time Kokoro install because the sidecar loads a local model. If the Kokoro venv is missing, the sidecar exits and the process manager stops the other services. For separate terminals, run `npm run dev:backend`, `npm run dev:desktop`, and `npm run dev:kokoro`; `npm run dev:all` is equivalent to `npm run dev`. Press `Ctrl+C` to stop the group. The desktop polls the sidecar on the Voice section and switches back to Kokoro when it becomes healthy; if Kokoro is unavailable, browser SpeechSynthesis is used. `npm run start:backend` builds and runs only the backend.

The backend loads the root `.env` automatically in development through Node's `--env-file`; production startup does not depend on `.env`. Copy `.env.example` to `.env` and adjust at least `KARA_DATABASE_PATH` / `KARA_PORT` if needed. Add `KARA_PROVIDERS_JSON` and `KARA_MODELS_JSON` for Ollama or another provider. The desktop connects to `http://127.0.0.1:4318` by default and uses `VITE_KARA_API_URL` if the backend URL differs.

The desktop's Visual observation section captures one screen frame after an explicit click. Native Windows capture can enumerate displays and capture a selected/primary display when `KARA_SCREEN_CAPTURE_ENABLED=true`; it falls back to the browser/OS picker when native capture is disabled. It submits the compressed screenshot only with a message and does not persist image bytes. Configure models with verified vision capability and supported image formats to use this feature. Actual Windows 11 hardware capture is not claimed until tested on the target machine. See [vision architecture](docs/architecture/vision.md) and [vision security](docs/reference/vision-security.md).

The desktop also provides a push-to-talk Voice section. It enumerates microphones, records only after explicit action, sends recognized text through the existing conversation pipeline, and speaks completed responses using Kokoro when available or browser SpeechSynthesis otherwise. Voice settings are persisted in the desktop, including engine, voice, language, rate, pitch, volume, and auto-speak. Browser recognition/synthesis behavior and remote processing are described in [voice architecture](docs/architecture/voice.md) and [voice security](docs/reference/voice-security.md).

The desktop includes Workflows and Reminders views. Workflows execute bounded tool steps through the existing permission and approval runtime, while reminders use persisted timezone-aware schedules and in-app notifications. Natural reminder/workflow requests are interpreted into structured proposals; the desktop requires explicit confirmation before persistence, and model output is never directly executed. Interrupted workflows require review and explicit acknowledgment or safe rerun.

The desktop Settings view can persistently select an available configured model. Selection is validated for provider, availability, and resource admission and is used as a routing preference; vision and text routing still enforce required capabilities. Persona display remains read-only in the desktop.

## Configuration

The centralized environment loader validates host, port, database, request limits, WebSocket settings, CORS, providers, models, persona, workflow limits, voice limits, memory-context settings, tool limits, and tool permission allowlists at startup. Provider API keys are read from configured environment variables and are not part of API responses or logs. See the [configuration reference](docs/development/configuration-reference.md) and the [configuration guide](docs/getting-started/configuration.md).

SQLite files are not encrypted automatically. Treat local database paths and provider endpoints as trusted configuration, and review [the security policy](SECURITY.md) before running third-party plugins. `.env` is local and ignored by Git; `.env.example` is the tracked template.

## Documentation

- [Documentation index](docs/README.md)
- [Installation and development setup](docs/getting-started/installation.md)
- [System architecture](docs/architecture/overview.md)
- [Voice and Kokoro TTS](docs/architecture/voice.md)
- [Workflows and reminders](docs/architecture/workflows.md)
- [Integration and reliability](docs/architecture/integration.md)
- [Plugin system](docs/architecture/plugin-system.md)
- [Inference providers](docs/architecture/inference-providers.md)
- [Model registry and scheduler](docs/architecture/model-registry-scheduler.md)
- [Orchestration and routing](docs/architecture/orchestration.md)
- [Persona and conversations](docs/architecture/persona-conversations.md)
- [Persistent storage and memory](docs/architecture/persistent-storage-memory.md)
- [Kokoro benchmarks and verification](docs/development/kokoro-benchmarks.md)
- [Windows manual hardware verification](docs/operations/windows-manual-verification.md)
- [Limitations](docs/reference/limitations.md)
- [Roadmap](docs/reference/roadmap.md)

## Status

Milestones 1–18 describe the implemented backend foundation, API, desktop workflow, explicit memory management, vision/screen-observation contracts, voice interface, workflow authoring, system integration, active-model selection, and the local Kokoro voice sidecar. They do not mean the product is production-ready or that every planned integration is complete. There is no authentication or multi-user authorization, no packaged desktop runtime, no automatic memory extraction, no per-conversation model selection, no first-audio Kokoro streaming, and no built-in backup/restore workflow. Authenticated remote access, native hardware verification, and operational hardening remain future work. The [roadmap](docs/reference/roadmap.md) tracks the current boundaries.

## License

Kara is released under the [MIT License](LICENSE). Contributions are submitted under the same MIT licensing terms; no separate contributor agreement is required.

---

Kara is an independent project. Its architecture does not include Arcon cognitive architecture, self-learning, pattern recognition, or personality development systems.