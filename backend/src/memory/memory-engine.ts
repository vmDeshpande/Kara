import { randomUUID } from "node:crypto";
import { InvalidConfigurationError } from "../core/errors/index.js";
import { MemoryConfigurationSchema, MemoryCreateSchema, MemoryFilterSchema, MemoryUpdateSchema, type MemoryConfiguration, type MemoryFilterInput, type MemoryUpdate } from "../config/schemas/memory.schema.js";
import type { Memory, MemoryCategory, MemorySearchResult, MemoryState } from "./types.js";

export interface MemoryRepository {
  createIfNotDuplicate(memory: Memory, duplicateKey: string, deduplicate: boolean): Promise<{ readonly memory: Memory; readonly created: boolean }>;
  get(id: string): Promise<Memory | undefined>;
  update(id: string, updates: MemoryUpdate, updatedAt: Date): Promise<Memory | undefined>;
  archive(id: string, updatedAt: Date): Promise<Memory | undefined>;
  delete(id: string): Promise<boolean>;
  list(filter: MemoryFilterInput): Promise<readonly Memory[]>;
  recentlyUpdated(limit: number, state?: MemoryState): Promise<readonly Memory[]>;
}

export interface MemoryRetriever {
  search(queryTokens: readonly string[], options: { readonly categories?: readonly MemoryCategory[]; readonly state: MemoryState; readonly tags?: readonly string[]; readonly limit: number; readonly offset: number }): Promise<readonly MemorySearchResult[]>;
}

export interface MemoryCreationResult { readonly memory: Memory; readonly duplicate: boolean }

export class MemoryEngine {
  readonly #configuration: MemoryConfiguration;
  constructor(private readonly repository: MemoryRepository, private readonly retriever: MemoryRetriever, configuration: Partial<MemoryConfiguration> = {}, private readonly now: () => Date = () => new Date()) {
    const parsed = MemoryConfigurationSchema.safeParse(configuration);
    if (!parsed.success || parsed.data.defaultSearchLimit > parsed.data.maxSearchLimit) throw new InvalidConfigurationError("memory", "Memory configuration is invalid.");
    this.#configuration = parsed.data;
  }

  async createMemory(input: unknown): Promise<MemoryCreationResult> {
    const parsed = MemoryCreateSchema.safeParse(input);
    if (!parsed.success) throw new InvalidConfigurationError("memory", "Memory data is invalid.");
    const timestamp = parsed.data.createdAt ?? this.now();
    const memory: Memory = {
      id: parsed.data.id ?? randomUUID(), category: parsed.data.category, content: parsed.data.content,
      createdAt: timestamp, updatedAt: timestamp,
      ...(parsed.data.sourceConversationId === undefined ? {} : { sourceConversationId: parsed.data.sourceConversationId }),
      ...(parsed.data.sourceMessageId === undefined ? {} : { sourceMessageId: parsed.data.sourceMessageId }),
      importance: parsed.data.importance, confidence: parsed.data.confidence, tags: [...new Set(parsed.data.tags)], state: "active",
      ...(parsed.data.metadata === undefined ? {} : { metadata: { ...parsed.data.metadata } }),
    };
    const key = duplicateKey(memory.category, memory.content);
    const result = await this.repository.createIfNotDuplicate(memory, key, this.#configuration.deduplicateActiveContent);
    return { memory: cloneMemory(result.memory), duplicate: !result.created };
  }

  async getMemory(id: string): Promise<Memory | undefined> { const memory = await this.repository.get(id); return memory ? cloneMemory(memory) : undefined; }

  async updateMemory(id: string, input: unknown): Promise<Memory | undefined> {
    const parsed = MemoryUpdateSchema.safeParse(input);
    if (!parsed.success || Object.keys(parsed.data).length === 0) throw new InvalidConfigurationError("memory", "Memory update is invalid or empty.");
    const updated = await this.repository.update(id, parsed.data, this.now());
    return updated ? cloneMemory(updated) : undefined;
  }

  async archiveMemory(id: string): Promise<Memory | undefined> { const memory = await this.repository.archive(id, this.now()); return memory ? cloneMemory(memory) : undefined; }
  deleteMemory(id: string): Promise<boolean> { return this.repository.delete(id); }

  async listMemories(input: unknown = {}): Promise<readonly Memory[]> {
    const parsed = MemoryFilterSchema.safeParse(input);
    if (!parsed.success) throw new InvalidConfigurationError("memory", "Memory filter is invalid.");
    return (await this.repository.list(parsed.data)).map(cloneMemory);
  }

  async recentlyUpdated(limit = this.#configuration.defaultSearchLimit, state: MemoryState = "active"): Promise<readonly Memory[]> {
    const bounded = validateLimit(limit, this.#configuration.maxSearchLimit);
    if (state !== "active" && state !== "archived") throw new InvalidConfigurationError("memory", "Memory state filter is invalid.");
    return (await this.repository.recentlyUpdated(bounded, state)).map(cloneMemory);
  }

  async searchMemories(query: string, options: { readonly categories?: readonly MemoryCategory[]; readonly tags?: readonly string[]; readonly state?: MemoryState; readonly limit?: number; readonly offset?: number } = {}): Promise<readonly MemorySearchResult[]> {
    if (typeof query !== "string") throw new InvalidConfigurationError("memory", "Memory search query must be text.");
    const tokens = normalizeSearchQuery(query);
    if (!tokens.length) return [];
    const parsed = MemoryFilterSchema.safeParse({ categories: options.categories, tags: options.tags, state: options.state ?? "active", limit: options.limit ?? this.#configuration.defaultSearchLimit, offset: options.offset ?? 0 });
    if (!parsed.success) throw new InvalidConfigurationError("memory", "Memory search filters are invalid.");
    const limit = validateLimit(parsed.data.limit, this.#configuration.maxSearchLimit);
    return (await this.retriever.search(tokens, { ...(parsed.data.categories === undefined ? {} : { categories: parsed.data.categories }), ...(parsed.data.tags === undefined ? {} : { tags: parsed.data.tags }), state: parsed.data.state ?? "active", limit, offset: parsed.data.offset })).map(({ memory, relevance }) => ({ memory: cloneMemory(memory), relevance }));
  }
}

export function normalizeSearchQuery(query: string): readonly string[] {
  return query.normalize("NFKC").toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
}

export function duplicateKey(category: MemoryCategory, content: string): string {
  return `${category}\u0000${content.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase()}`;
}

export function cloneMemory(memory: Memory): Memory {
  return { ...memory, createdAt: new Date(memory.createdAt), updatedAt: new Date(memory.updatedAt), tags: [...memory.tags], ...(memory.metadata === undefined ? {} : { metadata: { ...memory.metadata } }) };
}

function validateLimit(limit: number, maximum: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) throw new InvalidConfigurationError("memory", "Memory result limit is invalid.");
  return limit;
}
