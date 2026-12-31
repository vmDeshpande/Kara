# Changelog

All notable project changes are documented here. No release dates or published versions are implied by this milestone history.

## [Unreleased]

- Repository documentation and GitHub contribution/readiness materials are being prepared. This work does not add assistant functionality.
- Selected the MIT License for Kara.

## Completed foundation milestones

### Milestone 8 — Persistent storage and long-term memory

- Added SQLite persistence through `better-sqlite3` and Drizzle with versioned migrations, foreign keys, WAL for file databases, and explicit lifecycle management.
- Added persistent conversation/message/turn storage and immutable persona revision persistence.
- Added explicit episodic, semantic, preference, and procedural memory operations, deduplication, and SQLite FTS5 keyword retrieval.
- Added optional memory context supplementation and a provider-agnostic memory plugin.

### Milestone 7 — Persona and conversation engine

- Added validated fixed persona configuration and revision tracking.
- Added conversation, message, and turn contracts, conversation management, context building, streaming/cancellation support, and typed lifecycle events.
- Added an in-memory store behind a persistence-oriented interface, later implemented by the SQLite store in Milestone 8.

### Milestone 6 — LLM orchestration and capability routing

- Added capability-aware model routing, selection preferences, specialist delegation, configurable retries/fallback, streaming execution, cancellation, leases, and typed events.
- Required capabilities are checked against verified capability declarations; model names are not used to infer them.

### Milestone 5 — Model registry and scheduler

- Added a Kara-global model registry separate from provider registration, provider catalog discovery, explicit capability metadata, and model availability tracking.
- Added model loading lifecycle tracking, configured resource admission, leases, LRU eviction, and scheduler events.

### Milestone 4 — Model provider infrastructure

- Added the provider-neutral inference contract and registry.
- Added HTTP adapters for Ollama and configurable OpenAI-compatible chat completion endpoints, including incremental streaming and request cancellation.

### Milestone 3 — Plugin management infrastructure

- Added manifest discovery and validation, dependency resolution, plugin registry and manager, lifecycle handling, capability tracking, events, and allowlisted permission declarations.

### Milestone 2 — Core contracts

- Added shared plugin, provider, model, tool, and structured error contracts with Zod configuration schemas.

### Milestone 1 — Project foundation

- Established the npm workspace monorepo with TypeScript backend and React/Vite desktop workspaces, baseline scripts, and initial project structure.

## Release policy

The milestones above describe repository implementation history, not a versioned public release. Versioning and release entries will be added when a release process is established.
