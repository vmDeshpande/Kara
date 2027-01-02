import { resolve } from "node:path";
import { z } from "zod";
import { ModelDefinitionSchema } from "../config/schemas/model.schema.js";
import { PersonaConfigurationSchema } from "../config/schemas/persona.schema.js";
import { DEFAULT_PERSONA } from "../persona/default-persona.js";
import { InferenceProviderConfigurationSchema } from "../config/schemas/provider.schema.js";
import { MemoryContextConfigurationSchema } from "../config/schemas/memory.schema.js";
import { InvalidConfigurationError } from "../core/errors/index.js";

const ConfigSchema = z.object({
  host: z.string().min(1).default("127.0.0.1"),
  port: z.number().int().min(0).max(65_535).default(4318),
  databasePath: z.string().trim().min(1),
  logLevel: z.enum(["silent", "error", "warn", "info", "debug"]).default("info"),
  websocketPath: z.string().regex(/^\/[a-zA-Z0-9/_-]+$/).default("/api/v1/stream"),
  websocketMaxPayloadBytes: z.number().int().positive().max(12_000_000).default(6_000_000),
  websocketMaxConnections: z.number().int().positive().max(512).default(64),
  websocketMaxRequestsPerConnection: z.number().int().positive().max(32).default(4),
  requestBodyLimitBytes: z.number().int().positive().max(10_485_760).default(6_000_000),
  maxConcurrentHttpRequests: z.number().int().positive().max(1024).default(64),
  screenCaptureEnabled: z.boolean().default(false),
  screenCaptureMaxConcurrent: z.number().int().positive().max(8).default(2),
  workflows: z.object({
    enabled: z.boolean().default(true),
    maxConcurrent: z.number().int().positive().max(32).default(4),
    tickMs: z.number().int().positive().max(3_600_000).default(30_000),
    maxSteps: z.number().int().positive().max(12).default(12),
    maxOutputCharacters: z.number().int().positive().max(1_000_000).default(32_768),
  }).strict().default({ enabled: true, maxConcurrent: 4, tickMs: 30_000, maxSteps: 12, maxOutputCharacters: 32_768 }),
  voice: z.object({
    enabled: z.boolean().default(true),
    sttProviderId: z.string().min(1).optional(),
    ttsProviderId: z.string().min(1).optional(),
    maxRecordingMs: z.number().int().positive().max(300_000).default(60_000),
    maxAudioBytes: z.number().int().positive().max(25_000_000).default(10_000_000),
    maxConcurrentOperations: z.number().int().positive().max(8).default(2),
    language: z.string().min(2).max(35).optional(),
    speechSpeed: z.number().min(0.5).max(2).default(1),
  }).strict().default({ enabled: true, maxRecordingMs: 60_000, maxAudioBytes: 10_000_000, maxConcurrentOperations: 2, speechSpeed: 1 }),
  voiceProviders: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    baseUrl: z.string().url().refine((value) => { const url = new URL(value); return url.protocol === "http:" || url.protocol === "https:"; }),
    apiKeyEnv: z.string().min(1).optional(),
    apiKey: z.string().min(1).optional(),
    sttModelId: z.string().min(1).optional(),
    ttsModelId: z.string().min(1).optional(),
  }).strict()).default([]),
  corsOrigins: z.array(z.string().url()).default(["http://localhost:5173", "http://127.0.0.1:5173"]),
  conversation: z.object({ maxToolCallsPerTurn: z.number().int().min(1).max(200).default(30), maxToolCallIterations: z.number().int().min(1).max(64).default(12), maxAgentDurationMs: z.number().int().min(1_000).max(600_000).default(300_000), maxConsecutiveFailures: z.number().int().min(1).max(10).default(3) }).strict().default({ maxToolCallsPerTurn: 30, maxToolCallIterations: 12, maxAgentDurationMs: 300_000, maxConsecutiveFailures: 3 }),
  toolPermissionAllowlist: z.record(z.string().min(1), z.array(z.string().regex(/^[a-z][a-z0-9_-]*:[a-z][a-z0-9._-]*$/))).default({}),
  memoryContext: MemoryContextConfigurationSchema.default({ enabled: false, maxMemories: 6, minimumRelevance: 0 }),
  persona: PersonaConfigurationSchema,
  providers: z.array(InferenceProviderConfigurationSchema),
  models: z.array(ModelDefinitionSchema),
}).strict();
export type BackendApplicationConfig = z.output<typeof ConfigSchema>;
export type BackendEnvironment = Readonly<Record<string, string | undefined>>;

export function loadApplicationConfig(environment: BackendEnvironment = process.env): BackendApplicationConfig {
  try {
    const parsed = ConfigSchema.safeParse({
      host: environment.KARA_HOST ?? "127.0.0.1",
      port: numberEnv(environment.KARA_PORT, 4318),
      databasePath: environment.KARA_DATABASE_PATH === ":memory:" ? ":memory:" : resolve(environment.KARA_DATABASE_PATH ?? "data/kara.sqlite"),
      logLevel: environment.KARA_LOG_LEVEL ?? "info",
      websocketPath: environment.KARA_WEBSOCKET_PATH ?? "/api/v1/stream",
      websocketMaxPayloadBytes: numberEnv(environment.KARA_WS_MAX_PAYLOAD_BYTES, 6_000_000),
      websocketMaxConnections: numberEnv(environment.KARA_WS_MAX_CONNECTIONS, 64),
      websocketMaxRequestsPerConnection: numberEnv(environment.KARA_WS_MAX_REQUESTS_PER_CONNECTION, 4),
      requestBodyLimitBytes: numberEnv(environment.KARA_REQUEST_BODY_LIMIT_BYTES, 6_000_000),
      maxConcurrentHttpRequests: numberEnv(environment.KARA_MAX_CONCURRENT_HTTP_REQUESTS, 64),
      screenCaptureEnabled: booleanEnv(environment.KARA_SCREEN_CAPTURE_ENABLED, false),
      screenCaptureMaxConcurrent: numberEnv(environment.KARA_SCREEN_CAPTURE_MAX_CONCURRENT, 2),
      workflows: jsonEnv(environment.KARA_WORKFLOWS_JSON, { enabled: true, maxConcurrent: 4, tickMs: 30_000, maxSteps: 12, maxOutputCharacters: 32_768 }),
      voice: jsonEnv(environment.KARA_VOICE_JSON, { enabled: true, maxRecordingMs: 60_000, maxAudioBytes: 10_000_000, maxConcurrentOperations: 2, speechSpeed: 1 }),
      voiceProviders: jsonEnv(environment.KARA_VOICE_PROVIDERS_JSON, []),
      corsOrigins: environment.KARA_CORS_ORIGINS ? environment.KARA_CORS_ORIGINS.split(",").map((origin) => origin.trim()) : undefined,
      conversation: {
        maxToolCallsPerTurn: numberEnv(environment.KARA_MAX_TOOL_CALLS_PER_TURN, 30),
        maxToolCallIterations: numberEnv(environment.KARA_MAX_TOOL_CALL_ITERATIONS, 12),
        maxAgentDurationMs: numberEnv(environment.KARA_AGENT_MAX_DURATION_MS, 300_000),
        maxConsecutiveFailures: numberEnv(environment.KARA_AGENT_MAX_CONSECUTIVE_FAILURES, 3),
      },
      toolPermissionAllowlist: jsonEnv(environment.KARA_TOOL_PERMISSION_ALLOWLIST_JSON, {}),
      memoryContext: jsonEnv(environment.KARA_MEMORY_CONTEXT_JSON, { enabled: false }),
      persona: jsonEnv(environment.KARA_PERSONA_JSON, DEFAULT_PERSONA),
      providers: jsonEnv(environment.KARA_PROVIDERS_JSON, []),
      models: jsonEnv(environment.KARA_MODELS_JSON, []),
    });
    if (!parsed.success) throw new InvalidConfigurationError("application-config", "Backend environment configuration is invalid.");
    return parsed.data;
  } catch (error) {
    if (error instanceof InvalidConfigurationError) throw error;
    throw new InvalidConfigurationError("application-config", "Backend environment configuration contains invalid JSON or values.");
  }
}

function numberEnv(raw: string | undefined, fallback: number): number { if (raw === undefined) return fallback; const value = Number(raw); if (!Number.isFinite(value)) throw new Error("invalid numeric environment value"); return value; }
function booleanEnv(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new Error("invalid boolean environment value");
}
function jsonEnv<T>(raw: string | undefined, fallback: T): T { return raw === undefined ? fallback : JSON.parse(raw) as T; }
