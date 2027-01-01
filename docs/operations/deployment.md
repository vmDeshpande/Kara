# Deployment and composition status

Milestone 18 provides a runnable local backend API and desktop app with an optional Kokoro-82M sidecar. Build with `npm run build --workspace @kara/backend`, then run `npm run start --workspace @kara/backend`; during development use `npm run dev:backend` or the unified `npm run dev` after one-time `npm run install:kokoro`. The API defaults to loopback at `127.0.0.1:4318`, uses `data/kara.sqlite`, and exposes REST plus WebSocket streaming. The desktop runs on Vite (default `http://localhost:5173`) and the Kokoro sidecar on `127.0.0.1:8765`. The project does not include an Electron/Tauri wrapper, installer, or hosted runtime.

For a local run:

1. Configure `KARA_PROVIDERS_JSON` and `KARA_MODELS_JSON` if inference is needed.
2. Inject provider keys through provider-specific environment variables.
3. Start `npm run install:kokoro` once if you want the Kokoro voice engine, then start the backend, desktop, and sidecar with `npm run dev` or independently.
4. Review CORS and keep the default loopback binding unless a separate authenticated boundary exists.
5. Preserve and back up the SQLite file before application upgrades.
6. Treat plugins and tools as trusted in-process code; the application does not sandbox them.

The unified `npm run dev` starts the backend, desktop, and Kokoro sidecar together through `concurrently`; `npm run dev:all` is equivalent. Independent commands are `npm run dev:backend`, `npm run dev:desktop`, and `npm run dev:kokoro`. The desktop polls the sidecar and falls back to browser SpeechSynthesis when Kokoro is unavailable; active-model selection, workflows, reminders, vision, and voice settings are available through the local desktop/API. `npm run start:backend` builds and starts only the backend.

The GitHub workflow checks source on Ubuntu with Node 20. It is CI, not a deployment workflow. It does not start the Kokoro sidecar or verify physical hardware. No public deployment target or domain is configured.
