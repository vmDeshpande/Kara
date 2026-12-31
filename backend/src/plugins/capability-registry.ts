import type { PluginRecord } from "./types.js";

export class CapabilityRegistry {
  readonly #providers = new Map<string, Set<string>>();

  activate(record: PluginRecord): void {
    if (record.state !== "ACTIVE") return;
    for (const capability of record.metadata.capabilities) {
      const providers = this.#providers.get(capability) ?? new Set<string>();
      providers.add(record.metadata.id);
      this.#providers.set(capability, providers);
    }
  }

  deactivate(pluginId: string): void {
    for (const [capability, providers] of this.#providers) {
      providers.delete(pluginId);
      if (providers.size === 0) this.#providers.delete(capability);
    }
  }

  findProviders(capability: string): readonly string[] {
    return [...(this.#providers.get(capability) ?? [])];
  }

  hasProvider(capability: string): boolean {
    return (this.#providers.get(capability)?.size ?? 0) > 0;
  }
}
