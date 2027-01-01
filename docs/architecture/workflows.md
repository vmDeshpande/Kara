# Personal assistant workflows

Milestone 15 adds reminder and bounded workflow services on top of the existing tool registry, tool runtime, approval store, SQLite database, REST API, and desktop shell. Milestone 16 adds conversational proposal authoring, explicit confirmation, interrupted-workflow review, and safe rerun.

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

Startup recovery marks interrupted running/waiting/approval workflows as failed with `RECOVERY_INTERRUPTED`. It does not blindly retry uncertain side effects. Running/pending steps become `uncertain`; steps with required permissions are classified `review`, while permissionless steps can be `safe`. Acknowledging an interrupted workflow marks it failed and disabled (`ACKNOWLEDGED_INTERRUPTION`) and does not rerun it. Safe rerun is allowed only when there is no uncertain step requiring review; it resets the workflow to `created`/enabled and executes a new run.

## Conversational authoring

Conversation text can be interpreted through `POST /api/v1/workflow-authoring/interpret`. Interpretations are one of a structured reminder/workflow mutation, read/list operation, or informational result. Mutations create pending proposals rather than executable artifacts. The deterministic recognizer supports a bounded set of phrasings and natural dates/times; unsupported or ambiguous text returns an informational result. Proposals persist with a 10-minute expiry, and duplicate confirmation is protected. Confirmation revalidates the proposal, every tool name, Zod input, dependency, permission, schedule, and step count, and only then creates the reminder or workflow. It returns the proposal and artifact on success; rejection marks the proposal rejected.

## Timezone and DST

Scheduling uses IANA timezone identifiers and preserves the wall-clock time for recurring schedules. Ambiguous repeated local times use earliest occurrence by default; nonexistent local times are rejected rather than silently shifted. API clients must provide an ISO offset and timezone for reminder/workflow start times.

## Notifications

Notifications are persisted in the backend and exposed through REST. Relevant types cover reminder delivery, workflow start/completion/failure, interrupted/acknowledged recovery, approval-required state, and safe-rerun progress. The desktop renders in-app notification summaries; native Windows notifications are not assumed.
