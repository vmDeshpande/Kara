import { z } from "zod";
import { MODEL_CAPABILITIES } from "../../core/types/index.js";
import { VisionImagesSchema } from "../../vision/image-input.js";

export const ModelSelectionPolicySchema = z.object({
  selectionPolicy: z.enum(["preferences-first", "capabilities-first", "priority-first"]).default("preferences-first"),
  preferredModelIds: z.array(z.string().min(1)).default([]),
  preferredProviderIds: z.array(z.string().min(1)).default([]),
  modelPriorities: z.record(z.string(), z.number()).default({}),
  providerPriorities: z.record(z.string(), z.number()).default({}),
  capabilityPriorities: z.record(z.string(), z.number()).default({}),
}).strict();

export const OrchestrationRequestSchema = z.object({
  requestId: z.string().min(1).optional(),
  messages: z.array(z.object({
    role: z.enum(["system", "user", "assistant", "tool"]),
    content: z.string(),
    name: z.string().optional(),
    toolCallId: z.string().min(1).optional(),
    toolCalls: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), arguments: z.record(z.string(), z.unknown()) }).strict()).optional(),
    images: VisionImagesSchema,
  }).strict()).min(1),
  requiredCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).default([]),
  imageCount: z.number().int().positive().max(4).optional(),
  imageFormats: z.array(z.enum(["image/png", "image/jpeg"])).optional(),
  preferredCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).default([]),
  preferredModelIds: z.array(z.string().min(1)).default([]),
  preferredProviderIds: z.array(z.string().min(1)).default([]),
  tools: z.array(z.object({
    name: z.string().min(1),
    description: z.string(),
    inputSchema: z.record(z.string(), z.unknown()),
  }).strict()).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().max(600_000).optional(),
  idempotent: z.boolean().default(false),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
}).strict();

export const OrchestrationConfigurationSchema = z.object({
  requestTimeoutMs: z.number().int().positive().max(600_000).default(120_000),
  delegationTimeoutMs: z.number().int().positive().max(600_000).default(60_000),
  maxDelegationDepth: z.number().int().min(0).max(8).default(1),
  fallback: z.object({
    maxRetries: z.number().int().min(0).max(5).default(0),
    allowNonIdempotent: z.boolean().default(false),
    retryableErrorCodes: z.array(z.enum([
      "PROVIDER_CONNECTION_FAILED",
      "MODEL_UNAVAILABLE",
      "UNSUPPORTED_OPERATION",
      "TIMEOUT",
      "PROVIDER_FAILURE",
      "MODEL_LOAD_FAILED",
      "MODEL_UNLOAD_FAILED",
    ])).default([
      "PROVIDER_CONNECTION_FAILED",
      "MODEL_UNAVAILABLE",
      "UNSUPPORTED_OPERATION",
      "TIMEOUT",
      "PROVIDER_FAILURE",
      "MODEL_LOAD_FAILED",
    ]),
  }).strict().default({ maxRetries: 0, allowNonIdempotent: false, retryableErrorCodes: [
    "PROVIDER_CONNECTION_FAILED", "MODEL_UNAVAILABLE", "UNSUPPORTED_OPERATION", "TIMEOUT", "PROVIDER_FAILURE", "MODEL_LOAD_FAILED",
  ] }),
}).strict();

export const SpecialistTaskSchema = z.enum(["conversation", "reasoning", "coding", "vision"]);

export type ModelSelectionPolicyConfiguration = z.output<typeof ModelSelectionPolicySchema>;
export type OrchestrationRequest = z.output<typeof OrchestrationRequestSchema>;
export type OrchestrationConfiguration = z.output<typeof OrchestrationConfigurationSchema>;
export type SpecialistTask = z.output<typeof SpecialistTaskSchema>;
