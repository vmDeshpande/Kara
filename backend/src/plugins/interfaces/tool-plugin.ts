import type { Plugin, ToolExecutionContext, ToolExecutionResult } from "../../core/types/index.js";
import type { ToolDefinition } from "../../tools/types/tool-definition.js";

export interface ToolPlugin extends Plugin {
  listTools(): readonly ToolDefinition[];
  executeTool(
    toolName: string,
    input: unknown,
    context: ToolExecutionContext,
  ): Promise<ToolExecutionResult<unknown>>;
}
