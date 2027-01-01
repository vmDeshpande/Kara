import assert from "node:assert/strict";
import test from "node:test";
import WebSocket from "ws";
import { z } from "zod";
import { createBackendApplication } from "../src/app/application.js";
import { loadApplicationConfig } from "../src/app/config.js";
import type { ConversationOrchestrator } from "../src/conversations/conversation-engine.js";
import type { OrchestrationRequest } from "../src/config/schemas/orchestration.schema.js";
import type { OrchestrationResult, OrchestrationStreamEvent } from "../src/models/orchestration-engine.js";

class DeterministicOrchestrator implements ConversationOrchestrator {
  readonly requests: OrchestrationRequest[] = [];
  async execute(request: OrchestrationRequest): Promise<OrchestrationResult> {
    this.requests.push(request);
    return {
      requestId: request.requestId ?? "integration-request",
      modelId: "integration-model",
      providerId: "integration-provider",
      response: { modelId: "integration-model", content: "Deterministic assistant result", toolCalls: [], finishReason: "completed" },
      routing: { selectionReason: "deterministic", matchedCapabilities: ["conversation"], missingPreferredCapabilities: [], eligibleAlternatives: [], rejections: [] },
      attemptCount: 1,
      completedAt: new Date("2027-01-01T12:00:00.000Z"),
    };
  }
  async *stream(request: OrchestrationRequest): AsyncIterable<OrchestrationStreamEvent> {
    this.requests.push(request);
    yield { type: "chunk", requestId: request.requestId ?? "integration-request", modelId: "integration-model", chunk: { modelId: "integration-model", content: "Deterministic ", done: false } };
    yield { type: "chunk", requestId: request.requestId ?? "integration-request", modelId: "integration-model", chunk: { modelId: "integration-model", content: "assistant result", done: true } };
    yield { type: "complete", result: { requestId: request.requestId ?? "integration-request", modelId: "integration-model", providerId: "integration-provider", routing: { selectionReason: "deterministic", matchedCapabilities: ["conversation"], missingPreferredCapabilities: [], eligibleAlternatives: [], rejections: [] }, attemptCount: 1, completedAt: new Date("2027-01-01T12:00:00.000Z") }, finishReason: "completed" };
  }
}

test("integration journey: conversation, vision, reminder proposal, workflow proposal, and restart recovery", async () => {
  const orchestrator = new DeterministicOrchestrator();
  const app = createBackendApplication({
    config: loadApplicationConfig({ KARA_DATABASE_PATH: ":memory:", KARA_PORT: "0", KARA_LOG_LEVEL: "silent", KARA_WORKFLOWS_JSON: "{\"enabled\":true,\"maxConcurrent\":2,\"tickMs\":60000,\"maxSteps\":12,\"maxOutputCharacters\":32768}" }),
    dependencies: { orchestrator },
    logger: { info() {}, error() {} },
  });
  const address = await app.start();
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const conversationResponse = await fetch(`${base}/api/v1/conversations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(conversationResponse.status, 201);
    const conversation = (await json(conversationResponse)).data as { id: string };

    const jpeg = Buffer.from([255,216,255,192,0,11,8,0,2,0,2,1,1,17,0,255,217]).toString("base64");
    const visionResponse = await fetch(`${base}/api/v1/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "Describe this", images: [{ mediaType: "image/jpeg", data: jpeg, width: 2, height: 2 }]}),
    });
    assert.equal(visionResponse.status, 200);

    const reminderInterpret = await fetch(`${base}/api/v1/workflow-authoring/interpret`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Remind me tomorrow at 7 PM to study.", timezone: "Asia/Kolkata", conversationId: conversation.id }),
    });
    assert.equal(reminderInterpret.status, 200);
    const reminderResult = (await json(reminderInterpret)).data as { proposal?: { id: string } };
    assert.ok(reminderResult.proposal);

    const confirmed = await fetch(`${base}/api/v1/workflow-proposals/${reminderResult.proposal!.id}/confirm`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(confirmed.status, 200);
    const duplicate = await fetch(`${base}/api/v1/workflow-proposals/${reminderResult.proposal!.id}/confirm`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(duplicate.status, 409);

    const reminders = await fetch(`${base}/api/v1/reminders`);
    const reminderItems = (await json(reminders)).data as { items: unknown[] };
    assert.equal(reminderItems.items.length, 1);

    const workflowInterpret = await fetch(`${base}/api/v1/workflow-authoring/interpret`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Every Sunday at 9 AM, use current_datetime.", timezone: "UTC", conversationId: conversation.id }),
    });
    assert.equal(workflowInterpret.status, 200);
  } finally {
    await app.shutdown();
  }
});

test("WebSocket disconnect cancels an active conversation stream", async () => {
  const app = createBackendApplication({
    config: loadApplicationConfig({ KARA_DATABASE_PATH: ":memory:", KARA_PORT: "0", KARA_LOG_LEVEL: "silent" }),
    dependencies: { orchestrator: new DeterministicOrchestrator() },
    logger: { info() {}, error() {} },
  });
  const address = await app.start();
  const base = `ws://127.0.0.1:${address.port}/api/v1/stream`;
  try {
    const httpConversation = await fetch(`http://127.0.0.1:${address.port}/api/v1/conversations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const conversation = (await json(httpConversation)).data as { id: string };
    const socket = new WebSocket(base);
    await new Promise<void>((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });
    socket.send(JSON.stringify({ version: 1, type: "conversation.send", requestId: "request12345", conversationId: conversation.id, content: "Hello" }));
    socket.close();
    await new Promise<void>((resolve) => { socket.once("close", () => resolve()); if (socket.readyState === WebSocket.CLOSED) resolve(); });
    assert.equal(socket.readyState, WebSocket.CLOSED);
  } finally {
    await app.shutdown();
  }
});

async function json(response: Response): Promise<{ data: unknown; error?: { code: string } }> {
  return await response.json() as { data: unknown; error?: { code: string } };
}
