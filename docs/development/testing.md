# Testing

The root `npm test` delegates to workspace scripts. Backend tests use Node's built-in test runner through `tsx --test tests/*.test.ts`; current files are under `backend/tests`. The desktop workspace command is `node --test`, with no current desktop test files.

## Run checks

```bash
npm run typecheck
npm test
npm run build
```

Tests cover architecture contracts, conversations, persistence/memory, model registry/scheduler, orchestration, plugin management, and mocked providers. Provider tests inject mocked `fetch` responses; no Ollama server or API credentials are needed. SQLite tests use in-memory or temporary databases rather than the developer's `data` directory.

## Adding tests

- Test the public contract and failure behavior, not only private helper details.
- Use deterministic clocks, mocked dependencies, and temporary resource paths.
- For streams, verify incremental values, abort, incomplete protocol endings, and early iterator return/cleanup.
- For SQLite, close the database in cleanup even on assertion failure; cover transaction rollback and foreign key effects.
- Avoid snapshots containing secrets or private conversation content.
- Do not add tests that mutate a developer's persistent database or contact an external inference provider.

The GitHub Actions workflow runs type checking, tests, and production builds after `npm ci` on Ubuntu with Node 20 and native build prerequisites. It has not run until GitHub executes it on a pushed repository.
