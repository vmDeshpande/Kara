# Roadmap

Milestones 1–18 represent the completed project foundation, backend API, desktop workflow, explicit memory management, vision/screen-observation contracts, voice interface, workflow authoring, system integration, active-model selection, and the local Kokoro voice sidecar described in [CHANGELOG.md](../../CHANGELOG.md). Completion means the documented components are implemented, not that the overall product is production-ready.

## Implemented foundation

1. npm TypeScript monorepo with backend and React/Vite desktop workspaces.
2. Core plugin, model, provider, tool, and error contracts with Zod schemas.
3. Plugin registry, discovery, validation, dependency resolution, lifecycle, events, and capability tracking.
4. Provider registry and Ollama/OpenAI-compatible adapters.
5. Model registry/discovery, scheduler, resource admission, leases, and eviction.
6. Model routing and orchestration with streaming, cancellation, delegation, and bounded fallback.
7. Fixed persona revisions and conversation/context/turn services.
8. SQLite persistence and explicit long-term memory with FTS5 retrieval and optional context integration.
9. Secure in-process tool registry/runtime, one-shot approval lifecycle, built-in tools, and bounded streaming/non-streaming conversation tool cycles.
10. Composed local backend application with validated REST endpoints, WebSocket streaming protocol v1, centralized configuration, and controlled shutdown.
11. React desktop conversation shell with persisted history, streaming responses, approvals, active-model selection, workflows/reminders, push-to-talk voice, vision observation, and status/persona views.
12. User-controlled memory library with paginated CRUD/search, credential-pattern screening, and opt-in bounded context retrieval.
13. Explicit native/browser screen capture, bounded transient image attachments, verified model image routing, and a desktop visual observation view.
14. Push-to-talk microphone capture, provider-neutral STT/TTS contracts, browser speech fallbacks, optional compatible voice providers, spoken responses, interruption, and desktop voice controls.
15. Persistent reminders, bounded scheduled workflows, existing-tool coordination, one-shot approval reuse, execution history, in-app notifications, recovery, and desktop workflow/reminder views.
16. Conversational reminder/workflow proposal authoring, explicit confirmation, DST-safe IANA scheduling, interrupted execution review, and safe rerun controls.
17. Repository-wide system integration, active model selection, lifecycle cleanup, end-to-end validation, and hardware verification.
18. Local Kokoro-82M TTS sidecar with five female English voices, unified backend/desktop/sidecar startup, desktop Kokoro provider and settings, browser fallback, and documented CPU latency/memory measurements.

## Future work

No later milestone is claimed as implemented here. Areas awaiting product design and implementation include:

- Backend API support for updating/selecting a model per conversation.
- Durable WebSocket replay/resume and request deduplication across process restarts.
- Stronger process isolation for third-party tool implementations.
- Native Windows hardware verification and reliability hardening, desktop region controls, stronger visual prompt-injection protection, and vision support discovery/verification.
- Operational logging, authentication where needed, backup workflows, and supported release process.
- Optional provider/model capability verification and stronger plugin isolation design.

Prioritize based on owner direction and user needs. Do not treat this list as a committed schedule.
