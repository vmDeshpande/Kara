# Glossary

| Term | Meaning in Kara |
|---|---|
| Kara model ID | Globally unique internal model definition ID. |
| Provider model ID | Identifier understood by a specific provider; kept separate from the Kara ID. |
| Declared capability | Configured assertion that a model can do something; not sufficient for hard routing requirements. |
| Verified capability | Capability explicitly established as supported and used for required routing constraints. |
| Provider | Implementation of inference operations and provider model catalog access. |
| Plugin | Dynamically loaded component with metadata, lifecycle, capabilities, and optional permission declarations. |
| Model lease | Scheduler handle preventing unload/eviction while a caller uses a loaded model. |
| Turn | One user request and its assistant outcome within a conversation, including failed/cancelled states. |
| Persona revision | Validated fixed persona snapshot; conversations retain the revision they were created with. |
| Conversation history | Ordered messages for a conversation, distinct from long-term memory. |
| Memory | Explicitly created persistent record in episodic, semantic, preference, or procedural category. |
| FTS5 | SQLite full-text search extension used for keyword-based memory retrieval. |

Related: [architecture overview](../architecture/overview.md), [limitations](limitations.md).
