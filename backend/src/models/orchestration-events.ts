import type { KaraError } from "../core/errors/index.js";
import type { RoutingDecision, ModelRejection } from "./model-router.js";

export interface OrchestrationEventMap {
  "request.received": { readonly requestId: string; readonly kind: "primary" | "delegated"; readonly specialistTask?: string };
  "routing.started": { readonly requestId: string };
  "model.selected": { readonly requestId: string; readonly modelId: string; readonly providerId: string; readonly reason: string };
  "model.rejected": { readonly requestId: string; readonly rejection: ModelRejection };
  "model.loading.started": { readonly requestId: string; readonly modelId: string };
  "model.ready": { readonly requestId: string; readonly modelId: string };
  "inference.started": { readonly requestId: string; readonly modelId: string; readonly providerId: string };
  "delegation.started": { readonly requestId: string; readonly parentRequestId: string; readonly task: string; readonly depth: number };
  "fallback.selected": { readonly requestId: string; readonly failedModelId: string; readonly modelId: string; readonly failureCode: string };
  "inference.completed": { readonly requestId: string; readonly modelId: string; readonly providerId: string; readonly attemptCount: number };
  "inference.failed": { readonly requestId: string; readonly error: KaraError };
  "request.cancelled": { readonly requestId: string };
  "model.lease.released": { readonly requestId: string; readonly modelId: string };
}

export type OrchestrationEventName = keyof OrchestrationEventMap;
export type OrchestrationEventListener<K extends OrchestrationEventName> = (payload: OrchestrationEventMap[K]) => void;

export interface OrchestrationListenerFailure {
  readonly event: OrchestrationEventName;
  readonly error: unknown;
}

export class OrchestrationEvents {
  readonly #listeners = new Map<OrchestrationEventName, Set<(payload: never) => void>>();
  readonly #listenerFailures: OrchestrationListenerFailure[] = [];

  on<K extends OrchestrationEventName>(event: K, listener: OrchestrationEventListener<K>): () => void {
    const listeners = this.#listeners.get(event) ?? new Set<(payload: never) => void>();
    listeners.add(listener as (payload: never) => void);
    this.#listeners.set(event, listeners);
    return () => this.off(event, listener);
  }

  off<K extends OrchestrationEventName>(event: K, listener: OrchestrationEventListener<K>): void {
    this.#listeners.get(event)?.delete(listener as (payload: never) => void);
  }

  emit<K extends OrchestrationEventName>(event: K, payload: OrchestrationEventMap[K]): void {
    for (const listener of this.#listeners.get(event) ?? []) {
      try { listener(payload as never); }
      catch (error) { this.#listenerFailures.push({ event, error }); }
    }
  }

  getListenerFailures(): readonly OrchestrationListenerFailure[] {
    return [...this.#listenerFailures];
  }
}
