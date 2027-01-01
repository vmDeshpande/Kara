import { z } from "zod";
import { ReminderCreateSchema, WorkflowCreateSchema } from "./schemas.js";

export const AuthoringIntentSchema = z.discriminatedUnion("kind", [
  ReminderCreateSchema.extend({ kind: z.literal("create_reminder") }).strict(),
  z.object({ kind: z.literal("edit_reminder"), reminderId: z.string().min(1).max(128), title: z.string().trim().min(1).max(200).optional(), dueAt: z.string().datetime({ offset: true }).optional(), timezone: z.string().min(1).max(100).optional(), recurrence: z.enum(["none", "daily", "weekly"]).optional(), recurrenceWeekday: z.number().int().min(0).max(6).optional() }).strict(),
  z.object({ kind: z.literal("complete_reminder"), reminderId: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal("delete_reminder"), reminderId: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal("list_reminders") }).strict(),
  WorkflowCreateSchema.extend({ kind: z.literal("create_workflow") }).strict(),
  z.object({ kind: z.literal("inspect_workflow"), workflowId: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal("cancel_workflow"), workflowId: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal("enable_workflow"), workflowId: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal("disable_workflow"), workflowId: z.string().min(1).max(128) }).strict(),
  z.object({ kind: z.literal("list_workflows") }).strict(),
  z.object({ kind: z.literal("informational"), reason: z.string().trim().min(1).max(500) }).strict(),
]);

export const ProposalParseSchema = z.object({
  text: z.string().trim().min(1).max(8_000),
  timezone: z.string().trim().min(1).max(100).optional(),
  conversationId: z.string().trim().min(1).max(128).optional(),
}).strict();
