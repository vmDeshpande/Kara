import type {
  ModelDefinition,
  ModelRequest,
  ModelResponse,
  ModelResponseChunk,
  ProviderCapability,
  ProviderHealth,
  ProviderMetadata,
  ProviderType,
  ProviderModelDefinition,
} from "../../core/types/index.js";

export interface InferenceProvider {
  readonly metadata: ProviderMetadata;
  readonly id: string;
  readonly name: string;
  readonly type: ProviderType;
  readonly capabilities: readonly ProviderCapability[];
  connect(): Promise<void>;
  healthCheck(): Promise<ProviderHealth>;
  discoverModels(): Promise<readonly ProviderModelDefinition[]>;
  loadModel?(providerModelId: string, signal?: AbortSignal): Promise<void>;
  generate(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse>;
  generateStream(request: ModelRequest, signal?: AbortSignal): AsyncIterable<ModelResponseChunk>;
  unloadModel?(providerModelId: string, signal?: AbortSignal): Promise<void>;
  dispose(): Promise<void>;
}
