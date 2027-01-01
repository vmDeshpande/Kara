import test from "node:test";
import assert from "node:assert/strict";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { ToolExecutionRuntime } from "../src/tools/tool-execution-runtime.js";
import { createCalculatorTool, createDateTimeTool } from "../src/tools/builtins.js";
import { z } from "zod";
import { ToolApprovalManager } from "../src/tools/approval.js";
import { createHash } from "node:crypto";

test("registry rejects duplicate IDs and names", () => {
  const registry = new ToolRegistry(); const calculator = createCalculatorTool(); registry.register(calculator);
  assert.throws(() => registry.register({ ...calculator, name: "other" }));
  assert.throws(() => registry.register({ ...calculator, id: "kara.other" }));
  assert.equal(registry.getByName("calculator")?.id, calculator.id);
  assert.equal(registry.unregister(calculator.id), true);
});

test("calculator validates arguments and computes without expression evaluation", async () => {
  const registry = new ToolRegistry(); registry.register(createCalculatorTool()); const runtime = new ToolExecutionRuntime(registry);
  assert.deepEqual(await runtime.execute({ id: "call_1", name: "calculator", arguments: { operation: "multiply", left: 6, right: 7 } }), { ok: true, data: { result: 42 } });
  const division = await runtime.execute({ id: "call_2", name: "calculator", arguments: { operation: "divide", left: 2, right: 0 } });
  assert.equal(division.ok, false);
  const invalid = await runtime.execute({ id: "call_3", name: "calculator", arguments: { operation: "add", left: "2", right: 3 } });
  assert.equal(invalid.ok, false);
});

test("default permission policy denies declared permissions", async () => {
  const registry = new ToolRegistry(); registry.register({ id: "test.secure", name: "secure", description: "Secure test tool", inputSchema: z.object({}).strict(), requiredPermissions: ["system:use"], async execute() { return { ok: true, data: {} }; } });
  const runtime = new ToolExecutionRuntime(registry);
  const result = await runtime.execute({ id: "call_secure", name: "secure", arguments: {} });
  assert.equal(result.ok, false);
  assert.equal(runtime.getRecord("call_secure")?.state, "denied");
});

test("date tool uses injected clock", async () => {
  const registry = new ToolRegistry(); registry.register(createDateTimeTool(() => new Date("2024-01-02T03:04:05.000Z")));
  const result = await new ToolExecutionRuntime(registry).execute({ id: "call_date", name: "current_datetime", arguments: {} });
  assert.equal(result.ok && (result.data as { iso: string }).iso, "2024-01-02T03:04:05.000Z");
});

test("input and output byte limits include the exact boundary", async () => {
  const input = { value: "x" };
  const inputBytes = Buffer.byteLength(JSON.stringify(input));
  const exactInputRegistry = new ToolRegistry();
  exactInputRegistry.register({ id: "test.boundary", name: "boundary", description: "Boundary", inputSchema: z.object({ value: z.string() }).strict(), requiredPermissions: [], async execute() { return { ok: true, data: { value: "x" } }; } });
  const exactInput = new ToolExecutionRuntime(exactInputRegistry, { maxInputBytes: inputBytes });
  assert.equal((await exactInput.execute({ id: "boundary_1", name: "boundary", arguments: input })).ok, true);
  const oversized = new ToolExecutionRuntime(exactInputRegistry, { maxInputBytes: inputBytes - 1 });
  assert.equal((await oversized.execute({ id: "boundary_2", name: "boundary", arguments: input })).ok, false);

  const output = { ok: true, data: { value: "x" } };
  const outputBytes = Buffer.byteLength(JSON.stringify(output));
  const exactOutput = new ToolExecutionRuntime(exactInputRegistry, { maxOutputBytes: outputBytes });
  assert.equal((await exactOutput.execute({ id: "boundary_3", name: "boundary", arguments: input })).ok, true);
  const largeOutput = new ToolExecutionRuntime(exactInputRegistry, { maxOutputBytes: outputBytes - 1 });
  assert.equal((await largeOutput.execute({ id: "boundary_4", name: "boundary", arguments: input })).ok, false);
});

test("approval decisions are call and input bound, one-shot, revocable, and expiring", async () => {
  const manager = new ToolApprovalManager();
  const request = { toolId: "test.approval", toolCallId: "approve_1", inputDigest: "digest-a", permissions: [], expiresAt: new Date(Date.now() + 1000) };
  const pending = manager.requestApproval(request);
  assert.equal(manager.approve(request.toolCallId, "different"), false);
  assert.equal(manager.approve(request.toolCallId, request.inputDigest), true);
  assert.equal(manager.approve(request.toolCallId, request.inputDigest), false);
  assert.equal(await pending, "approved");
  assert.equal(manager.revoke(request.toolCallId), true);
  assert.equal(manager.consumeApproval(request), false);

  const expiring = { ...request, toolCallId: "approve_2", expiresAt: new Date(Date.now() + 15) };
  const expiredDecision = manager.requestApproval(expiring);
  assert.equal(await expiredDecision, "expired");
  assert.equal(manager.getState(expiring.toolCallId), "expired");

  const cancellation = new AbortController();
  const cancelledRequest = { ...request, toolCallId: "approve_3" };
  const cancelled = manager.requestApproval(cancelledRequest, cancellation.signal);
  cancellation.abort();
  assert.equal(await cancelled, "cancelled");
  assert.equal(manager.getState(cancelledRequest.toolCallId), "cancelled");
});

test("runtime enforces approval grant, denial, expiry and revocation before invoking code", async () => {
  let runs = 0;
  const registry = new ToolRegistry(); registry.register({ id: "test.approved", name: "approved", description: "Approval test", inputSchema: z.object({ value: z.number() }).strict(), requiredPermissions: [], async execute() { runs += 1; return { ok: true, data: {} }; } });
  const approvedManager = new ToolApprovalManager();
  const approvedRuntime = new ToolExecutionRuntime(registry, { approvalProvider: approvedManager, requireApproval: () => true, approvalTimeoutMs: 500 });
  const approved = approvedRuntime.execute({ id: "approval_ok", name: "approved", arguments: { value: 1 } });
  await new Promise((resolve) => setImmediate(resolve));
  const digest = createHash("sha256").update(JSON.stringify({ value: 1 })).digest("hex");
  assert.equal(approvedManager.approve("approval_ok", digest), true);
  assert.equal((await approved).ok, true);

  const deniedManager = new ToolApprovalManager();
  const deniedRuntime = new ToolExecutionRuntime(registry, { approvalProvider: deniedManager, requireApproval: () => true, approvalTimeoutMs: 500 });
  const denied = deniedRuntime.execute({ id: "approval_no", name: "approved", arguments: { value: 2 } });
  await new Promise((resolve) => setImmediate(resolve));
  const digest2 = createHash("sha256").update(JSON.stringify({ value: 2 })).digest("hex");
  assert.equal(deniedManager.deny("approval_no", digest2), true);
  assert.equal((await denied).ok, false);

  const expired = await new ToolExecutionRuntime(registry, { approvalProvider: new ToolApprovalManager(), requireApproval: () => true, approvalTimeoutMs: 5 }).execute({ id: "approval_expired", name: "approved", arguments: { value: 3 } });
  assert.equal(expired.ok, false);

  const revokingManager = new ToolApprovalManager();
  const revokingProvider = { requestApproval(request: Parameters<ToolApprovalManager["requestApproval"]>[0], signal?: AbortSignal) {
    const decision = revokingManager.requestApproval(request, signal);
    revokingManager.approve(request.toolCallId, request.inputDigest);
    revokingManager.revoke(request.toolCallId);
    return decision;
  }, consumeApproval(request: Parameters<ToolApprovalManager["consumeApproval"]>[0]) { return revokingManager.consumeApproval(request); } };
  const revoked = await new ToolExecutionRuntime(registry, { approvalProvider: revokingProvider, requireApproval: () => true }).execute({ id: "approval_revoke", name: "approved", arguments: { value: 4 } });
  assert.equal(revoked.ok, false);
  assert.equal(runs, 1);
});

test("concurrency limit covers same and different tools and releases after settled failures", async () => {
  let started = 0; let finish: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  const registry = new ToolRegistry();
  const deferred = (id: string, name: string) => ({ id, name, description: name, inputSchema: z.object({}).strict(), requiredPermissions: [] as string[], async execute() { started += 1; await gate; return { ok: true, data: {} }; } });
  registry.register(deferred("test.one", "one")); registry.register(deferred("test.two", "two"));
  const runtime = new ToolExecutionRuntime(registry, { maxConcurrency: 1, timeoutMs: 500 });
  const first = runtime.execute({ id: "concurrent_1", name: "one", arguments: {} });
  await new Promise((resolve) => setImmediate(resolve));
  const sameTool = await runtime.execute({ id: "concurrent_2", name: "one", arguments: {} });
  const otherTool = await runtime.execute({ id: "concurrent_3", name: "two", arguments: {} });
  assert.equal(started, 1); assert.equal(sameTool.ok, false); assert.equal(otherTool.ok, false);
  finish?.(); assert.equal((await first).ok, true);
  assert.equal((await runtime.execute({ id: "concurrent_4", name: "two", arguments: {} })).ok, true);
});

test("pre-cancel, in-flight cancellation, timeout, ignored abort, invalid result, throw and cleanup are handled", async () => {
  let executions = 0;
  const registry = new ToolRegistry();
  registry.register({ id: "test.work", name: "work", description: "Work", inputSchema: z.object({ mode: z.string() }).strict(), requiredPermissions: [], async execute(input, context) {
    executions += 1;
    if (input.mode === "wait") await new Promise<void>((resolve) => context.signal?.addEventListener("abort", () => resolve(), { once: true }));
    if (input.mode === "ignore") await new Promise<void>((resolve) => setTimeout(resolve, 40));
    if (input.mode === "throw") throw new Error("sensitive internals");
    if (input.mode === "invalid") return null as never;
    return { ok: true, data: {} };
  } });
  const runtime = new ToolExecutionRuntime(registry, { timeoutMs: 10, maxConcurrency: 1 });
  const pre = new AbortController(); pre.abort();
  assert.equal((await runtime.execute({ id: "cancel_1", name: "work", arguments: { mode: "normal" } }, { signal: pre.signal })).ok, false);
  assert.equal(executions, 0);
  const during = new AbortController();
  const cancelled = runtime.execute({ id: "cancel_2", name: "work", arguments: { mode: "wait" } }, { signal: during.signal });
  await new Promise((resolve) => setImmediate(resolve)); during.abort();
  assert.equal((await cancelled).ok, false);
  assert.equal(runtime.getRecord("cancel_2")?.state, "cancelled");
  assert.equal((await runtime.execute({ id: "cancel_3", name: "work", arguments: { mode: "ignore" } })).ok, false);
  assert.equal(runtime.getRecord("cancel_3")?.state, "timed_out");
  assert.equal((await runtime.execute({ id: "cancel_4", name: "work", arguments: { mode: "invalid" } })).ok, false);
  assert.equal((await runtime.execute({ id: "cancel_5", name: "work", arguments: { mode: "throw" } })).ok, false);
  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal((await runtime.execute({ id: "cancel_6", name: "work", arguments: { mode: "normal" } })).ok, true);
});
