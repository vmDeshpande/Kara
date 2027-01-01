# Tool development

Register a `ToolDefinition` with a globally stable ID, provider-compatible lowercase name, clear description, strict Zod input schema, explicit permission list, and an async executor returning `{ ok: true, data }` or `{ ok: false, error }`.

```ts
const tool = {
  id: "example.lookup",
  name: "example_lookup",
  description: "Look up a fixed catalog item.",
  inputSchema: z.object({ key: z.string().min(1) }).strict(),
  requiredPermissions: [],
  async execute(input, context) {
    if (context.signal?.aborted) return { ok: false, error: { code: "CANCELLED", message: "Cancelled." } };
    return { ok: true, data: { key: input.key } };
  },
};
```

Use `ToolRegistry.register`, then pass the registry to `ToolExecutionRuntime`. Runtime permission policy defaults to deny for every declared permission. Do not put secrets in descriptions, schemas, results, or conversation messages. A permission declaration does not sandbox tool code; executors run in the backend process.

For approval-gated tools, inject a `ToolApprovalProvider` that supports `requestApproval` and one-shot `consumeApproval`. The built-in `ToolApprovalManager` supports input-digest-bound approve/deny, expiry, revocation, and cancellation. Do not treat an approval decision as a reusable permission grant.

In streaming turns, text is forwarded as it arrives. Tool arguments remain buffered until the provider stream completes; only complete JSON objects proceed to validation and execution. Keep executors responsive to `context.signal`. The signal is cooperative and cannot terminate JavaScript that ignores it.
