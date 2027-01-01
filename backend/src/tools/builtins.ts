import { z } from "zod";
import type { ToolDefinition } from "./types/tool-definition.js";
import { ToolRegistry } from "./tool-registry.js";

export function createCalculatorTool(): ToolDefinition {
  const schema = z.object({ operation: z.enum(["add", "subtract", "multiply", "divide"]), left: z.number().finite(), right: z.number().finite() }).strict();
  return { id: "kara.calculator", name: "calculator", description: "Perform a basic arithmetic operation on two finite numbers.", inputSchema: schema, requiredPermissions: [], async execute(input) {
    const { operation, left, right } = schema.parse(input);
    if (operation === "divide" && right === 0) return { ok: false, error: { code: "DIVISION_BY_ZERO", message: "Cannot divide by zero." } };
    const data = operation === "add" ? left + right : operation === "subtract" ? left - right : operation === "multiply" ? left * right : left / right;
    if (!Number.isFinite(data)) return { ok: false, error: { code: "NON_FINITE_RESULT", message: "The result is not finite." } };
    return { ok: true, data: { result: data } };
  } };
}
export function createDateTimeTool(clock: () => Date = () => new Date()): ToolDefinition {
  const schema = z.object({}).strict();
  return { id: "kara.datetime", name: "current_datetime", description: "Return the current system date and time with timezone information.", inputSchema: schema, requiredPermissions: [], async execute() {
    const date = clock(); return { ok: true, data: { iso: date.toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, offsetMinutes: date.getTimezoneOffset() } };
  } };
}
export function createBuiltinToolRegistry(clock?: () => Date) {
  const registry = new ToolRegistry();
  registry.register(createCalculatorTool());
  registry.register(createDateTimeTool(clock));
  return registry;
}
