import { mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { DatabaseConfigurationSchema, type DatabaseConfigurationInput } from "../config/schemas/database.schema.js";
import { DatabaseOperationError, InvalidConfigurationError } from "../core/errors/index.js";
import * as schema from "./schema.js";

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

const MIGRATIONS: readonly Migration[] = [{
  version: 1,
  name: "persistent-conversations-persona-and-memory",
  sql: `
    CREATE TABLE persona_revisions (
      revision INTEGER PRIMARY KEY,
      configuration TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TRIGGER persona_revisions_immutable_update BEFORE UPDATE ON persona_revisions BEGIN
      SELECT RAISE(ABORT, 'persona revisions are immutable');
    END;
    CREATE TRIGGER persona_revisions_immutable_delete BEFORE DELETE ON persona_revisions BEGIN
      SELECT RAISE(ABORT, 'persona revisions are immutable');
    END;
    CREATE TABLE application_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT,
      status TEXT NOT NULL CHECK(status IN ('active','archived')),
      created_at INTEGER NOT NULL,
      last_activity_at INTEGER NOT NULL,
      persona_revision INTEGER NOT NULL REFERENCES persona_revisions(revision) ON DELETE RESTRICT,
      settings TEXT NOT NULL
    );
    CREATE TABLE messages (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL CHECK(sequence > 0),
      role TEXT NOT NULL CHECK(role IN ('system','user','assistant','tool')),
      content TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      name TEXT,
      tool_call_id TEXT,
      tool_calls TEXT,
      metadata TEXT,
      model_id TEXT,
      provider_id TEXT,
      UNIQUE(conversation_id, sequence),
      UNIQUE(conversation_id, id)
    );
    CREATE INDEX messages_conversation_idx ON messages(conversation_id, sequence);
    CREATE TABLE turns (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_message_id TEXT NOT NULL,
      assistant_message_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending','running','completed','failed','cancelled')),
      started_at INTEGER NOT NULL,
      completed_at INTEGER,
      cancellation TEXT,
      diagnostics TEXT,
      CHECK((status = 'completed' AND assistant_message_id IS NOT NULL) OR (status <> 'completed' AND assistant_message_id IS NULL)),
      FOREIGN KEY(conversation_id, user_message_id) REFERENCES messages(conversation_id, id) ON DELETE CASCADE,
      FOREIGN KEY(assistant_message_id) REFERENCES messages(id) ON DELETE SET NULL
    );
    CREATE INDEX turns_conversation_idx ON turns(conversation_id, started_at);
    CREATE TABLE memories (
      id TEXT PRIMARY KEY NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('episodic','semantic','preference','procedural')),
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      source_conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      source_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      importance REAL NOT NULL CHECK(importance >= 0 AND importance <= 1),
      confidence REAL NOT NULL CHECK(confidence >= 0 AND confidence <= 1),
      tags TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('active','archived')),
      metadata TEXT,
      duplicate_key TEXT NOT NULL
    );
    CREATE INDEX memories_category_state_idx ON memories(category, state);
    CREATE INDEX memories_updated_idx ON memories(updated_at DESC);
    CREATE VIRTUAL TABLE memories_fts USING fts5(memory_id UNINDEXED, content, tags, tokenize='unicode61 remove_diacritics 2');
    CREATE TRIGGER memories_fts_insert AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts(memory_id, content, tags) VALUES (new.id, new.content, new.tags);
    END;
    CREATE TRIGGER memories_fts_update AFTER UPDATE OF content, tags ON memories BEGIN
      DELETE FROM memories_fts WHERE memory_id = old.id;
      INSERT INTO memories_fts(memory_id, content, tags) VALUES (new.id, new.content, new.tags);
    END;
    CREATE TRIGGER memories_fts_delete AFTER DELETE ON memories BEGIN
      DELETE FROM memories_fts WHERE memory_id = old.id;
    END;
  `,
}, {
  version: 2,
  name: "workflows-reminders-and-notifications",
  sql: `
    CREATE TABLE reminders (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      due_at INTEGER NOT NULL,
      timezone TEXT NOT NULL,
      recurrence TEXT NOT NULL,
      recurrence_weekday INTEGER,
      state TEXT NOT NULL CHECK(state IN ('active','completed','cancelled')),
      next_run_at INTEGER,
      last_delivered_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER,
      metadata TEXT
    );
    CREATE INDEX reminders_due_idx ON reminders(state, next_run_at);
    CREATE TABLE workflows (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('created','pending_approval','scheduled','running','waiting','completed','failed','cancelled')),
      enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
      timezone TEXT NOT NULL,
      scheduled_at INTEGER,
      next_run_at INTEGER,
      schedule TEXT,
      definition TEXT NOT NULL,
      current_step INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      started_at INTEGER,
      completed_at INTEGER,
      error TEXT,
      conversation_id TEXT
    );
    CREATE INDEX workflows_next_run_idx ON workflows(enabled, status, next_run_at);
    CREATE TABLE workflow_executions (
      id TEXT PRIMARY KEY NOT NULL,
      workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('running','waiting','completed','failed','cancelled')),
      current_step INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      completed_at INTEGER,
      error TEXT,
      result TEXT,
      approval_refs TEXT NOT NULL
    );
    CREATE INDEX workflow_executions_workflow_idx ON workflow_executions(workflow_id, started_at);
    CREATE TABLE workflow_notifications (
      id TEXT PRIMARY KEY NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      read_at INTEGER,
      related_id TEXT,
      metadata TEXT
    );
  `,
}, {
  version: 3,
  name: "workflow-authoring-proposals-and-recovery",
  sql: `
    CREATE TABLE workflow_authoring_proposals (
      id TEXT PRIMARY KEY NOT NULL,
      conversation_id TEXT,
      kind TEXT NOT NULL CHECK(kind IN ('create_reminder','create_workflow','edit_reminder','complete_reminder','delete_reminder','cancel_workflow','enable_workflow','disable_workflow')),
      status TEXT NOT NULL CHECK(status IN ('pending','confirmed','rejected','expired')),
      payload TEXT NOT NULL,
      explanation TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      confirmed_at INTEGER,
      artifact_id TEXT
    );
    CREATE INDEX workflow_authoring_proposals_status_idx ON workflow_authoring_proposals(status, expires_at);
    CREATE TABLE workflow_execution_steps (
      id TEXT PRIMARY KEY NOT NULL,
      execution_id TEXT NOT NULL REFERENCES workflow_executions(id) ON DELETE CASCADE,
      step_id TEXT NOT NULL,
      step_index INTEGER NOT NULL,
      tool_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','running','completed','failed','cancelled','uncertain')),
      approval_ref TEXT,
      outcome TEXT,
      error TEXT,
      started_at INTEGER,
      completed_at INTEGER,
      retryability TEXT NOT NULL CHECK(retryability IN ('safe','review','unsafe'))
    );
    CREATE INDEX workflow_execution_steps_execution_idx ON workflow_execution_steps(execution_id, step_index);
  `,
}];

export class KaraDatabase {
  readonly path: string;
  readonly #config: ReturnType<typeof DatabaseConfigurationSchema.parse>;
  #client: BetterSqlite3.Database | undefined;
  #drizzle: BetterSQLite3Database<typeof schema> | undefined;

  constructor(configuration: DatabaseConfigurationInput) {
    const parsed = DatabaseConfigurationSchema.safeParse(configuration);
    if (!parsed.success) throw new InvalidConfigurationError("database", "Database configuration is invalid.");
    this.#config = parsed.data;
    this.path = parsed.data.databasePath === ":memory:" ? ":memory:" : resolve(parsed.data.databasePath);
  }

  get client(): BetterSqlite3.Database {
    if (!this.#client) throw new DatabaseOperationError("access closed connection", "DATABASE_CLOSED");
    return this.#client;
  }

  get orm(): BetterSQLite3Database<typeof schema> {
    if (!this.#drizzle) throw new DatabaseOperationError("access closed connection", "DATABASE_CLOSED");
    return this.#drizzle;
  }

  get isOpen(): boolean { return this.#client !== undefined && this.#drizzle !== undefined; }
  get schemaVersion(): number { return this.isOpen ? Number(this.client.pragma("user_version", { simple: true })) : 0; }

  open(): this {
    if (this.isOpen) return this;
    if (this.path !== ":memory:") {
      const parent = dirname(this.path);
      mkdirSync(parent, { recursive: true });
      try {
        const stats = statSync(this.path);
        if (!stats.isFile()) throw new InvalidConfigurationError("database", "Configured database path is not a file.");
      } catch (error) {
        if (error instanceof InvalidConfigurationError) throw error;
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new DatabaseOperationError("inspect database path");
      }
    }
    try {
      const client = new BetterSqlite3(this.path);
      this.#client = client;
      client.pragma("foreign_keys = ON");
      client.pragma(`busy_timeout = ${this.#config.busyTimeoutMs}`);
      if (this.path !== ":memory:") client.pragma("journal_mode = WAL");
      this.#drizzle = drizzle(client, { schema });
      this.migrate();
      return this;
    } catch (error) {
      this.#client?.close();
      this.#client = undefined;
      this.#drizzle = undefined;
      if (error instanceof InvalidConfigurationError) throw error;
      throw new DatabaseOperationError("initialize database", "MIGRATION_FAILED");
    }
  }

  close(): void {
    if (!this.#client) return;
    try { this.#client.close(); }
    catch { throw new DatabaseOperationError("close database"); }
    finally { this.#client = undefined; this.#drizzle = undefined; }
  }

  async shutdown(): Promise<void> { this.close(); }

  transaction<T>(operation: () => T): T {
    try { return this.client.transaction(operation)(); }
    catch (error) {
      if (error instanceof DatabaseOperationError) throw error;
      throw new DatabaseOperationError("transaction");
    }
  }

  private migrate(): void {
    const client = this.client;
    client.exec("CREATE TABLE IF NOT EXISTS kara_migrations (version INTEGER PRIMARY KEY NOT NULL, name TEXT NOT NULL, applied_at INTEGER NOT NULL)");
    const current = Number(client.pragma("user_version", { simple: true }));
    const maximum = MIGRATIONS.at(-1)?.version ?? 0;
    if (current > maximum) throw new InvalidConfigurationError("database", "Database schema is newer than this application supports.");
    for (const migration of MIGRATIONS) {
      if (migration.version <= current) continue;
      this.transaction(() => {
        client.exec(migration.sql);
        client.prepare("INSERT INTO kara_migrations(version, name, applied_at) VALUES (?, ?, ?)").run(migration.version, migration.name, Date.now());
        client.pragma(`user_version = ${migration.version}`);
      });
    }
  }
}
