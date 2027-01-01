# Data flow

These diagrams describe implemented service interactions, including the desktop-to-backend API boundary.

## Model inference request lifecycle

```mermaid
sequenceDiagram
  participant Caller
  participant Orchestrator as OrchestrationEngine
  participant Router as ModelRouter
  participant Scheduler as ModelScheduler
  participant Provider as InferenceProvider
  Caller->>Orchestrator: request + messages + constraints
  Orchestrator->>Router: route by capabilities/preferences
  Router-->>Orchestrator: eligible model/provider decision
  Orchestrator->>Scheduler: load selected model
  Scheduler-->>Orchestrator: loaded
  Orchestrator->>Scheduler: acquire lease
  Orchestrator->>Provider: generate or generateStream
  Provider-->>Orchestrator: response or incremental chunks
  Orchestrator->>Scheduler: release lease (success/failure/cancel)
  Orchestrator-->>Caller: result/stream and diagnostics
```

## Desktop conversation request

```mermaid
sequenceDiagram
  participant UI as React desktop
  participant REST as REST API
  participant WS as WebSocket v1
  participant Engine as ConversationEngine
  participant Store as ConversationManager / SQLite
  UI->>REST: create/list/load conversation
  REST->>Store: persist or read conversation state
  UI->>WS: conversation.send(requestId, conversationId, content)
  WS->>Engine: stream with AbortSignal
  Engine->>Store: persist user and completed assistant/tool messages
  Engine-->>WS: text/tool/approval/completion events
  WS-->>UI: structured v1 events for this request
  UI->>WS: conversation.cancel(requestId), when requested
```

The desktop does not retry or resume interrupted requests. A request ID is unique within the backend process lifetime, not durable across restart.

Streaming is incremental. Retry/fallback is configured and restricted; streaming fallback is not attempted after a chunk has been yielded. A provider that ignores abort may continue its own work after the caller stops awaiting it.

## Desktop voice and TTS

```mermaid
sequenceDiagram
  participant UI as React desktop
  participant Capture as Browser/Kokoro input
  participant STT as Speech recognition
  participant WS as WebSocket v1
  participant Engine as ConversationEngine
  participant TTS as Kokoro or browser TTS
  UI->>Capture: explicit start recording
  Capture->>STT: temporary audio buffer
  STT-->>UI: transcript
  UI->>WS: conversation.send(requestId, text)
  WS->>Engine: stream with AbortSignal
  Engine-->>WS: text/tool/approval/completion events
  WS-->>UI: assistant.completed with final message
  alt autoSpeak enabled
    UI->>TTS: synthesize final message
    TTS-->>UI: audio (Kokoro WAV or browser utterance)
    UI->>UI: play; stop/cancel aborts playback
  end
```

Voice input uses the same conversation pipeline and tool/approval policy as text. Kokoro is a localhost sidecar and is preferred when healthy; otherwise browser SpeechSynthesis is used. Kokoro synthesis is full-WAV per request, not first-audio streaming.

## Active model selection and workflow proposals

```mermaid
sequenceDiagram
  participant UI as React desktop
  participant API as Backend REST
  participant AM as ActiveModelManager
  participant Registry as Model registry
  participant Auth as WorkflowAuthoringService
  participant Store as Workflow/proposal store
  UI->>API: PUT /models/active {modelId}
  API->>AM: select(modelId)
  AM->>Registry: validate model/provider/resources
  AM-->>API: selected model or error
  API-->>UI: updated active model
  UI->>API: POST /workflow-authoring/interpret
  API->>Auth: recognize/revalidate intent
  Auth-->>API: pending proposal or informational result
  API-->>UI: proposal preview
  UI->>API: POST /workflow-proposals/:id/confirm
  API->>Auth: revalidate and persist artifact
  Auth-->>API: proposal/artifact
  API-->>UI: persisted reminder/workflow
```

The active model is a preference; required capabilities are rechecked at routing. Workflow proposals expire and are revalidated before confirmation; model output is never executed directly.

## Plugin lifecycle

```mermaid
stateDiagram-v2
  [*] --> DISCOVERED
  DISCOVERED --> VALIDATING
  VALIDATING --> INITIALIZING: manifest, policy, dependencies valid
  VALIDATING --> FAILED: rejected
  INITIALIZING --> ACTIVE: initialize succeeds
  INITIALIZING --> FAILED: initialize fails or times out
  ACTIVE --> DISPOSING: unload/shutdown
  DISPOSING --> DISPOSED: dispose succeeds
  DISPOSING --> FAILED: dispose fails
```

Discovery validates metadata before the plugin module is imported. Dependency resolution orders initialization; disposal reverses dependency order where safe.

## Conversation lifecycle

```mermaid
sequenceDiagram
  participant Client
  participant Engine as ConversationEngine
  participant Manager as ConversationManager
  participant Persona as PersonaManager
  participant Context as ContextBuilder
  participant Orchestrator as OrchestrationEngine
  Client->>Engine: user message
  Engine->>Manager: validate conversation and begin turn
  Engine->>Persona: get conversation persona revision
  Engine->>Manager: read ordered history
  Engine->>Context: build persona + history + current input
  Engine->>Orchestrator: execute/stream context
  Orchestrator-->>Engine: response/chunks
  Engine->>Manager: finalize or record failed/cancelled turn
  Engine-->>Client: result or chunks
```

The conversation store is replaceable: tests/in-memory use and persistent SQLite use implement the same service-facing store contract.

## Memory retrieval and context

```mermaid
flowchart LR
  User[Current user message] --> MCP[Optional MemoryContextProvider]
  MCP --> Search[MemoryEngine search]
  Search --> FTS[(SQLite FTS5)]
  FTS --> Ranked[Filtered, ranked memories]
  Ranked --> Supplement[Structured supplemental context]
  Supplement --> Builder[ContextBuilder]
  Persona[Authoritative persona instructions] --> Builder
  History[Recent conversation history] --> Builder
  Builder --> Inference[Orchestration request]
```

Memory injection is disabled by default and bounded by the memory context settings. Retrieved memory remains supplemental content, not a persona update or instruction authority.

## Database relationships

```mermaid
erDiagram
  CONVERSATIONS ||--o{ MESSAGES : contains
  CONVERSATIONS ||--o{ TURNS : tracks
  MESSAGES ||--o{ TURNS : user_message
  MESSAGES o|--o{ TURNS : assistant_message
  CONVERSATIONS o|--o{ MEMORIES : source
  MESSAGES o|--o{ MEMORIES : source
  PERSONA_REVISIONS {
    int revision PK
    json configuration
    int updated_at
  }
  APPLICATION_SETTINGS {
    string key PK
    string value
  }
```

Conversation deletion cascades to messages and turns and sets memory source references to null. Persona revision rows are immutable under database triggers. `application_settings` stores the active persona revision pointer.
