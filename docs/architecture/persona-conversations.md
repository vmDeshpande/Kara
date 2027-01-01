# Persona and conversation engine

## Persona configuration and revisions

`PersonaManager` accepts a Zod-validated `PersonaConfiguration` at construction. It keeps an authoritative active snapshot containing the name and identity, traits, communication style, tone, behavior guidelines, response preferences, boundaries, language preferences, and interaction style. `updateConfiguration()` is the explicit administrative update path. It validates the complete replacement before applying it and assigns a monotonically increasing in-process revision.

Snapshots and nested arrays are copied when returned. The manager renders a stable system instruction in a fixed section order and says that persona configuration cannot be changed by model output. It does not expose any method for model responses to update the persona. Revisions remain available in memory so existing conversations can continue with the persona version they started with; new conversations use the active revision.

## Conversation contracts and history

`Conversation`, `ConversationMessage`, and `ConversationTurn` are provider-independent records. Messages carry a monotonically assigned sequence within their conversation, timestamp, role, content, optional metadata/tool-call details, and optional actual model/provider execution IDs. Turns track user and assistant message IDs, status, timestamps, cancellation details, and safe diagnostics.

`ConversationManager` serializes mutations per conversation. Starting a turn appends the user message and creates a running turn atomically through the storage interface, while returning the preceding history snapshot for context construction. Finalizing a successful turn appends the assistant response and marks the turn complete in one store operation. Failed or cancelled turns retain the user message and turn record but do not create a successful assistant message.

`ConversationStore` is the persistence boundary. `InMemoryConversationStore` copies records on reads and writes and supports independent histories. `SQLiteConversationStore` implements the same contract for persistent use, and `createPersistentConversationManager()` assembles it with a `KaraDatabase`. Conversation history here is short-term conversation context, not long-term memory.

## Context construction

`ContextBuilder` puts one authoritative persona system message first, then selected history in original order, then the current user message. Historical system messages are omitted so they cannot duplicate or supersede the persona instruction. Optional request-specific instructions are appended inside the system message and explicitly subordinate to persona identity and boundaries. An optional `ContextSupplementProvider` can add bounded reference material; Milestone 8 supplies `MemoryContextProvider` for opt-in keyword memory retrieval.

The `recent` truncation policy preserves the newest whole history messages that fit the configured history-count and character budgets. It never truncates the current user message; if the persona instruction and current message exceed the budget, the result reports `currentMessageExceedsLimit`. The context result also reports truncation and omitted history count. `ContextSupplementProvider` is an extension point for future supplemental context; no memory retrieval is implemented here.

## Turn lifecycle and orchestration

`ConversationEngine` validates a user request, creates the turn, retrieves the persona revision associated with the conversation, builds context, then calls the existing `OrchestrationEngine`. Conversation defaults and per-request overrides pass through as model/provider preferences, capabilities, generation settings, and timeout. The engine also includes the persisted active model from `ActiveModelManager` as a preferred model ID; it remains a routing preference and never overrides required capabilities. The engine does not select or call providers itself, and the actual selected model/provider IDs are copied from the orchestration result into the assistant message.

The lifecycle is `running -> completed | failed | cancelled`. For streaming, chunks are forwarded as received and accumulated in order. The assistant message is committed only after the orchestration completion event. An orchestration error, timeout, malformed/incomplete stream, or early consumer return finalizes the turn as failed or cancelled without storing partial assistant text as a successful message. Cancellation is passed into orchestration, which owns model leases and provider cleanup.

Tool-call data can be retained on a message for future compatibility. Context construction itself executes no tools; after an orchestration response containing tool calls, `ConversationEngine` runs a bounded tool cycle through `ToolExecutionRuntime`, applying permission checks and one-shot approvals, persisting tool-call/tool-result messages in order, and requesting the next bounded response. Request-scoped vision images are validated and passed through context/orchestration/provider adapters; only a small attachment marker is persisted in message text. Typed events include IDs, counts, states, diagnostics, and failure codes, and omit conversation content. Listener failures are collected and do not interrupt conversation work.

## Configuration and limitations

Persona and conversation schemas use Zod. Conversation defaults include required/preferred capabilities and model/provider IDs, generation settings, timeout, history count, and context character budget. No model name or credential is embedded in persona configuration.

The default manager can use in-memory stores, while the explicit persistent composition uses SQLite for persona revisions, conversations, messages, turns, workflow/reminder/proposal records, and active-model settings. Revisions are not compacted. Context limits count characters rather than tokenizer tokens. A caller that abandons a streaming iterator should return or abort it so the turn is finalized promptly. Memory retrieval is optional keyword-based FTS5 context; there is no vector search, tool execution inside context construction, packaged desktop runtime, personality evolution, or self-learning.
