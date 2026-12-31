import { InvalidConfigurationError } from "../core/errors/index.js";
import type { ModelDefinition } from "../core/types/index.js";
import { ModelDefinitionSchema } from "../config/schemas/model.schema.js";
import type { ModelRegistry } from "./interfaces/model-registry.js";
import type { ProviderRegistry } from "../providers/provider-registry.js";

export class DefaultModelRegistry implements ModelRegistry {
  readonly #models = new Map<string, ModelDefinition>();
  readonly #retainers = new Map<string, number>();

  constructor(private readonly providers: ProviderRegistry) {}

  register(model: ModelDefinition): void {
    if (this.#models.has(model.id)) {
      throw new InvalidConfigurationError("model-registry", `Model '${model.id}' is already registered.`);
    }
    this.validateProvider(model.providerId);
    this.#models.set(model.id, parseModel(model));
  }

  update(modelId: string, updates: Partial<Omit<ModelDefinition, "id">>): ModelDefinition {
    const existing = this.#models.get(modelId);
    if (!existing) throw new InvalidConfigurationError("model-registry", `Model '${modelId}' is not registered.`);
    const updated = parseModel({ ...existing, ...updates, id: modelId });
    this.validateProvider(updated.providerId);
    this.#models.set(modelId, updated);
    return cloneModel(updated);
  }

  unregister(modelId: string): boolean {
    if (this.#retainers.has(modelId)) return false;
    return this.#models.delete(modelId);
  }

  get(modelId: string): ModelDefinition | undefined {
    const model = this.#models.get(modelId);
    return model === undefined ? undefined : cloneModel(model);
  }

  list(): readonly ModelDefinition[] {
    return [...this.#models.values()].map(cloneModel);
  }

  findByProviderModel(providerId: string, providerModelId: string): ModelDefinition | undefined {
    const model = [...this.#models.values()].find((candidate) => candidate.providerId === providerId
      && candidate.providerModelId === providerModelId);
    return model === undefined ? undefined : cloneModel(model);
  }

  retain(modelId: string): (() => void) | undefined {
    if (!this.#models.has(modelId)) return undefined;
    this.#retainers.set(modelId, (this.#retainers.get(modelId) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = this.#retainers.get(modelId) ?? 0;
      if (count <= 1) this.#retainers.delete(modelId);
      else this.#retainers.set(modelId, count - 1);
    };
  }

  private validateProvider(providerId: string): void {
    if (!this.providers.has(providerId)) {
      throw new InvalidConfigurationError("model-registry", `Model references unregistered provider '${providerId}'.`);
    }
  }
}

function parseModel(model: ModelDefinition): ModelDefinition {
  const result = ModelDefinitionSchema.safeParse(model);
  if (!result.success) {
    throw new InvalidConfigurationError("model-registry", result.error.issues.map(({ message }) => message).join("; "));
  }
  return cloneModel(result.data as ModelDefinition);
}

function cloneModel(model: ModelDefinition): ModelDefinition {
  return {
    ...model,
    capabilities: [...model.capabilities],
    ...(model.verifiedCapabilities === undefined ? {} : { verifiedCapabilities: [...model.verifiedCapabilities] }),
    ...(model.resourceRequirements === undefined ? {} : { resourceRequirements: { ...model.resourceRequirements } }),
    ...(model.generationDefaults === undefined ? {} : { generationDefaults: { ...model.generationDefaults } }),
    ...(model.metadata === undefined ? {} : { metadata: { ...model.metadata } }),
  };
}
