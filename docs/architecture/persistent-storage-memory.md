# Persistent storage and long-term memory

## Database setup and migrations

`KaraDatabase` owns a `better-sqlite3` connection and Drizzle ORM handle. Construct it with an explicit `databasePath` (or `:memory:` in tests) and call `open()` during application composition, before creating persistent repositories. It creates parent directories when needed, enables foreign keys and a busy timeout, uses WAL for file databases, and applies versioned migrations transactionally. It does not drop or replace an existing database. Unsupported/newer schemas and migration errors fail initialization. Call `close()` or `shutdown()` at application shutdown.

The current migration set creates conversation, message, turn, persona revision, settings, and memory tables plus the FTS5 index and synchronization triggers; migrations 2 and 3 add reminders, workflows, workflow executions, execution steps, notifications, and workflow authoring proposals. `schemaVersion` reports SQLite's `user_version`. The SQL migration list is the source of migration execution; Drizzle table definitions provide typed query access for the core entities. There is no automatic schema recreation or destructive reset path.

Use `createPersistentPersonaManager()` and `createPersistentConversationManager()` with the same open database to assemble persistent conversation services. Database initialization remains explicit and separate from server or assistant startup.

## Conversations and persona revisions

## Workflows, reminders, proposals, and active model

Migrations 2 and 3 add `reminders`, `workflows`, `workflow_executions`, `workflow_execution_steps`, `workflow_notifications`, and `workflow_authoring_proposals`. Reminders/workflows store timezone, recurrence/definition, state, due/next-run times, execution status, approval references, outcomes/errors, and notification/read state. Authoring proposals store their kind, payload, explanation, expiry, confirmation state, and artifact ID. Workflow execution steps store per-step status, approval references, outcomes/errors, timestamps, and retryability.

`application_settings` also stores the persisted active model ID under `active_model_id`. `ActiveModelManager` reads it at startup and validates selections for registration, availability, provider presence, and resource admission. It does not store model credentials or bypass required capabilities.

`SQLiteConversationStore` implements the existing `ConversationStore`. Message sequence is unique per conversation and assigned inside a transaction. Starting a turn writes its user message and turn together; successful finalization writes the assistant message and completed turn together. Failed and cancelled turns are preserved. Foreign keys cascade conversation deletion to messages and turns and clear optional memory source references. Duplicate message IDs are rejected by SQLite.

`SQLitePersonaRevisionRepository` stores each validated persona revision as a new row and switches the active revision in the same transaction. Historical revision rows have SQLite triggers preventing update and deletion. `PersonaManager` validates all restored JSON before exposing a revision. Conversations retain their original persona revision when the active persona changes. Persona updates remain explicit administrative operations.

## Memory categories and operations

`MemoryEngine` stores memories independently from conversation rows through `MemoryRepository`. Categories are episodic, semantic, preference, and procedural. Each row carries content, timestamps, optional source IDs, bounded importance and confidence, tags, state, and optional metadata. The current schema has no persisted title field; the desktop derives a display label from the first content line. Creation is explicit; conversation messages are never copied into memory automatically. Active duplicate content within the same category is normalized for practical duplicate detection. An update changes only the supplied fields. Archive retains a record; delete removes it and its full-text entry.

`SQLiteMemoryRepository` implements CRUD, list filters, recent updates, and `MemoryRetriever`. FTS5 indexes content and tags. Search normalizes Unicode text to terms, quotes every term, binds the MATCH expression as a parameter, applies active/category/tag filters, ranks with SQLite `bm25`, and returns a bounded result set with relevance values. List and keyword search support limit/offset pagination. Empty queries return no results. Search has no embedding or vector behavior.

`PersistentMemoryPlugin` adapts the existing provider-agnostic `MemoryPlugin` contract. Its explicit `remember()` call maps to a semantic memory, while `retrieve()` uses keyword search. The plugin validates configuration, opens its owned database connection during initialization, and closes it during disposal. PluginManager exposes its declared memory capabilities only while the plugin is active.

## Context integration

`MemoryContextProvider` is optional and disabled by default. Set `KARA_MEMORY_CONTEXT_JSON` to validated JSON such as `{"enabled":true,"maxMemories":6,"minimumRelevance":0.1}` to enable it in the composed application. When enabled it searches only a bounded number of active memories relevant to the current user message. It returns structured context items with category, relevance, tags, and available conversation/message source IDs. `ContextBuilder` labels these as retrieved reference material, JSON-quotes each memory, keeps persona instructions first and authoritative, and includes only whole items that fit its configured character budget. It reports included and omitted supplemental item counts. An unavailable memory search contributes no context and does not fail the conversation. Memory retrieval does not modify the persona or execute instructions from stored memories.

The desktop Memory section uses the same API and supports browsing active or archived records, FTS keyword search, explicit create/edit/delete, and bounded pagination. Delete requires confirmation. Search is lexical and does not silently persist search results or conversation messages.

## Privacy and limits

Database paths are configurable and no credentials are part of persona or memory configuration. Memory metadata keys resembling credential fields and common credential-like content patterns are rejected; this is input screening, so callers must not supply API credentials as memory content. SQLite database files are not encrypted automatically; no OS-level filesystem protection is claimed. Events do not carry memory content. Conversation history and persona revisions are stored in SQLite, but no backup, retention, or cross-process migration lock policy is included. FTS5 ranking is keyword-based, and relevance scores are relative lexical scores rather than semantic confidence. Memory extraction remains a separate future component.
