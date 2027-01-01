export const MODEL_CAPABILITIES = [
  "conversation",
  "tool_calling",
  "vision",
  "coding",
  "reasoning",
  "structured_output",
  "streaming",
  "summarization",
  "embedding",
  "speech_to_text",
  "text_to_speech",
] as const;
export type ModelCapability = (typeof MODEL_CAPABILITIES)[number];

export const MODEL_TYPES = ["language", "embedding", "vision", "audio", "multimodal", "unknown"] as const;
export type ModelType = (typeof MODEL_TYPES)[number];
export type ModelAvailability = "available" | "unavailable" | "unknown";
export type ModelConfigurationSource = "manual" | "discovery";

export interface ModelResourceRequirements {
  readonly ramBytes?: number;
  readonly vramBytes?: number;
  readonly cpuCores?: number;
}

export interface ModelGenerationDefaults {
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
}

export interface ModelDefinition {
  /** Kara-global identifier, independent of the provider's model identifier. */
  readonly id: string;
  readonly displayName: string;
  readonly providerId: string;
  readonly providerModelId: string;
  readonly modelType: ModelType;
  /** Capabilities configured by a user or plugin. */
  readonly capabilities: readonly ModelCapability[];
  /** Capabilities that have been explicitly verified. */
  readonly verifiedCapabilities?: readonly ModelCapability[];
  /** Explicit provider/model configuration; vision capability alone is insufficient. */
  readonly imageInput?: boolean;
  readonly multipleImageInput?: boolean;
  readonly supportedImageFormats?: readonly ("image/png" | "image/jpeg")[];
  readonly maxImages?: number;
  readonly contextWindow?: number;
  readonly resourceRequirements?: ModelResourceRequirements;
  readonly generationDefaults?: ModelGenerationDefaults;
  readonly availability: ModelAvailability;
  readonly source: ModelConfigurationSource;
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

/** Provider catalog data; it is not a Kara registry definition. */
export interface ProviderModelDefinition {
  readonly providerModelId: string;
  readonly displayName?: string;
  readonly contextWindow?: number;
  readonly verifiedCapabilities?: readonly ModelCapability[];
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

export type ConversationRole = "system" | "user" | "assistant" | "tool";

export interface ModelMessage {
  readonly role: ConversationRole;
  readonly content: string;
  readonly name?: string;
  readonly toolCallId?: string;
  readonly toolCalls?: readonly ModelToolCall[];
  readonly images?: readonly import("../../vision/types.js").VisionImageInput[];
}

export interface ModelRequest {
  readonly modelId: string;
  readonly messages: readonly ModelMessage[];
  readonly requiredCapabilities?: readonly ModelCapability[];
  readonly tools?: readonly ModelToolDescriptor[];
  readonly temperature?: number;
  readonly maxOutputTokens?: number;
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface ModelToolDescriptor {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface ModelToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

export interface ModelToolCallDelta {
  readonly index: number;
  readonly id?: string;
  readonly name?: string;
  readonly argumentsFragment?: string;
}

export interface ModelUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface ModelResponse {
  readonly modelId: string;
  readonly content: string;
  readonly toolCalls: readonly ModelToolCall[];
  readonly finishReason: "completed" | "tool_calls" | "length" | "cancelled" | "unknown";
  readonly usage?: ModelUsage;
}

export interface ModelResponseChunk {
  readonly modelId: string;
  readonly content: string;
  readonly done: boolean;
  readonly toolCalls?: readonly ModelToolCall[];
  readonly toolCallDeltas?: readonly ModelToolCallDelta[];
}

export interface ModelRoutingRequest {
  readonly requiredCapabilities: readonly ModelCapability[];
  readonly preferredCapabilities?: readonly ModelCapability[];
  readonly preferredModelIds?: readonly string[];
  readonly preferredProviderIds?: readonly string[];
  readonly excludedModelIds?: readonly string[];
  readonly streaming?: boolean;
  readonly imageCount?: number;
  readonly imageFormats?: readonly ("image/png" | "image/jpeg")[];
}
