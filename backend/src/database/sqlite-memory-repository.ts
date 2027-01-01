import { and, desc, eq, inArray } from "drizzle-orm";
import { DatabaseOperationError, InvalidConfigurationError } from "../core/errors/index.js";
import { MemoryCreateSchema } from "../config/schemas/memory.schema.js";
import { memories } from "./schema.js";
import type { KaraDatabase } from "./database.js";
import type { Memory, MemoryCategory, MemorySearchResult, MemoryState } from "../memory/types.js";
import type { MemoryRepository, MemoryRetriever } from "../memory/memory-engine.js";
import type { MemoryFilterInput, MemoryUpdate } from "../config/schemas/memory.schema.js";

export class SQLiteMemoryRepository implements MemoryRepository, MemoryRetriever {
  constructor(private readonly database: KaraDatabase) {}

  async createIfNotDuplicate(memory: Memory, key: string, deduplicate: boolean): Promise<{ readonly memory: Memory; readonly created: boolean }> {
    return guard("create memory", () => this.database.transaction(() => {
      if (deduplicate) {
        const duplicate = this.database.orm.select().from(memories).where(and(eq(memories.category, memory.category), eq(memories.duplicateKey, key), eq(memories.state, "active"))).get();
        if (duplicate) return { memory: mapMemory(duplicate), created: false };
      }
      this.database.orm.insert(memories).values({
        id: memory.id, category: memory.category, content: memory.content, createdAt: memory.createdAt, updatedAt: memory.updatedAt,
        sourceConversationId: memory.sourceConversationId ?? null, sourceMessageId: memory.sourceMessageId ?? null,
        importance: memory.importance, confidence: memory.confidence, tags: [...memory.tags], state: memory.state,
        metadata: memory.metadata, duplicateKey: key,
      }).run();
      return { memory: cloneMemory(memory), created: true };
    }));
  }

  async get(id: string): Promise<Memory | undefined> {
    return guard("get memory", () => {
      const row = this.database.orm.select().from(memories).where(eq(memories.id, id)).get();
      return row ? mapMemory(row) : undefined;
    });
  }

  async update(id: string, updates: MemoryUpdate, updatedAt: Date): Promise<Memory | undefined> {
    return guard("update memory", () => this.database.transaction(() => {
      const current = this.database.orm.select().from(memories).where(eq(memories.id, id)).get();
      if (!current) return undefined;
      const nextContent = updates.content ?? current.content;
      const nextCategory = updates.category ?? current.category;
      const set: Partial<typeof memories.$inferInsert> = { updatedAt };
      if (updates.category !== undefined) set.category = updates.category;
      if (updates.content !== undefined) { set.content = updates.content; set.duplicateKey = `${nextCategory}\u0000${normalizeContent(nextContent)}`; }
      else if (updates.category !== undefined) set.duplicateKey = `${nextCategory}\u0000${normalizeContent(nextContent)}`;
      if (updates.sourceConversationId !== undefined) set.sourceConversationId = updates.sourceConversationId;
      if (updates.sourceMessageId !== undefined) set.sourceMessageId = updates.sourceMessageId;
      if (updates.importance !== undefined) set.importance = updates.importance;
      if (updates.confidence !== undefined) set.confidence = updates.confidence;
      if (updates.tags !== undefined) set.tags = [...new Set(updates.tags)];
      if (updates.metadata !== undefined) set.metadata = updates.metadata ?? null;
      this.database.orm.update(memories).set(set).where(eq(memories.id, id)).run();
      const row = this.database.orm.select().from(memories).where(eq(memories.id, id)).get();
      return row ? mapMemory(row) : undefined;
    }));
  }

  async archive(id: string, updatedAt: Date): Promise<Memory | undefined> {
    return guard("archive memory", () => {
      this.database.orm.update(memories).set({ state: "archived", updatedAt }).where(eq(memories.id, id)).run();
      const row = this.database.orm.select().from(memories).where(eq(memories.id, id)).get();
      return row ? mapMemory(row) : undefined;
    });
  }

  async delete(id: string): Promise<boolean> {
    return guard("delete memory", () => this.database.transaction(() => {
      const found = this.database.orm.select({ id: memories.id }).from(memories).where(eq(memories.id, id)).get();
      if (!found) return false;
      this.database.orm.delete(memories).where(eq(memories.id, id)).run();
      return true;
    }));
  }

  async list(filter: MemoryFilterInput): Promise<readonly Memory[]> {
    return guard("list memories", () => {
      const conditions = [];
      if (filter.category) conditions.push(eq(memories.category, filter.category));
      if (filter.categories?.length) conditions.push(inArray(memories.category, [...filter.categories]));
      if (filter.state) conditions.push(eq(memories.state, filter.state));
      const tagFilter = filter.tags?.map((tag) => tag.toLocaleLowerCase()) ?? [];
      const query = this.database.orm.select().from(memories).where(conditions.length ? and(...conditions) : undefined).orderBy(desc(memories.updatedAt), memories.id);
      if (tagFilter.length === 0) return query.limit(filter.limit).offset(filter.offset).all().map(mapMemory);
      return query.all().map(mapMemory).filter((memory) => tagFilter.every((tag) => memory.tags.some((candidate) => candidate.toLocaleLowerCase() === tag))).slice(filter.offset, filter.offset + filter.limit);
    });
  }

  async recentlyUpdated(limit: number, state: MemoryState = "active"): Promise<readonly Memory[]> {
    return guard("list recent memories", () => this.database.orm.select().from(memories).where(eq(memories.state, state)).orderBy(desc(memories.updatedAt), memories.id).limit(limit).all().map(mapMemory));
  }

  async search(tokens: readonly string[], options: { readonly categories?: readonly MemoryCategory[]; readonly state: MemoryState; readonly tags?: readonly string[]; readonly limit: number; readonly offset: number }): Promise<readonly MemorySearchResult[]> {
    if (!tokens.length) return [];
    return guard("search memories", () => {
      const match = tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" AND ");
      const categories = options.categories?.length ? options.categories : undefined;
      const rows = this.database.client.prepare(`
        SELECT m.*, bm25(memories_fts) AS rank
        FROM memories_fts JOIN memories AS m ON m.id = memories_fts.memory_id
        WHERE memories_fts MATCH ? AND m.state = ?
        ${categories ? `AND m.category IN (${categories.map(() => "?").join(",")})` : ""}
        AND NOT EXISTS (
          SELECT 1 FROM json_each(?) AS requested_tag
          WHERE NOT EXISTS (SELECT 1 FROM json_each(m.tags) AS stored_tag WHERE lower(stored_tag.value) = lower(requested_tag.value))
        )
        ORDER BY rank ASC, m.importance DESC, m.updated_at DESC
        LIMIT ? OFFSET ?
      `).all(match, options.state, ...(categories ?? []), JSON.stringify(options.tags ?? []), options.limit, options.offset) as Array<Record<string, unknown> & { rank: number }>;
      return rows.map((row) => {
        const memory = mapRawMemory(row);
        const relevance = 1 / (1 + Math.abs(row.rank));
        return { memory, relevance };
      });
    });
  }
}

function mapMemory(row: typeof memories.$inferSelect): Memory {
  const validated = MemoryCreateSchema.safeParse({
    id: row.id, category: row.category, content: row.content, createdAt: row.createdAt,
    ...(row.sourceConversationId === null ? {} : { sourceConversationId: row.sourceConversationId }),
    ...(row.sourceMessageId === null ? {} : { sourceMessageId: row.sourceMessageId }),
    importance: row.importance, confidence: row.confidence, tags: row.tags,
    ...(row.metadata === null ? {} : { metadata: row.metadata }),
  });
  if (!validated.success || !["active", "archived"].includes(row.state)) throw new InvalidConfigurationError("memory-store", "Persisted memory record is invalid.");
  return {
    id: row.id, category: row.category, content: row.content, createdAt: new Date(row.createdAt), updatedAt: new Date(row.updatedAt),
    ...(row.sourceConversationId === null ? {} : { sourceConversationId: row.sourceConversationId }),
    ...(row.sourceMessageId === null ? {} : { sourceMessageId: row.sourceMessageId }),
    importance: row.importance, confidence: row.confidence, tags: [...row.tags], state: row.state,
    ...(row.metadata === null ? {} : { metadata: { ...row.metadata } }),
  };
}

function mapRawMemory(row: Record<string, unknown>): Memory {
  let tags: unknown;
  let metadata: unknown;
  try { tags = JSON.parse(String(row.tags)) as unknown; metadata = row.metadata === null ? null : JSON.parse(String(row.metadata)) as unknown; }
  catch { throw new InvalidConfigurationError("memory-store", "Persisted memory JSON is invalid."); }
  return mapMemory({
    id: String(row.id), category: String(row.category) as MemoryCategory, content: String(row.content), createdAt: new Date(Number(row.created_at)), updatedAt: new Date(Number(row.updated_at)),
    sourceConversationId: row.source_conversation_id === null ? null : String(row.source_conversation_id),
    sourceMessageId: row.source_message_id === null ? null : String(row.source_message_id),
    importance: Number(row.importance), confidence: Number(row.confidence), tags: tags as readonly string[], state: String(row.state) as MemoryState,
    metadata: metadata as Readonly<Record<string, string | number | boolean>> | null, duplicateKey: String(row.duplicate_key),
  } as typeof memories.$inferSelect);
}

function cloneMemory(memory: Memory): Memory {
  return { ...memory, createdAt: new Date(memory.createdAt), updatedAt: new Date(memory.updatedAt), tags: [...memory.tags], ...(memory.metadata === undefined ? {} : { metadata: { ...memory.metadata } }) };
}

function normalizeContent(content: string): string { return content.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase(); }

function guard<T>(operation: string, callback: () => T): T {
  try { return callback(); }
  catch (error) { if (error instanceof InvalidConfigurationError || error instanceof DatabaseOperationError) throw error; throw new DatabaseOperationError(operation); }
}
