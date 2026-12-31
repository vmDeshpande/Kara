# Project structure

```text
apps/desktop/                 React/Vite workspace; current shell only
backend/src/core/             Shared model, plugin, provider, tool types and errors
backend/src/config/schemas/   Zod validation contracts
backend/src/plugins/          Plugin discovery, validation, resolution, lifecycle
backend/src/providers/        InferenceProvider and HTTP adapters
backend/src/models/           Registry, discovery, scheduler, routing, orchestration
backend/src/persona/          Fixed persona configuration and revisions
backend/src/conversations/    Conversation manager, context builder, engine, store contract
backend/src/database/         SQLite schema, migrations, connection, repositories
backend/src/memory/           Explicit memory operations and optional context provider
backend/tests/                Backend test files
config/                       Reserved user configuration directories
plugins/                      Reserved bundled plugin category directories
data/                         Runtime data directories; contents are ignored
docs/                         Project documentation
```

Root `package.json` declares `apps/desktop` and `backend` workspaces. `tests/unit`, `tests/integration`, `tests/fixtures`, and `scripts` exist as reserved top-level directories; the current actual test files are in `backend/tests`, and no root maintenance scripts are present.

Generated artifacts (`dist`, build folders, TypeScript build info, local SQLite files, logs, and environment files) should not be committed. A small set of generated desktop source/config artifacts exists in the workspace and is explicitly ignored; it was left in place.
