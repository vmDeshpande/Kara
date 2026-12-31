import { InvalidConfigurationError } from "../core/errors/index.js";
import type { InferenceProvider } from "./interfaces/inference-provider.js";

export class ProviderRegistry {
  readonly #providers = new Map<string, InferenceProvider>();
  readonly #removing = new Set<string>();
  readonly #retainers = new Map<string, number>();

  register(provider: InferenceProvider): void {
    if (this.#providers.has(provider.id) || this.#removing.has(provider.id)) {
      throw new InvalidConfigurationError("provider-registry", `Provider '${provider.id}' is already registered or being removed.`);
    }
    this.#providers.set(provider.id, provider);
  }

  get(providerId: string): InferenceProvider | undefined {
    return this.#removing.has(providerId) ? undefined : this.#providers.get(providerId);
  }

  list(): readonly InferenceProvider[] {
    return [...this.#providers.values()].filter((provider) => !this.#removing.has(provider.id));
  }

  has(providerId: string): boolean {
    return this.#providers.has(providerId) && !this.#removing.has(providerId);
  }

  async unregister(providerId: string): Promise<boolean> {
    const provider = this.#providers.get(providerId);
    if (!provider) return false;
    if ((this.#retainers.get(providerId) ?? 0) > 0) {
      throw new InvalidConfigurationError("provider-registry", `Provider '${providerId}' is retained by model operations.`);
    }
    if (this.#removing.has(providerId)) {
      throw new InvalidConfigurationError("provider-registry", `Provider '${providerId}' is already being removed.`);
    }
    this.#removing.add(providerId);
    try {
      await provider.dispose();
      if (this.#providers.get(providerId) === provider) this.#providers.delete(providerId);
      return true;
    } finally {
      this.#removing.delete(providerId);
    }
  }

  retain(providerId: string): (() => void) | undefined {
    if (!this.has(providerId)) return undefined;
    this.#retainers.set(providerId, (this.#retainers.get(providerId) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = this.#retainers.get(providerId) ?? 0;
      if (count <= 1) this.#retainers.delete(providerId);
      else this.#retainers.set(providerId, count - 1);
    };
  }
}
