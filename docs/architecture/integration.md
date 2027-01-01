# Milestone 18 integration and reliability

Kara's subsystems share one backend composition graph and one desktop session. Conversation, memory, vision, voice, tools, approvals, active-model selection, workflows, reminders, proposals, and scheduling do not create separate runtimes. The optional Kokoro-82M sidecar is a separate local process; the desktop voice provider and backend voice registry keep it in the same subsystem boundary.

## Conversation lifecycle

A text or voice request enters `ConversationEngine`, builds persona/system/context state, routes through the model registry/router/scheduler with the persisted active model as a preference, and invokes provider adapters. Tool calls remain inside `ToolExecutionRuntime`; approvals are call and input bound. Vision attachments remain request-scoped. Active-model selection is persisted in `application_settings`, validates provider registration, model availability, and resource admission, and is used as a model preference. It does not override required capabilities. Vision requests still require verified vision and explicit image input configuration.

## Voice and Kokoro

Push-to-talk capture, recognition, and synthesis use provider-neutral contracts. The desktop prefers the local Kokoro sidecar when healthy and explicitly selected, and falls back to browser SpeechSynthesis when the sidecar is unavailable. A ready-but-failing Kokoro request is rethrown rather than silently replaced by a different voice. Auto-speak uses `assistant.completed`; cancellation stops playback where supported. Kokoro synthesis is full-WAV per request, CPU-only, serialized, and slower than real time on the verified machine; `/tts/stream` is not first-audio streaming.

## Workflow authoring and recovery

Natural reminder/workflow text produces pending proposals through `/api/v1/workflow-authoring/interpret`. Proposals expire after 10 minutes and require explicit confirm/reject; confirmation revalidates tools, Zod inputs, dependencies, permissions, schedules, and step limits. Interrupted workflows are marked `RECOVERY_INTERRUPTED`, their uncertain steps are recorded with retryability, acknowledgment disables the workflow, and safe rerun is allowed only when no uncertain step requires review.

## Active model selection

The backend exposes `GET /api/v1/models/active` and `PUT /api/v1/models/active`. Selection is persisted in `application_settings`, validates provider registration, model availability, and resource admission, and is used as a model preference. It does not override required capabilities. Vision requests still require verified vision and explicit image input configuration.

## Shutdown and restart

Shutdown cancels HTTP/WebSocket work, stops workflow scheduling, disposes voice providers, shuts down model scheduling/providers, and closes SQLite. The desktop does not automatically resend uncertain requests. Running/waiting workflow state is recovered as interrupted; uncertain side effects are not automatically resumed. Reminders and scheduled workflows are reviewed from persisted state during startup.

## Verification distinction

- Automated verification means deterministic unit/integration tests passed. Browser audio, physical microphones/speakers, and real Windows capture are mocked or unverified in the default suite.
- Hardware verification means an actual Windows 11 microphone, speaker, display, or capture device was tested.
- Mocked verification means only a deterministic provider/device substitute was exercised.
- Kokoro smoke testing and benchmarks exercised the real sidecar on CPU; automated tests do not require or verify the model or audio output.