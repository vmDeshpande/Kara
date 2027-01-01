# Configuration

Backend process settings are loaded and validated centrally from environment variables. Component schemas remain in `backend/src/config/schemas`; application settings are defined in `backend/src/app/config.ts`.

## Environment example

The root `.env.example` contains the local backend defaults:

```dotenv
KARA_HOST=127.0.0.1
KARA_PORT=4318
KARA_DATABASE_PATH=./data/kara.sqlite
KARA_LOG_LEVEL=info
KARA_PROVIDERS_JSON=[]
KARA_MODELS_JSON=[]
KARA_VOICE_JSON={"enabled":true,"maxRecordingMs":60000,"maxAudioBytes":10000000,"maxConcurrentOperations":2,"speechSpeed":1}
KARA_VOICE_PROVIDERS_JSON=[]
KARA_SCREEN_CAPTURE_ENABLED=false
KARA_SCREEN_CAPTURE_MAX_CONCURRENT=2
```

The backend does not automatically read `.env`; export these variables or use the Node environment-file option. See the [full environment reference](../development/configuration-reference.md). Provider and model JSON are validated at startup. An empty provider/model configuration is valid, but inference requests will have no eligible model.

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

Provider instances are wired during backend startup from `KARA_PROVIDERS_JSON`; model definitions come from `KARA_MODELS_JSON`. Never place a real key in source control. See [provider details](../architecture/inference-providers.md).

## Local data

`KaraDatabase` takes an explicit database path and optional `busyTimeoutMs` (default 5,000; max 120,000). It opens and migrates only when `open()` is called. See [database setup](../operations/database.md).
