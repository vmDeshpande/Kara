# Logging and diagnostics

The backend uses a small structured `ApiLogger` for HTTP request records (method, path, status, duration, and diagnostic fields) and retains structured lifecycle diagnostics from plugin, scheduler, orchestration, conversation, workflow, tool, and voice event systems. There is no third-party centralized log collector by default. Use `KARA_LOG_LEVEL` (`silent`, `error`, `warn`, `info`, or `debug`) to control the level of backend application logging. HTTP request logs are redacted and do not include bodies, API keys, authorization headers, prompts, conversation text, memory contents, audio, or transcripts.

Listener failures are captured without crashing the operation and sanitized before export. Kokoro exposes process metrics and logs through its own service; it is a separate Python process and its log stream is independent from the backend logger.

When composing a logger, prefer component, operation, resource ID, status, error code, duration, and counts. Do not log provider API keys, authorization headers, full prompts, conversation text, or memory contents. Provider adapters intentionally produce safe structured errors. Raw transport exceptions should not be copied into user-facing messages without review because they may contain URLs or request details. See [error handling](../development/error-handling.md) and [security](../../SECURITY.md).
