# Contributing to Kara

Thank you for considering a contribution. Kara is a local-first, modular assistant foundation. Contributions should preserve provider independence, keep user data local by default, and avoid implementing behavior beyond the scope of an agreed milestone.

## Prerequisites and setup

- Node.js 20 or newer and npm.
- Git for working from a clone.
- A native build toolchain if npm cannot obtain a compatible `better-sqlite3` binary.

```bash
git clone <repository-url>
cd Kara
npm ci
```

For a working copy without `package-lock.json`, run `npm install`. See [installation](docs/getting-started/installation.md) and [development setup](docs/getting-started/development-setup.md). Do not use real user databases or provider credentials in tests.

## Commands

These commands are defined in the root and workspace `package.json` files:

```bash
npm run dev           # desktop Vite development server
npm run dev:desktop   # desktop Vite development server
npm run dev:backend   # backend tsx watcher; no HTTP app is currently composed
npm run typecheck     # type-check both workspaces
npm test              # run workspace test scripts
npm run build         # build both workspaces
```

Backend tests run with `tsx --test tests/*.test.ts`; desktop currently has a Node test command but no desktop test files. Builds and tests use mocks and temporary in-memory or temporary SQLite databases rather than a real inference endpoint.

## Code organization

- `backend/src/core`: shared contracts and errors.
- `backend/src/plugins`: plugin manifests, loader, dependency resolution, manager, and events.
- `backend/src/providers`: inference contracts and provider adapters.
- `backend/src/models`: model registry/discovery, scheduler, router, and orchestration.
- `backend/src/persona`, `conversations`, `database`, and `memory`: persona, conversation, persistence, and explicit memory responsibilities.
- `apps/desktop`: React/Vite shell.
- `docs`: architecture, setup, operations, and references.

See the [project structure](docs/development/project-structure.md) and [architecture overview](docs/architecture/overview.md).

## Engineering conventions

- Keep TypeScript strict and avoid `any`; use `unknown` at untrusted boundaries and validate it.
- Reuse existing contracts and Zod schemas instead of creating duplicate subsystem types.
- Keep provider communication, model definitions, routing, persona, memory, and plugin lifecycle separate.
- Use `.js` suffixes in relative imports in backend TypeScript modules, matching the NodeNext ESM setup.
- Give errors structured codes and safe diagnostic context. Never put credentials or full private prompts in logs/events.
- Add tests for changed behavior. Prefer deterministic dependencies, injected fetch implementations, mocks, and isolated temporary databases.
- Document public contracts, configuration, limitations, failure behavior, and operational consequences.

See [coding standards](docs/development/coding-standards.md), [testing](docs/development/testing.md), and [error handling](docs/development/error-handling.md).

## Extending Kara

### New plugins

Implement the common `Plugin` contract and the relevant specialized interface. Add a validated `kara.plugin.json` manifest with exact metadata, relative JavaScript entry point, dependency lists, capabilities, and least-privilege permission declarations. Discovery validates metadata without importing the entry point; importing and initializing plugin code executes it in the backend process. Permission declarations are not a sandbox. Follow [plugin creation](docs/plugins/creating-plugins.md) and [permission limits](docs/plugins/permissions-security.md).

### New inference providers

Implement `InferenceProvider` and register it through `ProviderRegistry`. Keep provider-specific IDs and wire formats within the adapter; keep Kara model IDs and routing outside it. Support cancellation and incremental stream cleanup where possible. Add mocked HTTP tests for success, malformed responses, provider errors, and early consumer termination. Follow [provider extension guidance](docs/plugins/model-providers.md).

### New model capabilities

Add a capability only when a concrete caller and validation behavior need it. Update the shared capability union/schema, routing semantics, provider/model metadata boundaries, tests, and documentation together. Never infer a capability from a model name; distinguish declared from verified support.

### New backend modules

Place code under the owning subsystem and expose only the small contracts needed across boundaries. Avoid making `backend/src/index.ts` a runtime composition root until an application startup/server lifecycle is intentionally added. Update architecture diagrams and configuration references when boundaries change.

## Pull requests

1. Keep a change focused and explain its user or maintenance outcome.
2. Update or add tests and documentation for observable behavior.
3. Run `npm run typecheck`, `npm test`, and `npm run build` locally and report any environment limitations.
4. Explain migrations, configuration changes, compatibility concerns, and security/privacy effects.
5. Do not include `.env` files, credentials, databases, generated bundles, or user data.
6. Request review with a concise summary and any remaining known limitations.

Conventional commit prefixes such as `feat:`, `fix:`, `docs:`, `test:`, and `refactor:` are recommended, but not required. No project-specific maintainer usernames or email addresses are designated in this repository.

## Code of conduct

Contributors are expected to participate respectfully and constructively. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

Kara is released under the [MIT License](LICENSE). By submitting a contribution, you submit it under the project's MIT licensing terms. No separate contributor license agreement is required.
