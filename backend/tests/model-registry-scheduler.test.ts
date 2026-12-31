import assert from "node:assert/strict";
import test from "node:test";
import type { ModelDefinition, ModelRequest, ModelResponse, ProviderModelDefinition } from "../src/core/types/index.js";
import type { InferenceProvider } from "../src/providers/interfaces/inference-provider.js";
import { ProviderRegistry } from "../src/providers/provider-registry.js";
import { DefaultModelRegistry } from "../src/models/model-registry.js";
import { ModelDiscoveryService } from "../src/models/model-discovery-service.js";
import { ModelScheduler } from "../src/models/model-scheduler.js";

test("model registry validates provider association, duplicate IDs, and multiple providers", () => {
  const providers = new ProviderRegistry();
  const first = new MockProvider("provider-one");
  const second = new MockProvider("provider-two");
  providers.register(first);
  providers.register(second);
  const models = new DefaultModelRegistry(providers);
  const firstModel = model("global-one", "provider-one", "same-provider-model");
  const secondModel = model("global-two", "provider-two", "same-provider-model");
  models.register(firstModel);
  models.register(secondModel);
  assert.equal(models.list().length, 2);
  assert.equal(models.get(firstModel.id)?.providerModelId, "same-provider-model");
  assert.throws(() => models.register(firstModel), /already registered/);
  assert.throws(() => models.register(model("bad-provider", "missing-provider", "id")), /unregistered provider/);
  assert.throws(() => models.update(firstModel.id, { providerId: "missing-provider" }), /unregistered provider/);
  assert.equal(models.get(firstModel.id)?.providerId, "provider-one");
});

test("model metadata updates are safe and retained models cannot be removed", () => {
  const { providers, models } = setup();
  const value = model("internal", "provider", "provider-id");
  models.register(value);
  const release = models.retain(value.id);
  assert.ok(release);
  assert.equal(models.unregister(value.id), false);
  const changed = models.update(value.id, { displayName: "Updated display", capabilities: ["reasoning"] });
  assert.equal(changed.displayName, "Updated display");
  assert.deepEqual(changed.capabilities, ["reasoning"]);
  release();
  release();
  assert.equal(models.unregister(value.id), true);
  assert.equal(providers.has("provider"), true);
});

test("discovery assigns provider-scoped internal IDs and does not claim unverified capabilities or load models", async () => {
  const provider = new MockProvider("provider");
  provider.catalog = [
    { providerModelId: "same-name", displayName: "Same Name", verifiedCapabilities: ["conversation"] },
  ];
  const otherProvider = new MockProvider("other-provider");
  otherProvider.catalog = [{ providerModelId: "same-name", displayName: "Same Name" }];
  const providers = new ProviderRegistry();
  providers.register(provider);
  providers.register(otherProvider);
  const models = new DefaultModelRegistry(providers);
  const discovery = new ModelDiscoveryService(providers, models);

  const reports = await discovery.refreshAll();
  assert.equal(reports.length, 2);
  assert.equal(models.list().length, 2);
  assert.notEqual(models.list()[0]?.id, models.list()[1]?.id);
  assert.deepEqual(models.list().find((item) => item.providerId === "provider")?.capabilities, []);
  assert.deepEqual(models.list().find((item) => item.providerId === "provider")?.verifiedCapabilities, ["conversation"]);
  assert.equal(provider.loadCalls.length, 0);
});

test("refresh preserves manually configured capability and resource metadata", async () => {
  const provider = new MockProvider("provider");
  provider.catalog = [{ providerModelId: "model-from-provider", displayName: "Catalog label" }];
  const providers = new ProviderRegistry();
  providers.register(provider);
  const models = new DefaultModelRegistry(providers);
  const manual = model("manual-id", provider.id, "model-from-provider", {
    source: "manual",
    displayName: "User label",
    capabilities: ["reasoning", "coding"],
    resourceRequirements: { ramBytes: 2048 },
    availability: "unknown",
  });
  models.register(manual);
  const report = await new ModelDiscoveryService(providers, models).refreshProvider(provider.id);
  const refreshed = models.get(manual.id);
  assert.deepEqual(report.updatedModelIds, [manual.id]);
  assert.equal(refreshed?.displayName, "User label");
  assert.deepEqual(refreshed?.capabilities, ["reasoning", "coding"]);
  assert.deepEqual(refreshed?.resourceRequirements, { ramBytes: 2048 });
  assert.equal(refreshed?.availability, "available");
});

test("discovery failures and unsupported listing do not alter registry entries", async () => {
  const provider = new MockProvider("provider");
  provider.catalog = [{ providerModelId: "model-a" }];
  const providers = new ProviderRegistry();
  providers.register(provider);
  const models = new DefaultModelRegistry(providers);
  const discovery = new ModelDiscoveryService(providers, models);
  await discovery.refreshProvider(provider.id);
  const initial = models.list();
  provider.discoverFailure = new Error("private provider detail");
  const failed = await discovery.refreshProvider(provider.id);
  assert.ok(failed.error);
  assert.deepEqual(models.list(), initial);

  const unsupported = new MockProvider("unsupported", { modelListing: false });
  providers.register(unsupported);
  const unsupportedReport = await discovery.refreshProvider(unsupported.id);
  assert.equal(unsupportedReport.supported, false);
  assert.equal(models.list().length, 1);
});

test("successful loading and unloading update lifecycle and use provider-specific IDs", async () => {
  const provider = new MockProvider("provider");
  const { models, scheduler } = setup(provider);
  const definition = model("internal-id", provider.id, "provider/model-id", { availability: "available" });
  models.register(definition);
  const events: string[] = [];
  scheduler.events.on("model.loading", () => events.push("loading"));
  scheduler.events.on("model.loaded", () => events.push("loaded"));
  scheduler.events.on("model.unloading", () => events.push("unloading"));
  scheduler.events.on("model.unloaded", () => events.push("unloaded"));

  await scheduler.loadModel(definition.id);
  assert.equal(scheduler.getState(definition.id), "LOADED");
  assert.deepEqual(provider.loadCalls, ["provider/model-id"]);
  assert.equal(await scheduler.unloadModel(definition.id), true);
  assert.deepEqual(provider.unloadCalls, ["provider/model-id"]);
  assert.equal(scheduler.getState(definition.id), "UNLOADED");
  assert.deepEqual(events, ["loading", "loaded", "unloading", "unloaded"]);
});

test("unknown resource requirements are not assumed to fit a configured budget", async () => {
  const provider = new MockProvider("provider");
  const { models, scheduler } = setup(provider, { resourceBudget: { ramBytes: 4096 } });
  const definition = model("unknown-resources", provider.id, "model", { availability: "available" });
  models.register(definition);
  await assert.rejects(scheduler.loadModel(definition.id), (error: unknown) => hasCode(error, "RESOURCE_REQUIREMENTS_UNKNOWN"));
  assert.equal(scheduler.getState(definition.id), "FAILED");
  assert.equal(scheduler.resources.snapshot().reservedModels, 0);
});

test("resource requirements exceeding configured budget are rejected", async () => {
  const provider = new MockProvider("provider");
  const { models, scheduler } = setup(provider, { resourceBudget: { vramBytes: 100 } });
  const definition = model("too-large", provider.id, "model", {
    availability: "available",
    resourceRequirements: { vramBytes: 101 },
  });
  models.register(definition);
  await assert.rejects(scheduler.loadModel(definition.id), (error: unknown) => hasCode(error, "RESOURCE_BUDGET_EXCEEDED"));
});

test("duplicate concurrent loads share one provider load operation", async () => {
  let finishLoad: (() => void) | undefined;
  let loadStarted: (() => void) | undefined;
  const provider = new MockProvider("provider", {
    load: () => new Promise<void>((resolve) => { finishLoad = resolve; loadStarted?.(); }),
  });
  const { models, scheduler } = setup(provider);
  const definition = model("duplicate-load", provider.id, "model", { availability: "available" });
  models.register(definition);
  const started = new Promise<void>((resolve) => { loadStarted = resolve; });
  const first = scheduler.loadModel(definition.id);
  const second = scheduler.loadModel(definition.id);
  await started;
  finishLoad?.();
  await Promise.all([first, second]);
  assert.equal(provider.loadCalls.length, 1);
});

test("different models can load concurrently while reservations remain safe", async () => {
  let active = 0;
  let peak = 0;
  const gates: Array<() => void> = [];
  let bothStarted: (() => void) | undefined;
  const started = new Promise<void>((resolve) => { bothStarted = resolve; });
  const provider = new MockProvider("provider", {
    load: () => new Promise<void>((resolve) => {
      active += 1;
      peak = Math.max(peak, active);
      gates.push(() => { active -= 1; resolve(); });
      if (active === 2) bothStarted?.();
    }),
  });
  const { models, scheduler } = setup(provider, { maxLoadedModels: 2 });
  models.register(model("concurrent-a", provider.id, "a", { availability: "available" }));
  models.register(model("concurrent-b", provider.id, "b", { availability: "available" }));
  const first = scheduler.loadModel("concurrent-a");
  const second = scheduler.loadModel("concurrent-b");
  await started;
  assert.equal(peak, 2);
  gates.forEach((finish) => finish());
  await Promise.all([first, second]);
  assert.equal(scheduler.resources.snapshot().reservedModels, 2);
});

test("load failure leaves no stale resource reservation and can be retried", async () => {
  const provider = new MockProvider("provider", { load: async () => { throw new Error("provider detail"); } });
  const { models, scheduler } = setup(provider);
  const definition = model("retry", provider.id, "model", {
    availability: "available",
    resourceRequirements: { ramBytes: 1024 },
  });
  models.register(definition);
  await assert.rejects(scheduler.loadModel(definition.id), (error: unknown) => hasCode(error, "MODEL_LOAD_FAILED"));
  assert.equal(scheduler.getState(definition.id), "FAILED");
  assert.equal(scheduler.resources.snapshot().reservedModels, 0);
  provider.setLoadBehavior(async () => undefined);
  await scheduler.loadModel(definition.id);
  assert.equal(scheduler.getState(definition.id), "LOADED");
});

test("failed unload retains conservative resource accounting and can be retried", async () => {
  let fail = true;
  const provider = new MockProvider("provider", { unload: async () => { if (fail) throw new Error("provider detail"); } });
  const { models, scheduler, providers } = setup(provider);
  const definition = model("unload-retry", provider.id, "model", {
    availability: "available",
    resourceRequirements: { ramBytes: 1024 },
  });
  models.register(definition);
  await scheduler.loadModel(definition.id);
  await assert.rejects(scheduler.unloadModel(definition.id), (error: unknown) => hasCode(error, "MODEL_UNLOAD_FAILED"));
  assert.equal(scheduler.getState(definition.id), "FAILED");
  assert.equal(scheduler.resources.snapshot().reservedModels, 1);
  await assert.rejects(providers.unregister(provider.id), /retained by model operations/);
  fail = false;
  await scheduler.unloadModel(definition.id);
  assert.equal(scheduler.getState(definition.id), "UNLOADED");
  assert.equal(scheduler.resources.snapshot().reservedModels, 0);
});

test("least-recently-used eviction selects the oldest unleased model", async () => {
  const provider = new MockProvider("provider");
  const { models, scheduler } = setup(provider, { maxLoadedModels: 2, evictionPolicy: "lru" });
  models.register(model("lru-a", provider.id, "a", { availability: "available" }));
  models.register(model("lru-b", provider.id, "b", { availability: "available" }));
  models.register(model("lru-c", provider.id, "c", { availability: "available" }));
  await scheduler.loadModel("lru-a");
  await scheduler.loadModel("lru-b");
  await scheduler.loadModel("lru-a");
  await scheduler.loadModel("lru-c");
  assert.equal(scheduler.getState("lru-a"), "LOADED");
  assert.equal(scheduler.getState("lru-b"), "UNLOADED");
  assert.equal(scheduler.getState("lru-c"), "LOADED");
});

test("active leases prevent eviction until released", async () => {
  const provider = new MockProvider("provider");
  const { models, scheduler } = setup(provider, { maxLoadedModels: 1, evictionPolicy: "lru" });
  models.register(model("leased", provider.id, "leased", { availability: "available" }));
  models.register(model("waiting", provider.id, "waiting", { availability: "available" }));
  await scheduler.loadModel("leased");
  const lease = scheduler.acquireLease("leased");
  await assert.rejects(scheduler.loadModel("waiting"), (error: unknown) => hasCode(error, "RESOURCE_BUDGET_EXCEEDED"));
  assert.equal(scheduler.getState("leased"), "LOADED");
  lease.release();
  lease.release();
  await scheduler.loadModel("waiting");
  assert.equal(scheduler.getState("leased"), "UNLOADED");
  assert.equal(scheduler.getState("waiting"), "LOADED");
});

test("concurrent unload requests share one operation and unload waits for loading", async () => {
  let finishLoad: (() => void) | undefined;
  let loadStarted: (() => void) | undefined;
  const provider = new MockProvider("provider", {
    load: () => new Promise<void>((resolve) => { finishLoad = resolve; loadStarted?.(); }),
  });
  const { models, scheduler } = setup(provider);
  models.register(model("load-unload", provider.id, "model", { availability: "available" }));
  const started = new Promise<void>((resolve) => { loadStarted = resolve; });
  const load = scheduler.loadModel("load-unload");
  const unload = scheduler.unloadModel("load-unload");
  await started;
  finishLoad?.();
  await load;
  const secondUnload = scheduler.unloadModel("load-unload");
  assert.deepEqual(await Promise.all([unload, secondUnload]), [true, true]);
  assert.equal(provider.unloadCalls.length, 1);
});

test("scheduler shutdown unloads models, reports active leases, and blocks later loads", async () => {
  const provider = new MockProvider("provider");
  const { models, scheduler } = setup(provider);
  models.register(model("shutdown-a", provider.id, "a", { availability: "available" }));
  models.register(model("shutdown-b", provider.id, "b", { availability: "available" }));
  await scheduler.loadModel("shutdown-a");
  await scheduler.loadModel("shutdown-b");
  const lease = scheduler.acquireLease("shutdown-a");
  const report = await scheduler.shutdown();
  assert.deepEqual(report.unloadedModelIds, ["shutdown-b"]);
  assert.equal(report.failures[0]?.modelId, "shutdown-a");
  await assert.rejects(scheduler.loadModel("shutdown-b"), (error: unknown) => hasCode(error, "SCHEDULER_SHUTDOWN"));
  lease.release();
  const retried = await scheduler.shutdown();
  assert.deepEqual(retried.unloadedModelIds, ["shutdown-a"]);
});

test("scheduler shutdown aborts pending provider operations and leaves no reservation", async () => {
  let startedSignal: (() => void) | undefined;
  const started = new Promise<void>((resolve) => { startedSignal = resolve; });
  const provider = new MockProvider("provider", {
    load: (_modelId, signal) => new Promise<void>((_resolve, reject) => {
      startedSignal?.();
      signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    }),
  });
  const { models, scheduler } = setup(provider);
  models.register(model("pending-load", provider.id, "model", { availability: "available" }));
  const pendingLoad = scheduler.loadModel("pending-load");
  await started;
  const shutdown = scheduler.shutdown();
  await assert.rejects(pendingLoad, (error: unknown) => hasCode(error, "SCHEDULER_SHUTDOWN"));
  const report = await shutdown;
  assert.deepEqual(report.failures, []);
  assert.equal(scheduler.resources.snapshot().reservedModels, 0);
  assert.equal(scheduler.getState("pending-load"), "FAILED");
});

test("typed lifecycle event listeners cannot break scheduler operations", async () => {
  const provider = new MockProvider("provider");
  const { models, scheduler } = setup(provider);
  models.register(model("event-model", provider.id, "model", { availability: "available" }));
  scheduler.events.on("model.loaded", () => { throw new Error("listener issue"); });
  await scheduler.loadModel("event-model");
  assert.equal(scheduler.getState("event-model"), "LOADED");
  assert.equal(scheduler.events.getListenerFailures().length, 1);
});

test("lease acquisition rejects invalid lifecycle state", () => {
  const { models, scheduler } = setup();
  models.register(model("not-loaded", "provider", "model", { availability: "available" }));
  assert.throws(() => scheduler.acquireLease("not-loaded"), (error: unknown) => hasCode(error, "INVALID_MODEL_STATE"));
});

test("provider removal is blocked while discovery is refreshing its catalog", async () => {
  let finishDiscovery: ((models: readonly ProviderModelDefinition[]) => void) | undefined;
  let discoveryStarted: (() => void) | undefined;
  const provider = new MockProvider("provider", {
    discover: () => new Promise((resolve) => {
      finishDiscovery = resolve;
      discoveryStarted?.();
    }),
  });
  const providers = new ProviderRegistry();
  providers.register(provider);
  const models = new DefaultModelRegistry(providers);
  const service = new ModelDiscoveryService(providers, models);
  const started = new Promise<void>((resolve) => { discoveryStarted = resolve; });
  const discovery = service.refreshProvider(provider.id);
  await started;
  await assert.rejects(providers.unregister(provider.id), /retained by model operations/);
  finishDiscovery?.([{ providerModelId: "discovered" }]);
  const report = await discovery;
  assert.equal(report.addedModelIds.length, 1);
});

interface MockProviderOptions {
  readonly modelListing?: boolean;
  readonly load?: (modelId: string, signal?: AbortSignal) => Promise<void>;
  readonly unload?: (modelId: string, signal?: AbortSignal) => Promise<void>;
  readonly discover?: () => Promise<readonly ProviderModelDefinition[]>;
}

class MockProvider implements InferenceProvider {
  readonly name: string;
  readonly type = "ollama" as const;
  readonly capabilities: readonly InferenceProvider["capabilities"][number][];
  readonly metadata: InferenceProvider["metadata"];
  readonly loadCalls: string[] = [];
  readonly unloadCalls: string[] = [];
  catalog: readonly ProviderModelDefinition[] = [];
  discoverFailure: Error | undefined;
  #loadBehavior: (modelId: string, signal?: AbortSignal) => Promise<void>;
  #unloadBehavior: (modelId: string, signal?: AbortSignal) => Promise<void>;
  readonly #discoverBehavior: (() => Promise<readonly ProviderModelDefinition[]>) | undefined;

  constructor(readonly id: string, options: MockProviderOptions = {}) {
    this.name = id;
    this.capabilities = options.modelListing === false ? ["text_generation"] : ["text_generation", "model_listing"];
    this.metadata = { id, name: id, type: this.type, capabilities: this.capabilities };
    this.#loadBehavior = options.load ?? (async () => undefined);
    this.#unloadBehavior = options.unload ?? (async () => undefined);
    this.#discoverBehavior = options.discover;
  }

  setLoadBehavior(behavior: (modelId: string, signal?: AbortSignal) => Promise<void>): void {
    this.#loadBehavior = behavior;
  }

  connect = async (): Promise<void> => undefined;
  healthCheck = async () => ({ status: "healthy" as const, checkedAt: new Date() });
  discoverModels = async (): Promise<readonly ProviderModelDefinition[]> => {
    if (this.discoverFailure) throw this.discoverFailure;
    return this.#discoverBehavior ? this.#discoverBehavior() : this.catalog;
  };
  loadModel = async (modelId: string, signal?: AbortSignal): Promise<void> => {
    this.loadCalls.push(modelId);
    await this.#loadBehavior(modelId, signal);
  };
  unloadModel = async (modelId: string, signal?: AbortSignal): Promise<void> => {
    this.unloadCalls.push(modelId);
    await this.#unloadBehavior(modelId, signal);
  };
  generate = async (_request: ModelRequest): Promise<ModelResponse> => ({ modelId: "mock", content: "", toolCalls: [], finishReason: "completed" });
  generateStream = async function* () {};
  dispose = async (): Promise<void> => undefined;
}

function setup(provider = new MockProvider("provider"), options: ConstructorParameters<typeof ModelScheduler>[2] = {}) {
  const providers = new ProviderRegistry();
  providers.register(provider);
  const models = new DefaultModelRegistry(providers);
  return { providers, models, scheduler: new ModelScheduler(models, providers, options) };
}

function model(
  id: string,
  providerId: string,
  providerModelId: string,
  overrides: Partial<ModelDefinition> = {},
): ModelDefinition {
  return {
    id,
    displayName: id,
    providerId,
    providerModelId,
    modelType: "unknown",
    capabilities: [],
    availability: "unknown",
    source: "manual",
    ...overrides,
  };
}

function hasCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
