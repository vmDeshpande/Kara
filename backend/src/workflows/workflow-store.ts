import { randomUUID } from "node:crypto";
import type { KaraDatabase } from "../database/database.js";
import type { Notification, Reminder, ReminderState, Workflow, WorkflowExecution, WorkflowStatus } from "./types.js";
import type { WorkflowExecutionStep, WorkflowStepRetryability, WorkflowStepStatus } from "./types.js";

export class WorkflowStore {
  constructor(private readonly database: KaraDatabase) {}

  createReminder(input: Omit<Reminder, "id" | "createdAt" | "updatedAt" | "nextRunAt" | "state" | "lastDeliveredAt"> & { state?: ReminderState }): Reminder {
    const now = new Date();
    const reminder: Reminder = { ...input, id: randomUUID(), state: input.state ?? "active", nextRunAt: input.dueAt, createdAt: now, updatedAt: now };
    this.database.client.prepare("INSERT INTO reminders(id,title,due_at,timezone,recurrence,recurrence_weekday,state,next_run_at,last_delivered_at,created_at,updated_at,completed_at,metadata) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(reminder.id, reminder.title, reminder.dueAt.getTime(), reminder.timezone, reminder.recurrence, reminder.recurrenceWeekday ?? null, reminder.state, reminder.nextRunAt?.getTime() ?? null, null, now.getTime(), now.getTime(), null, reminder.metadata ? JSON.stringify(reminder.metadata) : null);
    return reminder;
  }

  listReminders(): readonly Reminder[] {
    return (this.database.client.prepare("SELECT * FROM reminders ORDER BY next_run_at ASC, created_at ASC").all() as ReminderRow[]).map(rowReminder);
  }

  getReminder(id: string): Reminder | undefined { const row = this.database.client.prepare("SELECT * FROM reminders WHERE id=?").get(id) as ReminderRow | undefined; return row ? rowReminder(row) : undefined; }

  updateReminder(id: string, patch: Partial<Pick<Reminder, "title" | "dueAt" | "timezone" | "recurrence" | "recurrenceWeekday" | "state">>): Reminder | undefined {
    const existing = this.getReminder(id); if (!existing) return undefined;
    const next: Reminder = { ...existing, ...patch, updatedAt: new Date(), ...(patch.state === "completed" ? { completedAt: new Date() } : {}) };
    if (patch.dueAt) Object.assign(next, { nextRunAt: patch.dueAt });
    this.database.client.prepare("UPDATE reminders SET title=?,due_at=?,timezone=?,recurrence=?,recurrence_weekday=?,state=?,next_run_at=?,completed_at=?,updated_at=? WHERE id=?")
      .run(next.title, next.dueAt.getTime(), next.timezone, next.recurrence, next.recurrenceWeekday ?? null, next.state, next.nextRunAt?.getTime() ?? null, next.completedAt?.getTime() ?? null, next.updatedAt.getTime(), id);
    return this.getReminder(id);
  }

  deleteReminder(id: string): boolean { return this.database.client.prepare("DELETE FROM reminders WHERE id=?").run(id).changes > 0; }

  deliverReminder(id: string, deliveredAt: Date, nextRunAt: Date | undefined): Reminder | undefined {
    const row = this.database.client.prepare("UPDATE reminders SET last_delivered_at=?, next_run_at=?, state=?, updated_at=? WHERE id=? AND state='active'").run(deliveredAt.getTime(), nextRunAt?.getTime() ?? null, nextRunAt ? "active" : "completed", deliveredAt.getTime(), id);
    if (row.changes === 0) return undefined;
    if (!nextRunAt) this.database.client.prepare("UPDATE reminders SET completed_at=? WHERE id=?").run(deliveredAt.getTime(), id);
    return this.getReminder(id);
  }

  dueReminders(now: Date): readonly Reminder[] {
    return (this.database.client.prepare("SELECT * FROM reminders WHERE state='active' AND next_run_at IS NOT NULL AND next_run_at<=? ORDER BY next_run_at ASC").all(now.getTime()) as ReminderRow[]).map(rowReminder);
  }

  createWorkflow(input: Omit<Workflow, "id" | "createdAt" | "updatedAt" | "currentStep" | "status" | "enabled" | "nextRunAt"> & { status?: WorkflowStatus; enabled?: boolean }): Workflow {
    const now = new Date();
    const status = input.status ?? (input.definition.schedule ? "scheduled" : "created");
    const nextRunAt = input.definition.schedule?.enabled ? input.scheduledAt : undefined;
    const workflow: Workflow = { ...input, id: randomUUID(), status, enabled: input.enabled ?? true, currentStep: 0, ...(nextRunAt === undefined ? {} : { nextRunAt }), createdAt: now, updatedAt: now };
    this.database.client.prepare("INSERT INTO workflows(id,name,status,enabled,timezone,scheduled_at,next_run_at,schedule,definition,current_step,created_at,updated_at,started_at,completed_at,error,conversation_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(workflow.id, workflow.name, workflow.status, workflow.enabled ? 1 : 0, workflow.timezone, workflow.scheduledAt?.getTime() ?? null, workflow.nextRunAt?.getTime() ?? null, workflow.definition.schedule ? JSON.stringify(workflow.definition.schedule) : null, JSON.stringify(workflow.definition), 0, now.getTime(), now.getTime(), null, null, null, workflow.conversationId ?? null);
    return workflow;
  }

  listWorkflows(): readonly Workflow[] { return (this.database.client.prepare("SELECT * FROM workflows ORDER BY created_at DESC").all() as WorkflowRow[]).map(rowWorkflow); }
  getWorkflow(id: string): Workflow | undefined { const row = this.database.client.prepare("SELECT * FROM workflows WHERE id=?").get(id) as WorkflowRow | undefined; return row ? rowWorkflow(row) : undefined; }

  updateWorkflow(id: string, patch: Partial<Pick<Workflow, "name" | "enabled" | "status" | "timezone" | "scheduledAt" | "nextRunAt" | "currentStep" | "startedAt" | "completedAt" | "error">>): Workflow | undefined {
    const existing = this.getWorkflow(id); if (!existing) return undefined;
    const next: Workflow = { ...existing, ...patch, updatedAt: new Date() };
    this.database.client.prepare("UPDATE workflows SET name=?,status=?,enabled=?,timezone=?,scheduled_at=?,next_run_at=?,current_step=?,updated_at=?,started_at=?,completed_at=?,error=? WHERE id=?")
      .run(next.name, next.status, next.enabled ? 1 : 0, next.timezone, next.scheduledAt?.getTime() ?? null, next.nextRunAt?.getTime() ?? null, next.currentStep, next.updatedAt.getTime(), next.startedAt?.getTime() ?? null, next.completedAt?.getTime() ?? null, next.error ? JSON.stringify(next.error) : null, id);
    return this.getWorkflow(id);
  }

  updateWorkflowDefinition(id: string, definition: import("./types.js").WorkflowDefinition): Workflow | undefined {
    const existing = this.getWorkflow(id); if (!existing) return undefined;
    this.database.client.prepare("UPDATE workflows SET definition=?,updated_at=? WHERE id=?").run(JSON.stringify(definition), Date.now(), id);
    return this.getWorkflow(id);
  }

  deleteWorkflow(id: string): boolean { return this.database.client.prepare("DELETE FROM workflows WHERE id=?").run(id).changes > 0; }

  dueWorkflows(now: Date): readonly Workflow[] {
    return (this.database.client.prepare("SELECT * FROM workflows WHERE enabled=1 AND status='scheduled' AND next_run_at IS NOT NULL AND next_run_at<=? ORDER BY next_run_at ASC").all(now.getTime()) as WorkflowRow[]).map(rowWorkflow);
  }

  createExecution(workflowId: string): WorkflowExecution {
    const execution: WorkflowExecution = { id: randomUUID(), workflowId, status: "running", currentStep: 0, startedAt: new Date(), approvalRefs: [] };
    this.database.client.prepare("INSERT INTO workflow_executions(id,workflow_id,status,current_step,started_at,completed_at,error,result,approval_refs) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(execution.id, workflowId, execution.status, 0, execution.startedAt.getTime(), null, null, null, "[]");
    return execution;
  }

  updateExecution(id: string, patch: Partial<Pick<WorkflowExecution, "status" | "currentStep" | "completedAt" | "error" | "result" | "approvalRefs">>): WorkflowExecution | undefined {
    const existing = this.getExecution(id); if (!existing) return undefined;
    const next: WorkflowExecution = { ...existing, ...patch };
    this.database.client.prepare("UPDATE workflow_executions SET status=?,current_step=?,completed_at=?,error=?,result=?,approval_refs=? WHERE id=?")
      .run(next.status, next.currentStep, next.completedAt?.getTime() ?? null, next.error ? JSON.stringify(next.error) : null, next.result ? JSON.stringify(next.result) : null, JSON.stringify(next.approvalRefs), id);
    return this.getExecution(id);
  }

  getExecution(id: string): WorkflowExecution | undefined { const row = this.database.client.prepare("SELECT * FROM workflow_executions WHERE id=?").get(id) as ExecutionRow | undefined; return row ? rowExecution(row) : undefined; }
  listExecutions(workflowId: string): readonly WorkflowExecution[] { return (this.database.client.prepare("SELECT * FROM workflow_executions WHERE workflow_id=? ORDER BY started_at DESC").all(workflowId) as ExecutionRow[]).map(rowExecution); }

  interruptedWorkflows(now: Date): readonly Workflow[] {
    return (this.database.client.prepare("SELECT * FROM workflows WHERE status IN ('running','waiting','pending_approval')").all() as WorkflowRow[]).map(rowWorkflow);
  }

  upsertExecutionStep(executionId: string, stepIndex: number, stepId: string, toolName: string, patch: Partial<Pick<WorkflowExecutionStep, "status" | "approvalRef" | "outcome" | "error" | "startedAt" | "completedAt" | "retryability">>, now = new Date()): WorkflowExecutionStep {
    const existing = this.database.client.prepare("SELECT * FROM workflow_execution_steps WHERE execution_id=? AND step_index=?").get(executionId, stepIndex) as ExecutionStepRow | undefined;
    const status = patch.status ?? existing?.status ?? "pending";
    const retryability = patch.retryability ?? existing?.retryability ?? "review";
    const record: WorkflowExecutionStep = {
      id: existing?.id ?? randomUUID(),
      executionId,
      stepId,
      stepIndex,
      toolName,
      status,
      ...(patch.approvalRef !== undefined ? { approvalRef: patch.approvalRef } : existing?.approval_ref ? { approvalRef: existing.approval_ref } : {}),
      ...(patch.outcome ?? (existing?.outcome ? JSON.parse(existing.outcome) : undefined) ? { outcome: patch.outcome ?? JSON.parse(existing?.outcome ?? "{}") as Readonly<Record<string, unknown>> } : {}),
      ...(patch.error ?? (existing?.error ? JSON.parse(existing.error) : undefined) ? { error: patch.error ?? JSON.parse(existing?.error ?? "{}") as { code: string; message: string } } : {}),
      ...(patch.startedAt ?? (existing?.started_at ? new Date(existing.started_at) : undefined) ? { startedAt: patch.startedAt ?? new Date(existing?.started_at ?? now.getTime()) } : {}),
      ...(patch.completedAt ?? (existing?.completed_at ? new Date(existing.completed_at) : undefined) ? { completedAt: patch.completedAt ?? new Date(existing?.completed_at ?? now.getTime()) } : {}),
      retryability,
    };
    if (existing) {
      this.database.client.prepare("UPDATE workflow_execution_steps SET tool_name=?,status=?,approval_ref=?,outcome=?,error=?,started_at=?,completed_at=?,retryability=? WHERE id=?")
        .run(toolName, record.status, record.approvalRef ?? null, record.outcome ? JSON.stringify(record.outcome) : null, record.error ? JSON.stringify(record.error) : null, record.startedAt?.getTime() ?? null, record.completedAt?.getTime() ?? null, record.retryability, record.id);
    } else {
      this.database.client.prepare("INSERT INTO workflow_execution_steps(id,execution_id,step_id,step_index,tool_name,status,approval_ref,outcome,error,started_at,completed_at,retryability) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(record.id, executionId, stepId, stepIndex, toolName, record.status, record.approvalRef ?? null, record.outcome ? JSON.stringify(record.outcome) : null, record.error ? JSON.stringify(record.error) : null, record.startedAt?.getTime() ?? null, record.completedAt?.getTime() ?? null, record.retryability);
    }
    return record;
  }

  listExecutionSteps(executionId: string): readonly WorkflowExecutionStep[] {
    return (this.database.client.prepare("SELECT * FROM workflow_execution_steps WHERE execution_id=? ORDER BY step_index ASC").all(executionId) as ExecutionStepRow[]).map(rowExecutionStep);
  }

  createNotification(input: Omit<Notification, "id" | "createdAt">): Notification {
    const notification: Notification = { ...input, id: randomUUID(), createdAt: new Date() };
    this.database.client.prepare("INSERT INTO workflow_notifications(id,type,title,message,created_at,read_at,related_id,metadata) VALUES (?,?,?,?,?,?,?,?)")
      .run(notification.id, notification.type, notification.title, notification.message, notification.createdAt.getTime(), null, notification.relatedId ?? null, notification.metadata ? JSON.stringify(notification.metadata) : null);
    return notification;
  }

  listNotifications(limit = 100): readonly Notification[] {
    return (this.database.client.prepare("SELECT * FROM workflow_notifications ORDER BY created_at DESC LIMIT ?").all(Math.min(limit, 500)) as NotificationRow[]).map(rowNotification);
  }

  markNotificationRead(id: string): boolean { return this.database.client.prepare("UPDATE workflow_notifications SET read_at=? WHERE id=? AND read_at IS NULL").run(Date.now(), id).changes > 0; }
}

interface ReminderRow { id: string; title: string; due_at: number; timezone: string; recurrence: Reminder["recurrence"]; recurrence_weekday: number | null; state: ReminderState; next_run_at: number | null; last_delivered_at: number | null; created_at: number; updated_at: number; completed_at: number | null; metadata: string | null }
interface WorkflowRow { id: string; name: string; status: WorkflowStatus; enabled: number; timezone: string; scheduled_at: number | null; next_run_at: number | null; schedule: string | null; definition: string; current_step: number; created_at: number; updated_at: number; started_at: number | null; completed_at: number | null; error: string | null; conversation_id: string | null }
interface ExecutionRow { id: string; workflow_id: string; status: WorkflowExecution["status"]; current_step: number; started_at: number; completed_at: number | null; error: string | null; result: string | null; approval_refs: string }
interface NotificationRow { id: string; type: Notification["type"]; title: string; message: string; created_at: number; read_at: number | null; related_id: string | null; metadata: string | null }
interface ExecutionStepRow { id: string; execution_id: string; step_id: string; step_index: number; tool_name: string; status: WorkflowStepStatus; approval_ref: string | null; outcome: string | null; error: string | null; started_at: number | null; completed_at: number | null; retryability: WorkflowStepRetryability }

function rowReminder(row: ReminderRow): Reminder { return { id: row.id, title: row.title, dueAt: new Date(row.due_at), timezone: row.timezone, recurrence: row.recurrence, ...(row.recurrence_weekday === null ? {} : { recurrenceWeekday: row.recurrence_weekday }), state: row.state, ...(row.next_run_at === null ? {} : { nextRunAt: new Date(row.next_run_at) }), ...(row.last_delivered_at === null ? {} : { lastDeliveredAt: new Date(row.last_delivered_at) }), createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at), ...(row.completed_at === null ? {} : { completedAt: new Date(row.completed_at) }), ...(row.metadata ? { metadata: JSON.parse(row.metadata) as Readonly<Record<string, string | number | boolean>> } : {}) }; }
function rowWorkflow(row: WorkflowRow): Workflow { return { id: row.id, name: row.name, status: row.status, enabled: row.enabled === 1, timezone: row.timezone, ...(row.scheduled_at === null ? {} : { scheduledAt: new Date(row.scheduled_at) }), ...(row.next_run_at === null ? {} : { nextRunAt: new Date(row.next_run_at) }), definition: JSON.parse(row.definition) as import("./types.js").WorkflowDefinition, currentStep: row.current_step, createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at), ...(row.started_at === null ? {} : { startedAt: new Date(row.started_at) }), ...(row.completed_at === null ? {} : { completedAt: new Date(row.completed_at) }), ...(row.error ? { error: JSON.parse(row.error) as { code: string; message: string } } : {}), ...(row.conversation_id === null ? {} : { conversationId: row.conversation_id }) }; }
function rowExecution(row: ExecutionRow): WorkflowExecution { return { id: row.id, workflowId: row.workflow_id, status: row.status, currentStep: row.current_step, startedAt: new Date(row.started_at), ...(row.completed_at === null ? {} : { completedAt: new Date(row.completed_at) }), ...(row.error ? { error: JSON.parse(row.error) as { code: string; message: string } } : {}), ...(row.result ? { result: JSON.parse(row.result) as Readonly<Record<string, unknown>> } : {}), approvalRefs: JSON.parse(row.approval_refs) as readonly string[] }; }
function rowNotification(row: NotificationRow): Notification { return { id: row.id, type: row.type, title: row.title, message: row.message, createdAt: new Date(row.created_at), ...(row.read_at === null ? {} : { readAt: new Date(row.read_at) }), ...(row.related_id === null ? {} : { relatedId: row.related_id }), ...(row.metadata ? { metadata: JSON.parse(row.metadata) as Readonly<Record<string, string | number | boolean>> } : {}) }; }
function rowExecutionStep(row: ExecutionStepRow): WorkflowExecutionStep {
  return {
    id: row.id,
    executionId: row.execution_id,
    stepId: row.step_id,
    stepIndex: row.step_index,
    toolName: row.tool_name,
    status: row.status,
    ...(row.approval_ref === null ? {} : { approvalRef: row.approval_ref }),
    ...(row.outcome === null ? {} : { outcome: JSON.parse(row.outcome) as Readonly<Record<string, unknown>> }),
    ...(row.error === null ? {} : { error: JSON.parse(row.error) as { code: string; message: string } }),
    ...(row.started_at === null ? {} : { startedAt: new Date(row.started_at) }),
    ...(row.completed_at === null ? {} : { completedAt: new Date(row.completed_at) }),
    retryability: row.retryability,
  };
}
