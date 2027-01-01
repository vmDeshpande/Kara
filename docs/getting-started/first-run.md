# First run

Kara's desktop application connects to the local backend. Start the full local stack (backend, desktop, and Kokoro sidecar) with:

```powershell
cd C:\Projects\Kara
Copy-Item .env.example .env
npm run install:kokoro   # one-time; creates kokoro_tts/.venv
npm run dev
```

`npm run dev` starts the backend on `127.0.0.1:4318`, the desktop on `http://localhost:5173`, and the Kokoro sidecar on `127.0.0.1:8765`. It requires a root `.env` and the one-time Kokoro install. For separate terminals, run `npm run dev:backend`, `npm run dev:desktop`, and `npm run dev:kokoro`; `npm run dev:all` is equivalent to `npm run dev`. If you start only the backend and desktop, or stop the sidecar in a separately managed setup, the desktop falls back to browser SpeechSynthesis and switches back to Kokoro within about five seconds on the Voice section once the sidecar is healthy again. Press `Ctrl+C` to stop the stack.

The backend defaults to `http://127.0.0.1:4318`; Vite serves the desktop UI on loopback. The desktop uses the backend's REST API for conversation history and settings, and WebSocket protocol v1 for streamed turns. Set `VITE_KARA_API_URL` before starting Vite if the backend URL differs, and configure that browser origin in backend `KARA_CORS_ORIGINS`.

## Conversations

Create a conversation in the sidebar and send a message. Tool calls can pause for a one-shot decision in Approvals. If the stream disconnects, Kara reports that the active response cannot be resumed and does not submit it again. Conversation history is loaded from backend persistence. Assistant responses are spoken automatically when auto-speak is enabled in the Voice section; you can disable auto-speak or stop playback.

## Voice

Open the Voice section. Recording starts only after you press Start recording. Choose a microphone, press Stop & transcribe, and the recognized text is submitted through the same conversation pipeline. The Voice section lets you choose the Kokoro or browser engine, a Kokoro female voice, language, rate, pitch, volume, and auto-speak. Kokoro is the default when the sidecar is ready; otherwise browser SpeechSynthesis is used. Preview a voice, stop speaking, and cancel recording as needed. Audio is transient and is not stored in SQLite or ordinary conversation messages.

## Observe screen

Open Observe screen, optionally enable native capture with `KARA_SCREEN_CAPTURE_ENABLED=true`, choose a display when available, and press Capture display. The screenshot is previewed locally and sent only when you submit a message with a question. Native capture requires the opt-in setting; otherwise the browser/OS display picker is used. The image is transient and is not stored in the database.

## Workflows and reminders

Open Workflows or Reminders to inspect and manage persisted items. Workflows support bounded tool steps, schedules, run/cancel/disable, execution history, and interrupted-workflow review with acknowledgment or safe rerun. Reminders support explicit timezone-aware creation, completion, deletion, and recurrence. Natural-language requests such as reminders or workflows create a pending proposal; review it and choose Confirm or Reject. Model output is never executed directly, and scheduled workflows reuse the existing tool permission and one-shot approval rules.

## Memory

The Memory section lets you search, browse, add, edit, and delete explicit memories. Deletion asks for confirmation. Only memories you save appear there; conversations are never automatically converted into memories. Memory context retrieval is disabled by default and can be enabled in the backend using `KARA_MEMORY_CONTEXT_JSON`. See [memory architecture](../architecture/persistent-storage-memory.md) and [memory security](../reference/memory-security.md).

## Settings

The Settings page lists available models, verified capabilities, the persisted active model, persona details, tools, and local service health. You can select an available configured model; selection is validated for provider, availability, and resource admission and is used as a routing preference. Vision and text routing still enforce required capabilities. Persona display is read-only in this desktop interface; persona changes are managed by the backend. The page does not expose a per-conversation model selector.

Run `npm run typecheck`, `npm test`, and `npm run build` from the repository root for checks. See [development setup](development-setup.md), [desktop architecture](../architecture/desktop.md), and [API security](../reference/api-security.md).