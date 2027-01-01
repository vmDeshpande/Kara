# Coding standards

## TypeScript

- Keep strict checking enabled. Do not widen untrusted input to `any`; accept `unknown` and validate through Zod or a type guard.
- Preserve `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` assumptions from the root configuration.
- Backend modules use NodeNext ESM imports with `.js` suffixes for relative TypeScript paths.
- Prefer readonly contracts and defensive copies at service boundaries where state is shared.

## Boundaries

- Keep provider HTTP details inside provider adapters.
- Keep provider registration separate from model registration.
- Keep model selection in `ModelRouter`, scheduling/loading in `ModelScheduler`, and provider execution in `OrchestrationEngine`.
- Keep persona fixed and independent of a model.
- Keep explicit long-term memory separate from conversation history and persistence implementation.
- Keep plugin capability claims unavailable until plugin initialization succeeds.

## Validation and diagnostics

Validate configuration before constructing/registering components. Use `KaraError` codes and safe context. Do not put credentials, API headers, complete prompts, or private memory content into error messages or routine events. Explain unsupported behavior and failure modes in docs.

## Naming

Use descriptive subsystem names and keep source files near their owning subsystem. Tests use `*.test.ts`. Avoid speculative general-purpose layers until more than one concrete consumer needs them.

## Voice, Kokoro, and workflows

- Keep browser capture, recognition, synthesis, and Kokoro HTTP calls behind provider interfaces. Validate WAV/RIFF responses and localhost base URLs in the Kokoro client; do not add non-local Kokoro endpoints by default.
- Treat audio and transcripts as transient unless an explicit configured provider or persisted artifact is required. Do not log audio, transcripts, or full prompts; do not persist transcripts in ordinary conversation messages.
- Preserve cancellation and AbortSignal behavior across recording, transcription, synthesis, playback, and HTTP requests. Chunked Kokoro delivery is not first-audio streaming; do not document or design around it as if it were.
- Workflow proposals are untrusted model/output-derived input. Revalidate tools, Zod inputs, dependencies, permissions, schedules, step counts, and expiry before confirmation; never execute model output directly. Enforce the existing runtime, concurrency, duration, and output bounds.
- Active-model selection is a persisted routing preference. Validate it at selection time and recheck required capabilities at routing time; never let it bypass vision, tool-calling, or other hard constraints.

## Kokoro and test boundaries

- Keep the Kokoro sidecar CPU-only and localhost-bound; serialize synthesis and preserve the one-model/one-pipeline constraint.
- Prefer fake `fetch`, fake audio players, and fake Web Speech globals in automated tests. Do not require a live model, microphone, or physical speaker in the default test suite; reserve real hardware checks for manual verification.
- Keep generated Kokoro samples/benchmarks out of version control; regenerate them with the documented scripts.

See [error handling](error-handling.md), [testing](testing.md), and [Kokoro benchmarks](kokoro-benchmarks.md).
