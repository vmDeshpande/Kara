# Deployment and composition status

Milestone 10 provides a runnable local backend API. Build with `npm run build --workspace @kara/backend`, then run `npm run start --workspace @kara/backend`; during development use `npm run dev:backend`. The API defaults to loopback at `127.0.0.1:4318`, uses `data/kara.sqlite`, and exposes REST plus WebSocket streaming. It is not an authenticated hosted deployment, and the desktop remains a React shell.

For a local run:

1. Configure `KARA_PROVIDERS_JSON` and `KARA_MODELS_JSON` if inference is needed.
2. Inject provider keys through provider-specific environment variables.
3. Review CORS and keep the default loopback binding unless a separate authenticated boundary exists.
4. Preserve and back up the SQLite file before application upgrades.
5. Treat plugins and tools as trusted in-process code; the application does not sandbox them.

The GitHub workflow checks source on Ubuntu with Node 20. It is CI, not a deployment workflow. No public deployment target or domain is configured.
