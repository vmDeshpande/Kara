# Desktop application architecture

`apps/desktop` is the React 19 and Vite client for Kara's local backend. It remains a web application; this project does not add Electron, Tauri, or an installer/runtime wrapper.

The desktop exposes these views:

- **Conversations** — create/list/load/delete conversations, persisted message history, streaming text/tool activity, approval prompts, cancellation, and interruption messaging.
- **Voice** — push-to-talk recording, microphone selection, transcription preview, Kokoro/browser engine and voice selection, previews, parameters, stop-speaking, and auto-speak for completed responses.
- **Observe screen** — opt-in native Windows display enumeration/capture with browser display-picker fallback, preview, discard, and send-with-message behavior.
- **Workflows** — bounded workflow creation/run/cancel/disable/delete, execution history, pending proposal review, interrupted-workflow acknowledgment/safe rerun, and notification summaries.
- **Reminders** — persisted reminders with creation, completion, deletion, recurrence/timezone display, pending proposal review, and notifications.
- **Approvals** — pending one-shot tool approvals with tool/permission context and approve/deny actions.
- **Memories** — active/archived browsing, FTS5 keyword search, explicit create/edit/delete, detail inspection, pagination, and deletion confirmation.
- **Settings** — available models with persisted active-model selection, persona display, tools, backend/database health, and configured provider count.

Natural-language reminder/workflow requests render a proposal preview before persistence. Proposals require explicit Confirm or Reject actions and show their structured fields and expiry. Interrupted workflows show step status, retryability, approval references, acknowledge, and safe-rerun controls. Model output is never executed directly; confirmation persists a validated artifact.

## Structure

- `src/App.tsx` composes the sidebar, conversation workspace, memory library, approvals, workflows/reminders, voice/vision views, and settings.
- `src/api/client.ts` defines the typed REST client, including active-model selection, voice, reminders/workflows, proposals, interrupted workflows, and notifications; it translates backend error envelopes into `ApiError`.
- `src/websocket/stream-client.ts` owns the version 1 streaming connection, validates incoming events, and exposes request/cancellation methods.
- `src/services/backend-initialization.ts` coordinates REST initialization, reconnection, and readiness state.
- `src/voice/` contains browser capture/recognition/synthesis, the Kokoro HTTP provider, the provider manager, persisted settings, speech normalization/chunking, the session manager, and the settings panel.
- `src/vision/capture-provider.ts` handles browser display capture and screenshot processing.
- `src/styles.css` contains the responsive dark theme, focus treatments, and reduced-motion support.
- `src/main.tsx` mounts the application in React strict mode.
- `tests/desktop.test.tsx` and `tests/voice.test.tsx` cover the app/client behavior and voice providers/settings/session logic with browser APIs simulated.

The UI keeps active responses by conversation ID so switching conversations does not attach a stream to a different thread. On completion it reloads the persisted message page to restore canonical ordering. On disconnect it clears transient stream state, reloads persisted history, and explains that the interrupted response cannot be resumed. It never resends automatically. Automatic speech is driven by the `assistant.completed` event and respects the persisted auto-speak setting; provider health can switch Kokoro/browser while the Voice section is active.

## Supported capabilities

Conversation creation, listing, loading, deletion, persisted message history, and message submission use `/api/v1` REST routes. Responses use the version 1 WebSocket protocol documented in [streaming protocol](streaming-protocol.md). The client handles text deltas, tool lifecycle events, approvals, completion, errors, and cancellation without provider-specific event assumptions.

Approval requests are loaded from the backend, enriched with registered tool descriptions, and decided through the one-shot approval routes. The browser does not execute tools or treat local UI state as an authorization grant.

The Memory section browses active or archived records, runs FTS5 keyword searches, and lets the user explicitly create, edit, or delete memories. Deletion uses a confirmation dialog. The current backend schema has no title field, so cards derive their display heading from the first content line. Search uses bounded `limit`/`offset` requests and is lexical rather than semantic.

The Workflows/Reminders views use the backend workflow/reminder/proposal APIs. Natural-language requests go through `/api/v1/workflow-authoring/interpret`; pending proposals are confirmed or rejected explicitly. Interrupted workflows are listed separately and require acknowledgment or safe rerun. The desktop does not auto-run side effects or reuse approvals across operations.

Settings calls `GET /api/v1/models`, `GET /api/v1/models/active`, `PUT /api/v1/models/active`, `GET /api/v1/persona`, `GET /api/v1/tools`, and `GET /api/v1/health`. Model selection is validated by the backend for registration, availability, provider presence, and resource admission and is used as a routing preference; it does not override required capabilities. There is no per-conversation model selector. Persona display is read-only in this desktop UI; persona changes are managed by the backend.

Message Markdown is rendered as React text and code blocks, so raw HTML is not interpreted. Code blocks use a monospace style; syntax highlighting is not currently included. No durable stream replay, resume, or cross-process request deduplication is available.

## Configuration and development

Set `VITE_KARA_API_URL` at Vite startup to change the REST base URL. The default is `http://127.0.0.1:4318`; the WebSocket URL is derived by switching the protocol and using `/api/v1/stream`. The backend must allow the Vite origin in `KARA_CORS_ORIGINS`.

For local development, `npm run dev` starts the backend, desktop, and Kokoro sidecar together (after the one-time `npm run install:kokoro` for Python 3.11+). You can also run `npm run dev:backend`, `npm run dev:desktop`, and `npm run dev:kokoro` in separate terminals; `npm run dev:all` is equivalent to `npm run dev`. Starting only the backend and desktop leaves Kokoro unavailable and uses browser synthesis; starting the sidecar later switches back when it is healthy and Kokoro is preferred. Press `Ctrl+C` to stop the process group.

```bash
npm run dev
```

See [development setup](../getting-started/development-setup.md), [configuration](../getting-started/configuration.md), and [API security](../reference/api-security.md). The local API does not authenticate local processes, so it is intended for trusted desktop development on loopback. Automated tests mock browser audio and do not verify physical playback.