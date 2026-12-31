# Configuration

Configuration currently enters backend services as validated objects. Zod schemas live in `backend/src/config/schemas`; there is not yet a single environment or file configuration loader that wires every setting into an application process.

## Environment example

The root `.env.example` contains:

```dotenv
NODE_ENV=development
BACKEND_PORT=3000
OLLAMA_BASE_URL=http://127.0.0.1:11434
DATABASE_PATH=./data/kara.sqlite
```

These names are examples/intended settings. The current repository does not read them centrally, and `BACKEND_PORT` is not used by a running server. Database and provider constructors receive their paths and URLs directly.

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

The snippet is illustrative; provider creation is not wired into backend startup. Never place a real key in source control. See [provider details](../architecture/inference-providers.md).

## Local data

`KaraDatabase` takes an explicit database path and optional `busyTimeoutMs` (default 5,000; max 120,000). It opens and migrates only when `open()` is called. See [database setup](../operations/database.md).
