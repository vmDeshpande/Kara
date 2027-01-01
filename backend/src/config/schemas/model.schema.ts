import { z } from "zod";
import { MODEL_CAPABILITIES, MODEL_TYPES } from "../../core/types/index.js";
import { VisionImagesSchema } from "../../vision/image-input.js";

export const ModelConfigurationSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  providerId: z.string().min(1),
  providerModelId: z.string().min(1),
  modelType: z.enum(MODEL_TYPES).default("unknown"),
  capabilities: z.array(z.enum(MODEL_CAPABILITIES)).refine((items) => new Set(items).size === items.length, {
    message: "Model capabilities must be unique.",
  }),
  contextWindow: z.number().int().positive().optional(),
  imageInput: z.boolean().optional(),
  multipleImageInput: z.boolean().optional(),
  supportedImageFormats: z.array(z.enum(["image/png", "image/jpeg"])).optional(),
  maxImages: z.number().int().positive().max(4).optional(),
  resourceRequirements: z.object({
    ramBytes: z.number().positive().optional(),
    vramBytes: z.number().positive().optional(),
    cpuCores: z.number().positive().optional(),
  }).strict().optional(),
  generationDefaults: z.object({
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().positive().optional(),
  }).strict().optional(),
  availability: z.enum(["available", "unavailable", "unknown"]).default("unknown"),
  source: z.enum(["manual", "discovery"]).default("manual"),
  enabled: z.boolean().default(true),
}).strict();

export const ModelDefinitionSchema = ModelConfigurationSchema.omit({ enabled: true }).extend({
  verifiedCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).refine((items) => new Set(items).size === items.length, {
    message: "Verified model capabilities must be unique.",
  }).default([]),
}).strict();

export const ModelResourceBudgetSchema = z.object({
  ramBytes: z.number().positive().optional(),
  vramBytes: z.number().positive().optional(),
  cpuCores: z.number().positive().optional(),
  maxLoadedModels: z.number().int().positive().optional(),
}).strict();

export const ProviderModelCatalogEntrySchema = z.object({
  providerModelId: z.string().min(1),
  displayName: z.string().min(1).optional(),
  contextWindow: z.number().int().positive().optional(),
  verifiedCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).optional(),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
}).strict();

export const ModelRequestSchema = z.object({
  modelId: z.string().min(1),
  messages: z.array(z.object({
    role: z.enum(["system", "user", "assistant", "tool"]),
    content: z.string(),
    name: z.string().optional(),
    toolCallId: z.string().min(1).optional(),
    images: VisionImagesSchema,
  })).min(1),
  requiredCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).optional(),
  tools: z.array(z.object({
    name: z.string().min(1),
    description: z.string(),
    inputSchema: z.record(z.string(), z.unknown()),
  })).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

export type ModelConfigurationInput = z.input<typeof ModelConfigurationSchema>;
export type ValidatedModelConfiguration = z.output<typeof ModelConfigurationSchema>;
