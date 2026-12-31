import type { ZodType } from "zod";
import type { ToolExecutionContext, ToolExecutionResult } from "../../core/types/index.js";

export interface ToolDefinition<TInput = unknown, TOutput = unknown> {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ZodType<TInput>;
  readonly requiredPermissions: readonly string[];
  execute(input: TInput, context: ToolExecutionContext): Promise<ToolExecutionResult<TOutput>>;
}
