# Project structure

```text
apps/desktop/
  src/
    api/                 Typed REST client and error handling
    websocket/           Version 1 stream client and event types
    voice/               Browser capture/recognition/synthesis, Kokoro provider, provider manager, settings, speech text/settings, UI panel
    vision/              Screen capture and screenshot processing
    services/            Backend REST initialization coordinator
    components/ layouts/ pages/ stores/ types/  Desktop UI modules
    App.tsx              App composition, streaming events, voice/vision/workflow actions
    styles.css           Responsive dark theme
  tests/                 desktop.test.tsx and voice.test.tsx
  vite.config.ts         Vite/dev/build configuration
backend/src/
  api/                   Express routes, WebSocket server, request/response helpers
  app/                   Configuration, service composition, application lifecycle
  config/schemas/        Zod schemas for providers, models, persona, conversations, memory, tools, workflows, voice, database
  conversations/         Manager, context builder, engine, stores, events, types
  core/                  Shared types, errors, model/provider/plugin/tool contracts
  database/              KaraDatabase, migrations, schema, SQLite repositories
  memory/                Memory engine, repository adapter, optional context provider
  models/                Registry, discovery, scheduler, router, orchestration, active-model manager
  observation/           Windows screen-capture provider and service
  persona/               Persona manager and default persona
  plugins/               Plugin loader, validator, registry, manager, permissions, events
  providers/             Provider registry, Ollama adapter, OpenAI-compatible adapter
  tools/                 Registry, catalog, runtime, approvals, built-in tools, types
  utils/                 Small shared helpers
  voice/                 Backend voice contracts, provider registry, session manager, OpenAI-compatible adapter
  workflows/             Schemas, types, store, engine, authoring, intent recognition, timezone scheduling
  server.ts              Runnable HTTP/WebSocket entry point
  index.ts               Public exports/factories
backend/tests/           Backend unit, integration, and architecture-contract tests
kokoro_tts/
  server.py              FastAPI /health, /voices, /tts, /tts/stream, /metrics
  requirements.txt       Pinned FastAPI/uvicorn/Kokoro/PyTorch/numpy/psutil dependencies
  README.md              Sidecar install/run/endpoints/notes
  .venv/                 Local virtualenv (ignored, not committed)
scripts/
  install-kokoro.mjs     Creates the Kokoro venv and installs requirements
  run-kokoro.mjs         Starts the sidecar on 127.0.0.1:8765
  generate-kokoro-samples.mjs
  benchmark-kokoro.mjs
config/                  Reserved configuration directories
data/                    Runtime data directories; SQLite/WAL/SHM and contents are ignored
docs/                    Architecture, setup, operations, plugin, and reference documentation
plugins/                 Reserved bundled plugin category directories
samples/kokoro/          Regenerable sample WAVs and benchmark JSON (ignored)
tests/                   Reserved top-level test directories (current tests live in backend/tests and apps/desktop/tests)
```

Root `package.json` declares the `apps/desktop` and `backend` npm workspaces and the unified `dev`, `dev:all`, `dev:backend`, `dev:desktop`, `dev:kokoro`, `install:kokoro`, `test:kokoro-samples`, and `bench:kokoro` scripts. `package-lock.json` is the lockfile of record. The backend uses NodeNext ESM with `.js` import suffixes; the desktop uses Vite/bundler resolution and React JSX.

Generated artifacts (`dist`, build folders, TypeScript build info, local SQLite files, logs, environment files, virtualenvs, caches, and generated Kokoro samples/benchmarks) should not be committed. A small set of generated desktop source/config artifacts exists in the workspace and is explicitly ignored; it was left in place.