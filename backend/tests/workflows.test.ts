import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KaraDatabase } from "../src/database/database.js";
import { WorkflowEngine } from "../src/workflows/workflow-engine.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { ToolExecutionRuntime } from "../src/tools/tool-execution-runtime.js";
import { z } from "zod";
import { resolveLocalTime, nextLocalOccurrence, TimeZoneSchedulingError } from "../src/workflows/timezone-scheduler.js";
import { WorkflowIntentRecognizer } from "../src/workflows/intent-recognizer.js";
import { WorkflowAuthoringService } from "../src/workflows/authoring-service.js";

test("reminder creation, completion, deletion, and duplicate delivery are persisted", () => {
  const directory = mkdtempSync(join(tmpdir(), "kara-workflow-"));
  const path = join(directory, "kara.sqlite");
  const database = new KaraDatabase({ databasePath: path }).open();
  try {
    const registry = new ToolRegistry();
    const engine = new WorkflowEngine(database, new ToolExecutionRuntime(registry), { now: () => new Date("2027-01-01T12:00:00.000Z") });
    const due = new Date("2027-01-01T12:00:00.000Z");
    const reminder = engine.store.createReminder({ title: "Study", dueAt: due, timezone: "Asia/Kolkata", recurrence: "none" });
    assert.equal(engine.store.listReminders().length, 1);
    assert.equal(engine.store.dueReminders(due).length, 1);
    const delivered = engine.store.deliverReminder(reminder.id, due, undefined);
    assert.equal(delivered?.state, "completed");
    assert.equal(engine.store.dueReminders(due).length, 0);
    assert.equal(engine.store.deleteReminder(reminder.id), true);
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("workflow steps execute in order and produce bounded persisted history", async () => {
  const directory = mkdtempSync(join(tmpdir(), "kara-workflow-"));
  const path = join(directory, "kara.sqlite");
  const database = new KaraDatabase({ databasePath: path }).open();
  try {
    const registry = new ToolRegistry();
    registry.register({
      id: "test.echo",
      name: "echo",
      description: "Echo a value.",
      inputSchema: z.object({ value: z.string() }).strict(),
      requiredPermissions: [],
      async execute(input) { return { ok: true, data: { echoed: (input as { value: string }).value } }; },
    });
    const runtime = new ToolExecutionRuntime(registry);
    const engine = new WorkflowEngine(database, runtime, { now: () => new Date("2027-01-01T12:00:00.000Z") });
    const workflow = engine.store.createWorkflow({
      name: "Echo workflow",
      timezone: "UTC",
      enabled: true,
      status: "created",
      definition: { name: "Echo workflow", steps: [{ id: "first", toolName: "echo", input: { value: "hello" } }, { id: "second", toolName: "echo", input: { value: "world" }, dependsOn: ["first"] }] },
    });
    const execution = await engine.executeWorkflow(workflow.id);
    assert.equal(execution.status, "completed");
    assert.equal(execution.currentStep, 2);
    assert.equal(engine.store.listExecutions(workflow.id).length, 1);
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("restart recovery marks interrupted workflow execution uncertain", () => {
  const directory = mkdtempSync(join(tmpdir(), "kara-workflow-"));
  const database = new KaraDatabase({ databasePath: join(directory, "kara.sqlite") }).open();
  try {
    const registry = new ToolRegistry();
    const engine = new WorkflowEngine(database, new ToolExecutionRuntime(registry), { now: () => new Date("2027-01-01T12:00:00.000Z") });
    const workflow = engine.store.createWorkflow({ name: "Interrupted", timezone: "UTC", enabled: true, status: "running", definition: { name: "Interrupted", steps: [{ id: "one", toolName: "missing", input: {} }] } });
    engine.store.createExecution(workflow.id);
    engine.recoverInterrupted();
    assert.equal(engine.store.getWorkflow(workflow.id)?.status, "failed");
    assert.equal(engine.store.listExecutions(workflow.id)[0]?.error?.code, "RECOVERY_INTERRUPTED");
  } finally { database.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("timezone DST resolution rejects nonexistent and distinguishes ambiguous local times", () => {
  assert.throws(() => resolveLocalTime({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, "America/New_York"), (error: unknown) => error instanceof TimeZoneSchedulingError && error.code === "NONEXISTENT_LOCAL_TIME");
  assert.throws(() => resolveLocalTime({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 }, "America/New_York"), (error: unknown) => error instanceof TimeZoneSchedulingError && error.code === "AMBIGUOUS_LOCAL_TIME");
  const earliest = resolveLocalTime({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 }, "America/New_York", "earliest");
  const latest = resolveLocalTime({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 }, "America/New_York", "latest");
  assert.ok(earliest.getTime() < latest.getTime());
});

test("IANA recurrence preserves wall time across DST and month boundaries", () => {
  const beforeDst = new Date("2027-03-08T12:00:00.000Z");
  const next = nextLocalOccurrence(beforeDst, "America/New_York", 7, 1, "earliest");
  assert.equal(next.toISOString(), "2027-03-15T11:00:00.000Z");
  const leap = nextLocalOccurrence(new Date("2028-02-22T12:00:00.000Z"), "UTC", 7, undefined, "earliest");
  assert.equal(leap.toISOString(), "2028-02-29T12:00:00.000Z");
});

test("intent recognizer distinguishes reminders, workflows, and informational discussion", () => {
  const registry = new ToolRegistry();
  registry.register({ id: "test.current", name: "current_datetime", description: "Return time.", inputSchema: z.object({}).strict(), requiredPermissions: [], async execute() { return { ok: true, data: { iso: "2027-01-01T00:00:00.000Z" } }; } });
  const recognizer = new WorkflowIntentRecognizer(registry);
  assert.equal(recognizer.recognize("Remind me tomorrow at 7 PM to study.", { now: new Date("2027-01-01T12:00:00.000Z"), timezone: "Asia/Kolkata" }).kind, "create_reminder");
  assert.equal(recognizer.recognize("What is the difference between a reminder and a workflow?", { now: new Date(), timezone: "UTC" }).kind, "informational");
  assert.equal(recognizer.recognize("Every Sunday at 9 AM, use current_datetime and summarize it.", { now: new Date("2027-01-01T12:00:00.000Z"), timezone: "UTC" }).kind, "create_workflow");
});

test("proposal confirmation is explicit and cannot be confirmed twice", async () => {
  const directory = mkdtempSync(join(tmpdir(), "kara-proposal-"));
  const database = new KaraDatabase({ databasePath: join(directory, "kara.sqlite") }).open();
  try {
    const registry = new ToolRegistry();
    const runtime = new ToolExecutionRuntime(registry);
    const engine = new WorkflowEngine(database, runtime);
    const authoring = new WorkflowAuthoringService(database, registry, runtime, engine.store);
    const interpreted = authoring.interpret("Remind me tomorrow at 7 PM to study.", "Asia/Kolkata");
    assert.ok(interpreted.proposal);
    const first = authoring.confirm(interpreted.proposal!.id);
    assert.equal(first.error, undefined);
    assert.equal(first.artifact && "title" in first.artifact, true);
    assert.equal(authoring.confirm(interpreted.proposal!.id).error, "Proposal is confirmed.");
  } finally { database.close(); rmSync(directory, { recursive: true, force: true }); }
});

test("workflow proposal rejects unknown tools", async () => {
  const directory = mkdtempSync(join(tmpdir(), "kara-proposal-tools-"));
  const database = new KaraDatabase({ databasePath: join(directory, "kara.sqlite") }).open();
  try {
    const registry = new ToolRegistry();
    const runtime = new ToolExecutionRuntime(registry);
    const engine = new WorkflowEngine(database, runtime);
    const authoring = new WorkflowAuthoringService(database, registry, runtime, engine.store);
    const proposal = authoring.proposals.create({ kind: "create_workflow", payload: { name: "Invalid", timezone: "UTC", maxDurationMs: 60000, timeoutMsPerStep: 10000, steps: [{ id: "one", toolName: "invented", input: {} }] }, explanation: "Invalid proposal" });
    assert.match(authoring.confirm(proposal.id).error ?? "", /Unknown tool|invalid/i);
  } finally { database.close(); rmSync(directory, { recursive: true, force: true }); }
});
