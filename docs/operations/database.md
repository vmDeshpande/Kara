# Database operations

`KaraDatabase` wraps a `better-sqlite3` connection and a Drizzle handle. Database initialization is explicit: create `new KaraDatabase({ databasePath, busyTimeoutMs? })`, call `open()`, then construct the SQLite repositories. `open()` creates the parent directory for file paths, enables foreign keys, sets the busy timeout, and enables WAL for file databases. Use `close()` or `shutdown()` at process shutdown.

```ts
const database = new KaraDatabase({ databasePath: "./data/kara.sqlite" }).open();
try {
  const conversations = createPersistentConversationManager(persona, database);
  // Use repository-backed services here.
} finally {
  await database.shutdown();
}
```

This example demonstrates the database/repository construction shape; the current application composition is in `backend/src/app/compose.ts`. `:memory:` is useful for isolated tests. Database open does not wipe an existing file; migration errors and a schema newer than supported fail initialization. Foreign keys and transactions protect related conversation, memory, workflow, and active-setting operations.

The schema stores conversations, ordered messages, turns, immutable persona revisions, application settings (including the active model ID), separate memory records, reminders, workflows, workflow executions/steps, authoring proposals, notifications, and their metadata. See [schema/migration details](migrations.md) and [persistent storage architecture](../architecture/persistent-storage-memory.md).

SQLite data is not encrypted by Kara. Back up and protect the database file and WAL/shm companions according to your operating-system policy.
