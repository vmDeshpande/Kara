# First run

Kara's desktop application connects to the local backend. Start both workspaces in separate terminals:

```bash
npm run dev:backend
npm run dev:desktop
```

The backend defaults to `http://127.0.0.1:4318`; Vite serves the desktop UI on loopback. The desktop uses the backend's REST API for conversation history and settings, and WebSocket protocol v1 for streamed turns. Set `VITE_KARA_API_URL` before starting Vite if the backend URL differs, and configure that browser origin in backend `KARA_CORS_ORIGINS`.

Create a conversation in the sidebar and send a message. Tool calls can pause for a one-shot decision in Approvals. If the stream disconnects, Kara reports that the active response cannot be resumed and does not submit it again. Conversation history is loaded from backend persistence.

The Memory section lets you search, browse, add, edit, and delete explicit memories. Deletion asks for confirmation. Only memories you save appear there; conversations are never automatically converted into memories. Memory context retrieval is disabled by default and can be enabled in the backend using `KARA_MEMORY_CONTEXT_JSON`. See [memory architecture](../architecture/persistent-storage-memory.md) and [memory security](../reference/memory-security.md).

The Settings page lists configured models, verified capabilities, persona details, and local service health. Model routing and persona editing are read-only here because the backend does not expose a desktop model selection operation or persona editing workflow in this interface.

Run `npm run typecheck`, `npm test`, and `npm run build` from the repository root for checks. See [development setup](development-setup.md), [desktop architecture](../architecture/desktop.md), and [API security](../reference/api-security.md).
