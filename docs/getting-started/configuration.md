# Configuration

Backend process settings are loaded and validated centrally from environment variables in `backend/src/app/config.ts`. Component schemas remain in `backend/src/config/schemas`. In development, `npm run dev` and `npm run dev:backend` load the root `.env` with Node's `--env-file`; production startup does not depend on `.env` and reads the process environment. The backend does not otherwise auto-load `.env`.

## Environment example

The root `.env.example` contains the local defaults:

```dotenv
NODE_ENV=development
KARA_HOST=127.0.0.1
KARA_PORT=4318
KARA_DATABASE_PATH=./data/kara.sqlite
KARA_LOG_LEVEL=info
KARA_WEBSOCKET_PATH=/api/v1/stream
KARA_WS_MAX_PAYLOAD_BYTES=65536
KARA_WS_MAX_CONNECTIONS=64
KARA_WS_MAX_REQUESTS_PER_CONNECTION=4
KARA_REQUEST_BODY_LIMIT_BYTES=1048576
KARA_MAX_CONCURRENT_HTTP_REQUESTS=64
# Native Windows capture is denied by default. Set true only in the trusted local desktop session.
KARA_SCREEN_CAPTURE_ENABLED=false
KARA_SCREEN_CAPTURE_MAX_CONCURRENT=2
# Voice is push-to-talk. Browser speech recognition/synthesis are fallbacks; optional compatible providers are configured separately.
KARA_VOICE_JSON={"enabled":true,"maxRecordingMs":60000,"maxAudioBytes":10000000,"maxConcurrentOperations":2,"speechSpeed":1}
KARA_VOICE_PROVIDERS_JSON=[]
# Personal reminder/workflow scheduler limits.
KARA_WORKFLOWS_JSON={"enabled":true,"maxConcurrent":4,"tickMs":30000,"maxSteps":12,"maxOutputCharacters":32768}
KARA_MAX_TOOL_CALLS_PER_TURN=8
KARA_MAX_TOOL_CALL_ITERATIONS=2
# Memory remains explicit in the UI; this only enables retrieval of existing active memories as bounded context.
KARA_MEMORY_CONTEXT_JSON={"enabled":false,"maxMemories":6,"minimumRelevance":0}
KARA_CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
# JSON arrays are validated at startup. OpenAI keys should be injected through their configured environment variable.
KARA_PROVIDERS_JSON=[]
KARA_MODELS_JSON=[]
# Optional tool-ID to permission-name allowlist. Default is deny all declared permissions.
KARA_TOOL_PERMISSION_ALLOWLIST_JSON={}
# Optional full persona configuration JSON; defaults to the local Kara persona.
# KARA_PERSONA_JSON={...}
```

The backend validates JSON arrays/objects, URLs, model IDs, numeric bounds, and enums at startup. Invalid configuration fails before listening with a generic error that does not echo secret values. See the [full environment reference](../development/configuration-reference.md).

The actual code defaults for `KARA_WS_MAX_PAYLOAD_BYTES` and `KARA_REQUEST_BODY_LIMIT_BYTES` are 6,000,000 bytes when the variables are unset; the example sets smaller explicit values. Check `backend/src/app/config.ts` when changing limits.

## Provider settings

Ollama and OpenAI-compatible adapter options require an ID, name, valid HTTP(S) base URL without URL credentials/query/fragment, and a timeout (default 30,000 ms; max 600,000 ms). The compatible adapter accepts an injected `apiKey` or looks up `apiKeyEnv`, which defaults to `OPENAI_COMPATIBLE_API_KEY`.

```ts
const provider = new OpenAICompatibleProvider({
  id: "compatible-endpoint",
  name: "Compatible endpoint",
  type: "openai-compatible",
  baseUrl: process.env.KARA_COMPATIBLE_BASE_URL ?? "http://127.0.0.1:8080/v1",
  apiKeyEnv: "KARA_COMPATIBLE_API_KEY",
  timeoutMs: 30_000,
});
```

Provider instances are wired during backend startup from `KARA_PROVIDERS_JSON`; model definitions come from `KARA_MODELS_JSON`. Never place a real key in source control. See [provider details](../architecture/inference-providers.md) and [model providers](../plugins/model-providers.md).

A minimal Ollama configuration looks like this (values are illustrative):

```json
[
  {
    "id": "local-ollama",
    "name": "Local Ollama",
    "type": "ollama",
    "baseUrl": "http://127.0.0.1:11434",
    "timeoutMs": 30000
  }
]
```

Models must reference a registered provider and include a Kara ID, provider ID, provider model ID, capabilities, and availability. Verified capabilities are used for hard routing constraints; declared capabilities alone are not proof. See the [model registry architecture](../architecture/model-registry-scheduler.md).

## Active model selection

The backend persists one active Kara model ID in `application_settings` under `active_model_id`. Use:

- `GET /api/v1/models/active` to read the persisted model and its public definition.
- `PUT /api/v1/models/active` with `{ "modelId": "..." }` to select an available, admitted model whose provider is registered.

Selection is validated for registration, availability, provider presence, and resource admission. The selected model is used as a routing preference by conversations; it does not override required capabilities, and vision requests still require verified `vision` plus explicit image support. The desktop Settings view exposes this selection. There is no per-conversation model selection in this milestone.

## Voice and Kokoro

Backend voice configuration controls the optional remote-compatible STT/TTS providers and session limits; it does not configure the local Kokoro sidecar. `KARA_VOICE_JSON` sets enabled, recording/audio limits, concurrency, language, and default speech speed. `KARA_VOICE_PROVIDERS_JSON` registers OpenAI-compatible providers with optional STT/TTS model IDs and API key environment names.

The desktop's Kokoro engine calls a separate localhost FastAPI sidecar at `http://127.0.0.1:8765`. Run `npm run install:kokoro` once and start it with `npm run dev:kokoro` (or let `npm run dev` start it). The sidecar reads `KOKORO_MAX_TEXT_CHARS` (default 8000) and `KOKORO_MAX_CONCURRENT_REQUESTS` (default 1) from its own process environment; these are not backend `KARA_*` variables and are not loaded from the root `.env` by the current scripts. The desktop default engine is Kokoro with `af_heart`, and browser SpeechSynthesis is the fallback. Desktop voice/engine/volume/auto-speak preferences are stored in localStorage under `kara.voice.settings.v1` (legacy key `kara.voice.settings`), not in the backend database.

See [voice architecture](../architecture/voice.md) and [voice security](../reference/voice-security.md).

## Workflows, memory, and tools

- `KARA_WORKFLOWS_JSON` enables the reminder/workflow scheduler and bounds concurrency, tick interval, step count, and output characters.
- `KARA_MEMORY_CONTEXT_JSON` opt-in retrieves a bounded number of existing active memories as supplemental context; it remains disabled by default and does not create memories.
- `KARA_MAX_TOOL_CALLS_PER_TURN` and `KARA_MAX_TOOL_CALL_ITERATIONS` bound conversation tool use.
- `KARA_TOOL_PERMISSION_ALLOWLIST_JSON` maps tool IDs to explicit permission names. The default denies all declared permissions.
- `KARA_PERSONA_JSON` optionally replaces the built-in persona with a full validated configuration.

## Local data and migrations

`KaraDatabase` takes an explicit database path and optional `busyTimeoutMs` (default 5,000; max 120,000). It opens and migrates only when `open()` is called. The default path is `data/kara.sqlite`. Migrations are versioned and transactional; back up before upgrades and never delete the database as a troubleshooting shortcut. See [database operations](../operations/database.md) and [migrations](../operations/migrations.md).