import type { ZodType } from "zod";
import type { ToolExecutionContext, ToolExecutionResult } from "../../core/types/index.js";

export type RetrySafety = "safe" | "unsafe" | "unknown";

export interface ToolMetadata {
  readonly requiredModelCapabilities?: readonly string[];
  readonly sideEffects?: boolean;
  readonly idempotent?: boolean;
  readonly retrySafety?: RetrySafety;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly concurrencyKey?: string;
}

export interface ToolDefinition<TInput = unknown, TOutput = unknown> {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ZodType<TInput>;
  readonly requiredPermissions: readonly string[];
  readonly metadata?: ToolMetadata;
  execute(input: TInput, context: ToolExecutionContext): Promise<ToolExecutionResult<TOutput>>;
}
