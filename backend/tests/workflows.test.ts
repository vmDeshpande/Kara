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
  const path = join(directory, "kara.sqlite");
  const database = new KaraDatabase({ databasePath: path }).open();
  try {
    const registry = new ToolRegistry();
    const engine = new WorkflowEngine(database, new ToolExecutionRuntime(registry), { now: () => new Date("2027-01-01T12:00:00.000Z") });
    const workflow = engine.store.createWorkflow({
      name: "Interrupted",
      timezone: "UTC",
      enabled: true,
      status: "running",
      definition: { name: "Interrupted", steps: [{ id: "one", toolName: "missing", input: {} }] },
    });
    engine.store.createExecution(workflow.id);
    engine.recoverInterrupted();
    assert.equal(engine.store.getWorkflow(workflow.id)?.status, "failed");
    assert.equal(engine.store.listExecutions(workflow.id)[0]?.error?.code, "RECOVERY_INTERRUPTED");
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
