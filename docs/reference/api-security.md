# Backend API security

The API binds to loopback by default, limits JSON and WebSocket payloads, bounds active HTTP requests, WebSocket connections and requests per connection, validates schemas, and emits redacted request logs containing only method, path, status, and duration. CORS is restricted to configured origins. Provider credentials and model metadata are excluded from responses.

Kara does not authenticate clients. Loopback and CORS are not authentication: any local process able to connect can access the single user's data and issue API operations. Do not bind to a public interface or expose the port through a proxy or tunnel unless a separate authenticated deployment boundary is added.

The API routes approvals through the one-shot approval manager and cannot bypass runtime permission allowlists. Request IDs prevent duplicate streaming execution within one process, but are not persisted. If a connection is lost and the client cannot tell whether the request executed, the protocol has no replay/result lookup mechanism; it should not automatically retry that action.

Tools still execute in-process. Cancellation and timeout are cooperative and cannot forcibly stop arbitrary JavaScript. Local API access is not an OS sandbox for tools or plugins.

Active-model selection accepts a Kara model ID and is validated for provider registration, availability, and resource admission; it is a routing preference and cannot bypass required capabilities or introduce an unregistered provider. Workflow authoring accepts untrusted text and returns proposals or informational results; proposals expire, and confirmation revalidates every tool, Zod input, dependency, permission, schedule, and step count before persistence. Reminder/workflow creation is bounded by step, duration, output, and concurrency limits, and their tool calls use the existing approval/permission runtime. Reminder/workflow API operations are not auto-run from model text.

Voice transcribe/synthesize endpoints bound audio size/duration and concurrent operations, validate media types where applicable, and do not persist audio or transcripts. They return provider errors without secrets. The optional OpenAI-compatible adapter is an explicit external-data path; the Kokoro sidecar is localhost-only.
