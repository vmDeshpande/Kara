import type { KaraDatabase } from "../database/database.js";
import type { DefaultModelRegistry } from "./model-registry.js";
import type { ModelScheduler } from "./model-scheduler.js";
import type { ProviderRegistry } from "../providers/provider-registry.js";
import { KaraError } from "../core/errors/index.js";

const ACTIVE_MODEL_KEY = "active_model_id";

export class ActiveModelManager {
  readonly #database: KaraDatabase;
  readonly #models: DefaultModelRegistry;
  readonly #providers: ProviderRegistry;
  readonly #scheduler: ModelScheduler;
  #activeModelId: string | undefined;

  constructor(database: KaraDatabase, models: DefaultModelRegistry, providers: ProviderRegistry, scheduler: ModelScheduler) {
    this.#database = database;
    this.#models = models;
    this.#providers = providers;
    this.#scheduler = scheduler;
    const row = database.client.prepare("SELECT value FROM application_settings WHERE key=?").get(ACTIVE_MODEL_KEY) as { value: string } | undefined;
    if (row) {
      const model = models.get(row.value);
      if (model) this.#activeModelId = model.id;
    }
  }

  get activeModelId(): string | undefined { return this.#activeModelId; }

  getActive(): ReturnType<DefaultModelRegistry["get"]> {
    return this.#activeModelId ? this.#models.get(this.#activeModelId) : undefined;
  }

  select(modelId: string): NonNullable<ReturnType<DefaultModelRegistry["get"]>> {
    const model = this.#models.get(modelId);
    if (!model) throw new KaraError("Selected model is not registered.", "MODEL_UNAVAILABLE", { component: "active-model", resourceId: modelId });
    if (model.availability !== "available") throw new KaraError("Selected model is unavailable.", "MODEL_UNAVAILABLE", { component: "active-model", resourceId: modelId });
    if (!this.#providers.get(model.providerId)) throw new KaraError("Selected model provider is unavailable.", "PROVIDER_CONNECTION_FAILED", { component: "active-model", resourceId: modelId });
    if (!this.#scheduler.assessLoad(modelId).admissible) throw new KaraError("Selected model cannot be admitted with the current resource budget.", "RESOURCE_BUDGET_EXCEEDED", { component: "active-model", resourceId: modelId });
    this.#database.client.prepare("INSERT INTO application_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(ACTIVE_MODEL_KEY, modelId);
    this.#activeModelId = modelId;
    return model;
  }

  clear(): void {
    this.#database.client.prepare("DELETE FROM application_settings WHERE key=?").run(ACTIVE_MODEL_KEY);
    this.#activeModelId = undefined;
  }

  validateForRequest(requiredCapabilities: readonly string[]): string | undefined {
    if (!this.#activeModelId) return undefined;
    const model = this.#models.get(this.#activeModelId);
    if (!model || model.availability !== "available") return undefined;
    const verified = new Set(model.verifiedCapabilities ?? []);
    if (requiredCapabilities.every((capability) => verified.has(capability as never))) return model.id;
    return undefined;
  }
}
