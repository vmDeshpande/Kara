import { randomUUID } from "node:crypto";
import type { ToolExecutionRuntime } from "../tools/tool-execution-runtime.js";
import type { KaraDatabase } from "../database/database.js";
import { WorkflowStore } from "./workflow-store.js";
import type { Reminder, Workflow, WorkflowExecution, WorkflowStep } from "./types.js";

export interface WorkflowEngineOptions {
  readonly now?: () => Date;
  readonly maxConcurrent?: number;
  readonly tickMs?: number;
  readonly maxOutputCharacters?: number;
}

export class WorkflowEngine {
  readonly store: WorkflowStore;
  readonly #now: () => Date;
  readonly #maxConcurrent: number;
  readonly #tickMs: number;
  readonly #maxOutputCharacters: number;
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = 0;
  readonly #controllers = new Set<AbortController>();
  readonly #workflowControllers = new Map<string, AbortController>();

  constructor(database: KaraDatabase, private readonly runtime: ToolExecutionRuntime, options: WorkflowEngineOptions = {}) {
    this.store = new WorkflowStore(database);
    this.#now = options.now ?? (() => new Date());
    this.#maxConcurrent = options.maxConcurrent ?? 4;
    this.#tickMs = options.tickMs ?? 30_000;
    this.#maxOutputCharacters = options.maxOutputCharacters ?? 32_768;
  }

  start(): void {
    if (this.#timer) return;
    this.recoverInterrupted();
    this.#timer = setInterval(() => { void this.tick().catch(() => undefined); }, this.#tickMs);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = undefined;
    for (const controller of this.#controllers) controller.abort();
  }

  async tick(): Promise<void> {
    const now = this.#now();
    for (const reminder of this.store.dueReminders(now)) {
      const next = nextReminderRun(reminder, now);
      const delivered = this.store.deliverReminder(reminder.id, now, next);
      if (delivered) this.store.createNotification({ type: "reminder_due", title: "Reminder due", message: reminder.title, relatedId: reminder.id, metadata: { timezone: reminder.timezone } });
    }
    for (const workflow of this.store.dueWorkflows(now)) {
      await this.executeWorkflow(workflow.id);
    }
  }

  async executeWorkflow(id: string, options: { readonly signal?: AbortSignal } = {}): Promise<WorkflowExecution> {
    const workflow = this.store.getWorkflow(id);
    if (!workflow) throw new Error("Workflow was not found.");
    if (!workflow.enabled) return this.store.createExecution(id);
    if (this.#running >= this.#maxConcurrent) throw new Error("Workflow concurrency limit was reached.");
    if (workflow.status === "pending_approval") throw new Error("Workflow is awaiting approval.");
    this.#running += 1;
    const controller = new AbortController();
    this.#controllers.add(controller);
    this.#workflowControllers.set(id, controller);
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    let execution = this.store.createExecution(id);
    this.store.updateWorkflow(id, { status: "running", startedAt: this.#now(), currentStep: 0 });
    this.store.createNotification({ type: "workflow_started", title: "Workflow started", message: workflow.name, relatedId: id });
    const results: Record<string, unknown> = {};
    try {
      const started = this.#now();
      const maxDuration = workflow.definition.maxDurationMs ?? 120_000;
      for (let index = 0; index < workflow.definition.steps.length; index += 1) {
        if (controller.signal.aborted || options.signal?.aborted) throw new WorkflowEngineError("CANCELLED", "Workflow was cancelled.");
        if (this.#now().getTime() - started.getTime() > maxDuration) throw new WorkflowEngineError("TIMEOUT", "Workflow execution exceeded its duration limit.");
        const step = workflow.definition.steps[index];
        if (!step) throw new WorkflowEngineError("INVALID_STEP", "Workflow step is missing.");
        if (!dependenciesCompleted(step, workflow.definition.steps, results, index)) throw new WorkflowEngineError("DEPENDENCY_NOT_COMPLETED", `Workflow step '${step.id}' has an unmet dependency.`);
        if (step.requireApproval) {
          const tool = this.runtime.registry.getByName(step.toolName);
          if (!tool) throw new WorkflowEngineError("TOOL_UNAVAILABLE", `Workflow step '${step.id}' references unavailable tool '${step.toolName}'.`);
          if (tool.requiredPermissions.length === 0) throw new WorkflowEngineError("APPROVAL_REQUIRED", `Workflow step '${step.id}' is marked sensitive but the tool declares no permissions.`);
        }
        this.store.updateExecution(execution.id, { status: "running", currentStep: index });
        this.store.updateWorkflow(id, { currentStep: index });
        const timeout = stepTimeout(workflow, step);
        const callId = `workflow_${randomUUID()}`;
        const stepController = new AbortController();
        const stepTimer = setTimeout(() => stepController.abort(), timeout);
        const combined = combineAbortSignals(controller.signal, stepController.signal);
        let outcome;
        try { outcome = await this.runtime.execute({ id: callId, name: step.toolName, arguments: { ...step.input } }, { signal: combined }); }
        finally { clearTimeout(stepTimer); stepController.abort(); }
        if (!outcome.ok) throw new WorkflowEngineError(outcome.error.code, outcome.error.message);
        results[step.id] = "data" in outcome ? outcome.data : undefined;
        execution = this.store.updateExecution(execution.id, { status: "running", currentStep: index + 1, approvalRefs: [...execution.approvalRefs, callId] }) ?? execution;
      }
      const finalResult = trimResult(results, this.#maxOutputCharacters);
      const completedAt = this.#now();
      execution = this.store.updateExecution(execution.id, { status: "completed", currentStep: workflow.definition.steps.length, completedAt, result: finalResult }) ?? execution;
      const nextRunAt = nextScheduledRun(workflow, completedAt);
      this.store.updateWorkflow(id, {
        status: workflow.definition.schedule?.enabled ? "scheduled" : "completed",
        enabled: workflow.enabled,
        completedAt,
        currentStep: workflow.definition.steps.length,
        ...(nextRunAt === undefined ? {} : { nextRunAt }),
      });
      this.store.createNotification({ type: "workflow_completed", title: "Workflow completed", message: workflow.name, relatedId: id });
      return execution;
    } catch (error) {
      const engineError = error instanceof WorkflowEngineError ? error : new WorkflowEngineError("WORKFLOW_FAILED", error instanceof Error ? error.message : "Workflow failed.");
      const cancelled = engineError.code === "CANCELLED";
      const failedAt = this.#now();
      execution = this.store.updateExecution(execution.id, { status: cancelled ? "cancelled" : "failed", completedAt: failedAt, error: { code: engineError.code, message: engineError.message } }) ?? execution;
      this.store.updateWorkflow(id, { status: cancelled ? "cancelled" : "failed", completedAt: failedAt, error: { code: engineError.code, message: engineError.message } });
      this.store.createNotification({ type: "workflow_failed", title: cancelled ? "Workflow cancelled" : "Workflow failed", message: `${workflow.name}: ${engineError.message}`, relatedId: id });
      return execution;
    } finally {
      options.signal?.removeEventListener("abort", abort);
      this.#controllers.delete(controller);
      this.#workflowControllers.delete(id);
      this.#running -= 1;
    }
  }

  cancelWorkflow(id: string): Workflow | undefined {
    this.#workflowControllers.get(id)?.abort();
    return this.store.updateWorkflow(id, { status: "cancelled", enabled: false, completedAt: this.#now() });
  }

  recoverInterrupted(): void {
    const now = this.#now();
    for (const workflow of this.store.interruptedWorkflows(now)) {
      const execution = this.store.listExecutions(workflow.id)[0];
      if (execution) this.store.updateExecution(execution.id, { status: "failed", completedAt: now, error: { code: "RECOVERY_INTERRUPTED", message: "Execution was interrupted by an application restart; uncertain side effects were not resumed." } });
      this.store.updateWorkflow(workflow.id, { status: "failed", enabled: workflow.enabled && workflow.definition.schedule?.enabled === true, completedAt: now, error: { code: "RECOVERY_INTERRUPTED", message: "Execution was interrupted by an application restart." } });
    }
  }
}

class WorkflowEngineError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function dependenciesCompleted(step: WorkflowStep, steps: readonly WorkflowStep[], results: Readonly<Record<string, unknown>>, index: number): boolean {
  if (!step.dependsOn?.length) return true;
  return step.dependsOn.every((id) => Object.prototype.hasOwnProperty.call(results, id) && steps.some((candidate) => candidate.id === id));
}

function trimResult(result: Readonly<Record<string, unknown>>, maxCharacters: number): Record<string, unknown> {
  const text = JSON.stringify(result);
  if (text.length <= maxCharacters) return { ...result };
  return { truncated: true, summary: text.slice(0, maxCharacters) };
}

function stepTimeout(workflow: Workflow, _step: WorkflowStep): number { return workflow.definition.timeoutMsPerStep ?? 30_000; }

function nextReminderRun(reminder: Reminder, now: Date): Date | undefined {
  if (reminder.recurrence === "none") return undefined;
  return nextLocalOccurrence(now, reminder.timezone, reminder.recurrence === "weekly" ? 7 : 1, reminder.recurrenceWeekday);
}

function nextScheduledRun(workflow: Workflow, now: Date): Date | undefined {
  const schedule = workflow.definition.schedule;
  if (!schedule?.enabled || schedule.kind === "once") return undefined;
  const date = nextLocalOccurrence(now, schedule.timezone, schedule.kind === "weekly" ? 7 : 1, schedule.weekday);
  if (!date) return undefined;
  if (schedule.endAt && date.getTime() > new Date(schedule.endAt).getTime()) return undefined;
  return date;
}

function nextLocalOccurrence(now: Date, timezone: string, days: number, weekday?: number): Date | undefined {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
    const year = value("year");
    const month = value("month");
    const day = value("day");
    const hour = value("hour");
    const minute = value("minute");
    const second = value("second");
    const local = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    local.setUTCDate(local.getUTCDate() + days);
    if (weekday !== undefined) {
      while (local.getUTCDay() !== weekday) local.setUTCDate(local.getUTCDate() + 1);
    }
    return local;
  } catch {
    return undefined;
  }
}

function combineAbortSignals(left: AbortSignal, right: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (left.aborted || right.aborted) abort();
  else {
    left.addEventListener("abort", abort, { once: true });
    right.addEventListener("abort", abort, { once: true });
  }
  return controller.signal;
}
