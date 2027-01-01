import { z } from "zod";

export const ReminderRecurrenceSchema = z.enum(["none", "daily", "weekly"]);
export const ReminderCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  dueAt: z.string().datetime({ offset: true }),
  timezone: z.string().trim().min(1).max(100),
  recurrence: ReminderRecurrenceSchema.default("none"),
  recurrenceWeekday: z.number().int().min(0).max(6).optional(),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
}).strict().superRefine((value, context) => {
  if (value.recurrence === "weekly" && value.recurrenceWeekday === undefined) context.addIssue({ code: "custom", path: ["recurrenceWeekday"], message: "Weekly recurrence requires a weekday." });
  if (value.recurrence !== "weekly" && value.recurrenceWeekday !== undefined) context.addIssue({ code: "custom", path: ["recurrenceWeekday"], message: "Weekday is only valid for weekly recurrence." });
});

export const ReminderUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  dueAt: z.string().datetime({ offset: true }).optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
  recurrence: ReminderRecurrenceSchema.optional(),
  recurrenceWeekday: z.number().int().min(0).max(6).optional(),
  state: z.enum(["active", "completed", "cancelled"]).optional(),
}).strict();

export const WorkflowStepSchema = z.object({
  id: z.string().trim().min(1).max(128),
  toolName: z.string().trim().regex(/^[a-z][a-z0-9_]{0,63}$/),
  input: z.record(z.string(), z.unknown()),
  dependsOn: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
  description: z.string().trim().max(500).optional(),
  requireApproval: z.boolean().optional(),
}).strict();

export const WorkflowScheduleSchema = z.object({
  kind: z.enum(["once", "daily", "weekly"]),
  at: z.string().datetime({ offset: true }),
  timezone: z.string().trim().min(1).max(100),
  weekday: z.number().int().min(0).max(6).optional(),
  endAt: z.string().datetime({ offset: true }).optional(),
  enabled: z.boolean().default(true),
}).strict().superRefine((value, context) => {
  if (value.kind === "weekly" && value.weekday === undefined) context.addIssue({ code: "custom", path: ["weekday"], message: "Weekly schedule requires a weekday." });
});

export const WorkflowCreateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2_000).optional(),
  timezone: z.string().trim().min(1).max(100),
  schedule: WorkflowScheduleSchema.optional(),
  conversationId: z.string().trim().min(1).max(128).optional(),
  maxDurationMs: z.number().int().positive().max(600_000).default(120_000),
  timeoutMsPerStep: z.number().int().positive().max(120_000).default(30_000),
  steps: z.array(WorkflowStepSchema).min(1).max(12),
}).strict();

export const WorkflowUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2_000).optional(),
  enabled: z.boolean().optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
  schedule: WorkflowScheduleSchema.optional(),
  status: z.enum(["scheduled", "cancelled"]).optional(),
}).strict();
