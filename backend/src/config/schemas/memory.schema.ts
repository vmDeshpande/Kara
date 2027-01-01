import { z } from "zod";
import { MEMORY_CATEGORIES } from "../../memory/types.js";

const metadataSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).superRefine((metadata, context) => {
  for (const key of Object.keys(metadata)) {
    if (/(api.?key|token|secret|password|credential)/i.test(key)) context.addIssue({ code: "custom", path: [key], message: "Credential-like metadata keys are not allowed." });
  }
});
const contentSchema = z.string().trim().min(1).max(100_000).refine((content) => !looksLikeCredential(content), "Credential-like content cannot be stored as memory.");

export const MemoryCreateSchema = z.object({
  id: z.string().trim().min(1).optional(),
  createdAt: z.date().optional(),
  category: z.enum(MEMORY_CATEGORIES),
  content: contentSchema,
  sourceConversationId: z.string().trim().min(1).optional(),
  sourceMessageId: z.string().trim().min(1).optional(),
  importance: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  metadata: metadataSchema.optional(),
}).strict();

export const MemoryUpdateSchema = z.object({
  category: z.enum(MEMORY_CATEGORIES).optional(),
  content: contentSchema.optional(),
  sourceConversationId: z.string().trim().min(1).nullable().optional(),
  sourceMessageId: z.string().trim().min(1).nullable().optional(),
  importance: z.number().min(0).max(1).optional(),
  confidence: z.number().min(0).max(1).optional(),
  tags: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  metadata: metadataSchema.nullable().optional(),
}).strict();

export const MemoryFilterSchema = z.object({
  category: z.enum(MEMORY_CATEGORIES).optional(),
  categories: z.array(z.enum(MEMORY_CATEGORIES)).optional(),
  tags: z.array(z.string().trim().min(1).max(100)).optional(),
  state: z.enum(["active", "archived"]).optional(),
  limit: z.number().int().positive().max(500).default(100),
  offset: z.number().int().nonnegative().max(10_000_000).default(0),
}).strict();

export const MemoryConfigurationSchema = z.object({
  defaultSearchLimit: z.number().int().positive().max(100).default(8),
  maxSearchLimit: z.number().int().positive().max(500).default(40),
  deduplicateActiveContent: z.boolean().default(true),
}).strict();

export const MemoryContextConfigurationSchema = z.object({
  enabled: z.boolean().default(false),
  maxMemories: z.number().int().positive().max(40).default(6),
  minimumRelevance: z.number().min(0).max(1).default(0),
  categories: z.array(z.enum(MEMORY_CATEGORIES)).optional(),
  tags: z.array(z.string().trim().min(1).max(100)).optional(),
}).strict();

export const MemoryPluginConfigurationSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  version: z.string().trim().min(1),
  description: z.string(),
  databasePath: z.string().trim().min(1),
  defaultSearchLimit: z.number().int().positive().max(100).default(8),
  maxSearchLimit: z.number().int().positive().max(500).default(40),
  deduplicateActiveContent: z.boolean().default(true),
}).strict();

export type MemoryCreateInput = z.output<typeof MemoryCreateSchema>;
export type MemoryUpdate = z.output<typeof MemoryUpdateSchema>;
export type MemoryFilterInput = z.output<typeof MemoryFilterSchema>;
export type MemoryConfiguration = z.output<typeof MemoryConfigurationSchema>;
export type MemoryContextConfiguration = z.output<typeof MemoryContextConfigurationSchema>;
export type MemoryPluginConfiguration = z.output<typeof MemoryPluginConfigurationSchema>;
export type MemoryPluginConfigurationInput = z.input<typeof MemoryPluginConfigurationSchema>;

function looksLikeCredential(content: string): boolean {
  return /(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret|credential)\s*[:=]\s*\S+/iu.test(content)
    || /\bBearer\s+[A-Za-z0-9._~+/-]{12,}/u.test(content)
    || /\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{16,}/u.test(content);
}
