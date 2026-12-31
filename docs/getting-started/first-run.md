# First run

The current first run is a development-shell check, not a complete assistant onboarding flow.

1. Install dependencies with `npm ci` from the repository root.
2. Run `npm run typecheck`, `npm test`, and `npm run build`.
3. Run `npm run dev:desktop` to view the current React shell.
4. To experiment with backend modules, compose their dependencies in a local TypeScript script or test. The repository has not yet added a backend HTTP app or environment-based startup composition.
5. For database-backed services, create a `KaraDatabase` with an explicit path, call `open()`, construct repositories/services, and close it during shutdown.
6. For Ollama calls, start Ollama separately and instantiate `OllamaProvider` with its configured base URL. Do not assume any specific model is installed; call `discoverModels()` to inspect the provider catalog.

No assistant identity is bundled as an automatic default; provide a valid persona configuration to `PersonaManager`. Details are in [persona and conversations](../architecture/persona-conversations.md).
