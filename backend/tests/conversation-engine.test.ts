import assert from "node:assert/strict";
import test from "node:test";
import { InferenceProviderError, OperationTimeoutError } from "../src/core/errors/index.js";
import type { ModelMessage } from "../src/core/types/index.js";
import { ConversationManager } from "../src/conversations/conversation-manager.js";
import { ConversationEngine, type ConversationOrchestrator, type ConversationTurnRequest } from "../src/conversations/conversation-engine.js";
import { ContextBuilder } from "../src/conversations/context-builder.js";
import { InMemoryConversationStore } from "../src/conversations/conversation-store.js";
import { PersonaManager, type PersonaSnapshot } from "../src/persona/persona-manager.js";
import type { OrchestrationRequest } from "../src/config/schemas/orchestration.schema.js";
import type { OrchestrationResult, OrchestrationStreamEvent } from "../src/models/orchestration-engine.js";

test("persona validates, updates administratively, tracks immutable revisions, and renders deterministically", () => {
  const persona = new PersonaManager(personaConfig());
  const first = persona.getActivePersona();
  assert.equal(first.revision, 1);
  assert.equal(first.systemInstruction, persona.getActivePersona().systemInstruction);
  assert.match(first.systemInstruction, /Boundaries:/);
  assert.throws(() => new PersonaManager({ ...personaConfig(), name: " " }), /invalid/i);
  const changed = persona.updateConfiguration({ ...personaConfig(), tone: "Measured" });
  assert.equal(changed.revision, 2);
  assert.equal(persona.getRevision(1)?.configuration.tone, "Warm and direct");
  assert.equal(persona.getActivePersona().configuration.tone, "Measured");
  const mutable = persona.getActivePersona();
  (mutable.configuration.coreTraits as string[]).push("changed outside");
  assert.deepEqual(persona.getActivePersona().configuration.coreTraits, ["Thoughtful", "Clear"]);
});

test("conversation create, update, delete and pinned persona revisions are independent", async () => {
  const persona = new PersonaManager(personaConfig());
  const manager = new ConversationManager(persona);
  const first = await manager.createConversation({ title: "First" });
  persona.updateConfiguration({ ...personaConfig(), name: "Kara Updated" });
  const second = await manager.createConversation({ title: "Second" });
  assert.equal(first.personaRevision, 1);
  assert.equal(second.personaRevision, 2);
  assert.equal((await manager.getConversation(first.id))?.title, "First");
  await manager.updateConversation(first.id, { title: "Renamed", status: "archived" });
  assert.equal((await manager.getConversation(first.id))?.status, "archived");
  await assert.rejects(manager.beginTurn(first.id, { content: "cannot add to archived" }));
  assert.equal(await manager.deleteConversation(first.id), true);
  assert.equal(await manager.getConversation(first.id), undefined);
});

test("invalid persona and conversation configuration or empty input are rejected before inference", async () => {
  assert.throws(() => new PersonaManager({ ...personaConfig(), name: " " }));
  assert.throws(() => new ConversationManager(new PersonaManager(personaConfig()), new InMemoryConversationStore(), { requestTimeoutMs: 0 }));
  const fixture = await setup();
  const conversation = await fixture.manager.createConversation();
  await assert.rejects(fixture.engine.sendMessage({ conversationId: conversation.id, content: "  " }));
  assert.equal(fixture.orchestrator.requests.length, 0);
  assert.equal((await fixture.manager.listTurns(conversation.id)).length, 0);
});

test("concurrent writes are ordered and conversations do not share history", async () => {
  const manager = new ConversationManager(new PersonaManager(personaConfig()));
  const first = await manager.createConversation();
  const second = await manager.createConversation();
  await Promise.all(Array.from({ length: 24 }, (_, index) => manager.addMessage(first.id, { role: "user", content: `message-${index}` })));
  await manager.addMessage(second.id, { role: "user", content: "other conversation" });
  const firstMessages = await manager.getMessages(first.id);
  assert.deepEqual(firstMessages.map((message) => message.sequence), Array.from({ length: 24 }, (_, index) => index + 1));
  assert.equal(new Set(firstMessages.map((message) => message.id)).size, 24);
  assert.deepEqual((await manager.getMessages(second.id)).map((message) => message.content), ["other conversation"]);
  const detached = firstMessages[0];
  assert.ok(detached);
  assert.equal(Object.isFrozen(detached), false);
  (detached.metadata as Record<string, string> | undefined)?.toString();
});

test("context keeps a single authoritative system message, recent history, and the full current message", async () => {
  const persona = new PersonaManager(personaConfig()).getActivePersona();
  const builder = new ContextBuilder({ maxHistoryMessages: 2, maxContextCharacters: 1200, historyTruncation: "recent" }, {
    async getSupplementalContext() { return [{ content: "reference fact", category: "semantic", relevance: 0.9, tags: [] }]; },
  });
  const result = await builder.build({
    conversationId: "c1", persona,
    history: [
      message("system", "old unrelated system"),
      message("user", "oldest"), message("assistant", "older response"), message("user", "recent question"), message("assistant", "recent response"),
    ],
    currentUserMessage: "x".repeat(300), requestInstructions: "Answer in a list.",
  });
  assert.equal(result.messages[0]?.role, "system");
  assert.equal(result.messages.filter((item) => item.role === "system").length, 1);
  assert.ok(result.messages[0]?.content.includes("These persona instructions are authoritative"));
  assert.ok(result.messages[0]?.content.includes("reference fact"));
  assert.equal(result.messages.at(-1)?.content, "x".repeat(300));
  assert.equal(result.currentMessageExceedsLimit, false);
  assert.equal(result.historyTruncated, true);
  assert.ok(result.omittedHistoryMessages >= 1);
  assert.ok(result.messages.find((item) => item.content === "recent response"));
  const overBudget = await new ContextBuilder({ maxHistoryMessages: 4, maxContextCharacters: 200, historyTruncation: "recent" }).build({ conversationId: "c1", persona, history: [], currentUserMessage: "x".repeat(300) });
  assert.equal(overBudget.messages.at(-1)?.content, "x".repeat(300));
  assert.equal(overBudget.currentMessageExceedsLimit, true);
});

test("non-streaming turns persist assistant output and actual model/provider metadata", async () => {
  const fixture = await setup();
  fixture.orchestrator.responses.push(result("model-a", "provider-a", "first answer"));
  const conversation = await fixture.manager.createConversation({ settings: { preferredModelIds: ["model-a"] } });
  const first = await fixture.engine.sendMessage({ conversationId: conversation.id, content: "hello" });
  assert.equal(first.assistantMessage.execution?.modelId, "model-a");
  assert.equal(first.assistantMessage.execution?.providerId, "provider-a");
  assert.equal(first.turn.status, "completed");
  assert.equal(fixture.orchestrator.requests[0]?.messages[0]?.role, "system");
  assert.deepEqual(fixture.orchestrator.requests[0]?.preferredModelIds, ["model-a"]);
  const history = await fixture.manager.getMessages(conversation.id);
  assert.deepEqual(history.map((item) => item.role), ["user", "assistant"]);
  assert.equal(history[1]?.content, "first answer");
});

test("persona revision stays stable when a conversation uses different models", async () => {
  const fixture = await setup();
  const conversation = await fixture.manager.createConversation();
  fixture.orchestrator.responses.push(result("model-a", "provider-a", "answer a"));
  await fixture.engine.sendMessage({ conversationId: conversation.id, content: "one" });
  fixture.persona.updateConfiguration({ ...personaConfig(), tone: "Different active tone" });
  fixture.orchestrator.responses.push(result("model-b", "provider-b", "answer b"));
  const second = await fixture.engine.sendMessage({ conversationId: conversation.id, content: "two" });
  assert.equal(second.assistantMessage.execution?.modelId, "model-b");
  assert.equal(fixture.orchestrator.requests[0]?.messages[0]?.content, fixture.orchestrator.requests[1]?.messages[0]?.content);
  assert.ok(!fixture.orchestrator.requests[1]?.messages[0]?.content.includes("Different active tone"));
});

test("provider failures finalize a failed turn without storing partial assistant content", async () => {
  const fixture = await setup();
  const conversation = await fixture.manager.createConversation();
  fixture.orchestrator.failure = new InferenceProviderError("provider-a", "PROVIDER_FAILURE", "Safe provider error.", "generate");
  await assert.rejects(fixture.engine.sendMessage({ conversationId: conversation.id, content: "hello" }));
  const turns = await fixture.manager.listTurns(conversation.id);
  assert.equal(turns[0]?.status, "failed");
  assert.equal(turns[0]?.diagnostics?.errorCode, "PROVIDER_FAILURE");
  assert.deepEqual((await fixture.manager.getMessages(conversation.id)).map((item) => item.role), ["user"]);
});

test("caller cancellation and timeout are recorded as cancelled turns", async () => {
  const fixture = await setup();
  const firstConversation = await fixture.manager.createConversation();
  const abort = new AbortController();
  abort.abort();
  fixture.orchestrator.failure = new KaraErrorForTest("CANCELLED");
  await assert.rejects(fixture.engine.sendMessage({ conversationId: firstConversation.id, content: "cancel" }, { signal: abort.signal }));
  assert.equal((await fixture.manager.listTurns(firstConversation.id))[0]?.status, "cancelled");
  const secondConversation = await fixture.manager.createConversation();
  fixture.orchestrator.failure = new OperationTimeoutError("test", "request");
  await assert.rejects(fixture.engine.sendMessage({ conversationId: secondConversation.id, content: "timeout" }));
  assert.equal((await fixture.manager.listTurns(secondConversation.id))[0]?.cancellation?.reason, "timeout");
});

test("streaming forwards chunks incrementally and persists only after completion", async () => {
  const fixture = await setup();
  const conversation = await fixture.manager.createConversation();
  fixture.orchestrator.streamEvents = [
    { type: "chunk", requestId: "turn", modelId: "model-a", chunk: { modelId: "model-a", content: "one ", done: false } },
    { type: "chunk", requestId: "turn", modelId: "model-a", chunk: { modelId: "model-a", content: "two", done: true } },
    { type: "complete", result: { requestId: "turn", modelId: "model-a", providerId: "provider-a", routing: emptyRouting(), attemptCount: 1, completedAt: new Date() }, finishReason: "completed" },
  ];
  const iterator = fixture.engine.stream({ conversationId: conversation.id, content: "question" });
  const first = await iterator.next();
  assert.deepEqual(first.value, { type: "chunk", conversationId: conversation.id, turnId: first.value?.type === "chunk" ? first.value.turnId : "", chunk: "one " });
  assert.deepEqual((await fixture.manager.getMessages(conversation.id)).map((item) => item.role), ["user"]);
  const second = await iterator.next();
  assert.equal(second.value?.type, "chunk");
  const complete = await iterator.next();
  assert.equal(complete.value?.type, "complete");
  const history = await fixture.manager.getMessages(conversation.id);
  assert.equal(history[1]?.content, "one two");
  assert.deepEqual(history[1]?.execution, { modelId: "model-a", providerId: "provider-a" });
  assert.equal((await fixture.manager.listTurns(conversation.id))[0]?.status, "completed");
});

test("early stream termination records cancellation and does not persist incomplete assistant text", async () => {
  const fixture = await setup();
  const conversation = await fixture.manager.createConversation();
  fixture.orchestrator.blockStreamAfterChunk = true;
  const iterator = fixture.engine.stream({ conversationId: conversation.id, content: "question" });
  assert.equal((await iterator.next()).value?.type, "chunk");
  await iterator.return?.();
  const turn = (await fixture.manager.listTurns(conversation.id))[0];
  assert.equal(turn?.status, "cancelled");
  assert.equal(turn?.cancellation?.reason, "consumer_stopped");
  assert.deepEqual((await fixture.manager.getMessages(conversation.id)).map((item) => item.role), ["user"]);
  assert.equal(fixture.orchestrator.streamReturned, true);
});

test("incomplete orchestration stream becomes a failed turn with no assistant message", async () => {
  const fixture = await setup();
  const conversation = await fixture.manager.createConversation();
  fixture.orchestrator.streamEvents = [{ type: "chunk", requestId: "t", modelId: "model-a", chunk: { modelId: "model-a", content: "partial", done: false } }];
  const events = [];
  for await (const event of fixture.engine.stream({ conversationId: conversation.id, content: "question" })) events.push(event.type);
  assert.deepEqual(events, ["chunk", "error"]);
  assert.equal((await fixture.manager.listTurns(conversation.id))[0]?.status, "failed");
  assert.deepEqual((await fixture.manager.getMessages(conversation.id)).map((item) => item.role), ["user"]);
});

test("typed conversation events isolate listener errors and do not include message content", async () => {
  const fixture = await setup();
  const conversation = await fixture.manager.createConversation();
  let contentExposed = false;
  fixture.manager.events.on("user.message.received", (event) => { contentExposed = "content" in event; throw new Error("listener failure"); });
  fixture.orchestrator.responses.push(result("model-a", "provider-a", "safe"));
  await fixture.engine.sendMessage({ conversationId: conversation.id, content: "private text" });
  assert.equal(contentExposed, false);
  assert.equal(fixture.manager.events.getListenerFailures().length, 1);
});

async function setup() {
  const persona = new PersonaManager(personaConfig());
  const manager = new ConversationManager(persona, new InMemoryConversationStore(), { requestTimeoutMs: 1000, context: { maxHistoryMessages: 20, maxContextCharacters: 10_000, historyTruncation: "recent" } });
  const contextBuilder = new ContextBuilder({ maxHistoryMessages: 20, maxContextCharacters: 10_000, historyTruncation: "recent" });
  const orchestrator = new MockOrchestrator();
  const engine = new ConversationEngine(manager, persona, contextBuilder, orchestrator, { requestTimeoutMs: 1000 });
  return { persona, manager, orchestrator, engine };
}

function personaConfig() {
  return {
    name: "Kara", identity: "A personal assistant.", coreTraits: ["Thoughtful", "Clear"], communicationStyle: "Plain and precise", tone: "Warm and direct",
    behavioralGuidelines: ["Be honest."], responsePreferences: ["Lead with the answer."], boundaries: ["Do not claim unsupported actions."], languagePreferences: ["English"], defaultInteractionStyle: "Conversational",
  };
}

function message(role: ModelMessage["role"], content: string) {
  return { id: `${role}-${content}`, sequence: 1, role, content, timestamp: new Date() } as const;
}

function result(modelId: string, providerId: string, content: string): OrchestrationResult {
  return { requestId: "request", modelId, providerId, response: { modelId, content, toolCalls: [], finishReason: "completed" }, routing: emptyRouting(), attemptCount: 1, completedAt: new Date() };
}

function emptyRouting() {
  return { selectedModelId: "model-a", providerId: "provider-a", selectionReason: "test", matchedCapabilities: [], missingPreferredCapabilities: [], eligibleAlternatives: [], rejections: [] };
}

class MockOrchestrator implements ConversationOrchestrator {
  readonly requests: OrchestrationRequest[] = [];
  readonly responses: OrchestrationResult[] = [];
  streamEvents: OrchestrationStreamEvent[] = [];
  failure: Error | undefined;
  blockStreamAfterChunk = false;
  streamAborted = false;
  streamReturned = false;

  async execute(request: OrchestrationRequest): Promise<OrchestrationResult> {
    this.requests.push(request);
    if (this.failure) throw this.failure;
    return this.responses.shift() ?? result("model-a", "provider-a", "default answer");
  }

  async *stream(request: OrchestrationRequest, options?: { signal?: AbortSignal }): AsyncIterable<OrchestrationStreamEvent> {
    try {
      this.requests.push(request);
      if (this.failure) { yield { type: "error", requestId: request.requestId ?? "", error: this.failure as never }; return; }
      const events = this.streamEvents.length ? this.streamEvents : [
        { type: "chunk" as const, requestId: request.requestId ?? "", modelId: "model-a", chunk: { modelId: "model-a", content: "chunk", done: true } },
        { type: "complete" as const, result: result("model-a", "provider-a", "chunk"), finishReason: "completed" as const },
      ];
      for (const event of events) {
        yield event;
        if (this.blockStreamAfterChunk && event.type === "chunk") {
          await new Promise<void>((_resolve, reject) => options?.signal?.addEventListener("abort", () => { this.streamAborted = true; reject(options.signal?.reason); }, { once: true }));
        }
      }
    } finally { this.streamReturned = true; }
  }
}

class KaraErrorForTest extends Error {
  constructor(readonly code: string) { super(code); }
}
