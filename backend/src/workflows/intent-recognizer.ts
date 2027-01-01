import type { AuthoringIntent } from "./authoring-types.js";
import type { ToolRegistry } from "../tools/tool-registry.js";
import { resolveLocalTime } from "./timezone-scheduler.js";

export interface IntentRecognitionOptions {
  readonly now?: Date;
  readonly timezone: string;
  readonly conversationId?: string;
}

export class WorkflowIntentRecognizer {
  constructor(private readonly tools: ToolRegistry) {}

  recognize(text: string, options: IntentRecognitionOptions): AuthoringIntent {
    const normalized = text.trim();
    const lower = normalized.toLowerCase();
    if (/\b(how|what|explain|discuss|if\b|example|information)\b/.test(lower) && !/\b(create|make|add|set|remind|cancel|disable|enable|complete|delete|run)\b/.test(lower)) {
      return { kind: "informational", reason: "The request appears informational rather than an explicit mutation." };
    }
    if (/^list (all )?(my )?reminders\b/.test(lower) || /\blist\b.*\breminders\b/.test(lower)) return { kind: "list_reminders" };
    if (/^list (all )?(my )?workflows\b/.test(lower) || /\blist\b.*\bworkflows\b/.test(lower)) return { kind: "list_workflows" };

    const workflowId = extractUuid(lower);
    if (/cancel\b.*workflow/.test(lower) && workflowId) return { kind: "cancel_workflow", workflowId };
    if (/enable\b.*workflow/.test(lower) && workflowId) return { kind: "enable_workflow", workflowId };
    if (/disable\b.*workflow/.test(lower) && workflowId) return { kind: "disable_workflow", workflowId };
    if (/(inspect|show|status of)\b.*workflow/.test(lower) && workflowId) return { kind: "inspect_workflow", workflowId };

    if (/remind me|create (a )?reminder|add (a )?reminder|set (a )?reminder/.test(lower)) {
      const title = extractReminderTitle(normalized);
      const due = resolveNaturalDate(normalized, options.now ?? new Date(), options.timezone);
      if (!title) return { kind: "informational", reason: "Reminder content is missing." };
      if (!due) return { kind: "informational", reason: "A specific reminder date and time is required." };
      const recurrence = /every monday|every tuesday|every wednesday|every thursday|every friday|every saturday|every sunday|weekly/.test(lower)
        ? "weekly"
        : /\bevery day\b|\bdaily\b/.test(lower) ? "daily" : "none";
      const recurrenceWeekday = recurrence === "weekly" ? extractWeekday(lower) : undefined;
      return {
        kind: "create_reminder",
        title,
        dueAt: due.iso,
        timezone: options.timezone,
        recurrence,
        ...(recurrenceWeekday === undefined ? {} : { recurrenceWeekday }),
      };
    }

    if (/create (a )?workflow|set up (a )?workflow|every sunday|every monday|scheduled workflow|schedule (a )?workflow/.test(lower)) {
      const scheduleAt = resolveNaturalDate(normalized, options.now ?? new Date(), options.timezone);
      if (!scheduleAt) return { kind: "informational", reason: "A validated workflow schedule is required." };
      const toolName = this.findFirstToolReference(lower);
      if (!toolName) return { kind: "informational", reason: "No registered tool was identified for the workflow." };
      const tool = this.tools.getByName(toolName);
      if (!tool) return { kind: "informational", reason: `The proposed tool '${toolName}' is not registered.` };
      const weekday = /every sunday/.test(lower) ? 0 : /every monday/.test(lower) ? 1 : undefined;
      const scheduleKind = weekday !== undefined ? "weekly" : /every day|daily/.test(lower) ? "daily" : "once";
      return {
        kind: "create_workflow",
        name: extractWorkflowName(normalized),
        timezone: options.timezone,
        description: normalized,
        maxDurationMs: 120_000,
        timeoutMsPerStep: 30_000,
        steps: [{ id: "step-1", toolName, input: {}, ...(tool.requiredPermissions.length ? { requireApproval: true } : {}) }],
        schedule: {
          kind: scheduleKind,
          at: scheduleAt.iso,
          timezone: options.timezone,
          enabled: true,
          ...(weekday === undefined ? {} : { weekday }),
        },
      };
    }

    return { kind: "informational", reason: "No explicit reminder or workflow mutation was identified." };
  }

  private findFirstToolReference(text: string): string | undefined {
    return this.tools.list().map((tool) => tool.name).find((name) => text.includes(name));
  }
}

function extractUuid(text: string): string | undefined {
  const match = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i);
  return match?.[0];
}

function extractReminderTitle(text: string): string {
  const patterns = [/remind me(?: tomorrow| today| on .*?| every .*?)?(?: at .*?)? to (.+)$/i, /remind me to (.+)$/i, /(?:create|add|set) (?:a )?reminder (?:to )?(.+)$/i];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return text.replace(/^remind me\b/i, "").replace(/^(?:to|about)\b/i, "").trim();
}

function extractWorkflowName(text: string): string {
  const match = text.match(/(?:create|set up|schedule) (?:a )?workflow(?: called| named)?\s*(.+)$/i);
  if (match?.[1]) return match[1].slice(0, 200);
  return text.length > 200 ? text.slice(0, 200) : text;
}

function extractWeekday(text: string): number | undefined {
  const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const index = weekdays.findIndex((weekday) => text.includes(`every ${weekday}`));
  return index < 0 ? undefined : index;
}

interface NaturalDate { iso: string }

function resolveNaturalDate(text: string, now: Date, timezone: string): NaturalDate | undefined {
  const lower = text.toLowerCase();
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23" }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  let year = value("year");
  let month = value("month");
  let day = value("day");
  if (/tomorrow/.test(lower)) {
    const wall = new Date(Date.UTC(year, month - 1, day));
    wall.setUTCDate(wall.getUTCDate() + 1);
    year = wall.getUTCFullYear(); month = wall.getUTCMonth() + 1; day = wall.getUTCDate();
  }
  const monthMatch = lower.match(/\bon (january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})\b/);
  if (monthMatch) {
    const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
    month = months.indexOf(monthMatch[1] ?? "") + 1;
    day = Number(monthMatch[2]);
  }
  const timeMatch = lower.match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
  if (!timeMatch) return undefined;
  let hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2] ?? 0);
  const meridiem = timeMatch[3];
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  try {
    const resolved = resolveLocalTime({ year, month, day, hour, minute, second: 0 }, timezone, "earliest");
    return { iso: resolved.toISOString() };
  } catch {
    return undefined;
  }
}
