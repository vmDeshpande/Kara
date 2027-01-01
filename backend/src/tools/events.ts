import type { ToolExecutionRecord } from "./tool-execution-runtime.js";
export interface ToolEventMap {
  "tool.registered": { readonly toolId: string; readonly name: string };
  "tool.unregistered": { readonly toolId: string };
  "tool.call.received": { readonly toolCallId: string; readonly toolName: string };
  "tool.call.validated": { readonly toolCallId: string; readonly toolId: string };
  "tool.approval.requested": { readonly toolCallId: string; readonly toolId: string };
  "tool.approval.granted": { readonly toolCallId: string; readonly toolId: string };
  "tool.approval.denied": { readonly toolCallId: string; readonly toolId: string };
  "tool.execution.started": ToolExecutionRecord;
  "tool.execution.completed": ToolExecutionRecord;
  "tool.execution.failed": ToolExecutionRecord;
  "tool.execution.cancelled": ToolExecutionRecord;
  "tool.execution.timed_out": ToolExecutionRecord;
}
export class ToolEvents {
  #listeners = new Map<keyof ToolEventMap, Set<(event: never) => void>>();
  on<K extends keyof ToolEventMap>(type: K, listener: (event: ToolEventMap[K]) => void): () => void { const set = this.#listeners.get(type) ?? new Set(); set.add(listener as (event: never) => void); this.#listeners.set(type, set); return () => set.delete(listener as (event: never) => void); }
  emit<K extends keyof ToolEventMap>(type: K, event: ToolEventMap[K]): void { for (const listener of this.#listeners.get(type) ?? []) { try { listener(event as never); } catch { /* Diagnostics cannot interrupt execution. */ } } }
}
