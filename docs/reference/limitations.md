# Current limitations

Kara has a runnable local backend API, but it is not a complete assistant product or an authenticated hosted service.

- The React/Vite desktop includes conversation, approval, and memory management views; it is still a development web app, not a packaged desktop runtime.
- The API has no authentication or multi-user authorization. Loopback and CORS are not authentication; any local process able to connect can access the single user's data.
- WebSocket requests are deduplicated in process by request ID, but there is no persistent idempotency store, replay, or resume after backend restart. Clients should not automatically retry an uncertain in-flight action.
- Providers and models default to empty configuration. Inference requires validated provider and model definitions and may require reachable external services.
- Provider model catalogs may not expose capability, context-window, or resource facts. Unknown data stays unknown; resource budgets are estimates, not live telemetry.
- Third-party plugins and tools execute inside the backend process. Permission declarations are not OS sandboxing, and timeouts/AbortSignals cannot forcibly stop arbitrary JavaScript or undo side effects.
- SQLite files are not encrypted automatically; no built-in backup/restore workflow exists.
- Memory credential detection is heuristic input screening, not a guarantee.
- Memory retrieval uses FTS5 lexical keyword matching, not semantic/vector search. The schema has no title field, so the desktop derives display labels from content. Context injection is disabled unless explicitly configured.
- Capability-based routing and one-shot specialist delegation exist, but not autonomous recursive agent loops.
- Native Windows capture requires opt-in configuration and frame capture may be blocked by endpoint antivirus/PowerShell policy. Automated tests use mocks; real display enumeration is hardware-probed where available, while successful frame capture is not claimed until verified on the target machine. Browser fallback capture is display-picker dependent. Vision and voice runtime integrations are otherwise implemented as described in their architecture docs.
- Workflows execute only explicitly configured tool steps. Conversation-side natural-language intent parsing is not a model-backed workflow planner in this milestone. Scheduled timezone recurrence is ISO/basic-locality logic and should be verified against daylight-saving boundaries. Interrupted side-effectful workflows are not resumed automatically.
- Voice uses browser MediaRecorder and SpeechRecognition/SpeechSynthesis fallbacks. Automated tests do not verify a physical microphone, browser recognition backend, or browser voice. The optional OpenAI-compatible STT/TTS adapter requires a configured compatible endpoint and model IDs. Endpoints and browser recognition privacy vary.
- Kara is released under the MIT License; see the root [LICENSE](../../LICENSE) file.
- No public deployment target or domain is configured.

See the [roadmap](roadmap.md) for planned next work and [API security](api-security.md) for the local trust boundary.
