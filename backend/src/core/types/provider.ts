export type ProviderHealthStatus = "healthy" | "degraded" | "unhealthy";

export type ProviderType = "ollama" | "openai-compatible";
export type ProviderCapability = "health_check" | "model_listing" | "text_generation" | "streaming_generation" | "model_loading" | "model_unloading";

export interface ProviderMetadata {
  readonly id: string;
  readonly name: string;
  readonly type: ProviderType;
  readonly capabilities: readonly ProviderCapability[];
}

export interface ProviderHealth {
  readonly status: ProviderHealthStatus;
  readonly checkedAt: Date;
  readonly message?: string;
}
