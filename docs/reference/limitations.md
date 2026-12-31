# Current limitations

This repository is an implementation foundation and is not yet a complete assistant product.

- The React/Vite desktop renders an empty shell; there is no chat UI or API client.
- The backend does not start an Express server and has no REST or WebSocket routes. The root environment example is not wired into a central loader.
- Third-party plugins execute inside the backend process. Permission declarations are not OS sandboxing, and timeouts cannot forcibly stop arbitrary plugin code.
- SQLite files are not encrypted automatically; no built-in backup/restore workflow exists.
- Memory credential detection is heuristic input screening, not a guarantee.
- Provider model catalogs may not expose capability, context-window, or resource facts. Unknown data stays unknown; configured resource budgets are estimates, not live telemetry.
- Compatible remote providers require network access and may have different endpoint behavior. Kara does not promise complete offline operation.
- Provider/model scheduling is in-process and does not coordinate across multiple Kara processes.
- Capability-based routing and one-shot specialist delegation exist, but not autonomous recursive agent loops or tool execution.
- Tool, vision, screen observation, and voice interfaces exist in part, but their runtime integrations are not implemented.
- Kara is released under the MIT License; see the root [LICENSE](../../LICENSE) file.
- No public repository URL, remote, maintainer contact, or release history has been configured.

See the [roadmap](roadmap.md) for planned next work.
