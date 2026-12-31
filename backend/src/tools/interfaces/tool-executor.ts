import type { ToolExecutionContext, ToolExecutionResult } from "../../core/types/index.js";
import type { ToolDefinition } from "../types/tool-definition.js";

export interface ToolExecutor {
  execute<TInput, TOutput>(
    tool: ToolDefinition<TInput, TOutput>,
    input: unknown,
    context: ToolExecutionContext,
  ): Promise<ToolExecutionResult<TOutput>>;
}
