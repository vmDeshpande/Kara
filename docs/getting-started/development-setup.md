# Development setup

Kara uses npm workspaces for `backend` and `apps/desktop`. The root scripts delegate type checking, tests, and builds to both workspaces.

## Start workspaces

```bash
npm run dev:desktop
npm run dev:backend
```

The desktop command starts the React application in Vite. `npm run dev:backend` starts the loopback REST/WebSocket server using validated environment configuration. Run them in separate terminals. The desktop connects to `http://127.0.0.1:4318` by default; set `VITE_KARA_API_URL` before starting Vite to use another backend URL. Add the desktop origin to backend `KARA_CORS_ORIGINS` if it differs from the defaults.

For example, in PowerShell:

```powershell
$env:VITE_KARA_API_URL = "http://127.0.0.1:4318"
npm run dev:desktop
```

The conversation view uses REST for persisted history and WebSocket protocol v1 for streaming. A disconnected response is not automatically retried or resumed. See the [desktop architecture](../architecture/desktop.md) and [streaming protocol](../architecture/streaming-protocol.md).

## Useful checks

```bash
npm run typecheck
npm test
npm run build
```

The backend test command uses Node's built-in test runner through `tsx`. Tests mock providers and use temporary or in-memory database instances. See [testing](../development/testing.md).

## Configuration files

- Root TypeScript settings are in `tsconfig.json`; workspace overrides are in `backend/tsconfig.json` and `apps/desktop/tsconfig.json`.
- The root `.env.example` documents intended application settings. There is not yet an environment loader or process composition that consumes all values.
- Provider, conversation, persona, model, memory, plugin, and database schemas are Zod schemas under `backend/src/config/schemas`.

See [configuration](configuration.md) and the [configuration reference](../development/configuration-reference.md).
