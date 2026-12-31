# Troubleshooting

## `better-sqlite3` install or load error

The package has a Node native addon. First ensure the Node.js version is supported, then rerun `npm ci`. If the package cannot find a prebuilt binary for the current runtime/platform, install a `node-gyp` toolchain (Python, make, and C++ compiler on Linux) and rebuild through npm. On Windows, use a supported Visual Studio C++ Build Tools installation. A native binary must match the current Node ABI and platform.

## `npm ci` reports lockfile mismatch

Use the repository lockfile and the npm version shipped with the supported Node setup. Do not edit lockfile state in CI or replace `npm ci` with an unreviewed install workaround. If dependencies intentionally change, update `package-lock.json` with npm and include it in the change.

## Desktop starts but has no chat UI

That is the current implementation: `apps/desktop/src/main.tsx` renders an empty shell. REST/WebSocket integration and user-facing conversation flows remain planned.

## Backend dev command exits or shows no server

`backend/src/index.ts` exports modules only. `npm run dev:backend` is a watcher, not a listening server. There is no `BACKEND_PORT` consumer yet.

## Provider cannot list models

Check the configured base URL and endpoint compatibility. Some OpenAI-compatible endpoints do not expose model listing; this is reported as unsupported. Ollama discovery requires a reachable Ollama HTTP endpoint. Automated tests use mock responses.

## Database migration fails

Do not delete or replace the database as a troubleshooting shortcut. Preserve a copy, inspect the error and schema version, and verify the app version supports the database. Kara rejects schemas newer than its supported migration version; migrations are transactional. See [migrations](../operations/migrations.md).
