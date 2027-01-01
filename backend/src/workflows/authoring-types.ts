import type { ReminderRecurrence, WorkflowSchedule, WorkflowStep } from "./types.js";

export type AuthoringIntent =
  | { readonly kind: "create_reminder"; readonly title: string; readonly dueAt: string; readonly timezone: string; readonly recurrence: ReminderRecurrence; readonly recurrenceWeekday?: number }
  | { readonly kind: "edit_reminder"; readonly reminderId: string; readonly title?: string; readonly dueAt?: string; readonly timezone?: string; readonly recurrence?: ReminderRecurrence; readonly recurrenceWeekday?: number }
  | { readonly kind: "complete_reminder"; readonly reminderId: string }
  | { readonly kind: "delete_reminder"; readonly reminderId: string }
  | { readonly kind: "list_reminders" }
  | { readonly kind: "create_workflow"; readonly name: string; readonly timezone: string; readonly description?: string; readonly schedule?: WorkflowSchedule; readonly steps: readonly WorkflowStep[]; readonly maxDurationMs: number; readonly timeoutMsPerStep: number }
  | { readonly kind: "inspect_workflow"; readonly workflowId: string }
  | { readonly kind: "cancel_workflow"; readonly workflowId: string }
  | { readonly kind: "enable_workflow"; readonly workflowId: string }
  | { readonly kind: "disable_workflow"; readonly workflowId: string }
  | { readonly kind: "list_workflows" }
  | { readonly kind: "informational"; readonly reason: string };

export type AuthoringProposalKind = "create_reminder" | "create_workflow" | "edit_reminder" | "complete_reminder" | "delete_reminder" | "cancel_workflow" | "enable_workflow" | "disable_workflow";
export type AuthoringProposalStatus = "pending" | "confirmed" | "rejected" | "expired";

export interface AuthoringProposal {
  readonly id: string;
  readonly conversationId?: string;
  readonly kind: AuthoringProposalKind;
  readonly status: AuthoringProposalStatus;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly explanation: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly confirmedAt?: Date;
  readonly artifactId?: string;
}
