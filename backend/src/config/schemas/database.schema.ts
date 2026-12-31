import { z } from "zod";

export const DatabaseConfigurationSchema = z.object({
  databasePath: z.string().trim().min(1),
  busyTimeoutMs: z.number().int().positive().max(120_000).default(5_000),
}).strict();

export type DatabaseConfiguration = z.output<typeof DatabaseConfigurationSchema>;
export type DatabaseConfigurationInput = z.input<typeof DatabaseConfigurationSchema>;
