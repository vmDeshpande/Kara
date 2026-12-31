# Adding model providers

`InferenceProvider` is implemented under `backend/src/providers/interfaces`; the registry is `ProviderRegistry`. Existing HTTP adapters are `OllamaProvider` and `OpenAICompatibleProvider`.

A new adapter should:

- Implement provider identification/capabilities, connect, health, model discovery, generate, generateStream, and dispose. Model loading/unloading are optional provider operations.
- Keep wire-format conversion and endpoint handling inside the adapter.
- Accept an injected fetch implementation where practical for deterministic tests.
- Propagate `AbortSignal`, parse streams incrementally, and release readers when consumers stop early.
- Convert failures to structured provider errors and redact credentials from metadata/diagnostics.
- Return provider model identifiers. Kara's model registry maps them to separate internal IDs.
- Avoid asserting model capabilities unless the provider can verify them.

Test successful and malformed response handling, authentication/connection failure, timeout/cancellation, incremental stream completion, and early stream return. Provider registration does not register models; `ModelDiscoveryService` bridges provider catalogs to model definitions.

See [provider architecture](../architecture/inference-providers.md) and [contributing](../../CONTRIBUTING.md).
