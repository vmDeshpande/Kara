# Workflow security

Workflow steps execute only through `ToolExecutionRuntime`. They do not bypass tool permission allowlists or one-shot approvals. An approval is bound to the exact tool call ID and input digest and cannot authorize a future scheduled execution.

Schedules and reminders require explicit configuration. Consequential steps must declare tool permissions and, when appropriate, `requireApproval: true`. Scheduled execution does not grant or reuse approvals.

Workflow inputs, step counts, durations, output size, and concurrency are bounded. Cooperative AbortSignals propagate cancellation, but Kara does not claim that arbitrary JavaScript or non-cooperative provider/tool code is forcibly stopped.

Startup recovery never reruns a workflow marked running or waiting. Such operations are marked uncertain/failed and require explicit user action. Scheduled one-shot items remain disabled or failed according to safe recovery rules rather than silently replaying side effects.

Reminder and workflow records are stored in SQLite. They are not encrypted by Kara and should be protected with operating-system access controls.
