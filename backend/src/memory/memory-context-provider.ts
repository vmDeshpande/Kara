import { InvalidConfigurationError } from "../core/errors/index.js";
import { MemoryContextConfigurationSchema, type MemoryContextConfiguration } from "../config/schemas/memory.schema.js";
import type { ContextSupplementProvider } from "../conversations/context-builder.js";
import type { MemoryEngine } from "./memory-engine.js";

export class MemoryContextProvider implements ContextSupplementProvider {
  readonly #configuration: MemoryContextConfiguration;
  constructor(private readonly memory: MemoryEngine, configuration: Partial<MemoryContextConfiguration> = {}) {
    const parsed = MemoryContextConfigurationSchema.safeParse(configuration);
    if (!parsed.success) throw new InvalidConfigurationError("memory-context", "Memory context configuration is invalid.");
    this.#configuration = parsed.data;
  }

  async getSupplementalContext(input: { readonly conversationId: string; readonly currentUserMessage: string }) {
    if (!this.#configuration.enabled) return [];
    try {
      const results = await this.memory.searchMemories(input.currentUserMessage, {
        ...(this.#configuration.categories === undefined ? {} : { categories: this.#configuration.categories }),
        ...(this.#configuration.tags === undefined ? {} : { tags: this.#configuration.tags }),
        state: "active",
        limit: this.#configuration.maxMemories,
      });
      return results.filter(({ relevance }) => relevance >= this.#configuration.minimumRelevance).map(({ memory, relevance }) => ({
        content: memory.content,
        category: memory.category,
        relevance,
        tags: [...memory.tags],
        ...(memory.sourceConversationId === undefined ? {} : { sourceConversationId: memory.sourceConversationId }),
        ...(memory.sourceMessageId === undefined ? {} : { sourceMessageId: memory.sourceMessageId }),
      }));
    } catch {
      return [];
    }
  }
}
