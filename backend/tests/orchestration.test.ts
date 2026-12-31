import assert from "node:assert/strict";
import test from "node:test";
import type { ModelDefinition, ModelRequest, ModelResponse, ModelResponseChunk, ProviderModelDefinition } from "../src/core/types/index.js";
import type { InferenceProvider } from "../src/providers/interfaces/inference-provider.js";
import { InferenceProviderError } from "../src/core/errors/index.js";
import { ProviderRegistry } from "../src/providers/provider-registry.js";
import { DefaultModelRegistry } from "../src/models/model-registry.js";
import { ModelScheduler } from "../src/models/model-scheduler.js";
import { ModelRouter } from "../src/models/model-router.js";
import { OrchestrationEngine } from "../src/models/orchestration-engine.js";

test("router requires verified capabilities and applies preferences deterministically", async () => {
  const { providers, models, scheduler, router } = setup();
  models.register(definition("declared", "provider", ["coding"], []));
  models.register(definition("verified", "provider", ["coding"], ["coding"]));
  const decision = router.route({ requiredCapabilities: ["coding"], preferredModelIds: ["verified"] });
  assert.equal(decision.selectedModelId, "verified");
  assert.equal(decision.rejections[0]?.modelId, "declared");
  assert.ok(decision.rejections[0]?.reasons.includes("required_capability_unverified"));
  await scheduler.shutdown();
  assert.ok(providers.has("provider"));
});

test("router excludes request-specific models from selection and alternatives", async () => {
  const { models, scheduler, router } = setup();
  models.register(definition("skip", "provider", ["conversation"], ["conversation"]));
  models.register(definition("keep", "provider", ["conversation"], ["conversation"]));
  const decision = router.route({ requiredCapabilities: ["conversation"], excludedModelIds: ["skip"] });
  assert.equal(decision.selectedModelId, "keep");
  assert.ok(decision.rejections.find((item) => item.modelId === "skip")?.reasons.includes("excluded_by_request"));
  await scheduler.shutdown();
});

test("orchestration uses provider-specific model IDs, defaults, and releases leases", async () => {
  const provider = new FakeProvider();
  const { models, scheduler, router } = setup(provider);
  models.register(definition("internal-id", "provider", ["conversation"], ["conversation"], { providerModelId: "remote/id", generationDefaults: { temperature: 0.2, maxOutputTokens: 50 } }));
  const engine = new OrchestrationEngine(models, provider.registry, scheduler, router);
  const result = await engine.execute({ messages: [{ role: "user", content: "hello" }], idempotent: true });
  assert.equal(result.modelId, "internal-id");
  assert.equal(provider.lastRequest?.modelId, "remote/id");
  assert.equal(provider.lastRequest?.temperature, 0.2);
  assert.equal(scheduler.getLeaseCount("internal-id"), 0);
  await scheduler.shutdown();
});

test("streaming yields incremental chunks and releases its lease when the consumer stops early", async () => {
  const provider = new FakeProvider();
  provider.chunks = [
    { modelId: "remote", content: "one", done: false },
    { modelId: "remote", content: "two", done: true },
  ];
  const { models, scheduler, router } = setup(provider);
  models.register(definition("internal", "provider", ["conversation", "streaming"], ["conversation", "streaming"]));
  const engine = new OrchestrationEngine(models, provider.registry, scheduler, router);
  const iterator = engine.stream({ messages: [{ role: "user", content: "hello" }] })[Symbol.asyncIterator]();
  const first = await iterator.next();
  assert.equal(first.value?.type, "chunk");
  assert.equal(first.value?.type === "chunk" ? first.value.chunk.content : "", "one");
  await iterator.return?.();
  assert.equal(scheduler.getLeaseCount("internal"), 0);
  assert.equal(provider.streamReturned, true);
  await scheduler.shutdown();
});

test("returning a stream while waiting for the next provider chunk aborts the provider", async () => {
  const provider = new FakeProvider();
  provider.streamWaitForAbort = true;
  const { providers, models, scheduler, router } = setup(provider);
  models.register(definition("internal", provider.id, ["conversation", "streaming"], ["conversation", "streaming"]));
  const engine = new OrchestrationEngine(models, providers, scheduler, router);
  const iterator = engine.stream({ messages: [{ role: "user", content: "wait" }] })[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value?.type, "chunk");
  const pending = iterator.next();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await iterator.return?.();
  await pending;
  assert.equal(provider.streamAborted, true);
  assert.equal(scheduler.getLeaseCount("internal"), 0);
  await scheduler.shutdown();
});

test("fallback retries a failed idempotent request on an eligible alternative", async () => {
  const provider = new FakeProvider();
  provider.failFirst = true;
  const providers = new ProviderRegistry();
  providers.register(provider);
  const models = new DefaultModelRegistry(providers);
  const scheduler = new ModelScheduler(models, providers);
  models.register(definition("a", provider.id, ["conversation"], ["conversation"]));
  models.register(definition("b", provider.id, ["conversation"], ["conversation"]));
  const router = new ModelRouter(models, providers, scheduler, { preferredModelIds: ["a"] });
  const engine = new OrchestrationEngine(models, providers, scheduler, router, { fallback: { maxRetries: 1, allowNonIdempotent: false, retryableErrorCodes: ["PROVIDER_FAILURE"] } });
  const result = await engine.execute({ messages: [{ role: "user", content: "hello" }], idempotent: true });
  assert.equal(result.modelId, "b");
  assert.equal(result.attemptCount, 2);
  await scheduler.shutdown();
});

test("specialist delegation adds its capability without exposing recursive delegation", async () => {
  const { providers, models, scheduler, router } = setup();
  models.register(definition("conversation", "provider", ["conversation"], ["conversation"]));
  models.register(definition("reasoner", "provider", ["reasoning"], ["reasoning"]));
  const engine = new OrchestrationEngine(models, providers, scheduler, router);
  const result = await engine.executeSpecialist("reasoning", { messages: [{ role: "user", content: "compare" }] }, { parentRequestId: "parent" });
  assert.equal(result.modelId, "reasoner");
  assert.equal(result.delegated?.parentRequestId, "parent");
  await assert.rejects(engine.executeSpecialist("reasoning", { messages: [{ role: "user", content: "again" }] }, { parentRequestId: "parent", depth: 2 }), (error: unknown) => (error as { code?: string }).code === "DELEGATION_DEPTH_EXCEEDED");
  await scheduler.shutdown();
});

test("timeout cancels provider work and configured values are validated", async () => {
  const provider = new FakeProvider();
  provider.waitForAbort = true;
  const { providers, models, scheduler, router } = setup(provider);
  models.register(definition("internal", provider.id, ["conversation"], ["conversation"]));
  const engine = new OrchestrationEngine(models, providers, scheduler, router, { requestTimeoutMs: 20 });
  await assert.rejects(engine.execute({ messages: [{ role: "user", content: "wait" }] }), (error: unknown) => (error as { code?: string }).code === "TIMEOUT");
  assert.equal(scheduler.getLeaseCount("internal"), 0);
  assert.throws(() => new OrchestrationEngine(models, providers, scheduler, router, { requestTimeoutMs: 0 }), (error: unknown) => (error as { code?: string }).code === "INVALID_CONFIGURATION");
  await scheduler.shutdown();
});

function setup(provider = new FakeProvider()) {
  const providers = provider.registry;
  const models = new DefaultModelRegistry(providers);
  const scheduler = new ModelScheduler(models, providers);
  const router = new ModelRouter(models, providers, scheduler);
  return { providers, models, scheduler, router };
}

function definition(id: string, providerId: string, capabilities: ModelDefinition["capabilities"], verifiedCapabilities: ModelDefinition["verifiedCapabilities"], updates: Partial<ModelDefinition> = {}): ModelDefinition {
  return { id, displayName: id, providerId, providerModelId: `remote-${id}`, modelType: "language", capabilities, verifiedCapabilities, availability: "available", source: "manual", ...updates };
}

class FakeProvider implements InferenceProvider {
  readonly id = "provider";
  readonly name = "Fake";
  readonly type = "ollama" as const;
  readonly capabilities = ["health_check", "model_listing", "text_generation", "streaming_generation", "model_loading", "model_unloading"] as const;
  readonly metadata = { id: this.id, name: this.name, type: this.type, capabilities: this.capabilities };
  readonly registry = new ProviderRegistry();
  lastRequest: ModelRequest | undefined;
  chunks: ModelResponseChunk[] = [{ modelId: "remote", content: "stream", done: true }];
  failFirst = false;
  calls = 0;
  streamReturned = false;
  streamAborted = false;
  streamWaitForAbort = false;
  waitForAbort = false;
  constructor() { this.registry.register(this); }
  async connect(): Promise<void> {}
  async healthCheck() { return { status: "healthy" as const, checkedAt: new Date() }; }
  async discoverModels(): Promise<readonly ProviderModelDefinition[]> { return []; }
  async loadModel(): Promise<void> {}
  async unloadModel(): Promise<void> {}
  async dispose(): Promise<void> {}
  async generate(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    this.lastRequest = request;
    this.calls += 1;
    if (this.failFirst && this.calls === 1) throw new InferenceProviderError(this.id, "PROVIDER_FAILURE", "Provider failed safely.", "generate");
    if (this.waitForAbort) await new Promise<void>((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { once: true }));
    return { modelId: request.modelId, content: "response", toolCalls: [], finishReason: "completed" };
  }
  async *generateStream(request: ModelRequest, signal?: AbortSignal): AsyncIterable<ModelResponseChunk> {
    try {
      if (this.streamWaitForAbort) {
        yield { modelId: request.modelId, content: "first", done: false };
        await new Promise<void>((_resolve, reject) => signal?.addEventListener("abort", () => { this.streamAborted = true; reject(signal.reason); }, { once: true }));
      } else for (const chunk of this.chunks) yield { ...chunk, modelId: request.modelId };
    }
    finally { this.streamReturned = true; }
  }
}
