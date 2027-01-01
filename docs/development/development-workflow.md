# Development workflow

1. Read the owning subsystem documentation and inspect nearby interfaces/tests before changing a contract.
2. Keep one change focused; preserve existing workspace boundaries and configuration.
3. Validate untrusted inputs with existing Zod schemas or a carefully scoped schema update.
4. Add deterministic tests for expected behavior and failure/cancellation paths.
5. Update architecture diagrams, configuration docs, and limitations when the implementation changes.
6. Run the repository checks:

   ```bash
   npm run typecheck
   npm test
   npm run build
   ```

7. Review `git diff` for generated artifacts, databases, secrets, and unrelated edits before opening a pull request.

## Unified development startup

### Prerequisites

- Node.js 20+ and npm 10+ (the project was verified with Node.js 22.23.0; the backend uses Node's native `--env-file` support).
- Run `npm install` once at the repository root so all workspace dependencies are installed.
- A root `.env` file copied from `.env.example` is required for `npm run dev` / `npm run dev:backend`.
- Python 3.11+ is required for the Kokoro sidecar, which `npm run dev` starts. Run `npm run install:kokoro` once to create `kokoro_tts/.venv` and install the pinned dependencies. Backend/desktop-only commands do not require Python.
- For the bundled example configuration, a local Ollama instance at `http://127.0.0.1:11434` with the models listed in `.env` is required. The backend still starts without Ollama; model discovery and chat then have no eligible models.

### Start all three services

```powershell
cd C:\Projects\Kara
npm run dev
```

This starts the backend, desktop frontend, and Kokoro sidecar concurrently:

- Backend: `http://127.0.0.1:4318` (HTTP REST and WebSocket at `/api/v1/stream`).
- Desktop: `http://localhost:5173` (Vite dev server with HMR).
- Kokoro: `http://127.0.0.1:8765` (localhost-only FastAPI TTS sidecar).
- Logs are prefixed `[backend]`, `[desktop]`, and `[kokoro]` so they stay distinguishable.
- `npm run dev` requires `npm run install:kokoro` first. If the Kokoro venv is missing, the sidecar exits and the process manager stops the other services.
- The processes do not wait for each other before serving. The desktop polls the sidecar health endpoint on the Voice section and switches from browser synthesis to Kokoro when it becomes ready; the first Kokoro synthesis may also include model warm-up. Backend startup and Ollama discovery are independent.
- Press `Ctrl+C` to stop all three services and their child processes. The process manager terminates siblings and forwards termination signals; do not leave orphaned Node, Python, or Uvicorn processes.

The backend loads the root `.env` automatically in development through `node --env-file=.env` before the backend configuration is initialized. Existing environment variables still take precedence over values in `.env`. Production startup (`npm run start:backend`) builds and runs the compiled server without a `.env` dependency; provide environment variables through the shell, systemd, container, or your production environment instead.

### Start one service

```powershell
npm run dev:backend
npm run dev:desktop
npm run dev:kokoro
```

- `dev:backend` loads the root `.env` and runs the existing backend development command (`tsx watch backend/src/server.ts`), preserving TypeScript watch/reload behavior.
- `dev:desktop` runs the existing Vite development command with HMR.
- `dev:kokoro` starts the localhost-only FastAPI Kokoro sidecar on `127.0.0.1:8765`; it requires `npm run install:kokoro` first.
- Neither individual script runs the others, and `npm run dev` is the only three-service process-manager wrapper. `npm run dev:all` is equivalent to `npm run dev`. Scripts do not call themselves recursively.
- If you start only the backend and desktop, Kokoro is unavailable; synthesis falls back to browser SpeechSynthesis and the Voice panel shows the sidecar status. Starting `dev:kokoro` later refreshes the preferred engine: if Kokoro was selected, it switches back within about five seconds on the Voice section; if browser synthesis was explicitly selected, it stays on browser until you change the engine.

### `.env` and secrets

`.env` is local and untracked (`.gitignore` includes `.env` and `.env.*`, with `.env.example` allowed). Copy it to create local configuration and never commit it. Provider API keys should be supplied through the environment variable named by a provider's `apiKeyEnv`, not through `KARA_PROVIDERS_JSON` or source control. Terminal logs do not print secrets; configuration errors are generic.

### Troubleshooting

- **`Environment file not found: .env`**: `dev:backend` and `npm run dev` exit immediately. Copy `.env.example` to `.env` and adjust at least `KARA_DATABASE_PATH` / `KARA_PORT` if you need different values. Add `KARA_PROVIDERS_JSON` and `KARA_MODELS_JSON` for Ollama.
- **Invalid JSON in `KARA_PROVIDERS_JSON` / `KARA_MODELS_JSON`**: backend startup fails with a generic configuration error before listening. Validate the JSON (arrays/objects, valid URLs, model IDs) and restart.
- **Backend not listening**: check the `[backend]` log for the listening line or a configuration/validation error. Confirm nothing else uses port 4318.
- **Frontend not on 5173**: if 5173 is busy, Vite may select the next free port. Use the printed URL and set `VITE_KARA_API_URL` / CORS origins if the backend is elsewhere, or stop the conflicting process.
- **`Kokoro runtime is not installed`**: `npm run dev` starts the sidecar and stops the other services when it exits. Run `npm run install:kokoro`, then `npm run dev`. Python 3.11+ must be available (the installer tries `py -3.11` first on Windows).
- **Kokoro exits with a Python/dependency error**: inspect the `[kokoro]` log and rerun `npm run install:kokoro`. The pinned `torch>=2.6,<2.7` avoids `torch.jit.script` and `CustomAlbert` failures. The first synthesis may download Kokoro weights into the Hugging Face cache.
- **Port 8765 is already in use**: another Kokoro sidecar is running. Check `Invoke-RestMethod http://127.0.0.1:8765/health`; stop the old process or use the existing instance. Do not start a second sidecar. If `npm run dev` is running, its sidecar owns port 8765.
- **Kokoro unavailable or browser fallback**: with the default Kokoro engine, the desktop polls `/health` and switches back when the sidecar is ready (up to about five seconds on the Voice section). If it stays on browser, confirm the sidecar is running and healthy, then select Kokoro again or wait for the next poll. Choosing browser explicitly keeps browser synthesis until changed.
- **First Kokoro synthesis is slow**: model warm-up plus CPU-only inference; steady-state RTF above 1.0 is expected. Send a short sample to warm up, then measure. See [Kokoro benchmarks](kokoro-benchmarks.md); this is not a startup failure.
- **One service missing after Ctrl+C**: verify all three ports/processes exited (4318, 5173, and 8765). If a child survived, stop it by PID. The process manager should clean up normal Ctrl+C termination.

### Repository checks

```powershell
npm run typecheck
npm test
npm run build
git diff --check
```

See [contributor guidance](../../CONTRIBUTING.md) for PR expectations. This workspace is initialized as a Git repository; use `git status`, `git diff`, and `git diff --check` before committing. Do not commit `.env`, local SQLite/WAL/SHM files, node_modules, virtual environments, build output, caches, generated Kokoro samples/benchmarks, runtime logs, or temporary scripts.

### Current subsystem and script map

- `backend/src/models/active-model-manager.ts` persists and validates the active model selection.
- `backend/src/workflows/` contains reminder/workflow schemas, the store, scheduler/execution engine, intent recognition, proposal authoring, and timezone/DST resolution.
- `backend/src/voice/` contains provider-neutral STT/TTS contracts, the provider registry, session manager, and OpenAI-compatible adapters.
- `backend/src/observation/` contains the Windows screen-capture provider and service.
- `apps/desktop/src/voice/` contains browser capture/recognition/synthesis, the Kokoro HTTP provider, the provider manager, persisted settings, speech normalization/chunking, and the settings panel.
- `apps/desktop/src/services/backend-initialization.ts` coordinates REST initialization and reconnection.
- `kokoro_tts/` contains the FastAPI sidecar and pinned Python requirements; `scripts/` contains install/run/sample/benchmark entry points.
- Root scripts: `dev`, `dev:all`, `dev:backend`, `dev:desktop`, `dev:kokoro`, `install:kokoro`, `test:kokoro-samples`, and `bench:kokoro`.

Backend tests live in `backend/tests`; desktop tests live in `apps/desktop/tests` and run with `tsx --test tests/*.test.tsx`. Kokoro samples and benchmarks are generated by the root scripts and are not committed.
