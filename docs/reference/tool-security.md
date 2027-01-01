# Tool security

Kara validates model tool names against the registry and validates arguments with the registered Zod schema. Model output cannot add tools, permissions, or executable code. The catalog emits only registered definitions and never serializes runtime configuration or credentials. Declared permissions require an injected allowlist policy. Optional approval providers receive a call ID and input digest, so an approval does not authorize another input or call.

The calculator and current date/time tools require no elevated permissions. Runtime limits cover input bytes, output bytes, concurrency and elapsed time; tool-call iteration is bounded in ConversationEngine. Tool results are untrusted data. Failed execution is serialized as a failed structured tool result rather than success.

Streaming tool-call fragments are accumulated per response and index. Incomplete fragments and malformed JSON never reach tool code. Duplicate call IDs are rejected by the runtime. Approval decisions bind to the exact validated input digest and call ID; approval must be consumed once, and revocation or expiry before consumption fails closed. Sensitive input values and output contents are not included in execution lifecycle events.

These controls are application-level. Tool code executes in the backend process, and JavaScript cannot be forcibly terminated by a timeout or AbortSignal. A tool that ignores cancellation can continue and may have side effects; the runtime retains its concurrency slot until it settles. The desktop approval interface uses the backend's one-shot decision routes; it is not an OS permission boundary. No shell, arbitrary code, unrestricted filesystem, network, browser, or process execution tool is included. Stronger process isolation is not implemented.

Workflow and reminder execution reuse this runtime and catalog rather than adding a second tool path. Workflow steps and proposals are bounded, and confirmation revalidates every tool/permission/step before persistence. Proposal/model output is untrusted; approvals remain one-shot and input-bound and are never automatically granted for scheduled runs.
