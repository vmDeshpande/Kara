# Personal assistant workflows

Milestone 15 adds reminder and bounded workflow services on top of the existing tool registry, tool runtime, approval store, SQLite database, REST API, and desktop shell.

## Reminder lifecycle

Reminders are persisted with an explicit IANA-style timezone, due time, recurrence, next-run time, delivery state, and timestamps. Supported recurrence is none, daily, or weekly with an explicit weekday. The reminder scheduler ticks from the backend clock, delivers due reminders once, and advances recurring items. Missed reminders are due immediately after restart and are delivered only once.

Ambiguous dates are not inferred. API clients must provide an ISO 8601 date with offset and a timezone. The desktop prompts for both and uses the configured local timezone as a default.

## Workflow lifecycle

Workflows support `created`, `pending_approval`, `scheduled`, `running`, `waiting`, `completed`, `failed`, and `cancelled`. A definition contains up to 12 ordered tool steps, optional dependencies, a maximum turn duration, per-step timeout, and an optional schedule.

The execution engine:

- Uses `ToolExecutionRuntime` and `ToolRegistry`.
- Passes the existing one-shot approval and permission architecture into every tool call.
- Marks sensitive steps with explicit permissions.
- Bounds concurrency, step count, step timeout, total workflow duration, and result size.
- Writes execution history for every run.
- Prevents duplicate delivery of due reminders and scheduled runs by advancing state only after execution creation.

Startup recovery marks interrupted running/waiting/approval workflows as failed with `RECOVERY_INTERRUPTED`. It does not blindly retry uncertain side effects.

## Notifications

Notifications are persisted in the backend and exposed through REST. Relevant types cover reminder delivery, workflow start/completion/failure, and approval-required state. The desktop renders in-app notification summaries; native Windows notifications are not assumed.
