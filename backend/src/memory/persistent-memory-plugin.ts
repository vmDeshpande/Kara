import type { PluginHealth } from "../core/types/plugin.js";
import { InvalidConfigurationError } from "../core/errors/index.js";
import { MemoryPluginConfigurationSchema, type MemoryPluginConfiguration, type MemoryPluginConfigurationInput } from "../config/schemas/memory.schema.js";
import type { MemoryEntry, MemoryPlugin } from "../plugins/interfaces/memory-plugin.js";
import { KaraDatabase } from "../database/database.js";
import { SQLiteMemoryRepository } from "../database/sqlite-memory-repository.js";
import { MemoryEngine } from "./memory-engine.js";

export class PersistentMemoryPlugin implements MemoryPlugin {
  readonly metadata;
  readonly #configuration: MemoryPluginConfiguration;
  #database: KaraDatabase | undefined;
  #engine: MemoryEngine | undefined;

  constructor(configuration: MemoryPluginConfigurationInput) {
    const parsed = MemoryPluginConfigurationSchema.safeParse(configuration);
    if (!parsed.success || parsed.data.defaultSearchLimit > parsed.data.maxSearchLimit) throw new InvalidConfigurationError("memory-plugin", "Memory plugin configuration is invalid.");
    this.#configuration = parsed.data;
    this.metadata = { id: parsed.data.id, name: parsed.data.name, version: parsed.data.version, description: parsed.data.description, category: "memory" as const, capabilities: ["memory", "keyword_memory"] };
  }

  async initialize(): Promise<void> {
    if (this.#engine) return;
    const database = new KaraDatabase({ databasePath: this.#configuration.databasePath, busyTimeoutMs: 5_000 }).open();
    try {
      const repository = new SQLiteMemoryRepository(database);
      this.#engine = new MemoryEngine(repository, repository, {
        defaultSearchLimit: this.#configuration.defaultSearchLimit,
        maxSearchLimit: this.#configuration.maxSearchLimit,
        deduplicateActiveContent: this.#configuration.deduplicateActiveContent,
      });
      this.#database = database;
    } catch (error) {
      database.close();
      throw error;
    }
  }

  async remember(entry: MemoryEntry): Promise<void> {
    const engine = this.requireEngine();
    await engine.createMemory({ id: entry.id, createdAt: entry.createdAt, category: "semantic", content: entry.content, importance: 0.5, confidence: 0.5, ...(entry.metadata === undefined ? {} : { metadata: entry.metadata }) });
  }

  async retrieve(query: string, limit?: number): Promise<readonly MemoryEntry[]> {
    const results = await this.requireEngine().searchMemories(query, limit === undefined ? {} : { limit });
    return results.map(({ memory }) => ({ id: memory.id, content: memory.content, createdAt: new Date(memory.createdAt), ...(memory.metadata === undefined ? {} : { metadata: { ...memory.metadata } }) }));
  }

  async healthCheck(): Promise<PluginHealth> {
    return this.#database?.isOpen
      ? { status: "healthy", checkedAt: new Date() }
      : { status: "unhealthy", checkedAt: new Date(), message: "Memory storage is not initialized." };
  }

  async dispose(): Promise<void> {
    this.#engine = undefined;
    this.#database?.close();
    this.#database = undefined;
  }

  get engine(): MemoryEngine { return this.requireEngine(); }

  private requireEngine(): MemoryEngine {
    if (!this.#engine) throw new InvalidConfigurationError("memory-plugin", "Memory plugin is not initialized.");
    return this.#engine;
  }
}
