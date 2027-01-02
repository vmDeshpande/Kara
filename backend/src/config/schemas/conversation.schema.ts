import { z } from "zod";
import { MODEL_CAPABILITIES } from "../../core/types/index.js";
import { VisionImagesSchema } from "../../vision/image-input.js";

export const ConversationSettingsSchema = z.object({
  requiredCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).default(["conversation"]),
  preferredCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).default([]),
  preferredModelIds: z.array(z.string().trim().min(1)).default([]),
  preferredProviderIds: z.array(z.string().trim().min(1)).default([]),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().max(600_000).optional(),
}).strict();

export const ConversationConfigurationSchema = z.object({
  defaultSettings: ConversationSettingsSchema.default({ requiredCapabilities: ["conversation"], preferredCapabilities: [], preferredModelIds: [], preferredProviderIds: [] }),
  context: z.object({
    maxHistoryMessages: z.number().int().nonnegative().default(40),
    maxContextCharacters: z.number().int().positive().default(32_000),
    historyTruncation: z.enum(["recent"]).default("recent"),
  }).strict().default({ maxHistoryMessages: 40, maxContextCharacters: 32_000, historyTruncation: "recent" }),
  requestTimeoutMs: z.number().int().positive().max(600_000).default(120_000),
  maxToolCallsPerTurn: z.number().int().min(1).max(200).default(30),
  maxToolCallIterations: z.number().int().min(1).max(64).default(12),
  maxAgentDurationMs: z.number().int().min(1_000).max(600_000).default(300_000),
  maxConsecutiveFailures: z.number().int().min(1).max(10).default(3),
}).strict();

export const ConversationCreateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  settings: ConversationSettingsSchema.optional(),
}).strict();

export const ConversationUserMessageSchema = z.object({
  content: z.string().refine((value) => value.trim().length > 0, "Message content cannot be empty."),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
}).strict();

export const ConversationTurnRequestSchema = z.object({
  conversationId: z.string().trim().min(1),
  content: z.string().max(32_000),
  images: VisionImagesSchema,
  requestInstructions: z.string().optional(),
  requiredCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).optional(),
  preferredCapabilities: z.array(z.enum(MODEL_CAPABILITIES)).optional(),
  preferredModelIds: z.array(z.string().trim().min(1)).optional(),
  preferredProviderIds: z.array(z.string().trim().min(1)).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().max(600_000).optional(),
}).strict().superRefine((request, context) => {
  if (!request.content.trim() && !request.images?.length) context.addIssue({ code: "custom", path: ["content"], message: "Message text or an image is required." });
});

export type ConversationSettings = z.output<typeof ConversationSettingsSchema>;
export type ConversationConfiguration = z.output<typeof ConversationConfigurationSchema>;
export type ConversationCreateInput = z.output<typeof ConversationCreateSchema>;
export type ConversationUserMessageInput = z.output<typeof ConversationUserMessageSchema>;
export type ConversationTurnRequestInput = z.output<typeof ConversationTurnRequestSchema>;
