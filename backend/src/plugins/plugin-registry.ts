import { InvalidConfigurationError } from "../core/errors/index.js";
import type { Plugin, PluginCategory, PluginManifest, PluginMetadata, PluginLifecycleState } from "../core/types/index.js";
import type { PluginRecord } from "./types.js";
import { canTransitionPluginLifecycle } from "./lifecycle.js";

interface MutablePluginRecord {
  metadata: PluginMetadata;
  manifest?: PluginManifest;
  plugin?: Plugin;
  pluginDirectory?: string;
  state: PluginLifecycleState;
  error?: PluginRecord["error"];
}

export class PluginRegistry {
  readonly #records = new Map<string, MutablePluginRecord>();

  register(plugin: Plugin, options: { manifest?: PluginManifest; pluginDirectory?: string } = {}): void {
    const { metadata } = plugin;
    if (this.#records.has(metadata.id)) {
      throw new InvalidConfigurationError("plugin-registry", `Plugin '${metadata.id}' is already registered.`);
    }
    this.#records.set(metadata.id, {
      metadata,
      plugin,
      state: "DISCOVERED",
      ...(options.manifest === undefined ? {} : { manifest: options.manifest }),
      ...(options.pluginDirectory === undefined ? {} : { pluginDirectory: options.pluginDirectory }),
    });
  }

  registerManifest(manifest: PluginManifest, pluginDirectory: string): void {
    if (this.#records.has(manifest.id)) {
      throw new InvalidConfigurationError("plugin-registry", `Plugin '${manifest.id}' is already registered.`);
    }
    this.#records.set(manifest.id, { metadata: manifest, manifest, pluginDirectory, state: "DISCOVERED" });
  }

  unregister(pluginId: string): boolean {
    const record = this.#records.get(pluginId);
    if (!record || record.state === "INITIALIZING" || record.state === "ACTIVE" || record.state === "DISPOSING") return false;
    if (record.state === "FAILED" && record.plugin) return false;
    return this.#records.delete(pluginId);
  }

  get(pluginId: string): Plugin | undefined {
    return this.#records.get(pluginId)?.plugin;
  }

  getRecord(pluginId: string): PluginRecord | undefined {
    const record = this.#records.get(pluginId);
    if (!record) return undefined;
    return {
      metadata: record.metadata,
      state: record.state,
      ...(record.manifest === undefined ? {} : { manifest: record.manifest }),
      ...(record.plugin === undefined ? {} : { plugin: record.plugin }),
      ...(record.pluginDirectory === undefined ? {} : { pluginDirectory: record.pluginDirectory }),
      ...(record.error === undefined ? {} : { error: record.error }),
    };
  }

  list(): readonly PluginRecord[] {
    return [...this.#records.keys()].flatMap((id) => {
      const record = this.getRecord(id);
      return record === undefined ? [] : [record];
    });
  }

  byCategory(category: PluginCategory): readonly PluginRecord[] {
    return this.list().filter((record) => record.metadata.category === category);
  }

  byCapability(capability: string, activeOnly = false): readonly PluginRecord[] {
    return this.list().filter((record) => record.metadata.capabilities.includes(capability)
      && (!activeOnly || record.state === "ACTIVE"));
  }

  has(pluginId: string): boolean {
    return this.#records.has(pluginId);
  }

  transition(pluginId: string, state: PluginLifecycleState, error?: PluginRecord["error"]): void {
    const record = this.#records.get(pluginId);
    if (!record) throw new InvalidConfigurationError("plugin-registry", `Plugin '${pluginId}' is not registered.`);
    if (!canTransitionPluginLifecycle(record.state, state)) {
      throw new InvalidConfigurationError("plugin-registry", `Invalid lifecycle transition for '${pluginId}': ${record.state} -> ${state}.`);
    }
    record.state = state;
    if (error === undefined) delete record.error;
    else record.error = error;
  }

  attach(pluginId: string, plugin: Plugin): void {
    const record = this.#records.get(pluginId);
    if (!record) throw new InvalidConfigurationError("plugin-registry", `Plugin '${pluginId}' is not registered.`);
    record.plugin = plugin;
  }
}
