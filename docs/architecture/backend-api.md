# Backend application API

`backend/src/app/compose.ts` assembles the database, persona, conversation, memory, provider/model registries, active-model manager, scheduler, router, orchestration, tool registry/runtime, approval manager, screen-capture service, voice registry/session, workflow engine, and workflow authoring service. `BackendApplication` owns the Express server, WebSocket transport, and orderly shutdown. Tests can inject an orchestrator or the service graph; route handlers call existing service methods.

The default listener binds to `127.0.0.1:4318`. Providers and models are configured with validated `KARA_PROVIDERS_JSON` and `KARA_MODELS_JSON` environment values; empty arrays are valid and leave inference unavailable until configured. The SQLite database is shared by conversation, persona, memory, workflow/reminder, proposal, execution-step, notification, and active-model settings repositories. Provider health is not probed during startup, so a missing local provider does not prevent the API from starting.

## REST

All API responses use `{ "ok": true, "data": ... }` or `{ "ok": false, "error": { "code": ..., "message": ... } }`. Conversation and message list routes use `limit` and `offset`. Message creation delegates to `ConversationEngine`; it does not recreate turn or persistence logic.

See [endpoint reference](api-reference.md) for examples. Persona updates create a new immutable persona revision. Memory creation is an explicit API operation. Active-model selection is persisted and validated; workflow proposals require explicit confirmation; reminders/workflows reuse the existing tool runtime and approval lifecycle.
Native screen capture routes are `GET /api/v1/screen-capture/status`, `GET /api/v1/screen-capture/displays`, and `POST /api/v1/screen-capture/capture`. Capture is denied unless `KARA_SCREEN_CAPTURE_ENABLED=true`; capture itself remains a one-shot explicit API call and is not streamed or persisted.

## Streaming protocol

WebSocket clients connect to `/api/v1/stream` and send version 1 JSON messages. A client supplies a fresh `requestId` for each conversation send. The server emits text deltas immediately and maps tool events to a provider-neutral protocol. See [streaming protocol](streaming-protocol.md).

There is no message replay or resume. Reusing a request ID during the running process is rejected to prevent a retry from starting another tool cycle. The deduplication cache is in memory, so a backend restart clears it. Clients should create a new request ID for a new user action and should not automatically retry an uncertain in-flight action.

## Trust and lifecycle

This is a single-user, local-first trust boundary, not a multi-user authorization system. The default loopback bind and CORS list reduce accidental browser access; they do not authenticate local processes. A caller that can reach the local port can access conversations, memory, persona settings, tools, approvals, active-model selection, reminders/workflows, proposals, and notifications. Proposal confirmation is an explicit API action and cannot be inferred from model text.

Shutdown rejects new work, aborts active HTTP/stream requests, closes sockets, stops workflow scheduling, disposes voice providers, shuts down the model scheduler, disposes providers, and closes SQLite. Tool AbortSignals are cooperative: non-cooperative JavaScript may continue after a request is cancelled or times out.
