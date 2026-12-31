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

See [error handling](error-handling.md) and [testing](testing.md).
