# Logging and diagnostics

The repository does not yet provide a centralized logger or runtime logging configuration. Typed plugin, scheduler, orchestration, and conversation event systems expose structured lifecycle diagnostics; they are not a replacement for an operational logging policy.

When composing a logger, prefer component, operation, resource ID, status, error code, duration, and counts. Do not log provider API keys, authorization headers, full prompts, conversation text, or memory contents. Listener failures should be captured without crashing the operation and sanitized before export.

Provider adapters intentionally produce safe structured errors. Raw transport exceptions should not be copied into user-facing messages without review because they may contain URLs or request details. See [error handling](../development/error-handling.md) and [security](../../SECURITY.md).
