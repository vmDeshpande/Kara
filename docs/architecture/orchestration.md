# Model routing and orchestration

## Responsibilities

`ModelRouter` chooses among model definitions already in `DefaultModelRegistry`. It does not discover models, register providers, infer capabilities from names, or run inference. `OrchestrationEngine` coordinates one request with the router, `ModelScheduler`, and the selected provider. It maps Kara's internal model ID to that provider's `providerModelId` only at the provider call boundary.

## Capability rules

Required capabilities must appear in `verifiedCapabilities`. User configured `capabilities` alone are not proof that a model can satisfy a hard request constraint. Preferred capabilities are soft ranking signals and can match declared or verified values. A request for streaming adds `streaming` as a required capability and also requires provider streaming support. Missing or unverified required capabilities reject a candidate; no capability is inferred from a model name. Provider catalog information that is not verified stays unknown.

Selection policy can be `preferences-first`, `capabilities-first`, or `priority-first`. Request model/provider preferences are considered before configured preferences. Configured model, provider, and capability priorities are optional tie-breaking inputs. Model ID provides a stable final tie-breaker. The routing decision includes every eligible alternative and per-model rejection reasons.

## Request lifecycle

The engine validates requests and configuration with Zod, routes, asks the scheduler to load the selected model, acquires a lease, and calls the provider. The conversation engine supplies the persisted active model as a preference; the router can choose another eligible model when that preference is unavailable, inadmissible, or incapable. Provider-specific generation defaults are applied only when a request omits the corresponding option. The lease is released in a `finally` path after success, provider failure, timeout, or cancellation. A selected model is never used after its scheduler load fails.

`execute()` returns the provider response with Kara's internal model ID. `stream()` yields provider chunks as they arrive and then a completion event. It does not buffer a stream into a single response. If a consumer stops early, the provider iterator is closed and the lease is released. A stream that ends without a completion marker is reported as malformed. Tool-call descriptors and deltas are passed through as data; this layer does not execute tools.

The caller may provide an `AbortSignal`. Request and delegation timeouts also abort provider work. Provider adapters should honor that signal. A provider call that ignores cancellation may continue its own internal work after Kara stops awaiting it, although the model lease is released as the orchestration request exits.

## Delegation and fallback

`executeSpecialist()` and `streamSpecialist()` accept a bounded specialist task (`conversation`, `reasoning`, `coding`, or `vision`) and add its capability as a required constraint. They are one-shot calls; they do not expose recursive delegation or create a conversation graph. Delegation depth is checked against `maxDelegationDepth`.

Fallback is disabled by default. When enabled, the engine tries eligible routing alternatives only for configured retryable structured error codes. Retries require `idempotent: true` unless `allowNonIdempotent` is explicitly enabled. Streaming fallback is allowed only before the first chunk; after output is visible, failure is returned rather than switching models and mixing partial answers. Cancellation and deadline expiry never trigger fallback.

## Events and limitations

Typed events report routing, model loading, inference, delegation, fallback, completion, failure, cancellation, and lease release. Payloads avoid request message content and provider credentials. Listener exceptions are retained by `getListenerFailures()` and do not interrupt inference.

This milestone does not implement prompt construction, persona, conversation history, memory, tools, routing based on hardware telemetry, automatic capability verification, or recursive model delegation. Configured resource admission remains the scheduler's estimate-based responsibility. Provider health is not polled as part of each route; failed calls are handled through the configured retry policy.
