# Inference providers

`InferenceProvider` is the backend boundary for model discovery and generation. Providers are registered independently in `ProviderRegistry`; model definitions remain provider responses and are not stored by that registry.

## Configuration

```ts
const ollama = new OllamaProvider({
  id: "local-ollama",
  name: "Local Ollama",
  type: "ollama",
  baseUrl: "http://127.0.0.1:11434",
  timeoutMs: 30_000,
});

const compatible = new OpenAICompatibleProvider({
  id: "private-endpoint",
  name: "Private endpoint",
  type: "openai-compatible",
  baseUrl: "https://inference.example/v1",
  apiKeyEnv: "KARA_PROVIDER_API_KEY",
  timeoutMs: 30_000,
});
```

The OpenAI-compatible adapter reads `apiKey` from injected configuration or the named environment variable. API keys are held in a private field and are omitted from provider properties and diagnostics. Base URLs must use HTTP or HTTPS and cannot include credentials, a query string, or a fragment.

Ollama uses `/api/tags`, `/api/chat`, and `/api/generate` for listing, generation, and unloading. The compatible adapter uses `/models` and `/chat/completions`; `/models` may be unsupported by a compatible endpoint, in which case health is reported as degraded and model discovery returns a structured unsupported-operation error.

Both adapters use fetch and accept injected fetch implementations for tests. Streaming parses Ollama newline-delimited JSON or compatible SSE incrementally. A stream without its protocol completion marker fails as incomplete. Returning early from the async iterator cancels the response reader.

Provider capability metadata describes operations the adapter implements. Model discovery only claims `conversation` for each returned model because provider model catalogs do not reliably advertise model-specific capabilities. No model is selected or scheduled here.

## Local TTS sidecar

Kokoro is not an `InferenceProvider` and is not included in `KARA_PROVIDERS_JSON`/`KARA_MODELS_JSON`. It is a separate localhost FastAPI process in `kokoro_tts/` that loads a CPU Kokoro-82M pipeline and serves five female English voices. The desktop Kokoro provider calls `/health`, `/voices`, `/tts`, and `/metrics`; the backend voice registry/session handles optional provider-neutral STT/TTS contracts and a desktop-configured OpenAI-compatible endpoint. The sidecar is serialized, CPU-only, and returns complete 24 kHz mono PCM16 WAVs; `/tts/stream` is chunked delivery after full synthesis, not first-audio streaming. Browser SpeechSynthesis remains the fallback when the sidecar is unavailable.
# Image input

Provider adapters serialize request-scoped `ModelMessage.images` using their existing request format. Ollama uses its message `images` array; OpenAI-compatible providers use data URL image parts. The model router checks verified `vision` capability and explicit `imageInput`, supported formats, and image count fields before sending payloads. Discovery does not infer vision support. See [vision architecture](vision.md).
