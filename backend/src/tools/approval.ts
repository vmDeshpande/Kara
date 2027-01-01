export interface ToolApprovalRequest { readonly toolId: string; readonly toolCallId: string; readonly inputDigest: string; readonly permissions: readonly string[]; readonly expiresAt: Date; }
export type ToolApprovalDecision = "approved" | "denied" | "expired" | "revoked" | "cancelled";
export type ToolApprovalState = "pending" | "granted" | "denied" | "expired" | "revoked" | "cancelled";
export interface ToolApprovalProvider {
  requestApproval(request: ToolApprovalRequest, signal?: AbortSignal): Promise<ToolApprovalDecision>;
  consumeApproval(request: ToolApprovalRequest): boolean;
}

interface Pending { readonly request: ToolApprovalRequest; state: ToolApprovalState; resolve: (decision: ToolApprovalDecision) => void; timer: ReturnType<typeof setTimeout>; signal?: AbortSignal; onAbort?: () => void; }

/** Injectable, one-shot approval store. Decisions are keyed by call ID and exact input digest. */
export class ToolApprovalManager implements ToolApprovalProvider {
  #pending = new Map<string, Pending>();
  #states = new Map<string, ToolApprovalState>();
  requestApproval(request: ToolApprovalRequest, signal?: AbortSignal): Promise<ToolApprovalDecision> {
    const prior = this.#pending.get(request.toolCallId);
    if (prior || this.#states.has(request.toolCallId)) return Promise.resolve("denied");
    return new Promise((resolve) => {
      const delay = Math.max(0, request.expiresAt.getTime() - Date.now());
      const pending: Pending = { request: { ...request, permissions: [...request.permissions] }, state: "pending", resolve, timer: setTimeout(() => this.expire(request.toolCallId), delay), ...(signal ? { signal } : {}) };
      this.#pending.set(request.toolCallId, pending); this.#states.set(request.toolCallId, "pending");
      if (signal?.aborted) this.cancel(request.toolCallId);
      else if (signal) { pending.onAbort = () => this.cancel(request.toolCallId); signal.addEventListener("abort", pending.onAbort, { once: true }); }
    });
  }
  getState(toolCallId: string): ToolApprovalState | undefined { return this.#states.get(toolCallId); }
  listPending(): readonly Omit<ToolApprovalRequest, "inputDigest">[] {
    return [...this.#pending.values()].filter(({ state }) => state === "pending").map(({ request }) => ({ toolId: request.toolId, toolCallId: request.toolCallId, permissions: [...request.permissions], expiresAt: new Date(request.expiresAt) }));
  }
  approvePending(toolCallId: string): boolean { const pending = this.#pending.get(toolCallId); return pending ? this.approve(toolCallId, pending.request.inputDigest) : false; }
  denyPending(toolCallId: string): boolean { const pending = this.#pending.get(toolCallId); return pending ? this.deny(toolCallId, pending.request.inputDigest) : false; }
  approve(toolCallId: string, inputDigest: string): boolean { return this.decide(toolCallId, inputDigest, "granted", "approved"); }
  deny(toolCallId: string, inputDigest: string): boolean { return this.decide(toolCallId, inputDigest, "denied", "denied"); }
  revoke(toolCallId: string): boolean {
    const pending = this.#pending.get(toolCallId);
    if (!pending) return false;
    if (pending.state === "granted") { pending.state = "revoked"; this.#states.set(toolCallId, "revoked"); this.#pending.delete(toolCallId); clearTimeout(pending.timer); this.cleanup(pending); return true; }
    return this.finish(toolCallId, "revoked", "revoked");
  }
  cancel(toolCallId: string): boolean { return this.finish(toolCallId, "cancelled", "cancelled"); }
  consumeApproval(request: ToolApprovalRequest): boolean {
    const pending = this.#pending.get(request.toolCallId);
    if (!pending || pending.state !== "granted" || !sameRequest(pending.request, request)) return false;
    clearTimeout(pending.timer); this.cleanup(pending); this.#pending.delete(request.toolCallId); this.#states.set(request.toolCallId, "granted"); return true;
  }
  private decide(id: string, digest: string, state: "granted" | "denied", decision: ToolApprovalDecision): boolean {
    const pending = this.#pending.get(id);
    if (!pending || pending.state !== "pending" || pending.request.inputDigest !== digest || pending.request.expiresAt.getTime() <= Date.now()) return false;
    pending.state = state; this.#states.set(id, state); pending.resolve(decision);
    if (state === "denied") { clearTimeout(pending.timer); this.cleanup(pending); this.#pending.delete(id); }
    return true;
  }
  private finish(id: string, state: ToolApprovalState, decision: ToolApprovalDecision): boolean {
    const pending = this.#pending.get(id);
    if (!pending || pending.state !== "pending") return false;
    pending.state = state; this.#states.set(id, state); clearTimeout(pending.timer); this.cleanup(pending); this.#pending.delete(id); pending.resolve(decision); return true;
  }
  private expire(id: string): void {
    const pending = this.#pending.get(id);
    if (!pending) return;
    if (pending.state === "pending") pending.resolve("expired");
    pending.state = "expired"; this.#states.set(id, "expired"); this.#pending.delete(id); clearTimeout(pending.timer); this.cleanup(pending);
  }
  private cleanup(pending: Pending): void { if (pending.signal && pending.onAbort) pending.signal.removeEventListener("abort", pending.onAbort); }
}
function sameRequest(a: ToolApprovalRequest, b: ToolApprovalRequest): boolean { return a.toolId === b.toolId && a.toolCallId === b.toolCallId && a.inputDigest === b.inputDigest; }
