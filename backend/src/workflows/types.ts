export type ReminderState = "active" | "completed" | "cancelled";
export type ReminderRecurrence = "none" | "daily" | "weekly";

export interface Reminder {
  readonly id: string;
  readonly title: string;
  readonly dueAt: Date;
  readonly timezone: string;
  readonly recurrence: ReminderRecurrence;
  readonly recurrenceWeekday?: number;
  readonly state: ReminderState;
  readonly nextRunAt?: Date;
  readonly lastDeliveredAt?: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly completedAt?: Date;
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

export type WorkflowStatus = "created" | "pending_approval" | "scheduled" | "running" | "waiting" | "completed" | "failed" | "cancelled";
export type WorkflowExecutionStatus = "running" | "waiting" | "completed" | "failed" | "cancelled";

export interface WorkflowStep {
  readonly id: string;
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly dependsOn?: readonly string[];
  readonly description?: string;
  readonly requireApproval?: boolean;
}

export interface WorkflowSchedule {
  readonly kind: "once" | "daily" | "weekly";
  readonly at: string;
  readonly timezone: string;
  readonly weekday?: number;
  readonly endAt?: string;
  readonly enabled: boolean;
}

export interface WorkflowDefinition {
  readonly name: string;
  readonly description?: string;
  readonly steps: readonly WorkflowStep[];
  readonly schedule?: WorkflowSchedule;
  readonly conversationId?: string;
  readonly maxDurationMs?: number;
  readonly timeoutMsPerStep?: number;
}

export interface Workflow {
  readonly id: string;
  readonly name: string;
  readonly status: WorkflowStatus;
  readonly enabled: boolean;
  readonly timezone: string;
  readonly scheduledAt?: Date;
  readonly nextRunAt?: Date;
  readonly definition: WorkflowDefinition;
  readonly currentStep: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly startedAt?: Date;
  readonly completedAt?: Date;
  readonly error?: { readonly code: string; readonly message: string };
  readonly conversationId?: string;
}

export interface WorkflowExecution {
  readonly id: string;
  readonly workflowId: string;
  readonly status: WorkflowExecutionStatus;
  readonly currentStep: number;
  readonly startedAt: Date;
  readonly completedAt?: Date;
  readonly error?: { readonly code: string; readonly message: string };
  readonly result?: Readonly<Record<string, unknown>>;
  readonly approvalRefs: readonly string[];
}

export type WorkflowStepStatus = "pending" | "running" | "completed" | "failed" | "cancelled" | "uncertain";
export type WorkflowStepRetryability = "safe" | "review" | "unsafe";
export interface WorkflowExecutionStep {
  readonly id: string;
  readonly executionId: string;
  readonly stepId: string;
  readonly stepIndex: number;
  readonly toolName: string;
  readonly status: WorkflowStepStatus;
  readonly approvalRef?: string;
  readonly outcome?: Readonly<Record<string, unknown>>;
  readonly error?: { readonly code: string; readonly message: string };
  readonly startedAt?: Date;
  readonly completedAt?: Date;
  readonly retryability: WorkflowStepRetryability;
}

export interface Notification {
  readonly id: string;
  readonly type: "reminder_due" | "workflow_started" | "workflow_completed" | "workflow_failed" | "approval_required";
  readonly title: string;
  readonly message: string;
  readonly createdAt: Date;
  readonly readAt?: Date;
  readonly relatedId?: string;
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}
