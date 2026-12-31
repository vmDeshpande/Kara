import type { ModelDefinition } from "../../core/types/index.js";

export interface ModelRegistry {
  list(): readonly ModelDefinition[];
  get(modelId: string): ModelDefinition | undefined;
  register(model: ModelDefinition): void;
  update(modelId: string, updates: Partial<Omit<ModelDefinition, "id">>): ModelDefinition;
  unregister(modelId: string): boolean;
  findByProviderModel(providerId: string, providerModelId: string): ModelDefinition | undefined;
  retain(modelId: string): (() => void) | undefined;
}
