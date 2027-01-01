# Troubleshooting

## `better-sqlite3` install or load error

The package has a Node native addon. First ensure the Node.js version is supported, then rerun `npm ci`. If the package cannot find a prebuilt binary for the current runtime/platform, install a `node-gyp` toolchain (Python, make, and C++ compiler on Linux) and rebuild through npm. On Windows, use a supported Visual Studio C++ Build Tools installation. A native binary must match the current Node ABI and platform.

## `npm ci` reports lockfile mismatch

Use the repository lockfile and the npm version shipped with the supported Node setup. Do not edit lockfile state in CI or replace `npm ci` with an unreviewed install workaround. If dependencies intentionally change, update `package-lock.json` with npm and include it in the change.

## Desktop cannot connect to backend

Check the backend is running on the URL configured by `VITE_KARA_API_URL` (default `http://127.0.0.1:4318`) and that the Vite origin is included in `KARA_CORS_ORIGINS`. The desktop uses REST and WebSocket protocol v1; it does not automatically resend an interrupted response.

## Backend does not start

Run `npm run dev` for the local stack or `npm run dev:backend` for the backend alone. `npm run start:backend` builds and starts the compiled backend. The default listener is `127.0.0.1:4318`. `dev:backend` and `npm run dev` require a root `.env` because they use Node's `--env-file=.env`; copy `.env.example` to `.env` if it is missing. Configuration errors intentionally avoid echoing JSON values or secrets; inspect the variable names and schemas in `docs/development/configuration-reference.md`.

## Kokoro sidecar does not start or is unavailable

Run `npm run install:kokoro` once, then `npm run dev:kokoro`; `npm run dev` starts the sidecar along with the backend and desktop. The installer needs Python 3.11+ (it tries `py -3.11` on Windows) and creates `kokoro_tts/.venv`. Check readiness with `Invoke-RestMethod http://127.0.0.1:8765/health`; a healthy response has `ready: true` and the five female English voice IDs. If the port is already in use, stop the old sidecar or use the existing instance; do not start two. If `npm run dev` is used, it starts the sidecar and stops the other services when the sidecar exits. When the sidecar is unavailable, the desktop uses browser SpeechSynthesis and switches back to Kokoro within about five seconds on the Voice section once the sidecar is healthy, if the Kokoro engine is preferred. See `docs/development/kokoro-benchmarks.md` for CPU, cold-start, and dependency notes.

## Workflow proposal is missing, expired, or rejected

Natural reminder/workflow requests must contain an explicit mutation. The deterministic recognizer supports a limited set of phrasings and natural dates/times; unsupported requests return an informational result instead of a proposal. Proposals expire after 10 minutes and must be confirmed or rejected through the desktop or API. Confirmation revalidates tool names, Zod inputs, dependencies, permissions, schedules, step counts, and expiry. If a proposal was confirmed but the artifact already exists, use the workflow/reminder list or the interrupted/proposal views rather than resubmitting the same request. See [workflow architecture](../architecture/workflows.md) and [workflow security](../reference/workflow-security.md).

## Active model selection is rejected

The model must be registered, available, associated with a registered provider, and admissible under the configured resource budget. Use Settings to see available models and their availability; if no model is selectable, check `KARA_PROVIDERS_JSON`, `KARA_MODELS_JSON`, and scheduler resource settings. The active model is a routing preference and cannot bypass required capabilities or vision/image configuration. See [model registry and scheduler](../architecture/model-registry-scheduler.md) and [API reference](../architecture/api-reference.md).

## Desktop tests or Kokoro samples cannot run

The desktop test command is `npm test` in `apps/desktop` (or the root `npm test`), which runs `tsx --test tests/*.test.tsx`. Kokoro sample/benchmark commands require the sidecar and a healthy `kokoro_tts/.venv`: run `npm run install:kokoro`, then `npm run dev:kokoro` or `npm run dev`. `npm run test:kokoro-samples` and `npm run bench:kokoro` write regenerable files under `samples/kokoro/`; those outputs are ignored by Git. Automated tests do not use a physical microphone, browser voice, or Kokoro audio playback.

## Provider cannot list models

Check the configured base URL and endpoint compatibility. Some OpenAI-compatible endpoints do not expose model listing; this is reported as unsupported. Ollama discovery requires a reachable Ollama HTTP endpoint. Automated tests use mock responses.

## Database migration fails

Do not delete or replace the database as a troubleshooting shortcut. Preserve a copy, inspect the error and schema version, and verify the app version supports the database. Kara rejects schemas newer than its supported migration version; migrations are transactional. See [migrations](../operations/migrations.md).
