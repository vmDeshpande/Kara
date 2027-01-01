# Desktop application architecture

`apps/desktop` is the React 19 and Vite client for Kara's local backend. It remains a web application; this milestone does not add Electron, Tauri, or an installer/runtime wrapper.

The Visual observation section prefers opt-in native Windows capture with display selection, refresh, capture, cancellation, and status feedback. It falls back to the browser-mediated display picker after an explicit click. It previews one compressed frame and attaches it to a single submitted conversation request. See [vision architecture](vision.md) for provider routing and capture limits.
The Voice section starts push-to-talk recording only after an explicit button press. It exposes microphone selection, language/speed settings, transcription preview, stop/cancel recording, and stop-speaking controls. Recording and spoken response states are visually distinct and keyboard accessible.
The Workflows section lists bounded routines, allows explicit creation/run/cancel/disable, and shows persisted status. The Reminders section lists upcoming/completed reminders and supports explicit create/complete/delete. Both views render in-app notification summaries and loading/error states.

## Structure

- `src/App.tsx` composes the sidebar, conversation workspace, memory library, approvals, and settings views.
- `src/api/client.ts` defines the typed REST client and translates backend error envelopes into `ApiError`.
- `src/websocket/stream-client.ts` owns the version 1 streaming connection, validates incoming events, and exposes request/cancellation methods.
- `src/styles.css` contains the responsive dark theme, focus treatments, and reduced-motion support.
- `src/main.tsx` mounts the application in React strict mode.

The UI keeps active responses by conversation ID so switching conversations does not attach a stream to a different thread. On completion it reloads the persisted message page to restore canonical ordering. On disconnect it clears transient stream state, reloads persisted history, and explains that the interrupted response cannot be resumed. It never resends automatically.

## Supported capabilities

Conversation creation, listing, loading, deletion, persisted message history, and message submission use `/api/v1` REST routes. Responses use the version 1 WebSocket protocol documented in [streaming protocol](streaming-protocol.md). The client handles text deltas, tool lifecycle events, approvals, completion, errors, and cancellation without provider-specific event assumptions.

Approval requests are loaded from the backend, enriched with registered tool descriptions, and decided through the one-shot approval routes. The browser does not execute tools or treat local UI state as an authorization grant.

The Memory section browses active or archived records, runs FTS5 keyword searches, and lets the user explicitly create, edit, or delete memories. Deletion uses a confirmation dialog. The current backend schema has no title field, so cards derive their display heading from the first content line. Search uses bounded `limit`/`offset` requests and is lexical rather than semantic.

Settings show model availability and verified capabilities, persona information, tools, and backend health. The current API has no operation to select or update the model for a conversation; the display is read-only and the backend's configured routing policy remains in control. Persona settings are also read-only in this desktop UI.

Message Markdown is rendered as React text and code blocks, so raw HTML is not interpreted. Code blocks use a monospace style; syntax highlighting is not currently included. No durable stream replay, resume, or cross-process request deduplication is available.

## Configuration and development

Set `VITE_KARA_API_URL` at Vite startup to change the REST base URL. The default is `http://127.0.0.1:4318`; the WebSocket URL is derived by switching the protocol and using `/api/v1/stream`. The backend must allow the Vite origin in `KARA_CORS_ORIGINS`.

```bash
npm run dev:backend
npm run dev:desktop
```

See [development setup](../getting-started/development-setup.md) and [API security](../reference/api-security.md). The local API does not authenticate local processes, so it is intended for trusted desktop development on loopback.
