# Workflow security

Workflow steps execute only through `ToolExecutionRuntime`. They do not bypass tool permission allowlists or one-shot approvals. An approval is bound to the exact tool call ID and input digest and cannot authorize a future scheduled execution.

Schedules and reminders require explicit configuration. Consequential steps must declare tool permissions and, when appropriate, `requireApproval: true`. Scheduled execution does not grant or reuse approvals.

Workflow inputs, step counts, durations, output size, and concurrency are bounded. Cooperative AbortSignals propagate cancellation, but Kara does not claim that arbitrary JavaScript or non-cooperative provider/tool code is forcibly stopped.

Startup recovery never reruns a workflow marked running or waiting. Such operations are marked uncertain/failed and require explicit user action. Acknowledging an interrupted workflow marks it failed and disabled rather than rerunnable. Safe rerun is allowed only when every uncertain step is classified `safe`; steps requiring review block automatic safe rerun. Scheduled one-shot items remain disabled or failed according to safe recovery rules rather than silently replaying side effects.

Reminder and workflow records are stored in SQLite. They are not encrypted by Kara and should be protected with operating-system access controls. Include workflows, proposals, execution/step history, and notifications in backups and deletion/retention decisions.

Model-generated intents and proposals are untrusted input. The backend independently validates proposal kind, tool existence, Zod arguments, dependencies, schedule, step count, permissions, and expiry. Proposals expire after 10 minutes; confirmation is a separate explicit API action and cannot be inferred from model text. Rejected, expired, or duplicate-confirmation attempts do not create artifacts. Workflow/reminder APIs are local operations and do not execute remote code; tools still execute only in the local backend runtime.
