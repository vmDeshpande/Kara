import { z } from "zod";
import type { KaraDatabase } from "../database/database.js";
import type { ToolRegistry } from "../tools/tool-registry.js";
import type { ToolExecutionRuntime } from "../tools/tool-execution-runtime.js";
import { AuthoringProposalStore } from "./authoring-store.js";
import { WorkflowIntentRecognizer } from "./intent-recognizer.js";
import type { AuthoringIntent, AuthoringProposal } from "./authoring-types.js";
import { AuthoringIntentSchema } from "./authoring-schemas.js";
import { WorkflowStore } from "./workflow-store.js";
import type { Workflow } from "./types.js";

export class WorkflowAuthoringService {
  readonly proposals: AuthoringProposalStore;
  readonly recognizer: WorkflowIntentRecognizer;

  constructor(database: KaraDatabase, private readonly tools: ToolRegistry, private readonly runtime: ToolExecutionRuntime, private readonly workflows: WorkflowStore, private readonly now: () => Date = () => new Date()) {
    this.proposals = new AuthoringProposalStore(database);
    this.recognizer = new WorkflowIntentRecognizer(tools);
  }

  interpret(text: string, timezone: string, conversationId?: string): { readonly intent: AuthoringIntent; readonly proposal?: AuthoringProposal } {
    const recognized = this.recognizer.recognize(text, { now: this.now(), timezone, ...(conversationId ? { conversationId } : {}) });
    const parsed = AuthoringIntentSchema.safeParse(recognized);
    if (!parsed.success) return { intent: { kind: "informational", reason: "The request could not be represented safely." } };
    const intent = parsed.data as AuthoringIntent;
    if (intent.kind === "informational" || intent.kind === "list_reminders" || intent.kind === "list_workflows" || intent.kind === "inspect_workflow") return { intent };
    if (intent.kind === "create_reminder") {
      const validated = z.object({ title: z.string().min(1).max(200), dueAt: z.string().datetime({ offset: true }), timezone: z.string().min(1).max(100), recurrence: z.enum(["none","daily","weekly"]), recurrenceWeekday: z.number().int().min(0).max(6).optional() }).safeParse(intent);
      if (!validated.success) return { intent: { kind: "informational", reason: "The reminder proposal is missing validated fields." } };
      const due = new Date(validated.data.dueAt);
      if (!Number.isFinite(due.getTime())) return { intent: { kind: "informational", reason: "The reminder date and time is invalid." } };
      const proposal = this.proposals.create({ kind: "create_reminder", ...(conversationId ? { conversationId } : {}), payload: validated.data, explanation: `Create reminder '${validated.data.title}' for ${validated.data.dueAt} (${validated.data.timezone}).` }, this.now());
      return { intent, proposal };
    }
    if (intent.kind === "create_workflow") {
      const validation = validateWorkflowProposal(intent, this.tools);
      if (!validation.valid) return { intent: { kind: "informational", reason: validation.reason } };
      const payload = { name: intent.name, timezone: intent.timezone, ...(intent.description ? { description: intent.description } : {}), ...(intent.schedule ? { schedule: intent.schedule } : {}), steps: intent.steps.map((step) => ({ id: step.id, toolName: step.toolName, input: step.input, ...(step.dependsOn ? { dependsOn: step.dependsOn } : {}), ...(step.description ? { description: step.description } : {}), ...(step.requireApproval ? { requireApproval: step.requireApproval } : {}) })), maxDurationMs: intent.maxDurationMs, timeoutMsPerStep: intent.timeoutMsPerStep };
      const proposal = this.proposals.create({ kind: "create_workflow", ...(conversationId ? { conversationId } : {}), payload, explanation: `Create workflow '${intent.name}' with ${intent.steps.length} validated step(s).` }, this.now());
      return { intent, proposal };
    }
    const mutation = intent as Extract<AuthoringIntent, { kind: "edit_reminder" | "complete_reminder" | "delete_reminder" | "cancel_workflow" | "enable_workflow" | "disable_workflow" }>;
    const proposal = this.proposals.create({ kind: mutation.kind, ...(conversationId ? { conversationId } : {}), payload: mutation as unknown as Readonly<Record<string, unknown>>, explanation: `Proposed ${mutation.kind.replaceAll("_", " ")} operation.` }, this.now());
    return { intent, proposal };
  }

  confirm(id: string): { readonly proposal: AuthoringProposal; readonly artifact?: ReminderOrWorkflow; readonly error?: string } {
    const proposal = this.proposals.get(id, this.now());
    if (!proposal) return { proposal: { id, kind: "create_reminder", status: "expired", payload: {}, explanation: "Proposal was not found.", expiresAt: this.now(), createdAt: this.now(), updatedAt: this.now() }, error: "Proposal was not found." };
    if (proposal.status !== "pending") return { proposal, error: `Proposal is ${proposal.status}.` };
    if (proposal.kind === "create_reminder") {
      const parsed = z.object({ title: z.string().min(1).max(200), dueAt: z.string().datetime({ offset: true }), timezone: z.string().min(1).max(100), recurrence: z.enum(["none","daily","weekly"]), recurrenceWeekday: z.number().int().min(0).max(6).optional() }).safeParse(proposal.payload);
      if (!parsed.success) return { proposal, error: "Proposal data is invalid." };
      const reminder = this.workflowsStore().createReminder({ title: parsed.data.title, dueAt: new Date(parsed.data.dueAt), timezone: parsed.data.timezone, recurrence: parsed.data.recurrence, ...(parsed.data.recurrenceWeekday === undefined ? {} : { recurrenceWeekday: parsed.data.recurrenceWeekday }) });
      const confirmed = this.proposals.confirm(id, reminder.id, this.now());
      return confirmed ? { proposal: confirmed, artifact: reminder } : { proposal, error: "Proposal confirmation could not be completed." };
    }
    if (proposal.kind === "create_workflow") {
      const parsed = z.object({ name: z.string().min(1).max(200), timezone: z.string().min(1).max(100), description: z.string().optional(), schedule: z.object({ kind: z.enum(["once","daily","weekly"]), at: z.string().datetime({ offset: true }), timezone: z.string().min(1).max(100), weekday: z.number().int().min(0).max(6).optional(), endAt: z.string().datetime({ offset: true }).optional(), enabled: z.boolean() }).optional(), steps: z.array(z.object({ id: z.string(), toolName: z.string(), input: z.record(z.string(), z.unknown()), dependsOn: z.array(z.string()).optional(), description: z.string().optional(), requireApproval: z.boolean().optional() })).min(1).max(12), maxDurationMs: z.number().int().positive().max(600_000), timeoutMsPerStep: z.number().int().positive().max(120_000) }).safeParse(proposal.payload);
      if (!parsed.success) return { proposal, error: "Proposal data is invalid." };
      const validatedSteps = parsed.data.steps.map((step) => ({ id: step.id, toolName: step.toolName, input: step.input, ...(step.dependsOn ? { dependsOn: step.dependsOn } : {}), ...(step.description ? { description: step.description } : {}), ...(step.requireApproval ? { requireApproval: step.requireApproval } : {}) }));
      const validatedSchedule = parsed.data.schedule ? {
        kind: parsed.data.schedule.kind,
        at: parsed.data.schedule.at,
        timezone: parsed.data.schedule.timezone,
        enabled: parsed.data.schedule.enabled,
        ...(parsed.data.schedule.weekday === undefined ? {} : { weekday: parsed.data.schedule.weekday }),
        ...(parsed.data.schedule.endAt === undefined ? {} : { endAt: parsed.data.schedule.endAt }),
      } : undefined;
      const validation = validateWorkflowProposal({ name: parsed.data.name, steps: validatedSteps, ...(validatedSchedule ? { schedule: validatedSchedule } : {}) }, this.tools);
      if (!validation.valid) return { proposal, error: validation.reason };
      const workflow = this.workflows.createWorkflow({
        name: parsed.data.name,
        timezone: parsed.data.timezone,
        enabled: parsed.data.schedule?.enabled ?? true,
        status: parsed.data.schedule?.enabled ? "scheduled" : "created",
        ...(parsed.data.schedule ? { scheduledAt: new Date(parsed.data.schedule.at), nextRunAt: new Date(parsed.data.schedule.at) } : {}),
        definition: {
          name: parsed.data.name,
          ...(parsed.data.description ? { description: parsed.data.description } : {}),
          steps: validatedSteps,
          ...(parsed.data.schedule ? { schedule: {
            kind: parsed.data.schedule.kind,
            at: parsed.data.schedule.at,
            timezone: parsed.data.schedule.timezone,
            enabled: parsed.data.schedule.enabled,
            ...(parsed.data.schedule.weekday === undefined ? {} : { weekday: parsed.data.schedule.weekday }),
            ...(parsed.data.schedule.endAt === undefined ? {} : { endAt: parsed.data.schedule.endAt }),
          } } : {}),
          maxDurationMs: parsed.data.maxDurationMs,
          timeoutMsPerStep: parsed.data.timeoutMsPerStep,
        },
      });
      const confirmed = this.proposals.confirm(id, workflow.id, this.now());
      return confirmed ? { proposal: confirmed, artifact: workflow } : { proposal, error: "Proposal confirmation could not be completed." };
    }
    return { proposal, error: `Confirmation is not implemented for ${proposal.kind}.` };
  }

  reject(id: string): AuthoringProposal | undefined { return this.proposals.reject(id, this.now()); }

  private workflowsStore(): WorkflowStore { return this.workflows; }
}

type ReminderOrWorkflow = import("./types.js").Reminder | Workflow;

function validateWorkflowProposal(intent: { readonly steps: readonly import("./types.js").WorkflowStep[]; readonly schedule?: import("./types.js").WorkflowSchedule; readonly name: string }, tools: ToolRegistry): { readonly valid: true } | { readonly valid: false; readonly reason: string } {
  if (intent.steps.length > 12) return { valid: false, reason: "Workflow step count exceeds the limit." };
  const ids = new Set<string>();
  for (const step of intent.steps) {
    if (ids.has(step.id)) return { valid: false, reason: `Duplicate workflow step '${step.id}'.` };
    ids.add(step.id);
    const tool = tools.getByName(step.toolName);
    if (!tool) return { valid: false, reason: `Unknown tool '${step.toolName}'.` };
    const parsed = tool.inputSchema.safeParse(step.input);
    if (!parsed.success) return { valid: false, reason: `Invalid input for tool '${step.toolName}'.` };
    if (step.dependsOn?.some((id) => !intent.steps.some((candidate) => candidate.id === id))) return { valid: false, reason: `Workflow step '${step.id}' has an unknown dependency.` };
  }
  if (intent.schedule) {
    if (!Number.isFinite(new Date(intent.schedule.at).getTime())) return { valid: false, reason: "Workflow schedule is invalid." };
    if (intent.schedule.kind === "weekly" && intent.schedule.weekday === undefined) return { valid: false, reason: "Weekly schedule requires a weekday." };
  }
  return { valid: true };
}
