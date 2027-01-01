# Backend API security

The API binds to loopback by default, limits JSON and WebSocket payloads, bounds active HTTP requests, WebSocket connections and requests per connection, validates schemas, and emits redacted request logs containing only method, path, status, and duration. CORS is restricted to configured origins. Provider credentials and model metadata are excluded from responses.

Kara does not authenticate clients. Loopback and CORS are not authentication: any local process able to connect can access the single user's data and issue API operations. Do not bind to a public interface or expose the port through a proxy or tunnel unless a separate authenticated deployment boundary is added.

The API routes approvals through the one-shot approval manager and cannot bypass runtime permission allowlists. Request IDs prevent duplicate streaming execution within one process, but are not persisted. If a connection is lost and the client cannot tell whether the request executed, the protocol has no replay/result lookup mechanism; it should not automatically retry that action.

Tools still execute in-process. Cancellation and timeout are cooperative and cannot forcibly stop arbitrary JavaScript. Local API access is not an OS sandbox for tools or plugins.
