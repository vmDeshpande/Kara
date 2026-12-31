import { z } from "zod";

const safeBaseUrl = z.string().url().refine((value) => {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:")
      && parsed.username.length === 0
      && parsed.password.length === 0
      && parsed.search.length === 0
      && parsed.hash.length === 0;
  } catch {
    return false;
  }
}, "Base URL must use HTTP(S) and must not contain credentials, query parameters, or fragments.");

const providerConnectionFields = {
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i),
  name: z.string().min(1),
  baseUrl: safeBaseUrl,
  timeoutMs: z.number().int().positive().max(600_000).default(30_000),
};

export const OllamaProviderConfigurationSchema = z.object({
  ...providerConnectionFields,
  type: z.literal("ollama"),
}).strict();

export const OpenAICompatibleProviderConfigurationSchema = z.object({
  ...providerConnectionFields,
  type: z.literal("openai-compatible"),
  apiKey: z.string().min(1).optional(),
  apiKeyEnv: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).default("OPENAI_COMPATIBLE_API_KEY"),
}).strict();

export const InferenceProviderConfigurationSchema = z.discriminatedUnion("type", [
  OllamaProviderConfigurationSchema,
  OpenAICompatibleProviderConfigurationSchema,
]);

export type OllamaProviderConfiguration = z.output<typeof OllamaProviderConfigurationSchema>;
export type OpenAICompatibleProviderConfiguration = z.output<typeof OpenAICompatibleProviderConfigurationSchema>;
export type InferenceProviderConfiguration = z.output<typeof InferenceProviderConfigurationSchema>;

export const ProviderConfigurationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  enabled: z.boolean().default(true),
  settings: z.record(z.string(), z.unknown()).default({}),
});

export type ProviderConfigurationInput = z.input<typeof ProviderConfigurationSchema>;
export type ValidatedProviderConfiguration = z.output<typeof ProviderConfigurationSchema>;
