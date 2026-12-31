import { z, type ZodType } from "zod";
import type { ToolDefinition } from "../../tools/types/tool-definition.js";

export const ToolConfigurationSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().default(true),
  requiredPermissions: z.array(z.string().min(1)),
});

export const ToolDefinitionSchema = z.custom<ToolDefinition>(
  (value) => {
    if (typeof value !== "object" || value === null) return false;
    const candidate = value as Partial<ToolDefinition>;
    return typeof candidate.id === "string"
      && candidate.id.length > 0
      && typeof candidate.name === "string"
      && candidate.name.length > 0
      && typeof candidate.description === "string"
      && candidate.inputSchema !== undefined
      && typeof candidate.inputSchema === "object"
      && candidate.inputSchema !== null
      && typeof candidate.inputSchema.parse === "function"
      && Array.isArray(candidate.requiredPermissions)
      && candidate.requiredPermissions.every((permission) => typeof permission === "string" && permission.length > 0)
      && typeof candidate.execute === "function";
  },
  { message: "Value is not a valid tool definition." },
).transform((definition) => definition as ToolDefinition<unknown, unknown> & { inputSchema: ZodType<unknown> });

export type ToolConfigurationInput = z.input<typeof ToolConfigurationSchema>;
export type ValidatedToolConfiguration = z.output<typeof ToolConfigurationSchema>;
