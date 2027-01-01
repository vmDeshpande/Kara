import type { ModelToolCall } from "../core/types/index.js";
import type { ToolDefinition } from "./types/tool-definition.js";
import { ToolRegistry } from "./tool-registry.js";
import { ToolRegistryError } from "./tool-errors.js";

export class ToolValidator {
  constructor(private readonly registry: ToolRegistry, private readonly maxInputBytes = 32_768) {}
  validate(call: ModelToolCall): { tool: ToolDefinition; input: unknown } {
    if (!call || typeof call.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(call.id)) throw new ToolRegistryError("INVALID_TOOL_ARGUMENTS", "Tool call ID is invalid.");
    if (typeof call.name !== "string") throw new ToolRegistryError("UNKNOWN_TOOL", "Tool name is invalid.");
    const tool = this.registry.getByName(call.name);
    if (!tool) throw new ToolRegistryError("UNKNOWN_TOOL", "Requested tool is not registered.");
    const encoded = JSON.stringify(call.arguments);
    if (encoded === undefined || Buffer.byteLength(encoded) > this.maxInputBytes) throw new ToolRegistryError("INPUT_TOO_LARGE", "Tool input exceeds the configured limit.", tool.id);
    const parsed = tool.inputSchema.safeParse(call.arguments);
    if (!parsed.success) throw new ToolRegistryError("INVALID_TOOL_ARGUMENTS", "Tool arguments do not match the declared schema.", tool.id);
    return { tool, input: parsed.data };
  }
}
