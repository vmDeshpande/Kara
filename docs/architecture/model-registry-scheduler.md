# Model registry and scheduler

## Registration and provider association

`DefaultModelRegistry` stores Kara model definitions separately from `ProviderRegistry`. A model has a Kara-global `id`, a `providerId`, and a separate `providerModelId` used only when calling that provider. The registry validates the provider association on registration and update, rejects duplicate Kara IDs, and supports multiple models per provider. Two providers can expose the same provider model identifier because discovery generates an internal ID from both provider ID and provider model ID.

```ts
modelRegistry.register({
  id: "my-local-chat-model",
  displayName: "My local chat model",
  providerId: "local-ollama",
  providerModelId: "provider-catalog-id",
  modelType: "unknown",
  capabilities: ["conversation"],
  availability: "unknown",
  source: "manual",
  resourceRequirements: { ramBytes: 8 * 1024 ** 3 },
});
```

`capabilities` are user or plugin declarations. `verifiedCapabilities` contains capabilities established by explicit provider metadata or a later verification step. Discovery does not infer capabilities from names; the initial providers currently report none as verified. Resource estimates and context windows remain unknown unless provided explicitly.

## Discovery

`ModelDiscoveryService.refreshProvider(providerId)` calls the provider's existing model listing operation and creates definitions with provider-scoped internal IDs. It does not load models. A successful refresh marks listed models available and previously listed but now absent models unavailable. It preserves a manually configured model's display name, capabilities, and resource estimates. Unsupported listing and provider failures return a report without changing existing definitions.

## Scheduler lifecycle and leases

`ModelScheduler` exposes `UNLOADED`, `LOADING`, `LOADED`, `UNLOADING`, and `FAILED`. Concurrent loads of one model share an operation. Different model loads reserve resources synchronously before provider work begins, so they cannot over-admit against the configured budget. Provider load/unload failures produce structured errors and lifecycle events.

`acquireLease(modelId)` succeeds only for a loaded model. Leases are idempotently released. Unload and eviction reject leased models. Provider and model registry retention keep the associated definitions/providers registered until unload succeeds.

LRU eviction is the default policy. It chooses the least recently touched loaded model without leases, with model ID as a deterministic tie-breaker. Set `evictionPolicy: "none"` to reject admission rather than evict. Failed unloads retain conservative resource reservations and can be retried.

## Active model selection

`ActiveModelManager` persists one Kara model ID in `application_settings` under `active_model_id` and exposes `GET /api/v1/models/active` and `PUT /api/v1/models/active`. Selection is validated for provider registration, model availability, and resource admission. The selected model is included by the conversation engine as a preferred model ID; `ModelRouter` still enforces required capabilities and can select another admissible model when the preference is unavailable or insufficient. The UI does not add a per-conversation selector, and selection never bypasses vision, tool-calling, or other hard constraints.

## Resource budgeting and limitations

The scheduler accepts optional RAM, VRAM, CPU-core, and maximum-loaded-model limits. RAM, VRAM, and CPU values are configured estimates and are not live telemetry. If a finite dimension budget is configured, a model without an estimate for that dimension is treated as unknown and rejected for admission. Requirements larger than a configured budget are rejected. With no resource dimension configured, those dimensions are not admission-controlled; `maxLoadedModels` can still be used independently.

Ollama supports explicit load and unload operations. Remote compatible providers do not expose model loading lifecycle methods, so a discovered available model is tracked as logically loaded and leased by Kara while the provider remains responsible for its remote runtime. The scheduler does not implement routing, inference orchestration, hardware detection, preemption of leases, or cross-process locking. Shutdown reports active leases rather than evicting models still in use; release leases and call shutdown again to finish cleanup.
