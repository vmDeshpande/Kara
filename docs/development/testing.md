# Testing

The root `npm test` delegates to workspace scripts. Backend tests use Node's built-in test runner through `tsx --test tests/*.test.ts`; desktop tests use `tsx --test tests/*.test.tsx`.

## Run checks

```powershell
npm run typecheck
npm test
npm run build
git diff --check
```

Backend tests cover architecture contracts, conversations, persistence/memory, model registry/scheduler, orchestration, plugin management, tools, voice, vision, workflows, reminders, and mocked providers. Desktop tests cover the app shell, REST/WebSocket clients, streaming validation, voice providers, settings, speech chunking, and the voice session manager. Provider tests inject mocked `fetch` responses; no Ollama server or API credentials are needed. SQLite tests use in-memory or temporary databases rather than the developer's `data` directory.

Current test files include `backend/tests/integration.test.ts`, `backend/tests/persona-personality.test.ts`, `apps/desktop/tests/desktop.test.tsx`, and `apps/desktop/tests/voice.test.tsx`. The voice tests exercise the Kokoro HTTP client with fake fetch/WAV responses, provider fallback and recovery, settings persistence/clamping, speech normalization/chunking, cancellation, duplicate suppression, and the session manager. Browser audio itself is simulated with fake `SpeechSynthesis`/`SpeechSynthesisUtterance` objects; automated tests do not verify a physical microphone, browser recognition backend, browser voice, or Kokoro audio playback.

## Kokoro samples and benchmarks

```powershell
npm run install:kokoro
npm run dev:kokoro
npm run test:kokoro-samples
npm run bench:kokoro
```

`test:kokoro-samples` generates one WAV per supported voice plus a benchmark JSON under `samples/kokoro/` when the sidecar is running. `bench:kokoro` runs a warm-up plus measured requests per voice and writes benchmark JSON with latency, RTF, peak RSS, and peak CPU. These outputs are generated artifacts and are ignored by Git. See [Kokoro benchmarks and verification](../development/kokoro-benchmarks.md) for methodology and measured results.

## Adding tests

- Test the public contract and failure behavior, not only private helper details.
- Use deterministic clocks, mocked dependencies, and temporary resource paths.
- For streams, verify incremental values, abort, incomplete protocol endings, and early iterator return/cleanup.
- For SQLite, close the database in cleanup even on assertion failure; cover transaction rollback and foreign key effects.
- Avoid snapshots containing secrets or private conversation content.
- Do not add tests that mutate a developer's persistent database or contact an external inference provider.
- For browser APIs, install deterministic globals such as `speechSynthesis`, `SpeechSynthesisUtterance`, and `localStorage`; clean them up between tests.
- For Kokoro, inject fake `fetch` and audio players rather than requiring a live model in the default test suite.

The GitHub Actions workflow runs type checking, tests, and production builds after `npm ci` on Ubuntu with Node 20 and native build prerequisites. It does not start the Kokoro sidecar or require Python model dependencies. It has not run until GitHub executes it on a pushed repository.