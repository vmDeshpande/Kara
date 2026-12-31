import {
  InferenceProviderError,
  InvalidConfigurationError,
  KaraError,
  ModelSchedulerError,
  ModelUnavailableError,
  OperationTimeoutError,
} from "../core/errors/index.js";
import type { ModelDefinition } from "../core/types/index.js";
import type { ProviderRegistry } from "../providers/provider-registry.js";
import type { DefaultModelRegistry } from "./model-registry.js";
import { ModelResourceBudgetSchema } from "../config/schemas/model.schema.js";
import { ModelResourceManager } from "./resource-manager.js";
import { ModelSchedulerEvents } from "./scheduler-events.js";
import type { ModelAdmissionStatus, ModelLease, ModelLifecycleState, ModelSchedulerOptions, ModelSchedulerShutdownReport } from "./scheduler-types.js";

const ALLOWED_TRANSITIONS: Readonly<Record<ModelLifecycleState, readonly ModelLifecycleState[]>> = {
  UNLOADED: ["LOADING"],
  LOADING: ["LOADED", "FAILED", "UNLOADED"],
  LOADED: ["UNLOADING"],
  UNLOADING: ["UNLOADED", "FAILED"],
  FAILED: ["LOADING", "UNLOADING"],
};

interface LeaseRecord {
  released: boolean;
}

export class ModelScheduler {
  readonly events = new ModelSchedulerEvents();
  readonly resources: ModelResourceManager;
  readonly #states = new Map<string, ModelLifecycleState>();
  readonly #lastUsed = new Map<string, number>();
  readonly #leases = new Map<string, Set<LeaseRecord>>();
  readonly #loadOperations = new Map<string, Promise<void>>();
  readonly #unloadOperations = new Map<string, Promise<boolean>>();
  readonly #providerRetains = new Map<string, () => void>();
  readonly #modelRetains = new Map<string, () => void>();
  readonly #controllers = new Set<AbortController>();
  readonly #admissionLock = new AsyncMutex();
  readonly #evictionPolicy: ModelSchedulerOptions["evictionPolicy"];
  readonly #operationTimeoutMs: number;
  #shuttingDown = false;
  #logicalClock = 0;
  #shutdownPromise: Promise<ModelSchedulerShutdownReport> | undefined;

  constructor(
    private readonly models: DefaultModelRegistry,
    private readonly providers: ProviderRegistry,
    options: ModelSchedulerOptions = {},
  ) {
    const resourceBudget = ModelResourceBudgetSchema.safeParse({
      ...options.resourceBudget,
      ...(options.maxLoadedModels === undefined ? {} : { maxLoadedModels: options.maxLoadedModels }),
    });
    if (!resourceBudget.success) {
      throw new InvalidConfigurationError("model-scheduler", resourceBudget.error.issues.map(({ message }) => message).join("; "));
    }
    this.resources = new ModelResourceManager(resourceBudget.data);
    this.#evictionPolicy = options.evictionPolicy ?? "lru";
    this.#operationTimeoutMs = options.operationTimeoutMs ?? 60_000;
    if (!Number.isInteger(this.#operationTimeoutMs) || this.#operationTimeoutMs < 1) {
      throw new InvalidConfigurationError("model-scheduler", "Operation timeout must be a positive integer.");
    }
  }

  getState(modelId: string): ModelLifecycleState | undefined {
    if (!this.models.get(modelId)) return undefined;
    return this.#states.get(modelId) ?? "UNLOADED";
  }

  listStates(): readonly { readonly modelId: string; readonly state: ModelLifecycleState }[] {
    return this.models.list().map(({ id }) => ({ modelId: id, state: this.#states.get(id) ?? "UNLOADED" }));
  }

  getLeaseCount(modelId: string): number {
    return this.#leases.get(modelId)?.size ?? 0;
  }

  assessLoad(modelId: string): ModelAdmissionStatus {
    if (this.#shuttingDown) return { admissible: false, reason: "scheduler_shutdown" };
    const model = this.models.get(modelId);
    if (!model) return { admissible: false, reason: "model_missing" };
    const provider = this.providers.get(model.providerId);
    if (!provider) return { admissible: false, reason: "provider_unavailable" };
    if (model.availability === "unavailable") return { admissible: false, reason: "model_unavailable" };
    if (model.availability === "unknown" && !provider.loadModel) return { admissible: false, reason: "model_unavailable" };
    const state = this.getState(modelId);
    if (state === "LOADED" || state === "LOADING") return { admissible: true };
    if (state === "UNLOADING") return { admissible: false, reason: "model_unloading" };
    if (state === "FAILED" && this.#modelRetains.has(modelId)) return { admissible: false, reason: "model_failed_unload" };

    let assessment = this.resources.assess(model);
    if (assessment.fits) return { admissible: true };
    if (assessment.failure === "unknown-requirements") return { admissible: false, reason: "resource_requirements_unknown" };
    if (assessment.failure === "requirements-exceed-budget" || this.#evictionPolicy === "none") {
      return { admissible: false, reason: "resource_budget_exceeded" };
    }
    const excluded = new Set<string>();
    const candidates = this.models.list()
      .filter((candidate) => candidate.id !== modelId && this.getState(candidate.id) === "LOADED" && this.getLeaseCount(candidate.id) === 0)
      .sort((left, right) => (this.#lastUsed.get(left.id) ?? 0) - (this.#lastUsed.get(right.id) ?? 0) || left.id.localeCompare(right.id));
    for (const candidate of candidates) {
      excluded.add(candidate.id);
      assessment = this.resources.assess(model, excluded);
      if (assessment.fits) return { admissible: true };
    }
    return { admissible: false, reason: "resource_budget_exceeded" };
  }

  loadModel(modelId: string): Promise<void> {
    if (this.#shuttingDown) return Promise.reject(new ModelSchedulerError(modelId, "SCHEDULER_SHUTDOWN", "Model scheduler is shutting down.", "load"));
    const inProgress = this.#loadOperations.get(modelId);
    if (inProgress) return inProgress;
    if (this.getState(modelId) === "LOADED") {
      this.touch(modelId);
      return Promise.resolve();
    }
    const unloading = this.#unloadOperations.get(modelId);
    if (unloading) return unloading.then(() => this.loadModel(modelId));

    const operation = this.performLoad(modelId);
    this.#loadOperations.set(modelId, operation);
    void operation.then(
      () => { if (this.#loadOperations.get(modelId) === operation) this.#loadOperations.delete(modelId); },
      () => { if (this.#loadOperations.get(modelId) === operation) this.#loadOperations.delete(modelId); },
    );
    return operation;
  }

  async unloadModel(modelId: string): Promise<boolean> {
    const loading = this.#loadOperations.get(modelId);
    if (loading) {
      await loading;
      return this.unloadModel(modelId);
    }
    const inProgress = this.#unloadOperations.get(modelId);
    if (inProgress) return inProgress;
    if (!this.models.get(modelId)) throw new ModelUnavailableError(modelId);

    const operation = this.#admissionLock.runExclusive(() => this.unloadOne(modelId));
    this.#unloadOperations.set(modelId, operation);
    void operation.then(
      () => { if (this.#unloadOperations.get(modelId) === operation) this.#unloadOperations.delete(modelId); },
      () => { if (this.#unloadOperations.get(modelId) === operation) this.#unloadOperations.delete(modelId); },
    );
    return operation;
  }

  acquireLease(modelId: string): ModelLease {
    if (this.getState(modelId) !== "LOADED") {
      throw new ModelSchedulerError(modelId, "INVALID_MODEL_STATE", "A lease requires a loaded model.", "acquire lease");
    }
    const record: LeaseRecord = { released: false };
    const leases = this.#leases.get(modelId) ?? new Set<LeaseRecord>();
    leases.add(record);
    this.#leases.set(modelId, leases);
    this.touch(modelId);
    return {
      modelId,
      get released() { return record.released; },
      release: () => {
        if (record.released) return;
        record.released = true;
        leases.delete(record);
        if (leases.size === 0) this.#leases.delete(modelId);
        this.touch(modelId);
      },
    };
  }

  async shutdown(): Promise<ModelSchedulerShutdownReport> {
    if (this.#shutdownPromise) return this.#shutdownPromise;
    this.#shuttingDown = true;
    for (const controller of this.#controllers) controller.abort(new Error("Scheduler shutdown."));
    const operation = this.finishShutdown();
    this.#shutdownPromise = operation;
    void operation.then(
      () => { if (this.#shutdownPromise === operation) this.#shutdownPromise = undefined; },
      () => { if (this.#shutdownPromise === operation) this.#shutdownPromise = undefined; },
    );
    return operation;
  }

  private async performLoad(modelId: string): Promise<void> {
    const model = this.models.get(modelId);
    if (!model) throw new ModelUnavailableError(modelId);
    const provider = this.providers.get(model.providerId);
    if (!provider) throw new InvalidConfigurationError("model-scheduler", `Model '${modelId}' references unavailable provider '${model.providerId}'.`);
    if (model.availability === "unavailable") throw new ModelUnavailableError(modelId);
    if (model.availability === "unknown" && !provider.loadModel) {
      throw new ModelSchedulerError(modelId, "MODEL_AVAILABILITY_UNKNOWN", "Model availability is unknown and its provider has no explicit load operation.", "load");
    }
    if (this.#modelRetains.has(modelId)) {
      throw new ModelSchedulerError(modelId, "INVALID_MODEL_STATE", "Model has a failed unload reservation; unload it successfully before loading again.", "load");
    }

    const releaseModel = this.models.retain(modelId);
    const releaseProvider = this.providers.retain(model.providerId);
    if (!releaseModel || !releaseProvider) {
      releaseModel?.();
      releaseProvider?.();
      throw new InvalidConfigurationError("model-scheduler", `Provider for model '${modelId}' is being removed.`);
    }
    this.transition(modelId, "LOADING");
    this.events.emit("model.loading", { modelId, state: "LOADING" });

    let reserved = false;
    let retainStored = false;
    try {
      await this.#admissionLock.runExclusive(async () => {
        this.ensureRunning(modelId);
        await this.ensureCapacity(model);
        this.ensureRunning(modelId);
        this.resources.reserve(model);
        this.#modelRetains.set(modelId, releaseModel);
        this.#providerRetains.set(modelId, releaseProvider);
        reserved = true;
        retainStored = true;
      });

      if (provider.loadModel) {
        await this.runProviderOperation(modelId, "load", (signal) => provider.loadModel?.(model.providerModelId, signal) ?? Promise.resolve());
        if (model.availability === "unknown") this.models.update(modelId, { availability: "available" });
      }
      this.touch(modelId);
      this.transition(modelId, "LOADED");
      this.events.emit("model.loaded", { modelId, state: "LOADED" });
    } catch (error) {
      if (reserved) this.resources.release(modelId);
      if (retainStored) {
        this.releaseRetains(modelId);
      } else {
        releaseModel();
        releaseProvider();
      }
      const state = this.getState(modelId);
      if (state === "LOADING") {
        const failure = normalizeSchedulerError(error, modelId, "load");
        this.transition(modelId, "FAILED");
        this.events.emit("model.failed", { modelId, state: "FAILED", error: failure });
        throw failure;
      }
      throw error;
    }
  }

  private async ensureCapacity(model: ModelDefinition): Promise<void> {
    let assessment = this.resources.assess(model);
    if (assessment.failure === "unknown-requirements") {
      throw new ModelSchedulerError(model.id, "RESOURCE_REQUIREMENTS_UNKNOWN", "Configured resource budgets cannot admit a model with unknown resource requirements.", "admit resources");
    }
    if (assessment.failure === "requirements-exceed-budget") {
      throw new ModelSchedulerError(model.id, "RESOURCE_BUDGET_EXCEEDED", "Model requirements exceed the configured resource budget.", "admit resources");
    }
    if (assessment.fits) return;
    if (this.#evictionPolicy === "none") {
      throw new ModelSchedulerError(model.id, "RESOURCE_BUDGET_EXCEEDED", "Model admission exceeds the configured resource budget and eviction is disabled.", "admit resources");
    }

    const candidates = this.models.list()
      .filter((candidate) => candidate.id !== model.id && this.getState(candidate.id) === "LOADED" && this.getLeaseCount(candidate.id) === 0)
      .sort((left, right) => (this.#lastUsed.get(left.id) ?? 0) - (this.#lastUsed.get(right.id) ?? 0)
        || left.id.localeCompare(right.id));
    const selected = new Set<string>();
    for (const candidate of candidates) {
      selected.add(candidate.id);
      assessment = this.resources.assess(model, selected);
      if (assessment.fits) break;
    }
    if (!assessment.fits) {
      throw new ModelSchedulerError(model.id, "RESOURCE_BUDGET_EXCEEDED", "No safe LRU eviction plan can admit this model; loaded models may be leased or required budget metadata is unavailable.", "admit resources");
    }
    for (const candidate of candidates) {
      if (!selected.has(candidate.id)) break;
      await this.unloadOne(candidate.id);
    }
    const finalAssessment = this.resources.assess(model);
    if (!finalAssessment.fits) {
      throw new ModelSchedulerError(model.id, "RESOURCE_BUDGET_EXCEEDED", "Resource availability changed while admitting this model.", "admit resources");
    }
  }

  private async unloadOne(modelId: string): Promise<boolean> {
    const model = this.models.get(modelId);
    if (!model) throw new ModelUnavailableError(modelId);
    const state = this.#states.get(modelId) ?? "UNLOADED";
    if (state === "UNLOADED") return false;
    if (state === "LOADING") {
      throw new ModelSchedulerError(modelId, "INVALID_MODEL_STATE", "Cannot unload a model while it is loading.", "unload");
    }
    if (state === "UNLOADING") {
      throw new ModelSchedulerError(modelId, "INVALID_MODEL_STATE", "Model is already unloading.", "unload");
    }
    if (this.getLeaseCount(modelId) > 0) {
      throw new ModelSchedulerError(modelId, "MODEL_IN_USE", "Model cannot be unloaded while active leases exist.", "unload");
    }

    const provider = this.providers.get(model.providerId);
    if (!provider) {
      throw new InvalidConfigurationError("model-scheduler", `Provider '${model.providerId}' is unavailable while unloading model '${modelId}'.`);
    }
    this.transition(modelId, "UNLOADING");
    this.events.emit("model.unloading", { modelId, state: "UNLOADING" });
    try {
      if (provider.unloadModel) {
        await this.runProviderOperation(modelId, "unload", (signal) => provider.unloadModel?.(model.providerModelId, signal) ?? Promise.resolve());
      }
      this.resources.release(modelId);
      this.releaseRetains(modelId);
      this.#lastUsed.delete(modelId);
      this.transition(modelId, "UNLOADED");
      this.events.emit("model.unloaded", { modelId, state: "UNLOADED" });
      return true;
    } catch (error) {
      const failure = normalizeSchedulerError(error, modelId, "unload");
      this.transition(modelId, "FAILED");
      this.events.emit("model.failed", { modelId, state: "FAILED", error: failure });
      throw failure;
    }
  }

  private async runProviderOperation(
    modelId: string,
    operation: "load" | "unload",
    callback: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    const controller = new AbortController();
    this.#controllers.add(controller);
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(timedOut
        ? new OperationTimeoutError("model-scheduler", operation, modelId)
        : new ModelSchedulerError(modelId, "SCHEDULER_SHUTDOWN", "Model operation was interrupted by scheduler shutdown.", operation));
      controller.signal.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.#operationTimeoutMs);
    });
    try {
      const pending = Promise.resolve().then(() => callback(controller.signal));
      await Promise.race([pending, interrupted]);
    } catch (error) {
      if (error instanceof KaraError) throw error;
      throw new ModelSchedulerError(modelId, operation === "load" ? "MODEL_LOAD_FAILED" : "MODEL_UNLOAD_FAILED",
        `Provider could not ${operation} the model.`, operation);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (onAbort) controller.signal.removeEventListener("abort", onAbort);
      this.#controllers.delete(controller);
    }
  }

  private transition(modelId: string, next: ModelLifecycleState): void {
    const current = this.#states.get(modelId) ?? "UNLOADED";
    if (!ALLOWED_TRANSITIONS[current].includes(next)) {
      throw new ModelSchedulerError(modelId, "INVALID_MODEL_STATE", `Invalid model lifecycle transition: ${current} -> ${next}.`, "transition");
    }
    this.#states.set(modelId, next);
  }

  private async finishShutdown(): Promise<ModelSchedulerShutdownReport> {
    await Promise.allSettled([...this.#loadOperations.values(), ...this.#unloadOperations.values()]);
    const unloadedModelIds: string[] = [];
    const failures: Array<{ modelId: string; error: KaraError }> = [];
    for (const { modelId, state } of this.listStates()) {
      if (state !== "LOADED" && !(state === "FAILED" && this.resources.hasReservation(modelId))) continue;
      try {
        if (this.getLeaseCount(modelId) > 0) {
          throw new ModelSchedulerError(modelId, "MODEL_IN_USE", "Scheduler shutdown cannot unload a model with active leases.", "shutdown");
        }
        await this.unloadModel(modelId);
        unloadedModelIds.push(modelId);
      } catch (error) {
        failures.push({ modelId, error: normalizeSchedulerError(error, modelId, "shutdown") });
      }
    }
    return { unloadedModelIds, failures };
  }

  private ensureRunning(modelId: string): void {
    if (this.#shuttingDown) {
      throw new ModelSchedulerError(modelId, "SCHEDULER_SHUTDOWN", "Model scheduler is shutting down.", "load");
    }
  }

  private touch(modelId: string): void {
    this.#logicalClock += 1;
    this.#lastUsed.set(modelId, this.#logicalClock);
  }

  private releaseRetains(modelId: string): void {
    const releaseModel = this.#modelRetains.get(modelId);
    const releaseProvider = this.#providerRetains.get(modelId);
    this.#modelRetains.delete(modelId);
    this.#providerRetains.delete(modelId);
    releaseModel?.();
    releaseProvider?.();
  }
}

function normalizeSchedulerError(error: unknown, modelId: string, operation: "load" | "unload" | "shutdown"): KaraError {
  if (error instanceof KaraError) return error;
  return new ModelSchedulerError(modelId, operation === "load" ? "MODEL_LOAD_FAILED" : "MODEL_UNLOAD_FAILED",
    `Model ${operation} failed.`, operation);
}

class AsyncMutex {
  #tail: Promise<void> = Promise.resolve();

  async runExclusive<T>(operation: () => Promise<T> | T): Promise<T> {
    let release: () => void = () => undefined;
    const next = new Promise<void>((resolve) => { release = resolve; });
    const previous = this.#tail;
    this.#tail = next;
    await previous;
    try { return await operation(); }
    finally { release(); }
  }
}
