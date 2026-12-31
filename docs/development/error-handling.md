# Error handling

`backend/src/core/errors` defines `KaraError`, stable codes, safe component/operation/resource context, and specialized provider, model, plugin, timeout, configuration, conversation, and database errors.

## Guidelines

- Preserve structured errors when moving across subsystem boundaries.
- Convert unknown exceptions at a boundary into a generic structured failure without copying unsafe raw details.
- Include an ID or operation where useful, but never API keys, authorization headers, full request text, or memory contents.
- Use timeout and cancellation as distinct outcomes where the contract supports it. A timeout does not guarantee arbitrary in-process plugin termination.
- Record failed and cancelled turns explicitly; do not persist a partial assistant stream as a completed response.
- Do not silently discard plugin listener failures; event buses retain listener diagnostics.

Provider health uses healthy/degraded/unhealthy. Provider operation failures use structured error codes for connection, authentication, timeout, cancellation, unsupported operation, malformed response, and provider failure. See [provider architecture](../architecture/inference-providers.md) and [security](../../SECURITY.md).
