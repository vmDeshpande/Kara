import type { KaraError } from "../core/errors/index.js";
import type { ModelLifecycleState } from "./scheduler-types.js";

export interface ModelSchedulerEventMap {
  "model.loading": { readonly modelId: string; readonly state: "LOADING" };
  "model.loaded": { readonly modelId: string; readonly state: "LOADED" };
  "model.unloading": { readonly modelId: string; readonly state: "UNLOADING" };
  "model.unloaded": { readonly modelId: string; readonly state: "UNLOADED" };
  "model.failed": { readonly modelId: string; readonly state: "FAILED"; readonly error: KaraError };
}

export type ModelSchedulerEventName = keyof ModelSchedulerEventMap;
export type ModelSchedulerListener<K extends ModelSchedulerEventName> = (payload: ModelSchedulerEventMap[K]) => void;

export interface ModelSchedulerListenerFailure {
  readonly event: ModelSchedulerEventName;
  readonly error: unknown;
}

export class ModelSchedulerEvents {
  readonly #listeners = new Map<ModelSchedulerEventName, Set<(payload: never) => void>>();
  readonly #listenerFailures: ModelSchedulerListenerFailure[] = [];

  on<K extends ModelSchedulerEventName>(event: K, listener: ModelSchedulerListener<K>): () => void {
    const listeners = this.#listeners.get(event) ?? new Set<(payload: never) => void>();
    listeners.add(listener as (payload: never) => void);
    this.#listeners.set(event, listeners);
    return () => this.off(event, listener);
  }

  off<K extends ModelSchedulerEventName>(event: K, listener: ModelSchedulerListener<K>): void {
    this.#listeners.get(event)?.delete(listener as (payload: never) => void);
  }

  emit<K extends ModelSchedulerEventName>(event: K, payload: ModelSchedulerEventMap[K]): void {
    for (const listener of this.#listeners.get(event) ?? []) {
      try { listener(payload as never); }
      catch (error) { this.#listenerFailures.push({ event, error }); }
    }
  }

  getListenerFailures(): readonly ModelSchedulerListenerFailure[] {
    return [...this.#listenerFailures];
  }
}
