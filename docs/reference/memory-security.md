# Memory security and privacy

Kara memories are stored in the local SQLite database and are global to the single local user; source conversation/message IDs record provenance and are not access controls. They are visible to any process that can access that database or the unauthenticated local API. Loopback binding and CORS do not authenticate local processes. Database files are not encrypted automatically; protect the project data directory with operating-system account and filesystem controls.

Memory create and update requests use Zod validation. The existing schema rejects metadata keys that resemble credentials and screens common credential-like content patterns. This is heuristic input screening, not a guarantee that all sensitive information is detected. Do not store passwords, API keys, tokens, or other credentials as memory content.

Memory content is not included in request logs. API errors return generic validation or operation messages rather than memory contents or database errors. Deletion removes the row and its FTS5 entry; it is not a secure-erasure guarantee for database pages, WAL files, backups, or filesystem storage.

Conversation retrieval is disabled by default. When enabled through `KARA_MEMORY_CONTEXT_JSON`, active matching memories are inserted as bounded, JSON-quoted reference material. The context builder labels them as data, keeps persona instructions authoritative, and drops items that exceed the character budget. Memory text cannot grant tool permissions or approvals. No conversation message is automatically promoted to a memory.

Search uses SQLite FTS5 keyword tokenization and `bm25` ranking. It is not embedding-based semantic search. Empty queries return no matches, and archived or deleted memories are excluded from default active retrieval.
