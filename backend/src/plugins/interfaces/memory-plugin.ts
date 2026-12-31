import type { Plugin } from "../../core/types/plugin.js";

export interface MemoryEntry {
  readonly id: string;
  readonly content: string;
  readonly createdAt: Date;
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface MemoryPlugin extends Plugin {
  remember(entry: MemoryEntry): Promise<void>;
  retrieve(query: string, limit?: number): Promise<readonly MemoryEntry[]>;
}
