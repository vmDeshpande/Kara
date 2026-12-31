import { InferenceProviderError, InvalidConfigurationError, KaraError } from "../core/errors/index.js";
import type { ModelDefinition } from "../core/types/index.js";
import { ProviderModelCatalogEntrySchema } from "../config/schemas/model.schema.js";
import type { ProviderRegistry } from "../providers/provider-registry.js";
import type { DefaultModelRegistry } from "./model-registry.js";

export interface ModelDiscoveryReport {
  readonly providerId: string;
  readonly supported: boolean;
  readonly discoveredModelIds: readonly string[];
  readonly addedModelIds: readonly string[];
  readonly updatedModelIds: readonly string[];
  readonly markedUnavailableModelIds: readonly string[];
  readonly error?: KaraError;
}

export class ModelDiscoveryService {
  constructor(
    private readonly providers: ProviderRegistry,
    private readonly models: DefaultModelRegistry,
  ) {}

  async refreshProvider(providerId: string): Promise<ModelDiscoveryReport> {
    const provider = this.providers.get(providerId);
    if (!provider) {
      return {
        providerId,
        supported: false,
        discoveredModelIds: [],
        addedModelIds: [],
        updatedModelIds: [],
        markedUnavailableModelIds: [],
        error: new InvalidConfigurationError("model-discovery", `Provider '${providerId}' is not registered.`),
      };
    }
    const releaseProvider = this.providers.retain(providerId);
    if (!releaseProvider) {
      return {
        providerId,
        supported: false,
        discoveredModelIds: [],
        addedModelIds: [],
        updatedModelIds: [],
        markedUnavailableModelIds: [],
        error: new InvalidConfigurationError("model-discovery", `Provider '${providerId}' is being removed.`),
      };
    }
    try {
    if (!provider.capabilities.includes("model_listing")) {
      return {
        providerId,
        supported: false,
        discoveredModelIds: [],
        addedModelIds: [],
        updatedModelIds: [],
        markedUnavailableModelIds: [],
        error: new InferenceProviderError(providerId, "UNSUPPORTED_OPERATION", "Provider does not support model listing.", "list models"),
      };
    }

    let catalog: Awaited<ReturnType<typeof provider.discoverModels>>;
    try {
      catalog = await provider.discoverModels();
    } catch (error) {
      return {
        providerId,
        discoveredModelIds: [],
        addedModelIds: [],
        updatedModelIds: [],
        markedUnavailableModelIds: [],
        error: error instanceof KaraError
          ? error
          : new InferenceProviderError(providerId, "PROVIDER_FAILURE", "Provider model discovery failed.", "list models"),
        supported: !(error instanceof KaraError && error.code === "UNSUPPORTED_OPERATION"),
      };
    }

    const validated = [] as Array<ReturnType<typeof ProviderModelCatalogEntrySchema.parse>>;
    const discoveredProviderIds = new Set<string>();
    try {
      for (const entry of catalog) {
        const result = ProviderModelCatalogEntrySchema.safeParse(entry);
        if (!result.success) throw new InvalidConfigurationError("model-discovery", "Provider returned invalid model metadata.");
        if (discoveredProviderIds.has(result.data.providerModelId)) {
          throw new InvalidConfigurationError("model-discovery", "Provider returned duplicate model identifiers.");
        }
        discoveredProviderIds.add(result.data.providerModelId);
        validated.push(result.data);
      }
    } catch (error) {
      return {
        providerId,
        supported: true,
        discoveredModelIds: [],
        addedModelIds: [],
        updatedModelIds: [],
        markedUnavailableModelIds: [],
        error: error instanceof KaraError ? error : new InvalidConfigurationError("model-discovery", "Provider model metadata could not be validated."),
      };
    }

    const addedModelIds: string[] = [];
    const updatedModelIds: string[] = [];
    const discoveredByProviderId = new Set(validated.map(({ providerModelId }) => providerModelId));
    const markedUnavailableModelIds: string[] = [];

    for (const catalogModel of validated) {
      if (this.models.findByProviderModel(providerId, catalogModel.providerModelId)) continue;
      const generatedId = makeInternalModelId(providerId, catalogModel.providerModelId);
      if (this.models.get(generatedId)) {
        return {
          providerId,
          supported: true,
          discoveredModelIds: [],
          addedModelIds: [],
          updatedModelIds: [],
          markedUnavailableModelIds: [],
          error: new InvalidConfigurationError("model-discovery", "Generated model identifier conflicts with an existing model."),
        };
      }
    }

    for (const existing of this.models.list().filter((model) => model.providerId === providerId)) {
      if (!discoveredByProviderId.has(existing.providerModelId) && existing.availability !== "unavailable") {
        this.models.update(existing.id, { availability: "unavailable" });
        markedUnavailableModelIds.push(existing.id);
      }
    }

    for (const catalogModel of validated) {
      const existing = this.models.findByProviderModel(providerId, catalogModel.providerModelId);
      if (existing) {
        const updates: Partial<Omit<ModelDefinition, "id">> = {
          availability: "available",
          ...(existing.source === "discovery" && catalogModel.displayName !== undefined ? { displayName: catalogModel.displayName } : {}),
          ...(existing.source === "discovery" && catalogModel.contextWindow !== undefined ? { contextWindow: catalogModel.contextWindow } : {}),
          ...(existing.source === "discovery" && catalogModel.verifiedCapabilities !== undefined ? { verifiedCapabilities: catalogModel.verifiedCapabilities } : {}),
          ...(existing.source === "discovery" && catalogModel.metadata !== undefined ? { metadata: catalogModel.metadata } : {}),
        };
        this.models.update(existing.id, updates);
        updatedModelIds.push(existing.id);
        continue;
      }
      const id = makeInternalModelId(providerId, catalogModel.providerModelId);
      const model: ModelDefinition = {
        id,
        displayName: catalogModel.displayName ?? catalogModel.providerModelId,
        providerId,
        providerModelId: catalogModel.providerModelId,
        modelType: "unknown",
        capabilities: [],
        ...(catalogModel.verifiedCapabilities === undefined ? {} : { verifiedCapabilities: catalogModel.verifiedCapabilities }),
        ...(catalogModel.contextWindow === undefined ? {} : { contextWindow: catalogModel.contextWindow }),
        availability: "available",
        source: "discovery",
        ...(catalogModel.metadata === undefined ? {} : { metadata: catalogModel.metadata }),
      };
      this.models.register(model);
      addedModelIds.push(id);
    }

    return {
      providerId,
      supported: true,
      discoveredModelIds: validated.map((model) => this.models.findByProviderModel(providerId, model.providerModelId)?.id
        ?? makeInternalModelId(providerId, model.providerModelId)),
      addedModelIds,
      updatedModelIds,
      markedUnavailableModelIds,
    };
    } finally {
      releaseProvider();
    }
  }

  async refreshAll(): Promise<readonly ModelDiscoveryReport[]> {
    return Promise.all(this.providers.list().map(({ id }) => this.refreshProvider(id)));
  }
}

export function makeInternalModelId(providerId: string, providerModelId: string): string {
  return `provider:${encodeURIComponent(providerId)}:model:${encodeURIComponent(providerModelId)}`;
}
