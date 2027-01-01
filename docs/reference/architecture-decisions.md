# Architecture decisions

This is a concise record of decisions visible in the current implementation, not a claim that a formal ADR approval process already exists.

## Provider-agnostic core

`InferenceProvider` is the execution boundary. Model selection and provider-specific HTTP formats do not enter persona or conversation contracts.

## Separate internal and provider model identity

Model IDs are globally unique in Kara, while provider IDs scope provider-native identifiers. This allows two providers to publish the same native name without collision.

## Declared and verified capabilities differ

Catalog discovery is incomplete and not trusted to infer capabilities. Hard routing constraints use verified capability metadata; names do not establish behavior.

## Persisted active model as a preference, not a bypass

One active Kara model ID is persisted for the user, validated for registration/availability/resources at selection time, and supplied as a preference to routing. A per-conversation selector and automatic bypass of required capabilities were deliberately not added. This keeps a single predictable default while preserving hard constraints.

## Workflow proposals require explicit confirmation

Natural-language workflow/reminder text is untrusted input. The deterministic recognizer produces structured proposals with expiry, and confirmation revalidates tools, inputs, dependencies, permissions, schedules, and limits before persistence. Model output is never executed directly, and interrupted side effects are not automatically replayed.

## Separate localhost Kokoro sidecar with browser fallback

Kokoro is a separate localhost FastAPI process rather than an inference provider or plugin. The desktop prefers it when healthy and selected, falls back to browser SpeechSynthesis when unavailable, and rethrows when a ready Kokoro request fails. Keeping the sidecar separate isolates Python/model lifecycle from the Node backend while preserving a provider-neutral voice boundary.

## Full-WAV Kokoro chunks, not first-audio streaming

The current desktop provider uses bounded text chunks and full `/tts` requests. `/tts/stream` delivers already-synthesized WAV as chunked HTTP bytes. Chunk-level Kokoro output and sub-second first audio were not implemented; documenting them as streaming would overstate the architecture.

## Explicit local persistence and memory

SQLite initialization is caller-controlled and migrations are versioned. Conversation history and long-term memory have separate contracts and tables. Memory writes are explicit rather than automatic message extraction.

## In-process plugins for the current milestone

Manifest checks, dependencies, permission policy, and lifecycle management are implemented, but plugins are not sandboxed. This limitation is documented and a future isolation design must be treated as an architectural change.

See [system design](../architecture/system-design.md) and [security](../../SECURITY.md).
