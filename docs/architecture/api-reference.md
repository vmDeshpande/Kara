# API endpoint reference

Base URL: `http://127.0.0.1:4318`. Successful responses use `{ "ok": true, "data": ... }`; errors use `{ "ok": false, "error": { "code": "...", "message": "..." } }`. JSON request bodies are size-limited and validated. Resource IDs in paths are URL-encoded.

## Health and conversations

`GET /health` and `GET /api/v1/health` report database readiness and configured provider count.

```http
POST /api/v1/conversations
Content-Type: application/json

{"title":"Planning"}
```

`GET /api/v1/conversations?limit=50&offset=0` lists conversations. `GET /api/v1/conversations/:id` retrieves one. `DELETE /api/v1/conversations/:id` deletes it. `GET /api/v1/conversations/:id/messages?limit=50&offset=0` returns ordered messages.

```http
POST /api/v1/conversations/:id/messages
Content-Type: application/json

{"content":"What is 21 times 2?","timeoutMs":60000}
```

The route calls `ConversationEngine.sendMessage`, including its bounded tool cycle. An unavailable or unverified model can produce a structured request failure.

Visual messages may add an `images` array containing PNG/JPEG base64 data, width, and height. The route validates count, size, formats, signatures, and encoded dimensions before conversation/inference state is created. Images are attached only to that request and are not stored in message text or the database.

## Models and tools

- `GET /api/v1/models` lists registered public model fields.
- `GET /api/v1/models/available` lists currently admissible models.
- `GET /api/v1/models/active` reports the persisted active model (`modelId` and optional `model`).
- `PUT /api/v1/models/active` selects `{ "modelId": "..." }` after availability/provider/resource validation. It returns the selected model and updates the persisted preference.
- `GET /api/v1/models/:id` retrieves a registered model.
- `GET /api/v1/tools` and `GET /api/v1/tools/:id` expose registered tool metadata, required permissions, and availability. Executable implementations and runtime configuration are never returned.

Provider credentials and private metadata are omitted.

## Screen capture

- `GET /api/v1/screen-capture/status` reports backend authorization and native platform support.
- `GET /api/v1/screen-capture/displays` enumerates native displays and metadata.
- `POST /api/v1/screen-capture/capture` accepts optional `displayId`, `format`, `maxDimension`, `quality`, and display-relative `region`, and returns one transient image.

Native capture requires `KARA_SCREEN_CAPTURE_ENABLED=true`. Permission denial is returned as `403 SCREEN_CAPTURE_PERMISSION_DENIED`; unsupported native platforms return `501 SCREEN_CAPTURE_UNAVAILABLE`. Capture is one-shot and is never persisted automatically.

## Persona and memory

- `GET /api/v1/persona` returns the active persona revision.
- `PUT /api/v1/persona` validates and creates a new fixed persona revision.
- `GET /api/v1/memories?state=active&category=semantic&tags=work,style&limit=50&offset=0` lists explicit memories; the response `data` is an array.
- `POST /api/v1/memories` creates an explicit memory using the existing credential checks and deduplication rules. It returns `{ "memory": { ... }, "duplicate": false }`.
- `POST /api/v1/memories/search` accepts `{ "query": "...", "limit": 50, "offset": 0, "state": "active" }`. Search results are `{ "memory": { ... }, "relevance": 0.42 }` records; an empty query returns an empty array.
- `GET`, `PUT`, `DELETE /api/v1/memories/:id` retrieve, update, or delete a memory; `POST /api/v1/memories/:id/archive` archives one.

The list and search routes accept offsets up to 10,000,000 and limits up to 500. They preserve array responses and do not return a total count; clients can request the next page while a full page is returned. Search uses SQLite FTS5 keyword matching and `bm25` relevance, not vector or semantic search. Empty queries return an empty array. Memory records expose category, content, timestamps, source IDs, importance, confidence, tags, state, and optional validated metadata; there is no stored title field.

## Voice

- `GET /api/v1/voice/status` reports configured STT/TTS providers and recording limits.
- `POST /api/v1/voice/transcribe` accepts bounded base64 audio, media type, duration, and optional language.
- `POST /api/v1/voice/synthesize` accepts text, optional language/voice/speed/format and returns bounded base64 audio.

Voice routes require a configured backend provider for STT/TTS. Browser speech recognition/synthesis remain desktop fallback providers and are not backend inference. Audio is transient and is not persisted.

## Reminders and workflows

- `GET/POST /api/v1/reminders`
- `PUT/DELETE /api/v1/reminders/:id`
- `POST /api/v1/reminders/:id/complete`
- `GET/POST /api/v1/workflows`
- `GET/PUT/DELETE /api/v1/workflows/:id`
- `POST /api/v1/workflows/:id/run`
- `POST /api/v1/workflows/:id/cancel`
- `POST /api/v1/workflows/:id/disable`
- `GET /api/v1/workflows/:id/executions`
- `GET /api/v1/notifications`
- `POST /api/v1/notifications/:id/read`
- `POST /api/v1/workflow-authoring/interpret` with `{ "text": "...", "timezone": "...", "conversationId": "..." }`.
- `GET /api/v1/workflow-proposals` and `GET /api/v1/workflow-proposals/:id` list/read pending or known proposals.
- `POST /api/v1/workflow-proposals/:id/confirm` revalidates and persists the proposed reminder or workflow; it returns the proposal and artifact when successful.
- `POST /api/v1/workflow-proposals/:id/reject` rejects a pending proposal.
- `GET /api/v1/workflows/interrupted`
- `POST /api/v1/workflows/:id/acknowledge-interruption`
- `POST /api/v1/workflows/:id/rerun-safe`
- `GET /api/v1/workflow-executions/:id/steps`

Reminder creation requires a timezone and ISO date/time. Workflow creation requires a name, timezone, and bounded tool steps. Proposals expire after 10 minutes; confirmation revalidates tool names, Zod inputs, dependencies, permissions, schedules, step counts, and expiry.

## Approvals

- `GET /api/v1/approvals` lists pending requests without input arguments or digests.
- `POST /api/v1/approvals/:id/approve` and `/deny` decide a pending request once.
- `POST /api/v1/approvals/:id/revoke` revokes a grant only while the approval manager still supports revocation.

Repeated, expired, or unsupported decisions return `409 APPROVAL_NOT_PENDING`. Permission policy checks remain in the tool runtime; this API does not grant permissions.
