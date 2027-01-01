# Development setup

Kara uses npm workspaces for `backend` and `apps/desktop`. The root scripts delegate type checking, tests, and builds to both workspaces and optionally start the Kokoro sidecar.

## One-time setup

From the repository root:

```powershell
cd C:\Projects\Kara
npm ci
Copy-Item .env.example .env
npm run install:kokoro
```

Use `npm install` instead of `npm ci` when `package-lock.json` is unavailable. `npm run install:kokoro` creates `kokoro_tts/.venv` and installs the pinned Python dependencies; it is idempotent. The root `.env` is required for the convenience `npm run dev` / `npm run dev:backend` commands because the backend is started with Node's `--env-file=.env`. Copy and adjust it if you need a different database path or port.

## Start all three services

```powershell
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
- `npm run dev:all` is equivalent to `npm run dev`.

If you start only `dev:backend` and `dev:desktop`, or stop the sidecar in a separately managed setup, Kokoro is unavailable. The desktop uses browser SpeechSynthesis and switches back to Kokoro within about five seconds on the Voice section once the sidecar becomes healthy and Kokoro is preferred. Explicitly choosing browser synthesis keeps the browser engine.

## Start one service

```powershell
npm run dev:backend
npm run dev:desktop
npm run dev:kokoro
```

- `dev:backend` loads the root `.env` and runs the backend development command (`tsx watch backend/src/server.ts`), preserving TypeScript watch/reload behavior.
- `dev:desktop` runs the Vite development command with HMR.
- `dev:kokoro` starts the localhost-only FastAPI Kokoro sidecar on `127.0.0.1:8765`; it requires `npm run install:kokoro` first.
- Neither individual script runs the others, and `npm run dev` is the only three-service process-manager wrapper. Scripts do not call themselves recursively.
- `npm run start:backend` builds and starts only the compiled backend; it does not start the desktop or Kokoro.

To build the workspaces without starting them:

```powershell
npm run build
```

The backend build emits `backend/dist`; the desktop build emits `apps/desktop/dist`. Both are ignored by Git.

## Desktop connection and features

The desktop connects to `http://127.0.0.1:4318` by default; set `VITE_KARA_API_URL` before starting Vite to use another backend URL. Add the desktop origin to backend `KARA_CORS_ORIGINS` if it differs from the defaults.

For example, in PowerShell:

```powershell
$env:VITE_KARA_API_URL = "http://127.0.0.1:4318"
npm run dev:desktop
```

The conversation view uses REST for persisted history and WebSocket protocol v1 for streaming. The Voice view provides push-to-talk capture, microphone selection, transcription preview, Kokoro/browser engine selection, voice previews, stop-speaking, and auto-speak for completed responses. The Observe screen view captures one frame after an explicit action. The Workflows and Reminders views create, run, cancel, complete, and review persisted items; natural-language requests produce proposals that require explicit confirmation. Settings shows available models, the persisted active model, persona, tools, and backend health.

A disconnected response is not automatically retried or resumed. If the stream disconnects, the desktop reports that the active response cannot be resumed and reloads persisted history.

## Useful checks

```powershell
npm run typecheck
npm test
npm run build
git diff --check
```

The backend test command uses Node's built-in test runner through `tsx --test tests/*.test.ts`; the desktop test command is `tsx --test tests/*.test.tsx`. Tests mock providers and use temporary or in-memory database instances. See [testing](../development/testing.md).

## Configuration files

- Root TypeScript settings are in `tsconfig.json`; workspace overrides are in `backend/tsconfig.json` and `apps/desktop/tsconfig.json`.
- The root `.env.example` documents intended application settings. The backend is the main process that reads the root `.env` in development through `node --env-file=.env`; the Kokoro sidecar and Vite do not automatically load it. Production startup reads the process environment instead.
- Provider, conversation, persona, model, memory, plugin, database, workflow, and voice schemas are Zod schemas under `backend/src/config/schemas`.
- Desktop voice settings are stored under the `kara.voice.settings.v1` localStorage key (with a legacy `kara.voice.settings` key) and are not sent to the backend.

See [configuration](configuration.md) and the [configuration reference](../development/configuration-reference.md).