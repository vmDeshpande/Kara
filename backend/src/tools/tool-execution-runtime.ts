import { createHash } from "node:crypto";
import type { ToolExecutionContext, ToolExecutionResult, ModelToolCall } from "../core/types/index.js";
import type { ToolApprovalProvider } from "./approval.js";
import type { ToolDefinition } from "./types/tool-definition.js";
import { ToolRegistry } from "./tool-registry.js";
import { ToolValidator } from "./tool-validator.js";
import { ToolRegistryError } from "./tool-errors.js";
import type { PluginPermissionPolicy } from "../plugins/permissions.js";

export type ToolExecutionState = "received" | "validating" | "awaiting_approval" | "authorized" | "running" | "completed" | "failed" | "denied" | "cancelled" | "timed_out";
export interface ToolExecutionRecord { readonly toolCallId: string; readonly toolId?: string; readonly state: ToolExecutionState; readonly durationMs?: number; readonly errorCode?: string; }
export interface ToolRuntimeOptions { readonly permissionPolicy?: PluginPermissionPolicy; readonly approvalProvider?: ToolApprovalProvider; readonly timeoutMs?: number; readonly maxConcurrency?: number; readonly maxInputBytes?: number; readonly maxOutputBytes?: number; readonly approvalTimeoutMs?: number; readonly requireApproval?: (tool: ToolDefinition) => boolean; readonly now?: () => number; }

export class ToolExecutionRuntime {
  readonly validator: ToolValidator;
  readonly #records = new Map<string, ToolExecutionRecord>();
  #active = 0;
  #usedCallIds = new Set<string>();
  constructor(readonly registry: ToolRegistry, private readonly options: ToolRuntimeOptions = {}) { this.validator = new ToolValidator(registry, options.maxInputBytes ?? 32_768); }
  getRecord(id: string): ToolExecutionRecord | undefined { return this.#records.get(id); }
  requiresApproval(toolName: string): boolean {
    const tool = this.registry.getByName(toolName);
    return !!tool && tool.requiredPermissions.every((permission) => this.options.permissionPolicy?.allows(tool.id, permission) ?? false) && (this.options.requireApproval?.(tool) ?? false);
  }
  async execute(call: ModelToolCall, options: { signal?: AbortSignal } = {}): Promise<ToolExecutionResult<unknown>> {
    const now = this.options.now ?? Date.now; const start = now();
    const set = (state: ToolExecutionState, tool?: ToolDefinition, errorCode?: string) => this.#records.set(call?.id ?? "", { toolCallId: call?.id ?? "", state, ...(tool ? { toolId: tool.id } : {}), ...(errorCode ? { errorCode } : {}), ...(state === "completed" || state === "failed" || state === "cancelled" || state === "timed_out" || state === "denied" ? { durationMs: now() - start } : {}) });
    set("received"); this.registry.events.emit("tool.call.received", { toolCallId: call?.id ?? "", toolName: call?.name ?? "" }); set("validating");
    if (typeof call?.id === "string" && this.#usedCallIds.has(call.id)) { set("failed", undefined, "DUPLICATE_TOOL_CALL"); return fail(new ToolRegistryError("INVALID_TOOL_ARGUMENTS", "Tool call ID has already been processed.")); }
    let tool: ToolDefinition; let input: unknown;
    try { ({ tool, input } = this.validator.validate(call)); } catch (e) { set("failed", undefined, e instanceof ToolRegistryError ? e.toolCode : "INVALID_TOOL_ARGUMENTS"); return fail(e); }
    this.#usedCallIds.add(call.id);
    this.registry.events.emit("tool.call.validated", { toolCallId: call.id, toolId: tool.id });
    if (!this.registry.isAvailable(tool.id)) { set("failed", tool, "TOOL_UNAVAILABLE"); return fail(new ToolRegistryError("TOOL_UNAVAILABLE", "Tool is currently unavailable.", tool.id)); }
    const signal = options.signal;
    if (signal?.aborted) { set("cancelled", tool); return fail(new ToolRegistryError("TOOL_CANCELLED", "Tool execution was cancelled.", tool.id)); }
    const required = tool.requiredPermissions;
    const allowed = (p: string) => this.options.permissionPolicy?.allows(tool.id, p) ?? false;
    if (required.some((p) => !allowed(p))) { set("denied", tool, "PERMISSION_DENIED"); return fail(new ToolRegistryError("PERMISSION_DENIED", "Tool permissions are not allowed by policy.", tool.id)); }
    if (this.options.requireApproval?.(tool)) {
      if (!this.options.approvalProvider) { set("denied", tool, "APPROVAL_REQUIRED"); return fail(new ToolRegistryError("APPROVAL_REQUIRED", "User approval is required.", tool.id)); }
      set("awaiting_approval", tool);
      this.registry.events.emit("tool.approval.requested", { toolCallId: call.id, toolId: tool.id });
      const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const approvalMs = this.options.approvalTimeoutMs ?? 30_000;
      let approvalTimer: ReturnType<typeof setTimeout> | undefined;
      const approvalRequest = { toolId: tool.id, toolCallId: call.id, inputDigest: digest, permissions: required, expiresAt: new Date(Date.now() + approvalMs) };
      const decision = await Promise.race([
        this.options.approvalProvider.requestApproval(approvalRequest, signal),
        new Promise<"expired">((resolve) => { approvalTimer = setTimeout(() => resolve("expired"), approvalMs); }),
      ]).finally(() => { if (approvalTimer) clearTimeout(approvalTimer); });
      if (decision === "expired") { set("denied", tool, "APPROVAL_EXPIRED"); return fail(new ToolRegistryError("APPROVAL_EXPIRED", "Tool approval expired.", tool.id)); }
      if (decision === "revoked") { set("denied", tool, "APPROVAL_REJECTED"); return fail(new ToolRegistryError("APPROVAL_REJECTED", "Tool approval was revoked.", tool.id)); }
      if (decision !== "approved") { this.registry.events.emit("tool.approval.denied", { toolCallId: call.id, toolId: tool.id }); set(decision === "cancelled" ? "cancelled" : "denied", tool, decision === "cancelled" ? "TOOL_CANCELLED" : "APPROVAL_REJECTED"); return fail(new ToolRegistryError(decision === "cancelled" ? "TOOL_CANCELLED" : "APPROVAL_REJECTED", "Tool approval was not granted.", tool.id)); }
      if (!this.options.approvalProvider.consumeApproval(approvalRequest)) { set("denied", tool, "APPROVAL_REJECTED"); return fail(new ToolRegistryError("APPROVAL_REJECTED", "Tool approval was revoked or expired.", tool.id)); }
      this.registry.events.emit("tool.approval.granted", { toolCallId: call.id, toolId: tool.id });
    }
    if (signal?.aborted) { set("cancelled", tool, "TOOL_CANCELLED"); return fail(new ToolRegistryError("TOOL_CANCELLED", "Tool execution was cancelled.", tool.id)); }
    if (!this.registry.isAvailable(tool.id)) { set("failed", tool, "TOOL_UNAVAILABLE"); return fail(new ToolRegistryError("TOOL_UNAVAILABLE", "Tool is currently unavailable.", tool.id)); }
    if (required.some((permission) => !allowed(permission))) { set("denied", tool, "PERMISSION_DENIED"); return fail(new ToolRegistryError("PERMISSION_DENIED", "Tool permissions are not allowed by policy.", tool.id)); }
    set("authorized", tool);
    if (this.#active >= (this.options.maxConcurrency ?? 4)) { set("failed", tool, "CONCURRENCY_LIMIT"); return fail(new ToolRegistryError("CONCURRENCY_LIMIT", "Tool concurrency limit was reached.", tool.id)); }
    this.#active++; set("running", tool); this.registry.events.emit("tool.execution.started", this.#records.get(call.id)!);
    const controller = new AbortController(); const onAbort = () => controller.abort(signal?.reason); signal?.addEventListener("abort", onAbort, { once: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let released = false;
    let executionSettled = false;
    const release = () => { if (!released) { released = true; this.#active--; } };
    let cancelExecution: (() => void) | undefined;
    try {
      const execution = Promise.resolve().then(() => tool.execute(input, { grantedPermissions: required.filter(allowed), signal: controller.signal })).finally(() => { executionSettled = true; release(); });
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new ToolRegistryError("TOOL_TIMEOUT", "Tool execution timed out.", tool.id)); }, this.options.timeoutMs ?? 10_000); });
      const cancelledPromise = new Promise<never>((_, reject) => { cancelExecution = () => reject(new ToolRegistryError("TOOL_CANCELLED", "Tool execution was cancelled.", tool.id)); signal?.addEventListener("abort", cancelExecution, { once: true }); });
      const result = await Promise.race([execution, timeout, cancelledPromise]);
      if (!isResult(result)) throw new ToolRegistryError("INVALID_TOOL_RESULT", "Tool returned a malformed result.", tool.id);
      const bytes = Buffer.byteLength(JSON.stringify(result));
      if (bytes > (this.options.maxOutputBytes ?? 65_536)) throw new ToolRegistryError("OUTPUT_TOO_LARGE", "Tool output exceeds the configured limit.", tool.id);
      if (!result.ok) {
        const code = /^[A-Z0-9_-]{1,64}$/.test(result.error.code) ? result.error.code : "TOOL_REPORTED_FAILURE";
        set("failed", tool, code);
        return { ok: false, error: { code, message: "Tool reported a failure." } };
      }
      set("completed", tool); this.registry.events.emit("tool.execution.completed", this.#records.get(call.id)!); return result;
    } catch (error) {
      const timedOut = error instanceof ToolRegistryError && error.toolCode === "TOOL_TIMEOUT";
      const cancelled = signal?.aborted;
      const cancelledState = !!cancelled;
      set(cancelledState ? "cancelled" : timedOut ? "timed_out" : "failed", tool, cancelledState ? "TOOL_CANCELLED" : error instanceof ToolRegistryError ? error.toolCode : "TOOL_EXECUTION_FAILED");
      this.registry.events.emit(cancelledState ? "tool.execution.cancelled" : timedOut ? "tool.execution.timed_out" : "tool.execution.failed", this.#records.get(call.id)!);
      return fail(cancelledState ? new ToolRegistryError("TOOL_CANCELLED", "Tool execution was cancelled.", tool.id) : timedOut ? error : error);
    } finally { if (timer) clearTimeout(timer); signal?.removeEventListener("abort", onAbort); if (cancelExecution) signal?.removeEventListener("abort", cancelExecution); if (executionSettled) release(); }
  }
}
function isResult(value: unknown): value is ToolExecutionResult<unknown> {
  if (!value || typeof value !== "object" || !("ok" in value) || typeof value.ok !== "boolean") return false;
  if (value.ok) return "data" in value;
  return "error" in value && !!value.error && typeof value.error === "object" && "code" in value.error && typeof value.error.code === "string" && "message" in value.error && typeof value.error.message === "string";
}
function fail(error: unknown): ToolExecutionResult<never> { return { ok: false, error: { code: error instanceof ToolRegistryError ? error.toolCode : "TOOL_EXECUTION_FAILED", message: error instanceof ToolRegistryError ? error.message : "Tool execution failed." } }; }
