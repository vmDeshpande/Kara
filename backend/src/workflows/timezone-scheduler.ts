export type AmbiguousTimePolicy = "earliest" | "latest" | "reject";

export interface LocalTimeParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second?: number;
}

export class TimeZoneSchedulingError extends Error {
  constructor(readonly code: "INVALID_TIMEZONE" | "NONEXISTENT_LOCAL_TIME" | "AMBIGUOUS_LOCAL_TIME", message: string) { super(message); }
}

export function resolveLocalTime(parts: LocalTimeParts, timezone: string, ambiguous: AmbiguousTimePolicy = "reject"): Date {
  assertTimezone(timezone);
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second ?? 0);
  const candidates: Date[] = [];
  for (let minutes = -14 * 60; minutes <= 14 * 60; minutes += 30) {
    const probe = new Date(target - minutes * 60_000);
    if (matchesLocalTime(probe, timezone, parts)) candidates.push(probe);
  }
  const unique = [...new Map(candidates.map((date) => [date.getTime(), date])).values()].sort((left, right) => left.getTime() - right.getTime());
  if (unique.length === 0) throw new TimeZoneSchedulingError("NONEXISTENT_LOCAL_TIME", "The requested local time does not exist in this timezone.");
  if (unique.length > 1 && ambiguous === "reject") throw new TimeZoneSchedulingError("AMBIGUOUS_LOCAL_TIME", "The requested local time occurs twice in this timezone.");
  if (unique.length > 1 && ambiguous === "latest") return unique.at(-1)!;
  return unique[0]!;
}

export function nextLocalOccurrence(previous: Date, timezone: string, intervalDays: number, weekday?: number, ambiguous: AmbiguousTimePolicy = "earliest"): Date {
  assertTimezone(timezone);
  const wall = localParts(previous, timezone);
  const wallDate = new Date(Date.UTC(wall.year, wall.month - 1, wall.day));
  wallDate.setUTCDate(wallDate.getUTCDate() + intervalDays);
  if (weekday !== undefined) {
    while (wallDate.getUTCDay() !== weekday) wallDate.setUTCDate(wallDate.getUTCDate() + 1);
  }
  const parts = { year: wallDate.getUTCFullYear(), month: wallDate.getUTCMonth() + 1, day: wallDate.getUTCDate(), hour: wall.hour, minute: wall.minute, second: wall.second };
  return resolveLocalTime(parts, timezone, ambiguous);
}

export function assertTimezone(timezone: string): void {
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date(0)); }
  catch { throw new TimeZoneSchedulingError("INVALID_TIMEZONE", "The timezone identifier is invalid."); }
}

function matchesLocalTime(date: Date, timezone: string, target: LocalTimeParts): boolean {
  const actual = localParts(date, timezone);
  return actual.year === target.year
    && actual.month === target.month
    && actual.day === target.day
    && actual.hour === target.hour
    && actual.minute === target.minute
    && (target.second ?? 0) === actual.second;
}

export function localParts(date: Date, timezone: string): Required<LocalTimeParts> {
  assertTimezone(timezone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value("year"), month: value("month"), day: value("day"), hour: value("hour"), minute: value("minute"), second: value("second") };
}
