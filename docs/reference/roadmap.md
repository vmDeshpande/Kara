# Roadmap

Milestones 1–8 represent the completed project-foundation and backend architecture work described in [CHANGELOG.md](../../CHANGELOG.md). Completion means that the corresponding contracts/components exist, not that all user-facing integrations are production-ready.

## Implemented foundation

1. npm TypeScript monorepo with backend and React/Vite desktop workspaces.
2. Core plugin, model, provider, tool, and error contracts with Zod schemas.
3. Plugin registry, discovery, validation, dependency resolution, lifecycle, events, and capability tracking.
4. Provider registry and Ollama/OpenAI-compatible adapters.
5. Model registry/discovery, scheduler, resource admission, leases, and eviction.
6. Model routing and orchestration with streaming, cancellation, delegation, and bounded fallback.
7. Fixed persona revisions and conversation/context/turn services.
8. SQLite persistence and explicit long-term memory with FTS5 retrieval and optional context integration.

## Future work

No later milestone is claimed as implemented here. Areas awaiting product design and implementation include:

- Backend application composition, REST/WebSocket contracts, and desktop integration.
- A usable desktop conversation workflow and user settings experience.
- Tool execution and permission enforcement beyond declarations.
- Vision, screen observation, and voice integrations.
- Operational logging, authentication where needed, backup workflows, and supported release process.
- Optional provider/model capability verification and stronger plugin isolation design.

Prioritize based on owner direction and user needs. Do not treat this list as a committed schedule.
