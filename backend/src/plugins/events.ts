import type { KaraError } from "../core/errors/index.js";
import type { PluginLifecycleState, PluginManifest, PluginMetadata } from "../core/types/index.js";

export interface PluginEventMap {
  "plugin.discovered": { readonly manifest: PluginManifest };
  "plugin.validated": { readonly metadata: PluginMetadata; readonly manifest?: PluginManifest };
  "plugin.registered": { readonly metadata: PluginMetadata };
  "plugin.initializing": { readonly pluginId: string; readonly state: PluginLifecycleState };
  "plugin.activated": { readonly metadata: PluginMetadata; readonly state: "ACTIVE" };
  "plugin.failed": { readonly pluginId: string; readonly error: KaraError; readonly state: "FAILED" };
  "plugin.disposing": { readonly pluginId: string; readonly state: "DISPOSING" };
  "plugin.disposed": { readonly pluginId: string; readonly state: "DISPOSED" };
}

export type PluginEventName = keyof PluginEventMap;
export type PluginEventListener<K extends PluginEventName> = (payload: PluginEventMap[K]) => void;
export interface PluginListenerFailure {
  readonly event: PluginEventName;
  readonly error: unknown;
}

export class PluginEventBus {
  readonly #listeners = new Map<PluginEventName, Set<(payload: never) => void>>();
  readonly #listenerFailures: PluginListenerFailure[] = [];

  on<K extends PluginEventName>(event: K, listener: PluginEventListener<K>): () => void {
    const listeners = this.#listeners.get(event) ?? new Set<(payload: never) => void>();
    listeners.add(listener as (payload: never) => void);
    this.#listeners.set(event, listeners);
    return () => this.off(event, listener);
  }

  off<K extends PluginEventName>(event: K, listener: PluginEventListener<K>): void {
    this.#listeners.get(event)?.delete(listener as (payload: never) => void);
  }

  emit<K extends PluginEventName>(event: K, payload: PluginEventMap[K]): void {
    for (const listener of this.#listeners.get(event) ?? []) {
      try {
        listener(payload as never);
      } catch (error) {
        this.#listenerFailures.push({ event, error });
      }
    }
  }

  getListenerFailures(): readonly PluginListenerFailure[] {
    return [...this.#listenerFailures];
  }
}
