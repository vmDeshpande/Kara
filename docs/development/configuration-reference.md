# Configuration reference

## Backend application environment

The backend validates all application configuration at startup. It reads environment variables in `backend/src/app/config.ts`; secrets are never emitted in configuration errors or request logs. See the root `.env.example` for defaults. In development, the root `npm run dev` / `npm run dev:backend` scripts load the root `.env` with Node's `--env-file`; production startup does not depend on `.env` and reads the process environment instead. The backend does not otherwise auto-load `.env`; provide environment variables through the process manager, shell, or Node's supported environment-file option.

| Variable | Default | Purpose |
|---|---|---|
| `KARA_HOST` | `127.0.0.1` | Listener host; loopback is the safe default. |
| `KARA_PORT` | `4318` | HTTP and WebSocket port. |
| `KARA_DATABASE_PATH` | `data/kara.sqlite` | SQLite database location. |
| `KARA_LOG_LEVEL` | `info` | `silent`, `error`, `warn`, `info`, or `debug`. |
| `KARA_WEBSOCKET_PATH` | `/api/v1/stream` | WebSocket upgrade path. |
| `KARA_WS_MAX_PAYLOAD_BYTES` | `65536` in `.env.example`; `6000000` when unset | Maximum WebSocket message payload. |
| `KARA_WS_MAX_CONNECTIONS` | `64` | Maximum simultaneous WebSocket clients. |
| `KARA_WS_MAX_REQUESTS_PER_CONNECTION` | `4` | Active streaming requests per socket. |
| `KARA_REQUEST_BODY_LIMIT_BYTES` | `1048576` in `.env.example`; `6000000` when unset | Maximum JSON request size. |
| `KARA_MAX_CONCURRENT_HTTP_REQUESTS` | `64` | Active HTTP request bound. |
| `KARA_SCREEN_CAPTURE_ENABLED` | `false` | Authorizes backend-native display enumeration and one-shot capture. |
| `KARA_SCREEN_CAPTURE_MAX_CONCURRENT` | `2` | Maximum concurrent native capture operations. |
| `KARA_VOICE_JSON` | enabled with 60-second/10 MiB limits | Voice session limits, optional provider IDs, language, and speed. |
| `KARA_VOICE_PROVIDERS_JSON` | `[]` | Optional compatible STT/TTS provider definitions and configured model IDs. |
| `KARA_WORKFLOWS_JSON` | enabled; 4 concurrent; 30-second tick; 12 steps; 32 Ki-character output | Workflow/reminder scheduler limits. |
| `KARA_CORS_ORIGINS` | localhost Vite origins | Comma-separated browser origins. |
| `KARA_MAX_TOOL_CALLS_PER_TURN` | `8` | Conversation tool-call limit. |
| `KARA_MAX_TOOL_CALL_ITERATIONS` | `2` | Bounded model/tool iterations. |
| `KARA_MEMORY_CONTEXT_JSON` | `{"enabled":false}` | Opt-in bounded retrieval settings for existing active memories. |
| `KARA_PROVIDERS_JSON` | `[]` | Validated provider configuration array. |
| `KARA_MODELS_JSON` | `[]` | Validated model definitions with verified capabilities. |
| `KARA_TOOL_PERMISSION_ALLOWLIST_JSON` | `{}` | Tool ID to explicit permission-name allowlist. |
| `KARA_PERSONA_JSON` | Built-in local persona | Optional complete persona JSON configuration. |

The Kokoro sidecar is a separate Python process and does not read these backend variables. It reads `KOKORO_MAX_TEXT_CHARS` (default `8000`) and `KOKORO_MAX_CONCURRENT_REQUESTS` (default `1`) from its own process environment. The current `npm run dev` / `npm run dev:kokoro` scripts do not load the root `.env` into the sidecar, so set those variables in the sidecar process or wrapper if you need non-default values.

Provider API keys should be supplied through the environment variable named by each provider's `apiKeyEnv`. Do not put provider keys in source control. Invalid JSON or config fails startup with a generic configuration error.

## Desktop connection

The desktop reads optional `VITE_KARA_API_URL` at Vite build/dev startup. It defaults to `http://127.0.0.1:4318`; the client derives its WebSocket URL and uses `/api/v1/stream`. Set it in the shell before `npm run dev:desktop` when using a different backend. Add the browser origin to `KARA_CORS_ORIGINS`. This URL is public frontend configuration and must not contain credentials or secrets.

## Desktop voice preferences

Desktop engine, voice, language, rate, pitch, volume, and auto-speak values are stored in the browser's localStorage under `kara.voice.settings.v1` (with a fallback to the legacy `kara.voice.settings` key). They are local UI state and are not sent to the backend or stored in SQLite. The backend's `KARA_VOICE_JSON` and `KARA_VOICE_PROVIDERS_JSON` control backend-side voice session limits and optional OpenAI-compatible STT/TTS providers; the Kokoro sidecar is separate and reads only its own `KOKORO_*` variables.

## Existing component schemas

Component schemas are implemented in `backend/src/config/schemas`; backend process variables are validated by the central loader in `backend/src/app/config.ts`.

| Schema | Main fields and behavior |
|---|---|
| `InferenceProviderConfigurationSchema` | Provider ID/name/type, HTTP(S) base URL, timeout default 30,000 ms and max 600,000; compatible provider key or key env name. URL credentials, query, and fragment are rejected. |
| `ModelConfigurationSchema` | Kara ID, provider ID and provider model ID, model type, declared capabilities, optional context/resource/generation metadata, availability and source. Unknowns are not fabricated. |
| `ModelResourceBudgetSchema` | Optional RAM bytes, VRAM bytes, CPU cores, and max loaded models. These are configured admission values, not telemetry. |
| `ModelSelectionPolicySchema` | Preferences-first/capabilities-first/priority-first policy and optional preferences/priorities. |
| `OrchestrationConfigurationSchema` | Request timeout default 120,000 ms; delegation timeout default 60,000 ms; max delegation depth default 1; fallback off by default. |
| `PersonaConfigurationSchema` | Name, identity, traits, communication style, tone, guidelines, preferences, boundaries, language preferences, and interaction style. |
| `ConversationConfigurationSchema` | Default model/capability preferences, history message cap default 40, context character cap default 32,000, recent-history truncation, request timeout default 120,000 ms. |
| `DatabaseConfigurationSchema` | Explicit `databasePath`, busy timeout default 5,000 ms and maximum 120,000 ms. |
| `MemoryConfigurationSchema` | Search limit defaults 8/maximum 40 and active-content deduplication default true. |
| `MemoryContextConfigurationSchema` | Disabled by default, max 6 memories, minimum relevance 0, optional category/tag filters. |
| `PluginManifestSchema` | Metadata, relative `.js`/`.mjs`/`.cjs` entry point, required/optional dependencies and permission declarations. |
| `ToolConfigurationSchema` | Validated tool metadata and definition, used by the in-process tool runtime. |

Exact defaults should be checked in source when extending a schema. See [configuration guide](../getting-started/configuration.md), [model architecture](../architecture/model-registry-scheduler.md), and [plugin manifest](../plugins/plugin-manifest.md).
