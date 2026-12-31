# Development setup

Kara uses npm workspaces for `backend` and `apps/desktop`. The root scripts delegate type checking, tests, and builds to both workspaces.

## Start workspaces

```bash
npm run dev:desktop
npm run dev:backend
```

The desktop command starts Vite and currently displays an empty React shell. The backend command watches `backend/src/index.ts`, which exports backend modules but does not start Express or expose REST/WebSocket endpoints. They can be run independently in separate terminals; there is currently no integrated application startup command.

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
