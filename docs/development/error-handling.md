# Error handling

`backend/src/core/errors` defines `KaraError`, stable codes, safe component/operation/resource context, and specialized provider, model, plugin, timeout, configuration, conversation, and database errors.

## Active model, workflow authoring, and voice failures

Active-model selection returns structured failures for unregistered/unavailable models, unavailable providers, and resource-budget rejection. The desktop surfaces the API message and leaves the previous active selection unchanged. Workflow authoring treats unrecognized or ambiguous input as informational; malformed or expired proposals are rejected, and confirmation revalidates the full payload before creating a reminder or workflow. Voice providers distinguish an unavailable sidecar (browser fallback is appropriate when Kokoro is not ready) from a ready-but-failing synthesis (the manager rethrows rather than silently changing voice/engine). Kokoro clients reject non-local base URLs, non-WAV payloads, HTTP errors, timeouts, and playback failures, and abort the in-flight request on stop/cancellation.

## Logging and diagnostics

The backend emits redacted HTTP request logs containing method, path, status, and duration, plus structured event diagnostics for plugins, scheduler, orchestration, conversations, workflows, and tools. It does not log provider API keys, authorization headers, full prompts, conversation text, memory contents, audio, or transcripts. Configuration errors are generic and do not echo JSON values. Use `KARA_LOG_LEVEL` to control verbosity. Workflow/tool execution lifecycle events may include IDs, statuses, counts, and error codes but not sensitive input or output values.

## Guidelines

- Preserve structured errors when moving across subsystem boundaries.
- Convert unknown exceptions at a boundary into a generic structured failure without copying unsafe raw details.
- Include an ID or operation where useful, but never API keys, authorization headers, full request text, or memory contents.
- Use timeout and cancellation as distinct outcomes where the contract supports it. A timeout does not guarantee arbitrary in-process plugin termination.
- Record failed and cancelled turns explicitly; do not persist a partial assistant stream as a completed response.
- Do not silently discard plugin listener failures; event buses retain listener diagnostics.
- Do not fall back from a ready Kokoro engine to browser synthesis on a synthesis error; reserve fallback for an unavailable/unready provider.

Provider health uses healthy/degraded/unhealthy. Provider operation failures use structured error codes for connection, authentication, timeout, cancellation, unsupported operation, malformed response, and provider failure. See [provider architecture](../architecture/inference-providers.md) and [security](../../SECURITY.md).
