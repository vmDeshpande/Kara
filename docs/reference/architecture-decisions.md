# Architecture decisions

This is a concise record of decisions visible in the current implementation, not a claim that a formal ADR approval process already exists.

## Provider-agnostic core

`InferenceProvider` is the execution boundary. Model selection and provider-specific HTTP formats do not enter persona or conversation contracts.

## Separate internal and provider model identity

Model IDs are globally unique in Kara, while provider IDs scope provider-native identifiers. This allows two providers to publish the same native name without collision.

## Declared and verified capabilities differ

Catalog discovery is incomplete and not trusted to infer capabilities. Hard routing constraints use verified capability metadata; names do not establish behavior.

## Explicit local persistence and memory

SQLite initialization is caller-controlled and migrations are versioned. Conversation history and long-term memory have separate contracts and tables. Memory writes are explicit rather than automatic message extraction.

## In-process plugins for the current milestone

Manifest checks, dependencies, permission policy, and lifecycle management are implemented, but plugins are not sandboxed. This limitation is documented and a future isolation design must be treated as an architectural change.

See [system design](../architecture/system-design.md) and [security](../../SECURITY.md).
