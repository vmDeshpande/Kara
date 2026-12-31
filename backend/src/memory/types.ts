export const MEMORY_CATEGORIES = ["episodic", "semantic", "preference", "procedural"] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];
export type MemoryState = "active" | "archived";
export type MemoryMetadata = Readonly<Record<string, string | number | boolean>>;

export interface Memory {
  readonly id: string;
  readonly category: MemoryCategory;
  readonly content: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly sourceConversationId?: string;
  readonly sourceMessageId?: string;
  readonly importance: number;
  readonly confidence: number;
  readonly tags: readonly string[];
  readonly state: MemoryState;
  readonly metadata?: MemoryMetadata;
}

export interface CreateMemoryInput {
  readonly id?: string;
  readonly category: MemoryCategory;
  readonly content: string;
  readonly sourceConversationId?: string;
  readonly sourceMessageId?: string;
  readonly importance: number;
  readonly confidence: number;
  readonly tags?: readonly string[];
  readonly metadata?: MemoryMetadata;
}

export interface UpdateMemoryInput {
  readonly category?: MemoryCategory;
  readonly content?: string;
  readonly sourceConversationId?: string | null;
  readonly sourceMessageId?: string | null;
  readonly importance?: number;
  readonly confidence?: number;
  readonly tags?: readonly string[];
  readonly metadata?: MemoryMetadata | null;
}

export interface MemoryFilter {
  readonly category?: MemoryCategory;
  readonly categories?: readonly MemoryCategory[];
  readonly tags?: readonly string[];
  readonly state?: MemoryState;
  readonly limit?: number;
}

export interface MemorySearchResult {
  readonly memory: Memory;
  readonly relevance: number;
}

export interface MemoryContextItem {
  readonly content: string;
  readonly category: MemoryCategory;
  readonly relevance: number;
  readonly sourceConversationId?: string;
  readonly sourceMessageId?: string;
  readonly tags: readonly string[];
}
