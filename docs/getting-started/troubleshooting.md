# Troubleshooting

## `better-sqlite3` install or load error

The package has a Node native addon. First ensure the Node.js version is supported, then rerun `npm ci`. If the package cannot find a prebuilt binary for the current runtime/platform, install a `node-gyp` toolchain (Python, make, and C++ compiler on Linux) and rebuild through npm. On Windows, use a supported Visual Studio C++ Build Tools installation. A native binary must match the current Node ABI and platform.

## `npm ci` reports lockfile mismatch

Use the repository lockfile and the npm version shipped with the supported Node setup. Do not edit lockfile state in CI or replace `npm ci` with an unreviewed install workaround. If dependencies intentionally change, update `package-lock.json` with npm and include it in the change.

## Desktop cannot connect to backend

Check the backend is running on the URL configured by `VITE_KARA_API_URL` (default `http://127.0.0.1:4318`) and that the Vite origin is included in `KARA_CORS_ORIGINS`. The desktop uses REST and WebSocket protocol v1; it does not automatically resend an interrupted response.

## Backend does not start

Run `npm run dev:backend` for the local server or `npm run start:backend` to build and start it. The default listener is `127.0.0.1:4318`. Configuration errors intentionally avoid echoing JSON values or secrets; inspect the variable names and schemas in `docs/development/configuration-reference.md`.

## Provider cannot list models

Check the configured base URL and endpoint compatibility. Some OpenAI-compatible endpoints do not expose model listing; this is reported as unsupported. Ollama discovery requires a reachable Ollama HTTP endpoint. Automated tests use mock responses.

## Database migration fails

Do not delete or replace the database as a troubleshooting shortcut. Preserve a copy, inspect the error and schema version, and verify the app version supports the database. Kara rejects schemas newer than its supported migration version; migrations are transactional. See [migrations](../operations/migrations.md).
