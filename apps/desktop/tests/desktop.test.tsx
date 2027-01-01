import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { ApiError, KaraApi, type Memory } from "../src/api/client";
import { App, confirmMemoryDeletion, MemoryEditor, MemoryView } from "../src/App";
import { ConversationStreamClient, parseEvent } from "../src/websocket/stream-client";
import type { StreamSocket } from "../src/websocket/stream-client";
import { DesktopVoiceSessionManager } from "../src/voice/voice-session-manager";
import { BackendInitializationCoordinator, composerReady } from "../src/services/backend-initialization";

test("application renders the Kara conversation shell and accessible primary controls", () => {
  const markup = renderToStaticMarkup(createElement(App));
  assert.match(markup, /Kara/);
  assert.match(markup, /New conversation/);
  assert.match(markup, /aria-label="Workspace"/);
  assert.match(markup, /aria-label="Message Kara"/);
  assert.match(markup, /A little more room/);
});

test("App completes REST initialization and enables the composer under React StrictMode", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", { url: "http://127.0.0.1:5173/" });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const installGlobal = (key: string, value: unknown) => {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  const requests: string[] = [];
  let fetchReceiverIsGlobal = true;
  const conversation = {
    id: "conversation-1",
    createdAt: "2027-01-01T00:00:00.000Z",
    lastActivityAt: "2027-01-01T00:00:00.000Z",
    status: "active" as const,
    personaRevision: 1,
    settings: {},
  };
  const mockFetch: typeof fetch = function (this: unknown, input, init) {
    fetchReceiverIsGlobal &&= this === globalThis;
    const url = new URL(String(input));
    requests.push(url.pathname);
    let data: unknown;
    if (url.pathname.endsWith("/health")) data = { status: "healthy", dependencies: { database: "ready", providersConfigured: 1 } };
    else if (url.pathname.endsWith("/tools") || url.pathname.endsWith("/approvals")) data = [];
    else if (url.pathname.endsWith("/conversations")) data = { items: [conversation], total: 1, limit: 100, offset: 0 };
    else if (url.pathname.endsWith("/messages")) data = { items: [], total: 0, limit: 200, offset: 0 };
    else throw new Error(`Unexpected REST request: ${init?.method ?? "GET"} ${url.pathname}`);
    return Promise.resolve(new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { "Content-Type": "application/json" } }));
  };
  class TestWebSocket implements StreamSocket {
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.onopen?.();
      });
    }
    send(): void {}
    close(): void { this.readyState = 3; this.onclose?.(); }
  }
  installGlobal("window", dom.window);
  installGlobal("document", dom.window.document);
  installGlobal("navigator", dom.window.navigator);
  installGlobal("HTMLElement", dom.window.HTMLElement);
  installGlobal("Node", dom.window.Node);
  installGlobal("fetch", mockFetch);
  installGlobal("WebSocket", TestWebSocket);
  installGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await act(async () => {
      root.render(createElement(StrictMode, null, createElement(App)));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    assert.ok(requests.some((path) => path.endsWith("/health")));
    assert.ok(requests.some((path) => path.endsWith("/tools")));
    assert.ok(requests.some((path) => path.endsWith("/approvals")));
    assert.ok(requests.some((path) => path.endsWith("/conversations")));
    assert.equal(fetchReceiverIsGlobal, true);
    const composer = dom.window.document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Kara"]');
    assert.ok(composer);
    assert.equal(composer.disabled, false);
    assert.equal(dom.window.document.body.textContent?.includes("Kara could not reach the backend."), false);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});

test("backend initialization deduplicates concurrent and StrictMode attempts", async () => {
  let resolveRun!: (value: string) => void;
  let runs = 0;
  let successes = 0;
  const coordinator = new BackendInitializationCoordinator<string>({
    run: () => { runs += 1; return new Promise((resolve) => { resolveRun = resolve; }); },
    onSuccess: () => { successes += 1; },
    onFailure: () => assert.fail("unexpected initialization failure"),
  });
  const first = coordinator.initialize();
  const duplicate = coordinator.initialize();
  assert.equal(runs, 1);
  resolveRun("ready");
  await Promise.all([first, duplicate]);
  assert.equal(successes, 1);
  assert.equal(coordinator.ready, true);
  await coordinator.initialize();
  assert.equal(runs, 1);

  coordinator.dispose();
  coordinator.activate();
  await coordinator.initialize();
  assert.equal(runs, 1);
});

test("backend initialization ignores stale results and recovers after failed attempts", async () => {
  let attempt = 0;
  let staleSuccesses = 0;
  let failures = 0;
  const coordinator = new BackendInitializationCoordinator<string>({
    run: async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("backend unavailable");
      return "recovered";
    },
    onSuccess: () => { staleSuccesses += 1; },
    onFailure: () => { failures += 1; },
  });
  await coordinator.initialize();
  assert.equal(coordinator.ready, false);
  assert.equal(failures, 1);
  await coordinator.initialize();
  assert.equal(coordinator.ready, true);
  assert.equal(staleSuccesses, 1);

  let resolveStale!: (value: string) => void;
  const stale = new BackendInitializationCoordinator<string>({
    run: () => new Promise((resolve) => { resolveStale = resolve; }),
    onSuccess: () => { staleSuccesses += 1; },
    onFailure: () => { failures += 1; },
  });
  const pending = stale.initialize();
  stale.dispose();
  resolveStale("too late");
  await pending;
  assert.equal(stale.ready, false);
});

test("composer availability requires REST readiness, WebSocket connection, and a conversation", () => {
  assert.equal(composerReady(false, "connected", "conversation-1"), false);
  assert.equal(composerReady(true, "disconnected", "conversation-1"), false);
  assert.equal(composerReady(true, "connected", undefined), false);
  assert.equal(composerReady(true, "connected", "conversation-1"), true);
});

test("REST client uses versioned routes, typed envelopes, and centralized API errors", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const client = new KaraApi("http://127.0.0.1:4318", async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ ok: true, data: { items: [{ id: "c-1" }], total: 1, limit: 20, offset: 0 } }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  const page = await client.conversations(20, 0);
  assert.equal(page.items[0]?.id, "c-1");
  assert.equal(calls[0]?.url, "http://127.0.0.1:4318/api/v1/conversations?limit=20&offset=0");

  const failing = new KaraApi("http://127.0.0.1:4318", async () => new Response(JSON.stringify({ ok: false, error: { code: "APPROVAL_NOT_PENDING", message: "Already decided." } }), { status: 409 }));
  await assert.rejects(failing.decideApproval("call-1", "approve"), (error: unknown) => error instanceof ApiError && error.code === "APPROVAL_NOT_PENDING" && error.status === 409);
});

test("model REST client exposes active selection and rejects unavailable selection", async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const client = new KaraApi("http://127.0.0.1:4318", async (input, init) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", ...(typeof init?.body === "string" ? { body: init.body } : {}) });
    if (String(input).endsWith("/models/active") && init?.method === "PUT") return new Response(JSON.stringify({ ok: true, data: { modelId: "model-1", model: { id: "model-1", displayName: "Model One", providerId: "provider", providerModelId: "remote", modelType: "language", capabilities: ["conversation"], verifiedCapabilities: ["conversation"], availability: "available" } } }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, data: { modelId: null, model: null } }), { status: 200 });
  });
  assert.equal((await client.activeModel()).modelId, null);
  assert.equal((await client.selectActiveModel("model-1")).modelId, "model-1");
  assert.equal(JSON.parse(calls[1]?.body ?? "{}").modelId, "model-1");
});

test("screen capture REST client exposes status, display refresh, capture, and cancellation", async () => {
  const calls: Array<{ url: string; method: string; body?: string; signal?: AbortSignal }> = [];
  const controller = new AbortController();
  const client = new KaraApi("http://127.0.0.1:4318", async (input, init) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", ...(typeof init?.body === "string" ? { body: init.body } : {}), signal: init?.signal ?? undefined });
    const path = String(input);
    if (path.endsWith("/status")) return new Response(JSON.stringify({ ok: true, data: { enabled: true, provider: "windows", nativeWindowsSupported: true } }), { status: 200 });
    if (path.endsWith("/displays")) return new Response(JSON.stringify({ ok: true, data: { displays: [{ id: "0", name: "\\\\.\\DISPLAY1", primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 }] } }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, data: { display: { id: "0", name: "\\\\.\\DISPLAY1", primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 }, scaleFactor: 1 }, image: { mediaType: "image/jpeg", data: "/9j/2Q==", width: 2, height: 2 } } }), { status: 200 });
  });
  assert.equal((await client.screenCaptureStatus()).enabled, true);
  assert.equal((await client.screenDisplays()).displays[0]?.primary, true);
  await client.captureScreen({ displayId: "0", format: "image/jpeg" }, controller.signal);
  assert.equal(calls[2]?.signal, controller.signal);
  assert.deepEqual(JSON.parse(calls[2]?.body ?? "{}"), { displayId: "0", format: "image/jpeg" });
});

test("voice REST client exposes status and bounded STT/TTS operations", async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const controller = new AbortController();
  const client = new KaraApi("http://127.0.0.1:4318", async (input, init) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", ...(typeof init?.body === "string" ? { body: init.body } : {}) });
    const path = String(input);
    if (path.endsWith("/voice/status")) return new Response(JSON.stringify({ ok: true, data: { enabled: true, maxRecordingMs: 60000, maxAudioBytes: 10000000, speechSpeed: 1, sttProviders: [], ttsProviders: [] } }), { status: 200 });
    if (path.endsWith("/voice/transcribe")) return new Response(JSON.stringify({ ok: true, data: { text: "Hello Kara", language: "en-US", confidence: 0.9 } }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, data: { data: "AQID", mediaType: "audio/wav", durationMs: 500 } }), { status: 200 });
  });
  assert.equal((await client.requestVoiceStatus()).enabled, true);
  assert.equal((await client.voiceTranscribe({ data: "AQID", mediaType: "audio/wav", durationMs: 500 }, controller.signal)).text, "Hello Kara");
  assert.equal((await client.voiceSynthesize({ text: "Hello", speed: 1 })).mediaType, "audio/wav");
  assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), { data: "AQID", mediaType: "audio/wav", durationMs: 500 });
});

test("desktop voice session starts recording, transcribes once, speaks, and stops", async () => {
  let stopCalled = 0;
  let cancelled = 0;
  const capture = {
    name: "browser" as const,
    enumerateDevices: async () => [{ deviceId: "mic-1", label: "Test Mic", kind: "audioinput" as const, groupId: "group" }],
    start: async () => async () => ({ blob: new Blob(["audio"], { type: "audio/webm" }), mediaType: "audio/webm", durationMs: 1000 }),
    stop: async () => undefined,
  };
  const stt = {
    name: "browser-speech" as const,
    local: false,
    start: async () => ({ finish: async () => "Hello Kara", cancel: () => { cancelled += 1; } }),
    dispose: () => {},
  };
  const tts = {
    name: "browser-synthesis" as const,
    voices: [],
    synthesize: async () => { let resolve!: () => void; const completed = new Promise<void>((done) => { resolve = done; }); queueMicrotask(resolve); return { stop: () => { stopCalled += 1; }, completed }; },
    stop: () => { stopCalled += 1; },
  };
  const session = new DesktopVoiceSessionManager(capture, stt, tts);
  assert.equal((await session.devices())[0]?.deviceId, "mic-1");
  await session.start("mic-1", "en-US", 60000);
  const result = await session.finish();
  assert.equal(result.transcript, "Hello Kara");
  await session.speak("Welcome");
  session.stopSpeaking();
  assert.ok(stopCalled >= 1);
  session.cancel();
  assert.ok(cancelled === 0 || cancelled === 1);
});

test("workflow and reminder REST client covers listing, creation, execution, cancellation, and notifications", async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const client = new KaraApi("http://127.0.0.1:4318", async (input, init) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", ...(typeof init?.body === "string" ? { body: init.body } : {}) });
    const path = String(input);
    if (path.endsWith("/reminders")) return new Response(JSON.stringify({ ok: true, data: { items: [] } }), { status: 200 });
    if (path.endsWith("/workflows")) return new Response(JSON.stringify({ ok: true, data: { items: [] } }), { status: 200 });
    if (path.endsWith("/notifications")) return new Response(JSON.stringify({ ok: true, data: { items: [] } }), { status: 200 });
    return new Response(JSON.stringify({ ok: true, data: { id: "result" } }), { status: 200 });
  });
  await client.reminders();
  await client.createReminder({ title: "Study", dueAt: "2027-01-02T19:00:00+05:30", timezone: "Asia/Kolkata" });
  await client.workflows();
  await client.createWorkflow({ name: "Weekly summary", timezone: "Asia/Kolkata", steps: [{ id: "step-1", toolName: "current_datetime", input: {} }] });
  await client.runWorkflow("workflow-1");
  await client.cancelWorkflow("workflow-1");
  await client.notifications();
  await client.interpretWorkflowRequest("Remind me tomorrow at 7 PM to study.", "Asia/Kolkata");
  assert.ok(calls.some((call) => call.url.endsWith("/reminders") && call.method === "POST"));
  assert.ok(calls.some((call) => call.url.endsWith("/workflows") && call.method === "POST"));
  assert.ok(calls.some((call) => call.url.endsWith("/workflow-1/cancel")));
});

test("memory REST client covers paged listing, keyword search, explicit create, update, and delete", async () => {
  const calls: { url: string; method: string; body?: string }[] = [];
  const memory: Memory = { id: "mem-1", category: "preference", content: "Prefer concise answers", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z", importance: .7, confidence: .9, tags: ["style"], state: "active" };
  const client = new KaraApi("http://127.0.0.1:4318", async (input, init) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", ...(typeof init?.body === "string" ? { body: init.body } : {}) });
    return init?.method === "DELETE" ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ ok: true, data: init?.method === "POST" ? { memory, duplicate: false } : memory }), { status: init?.method === "POST" ? 201 : 200 });
  });
  await client.memories({ limit: 20, offset: 40, state: "active" });
  await client.searchMemories("concise answers", { limit: 10, offset: 10 });
  await client.createMemory({ category: "preference", content: memory.content, importance: .7, confidence: .9, tags: ["style"] });
  await client.updateMemory(memory.id, { content: "Prefer direct answers" });
  await client.deleteMemory(memory.id);
  assert.match(calls[0]?.url ?? "", /limit=20&offset=40&state=active/);
  assert.deepEqual(calls.map((call) => call.method), ["GET", "POST", "POST", "PUT", "DELETE"]);
  assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), { query: "concise answers", limit: 10, offset: 10 });
  assert.equal(JSON.parse(calls[2]?.body ?? "{}").content, memory.content);
  const failed = new KaraApi("http://127.0.0.1:4318", async () => new Response(JSON.stringify({ ok: false, error: { code: "INVALID_REQUEST", message: "Memory data is invalid." } }), { status: 400 }));
  await assert.rejects(failed.createMemory({ category: "semantic", content: "x", importance: .5, confidence: .5, tags: [] }), (error: unknown) => error instanceof ApiError && error.code === "INVALID_REQUEST");
});

test("memory page and form render explicit empty, detail, and save states", () => {
  const handlers = { onQueryChange() {}, onSearch() {}, onStateChange() {}, onCreate() {}, onEdit() {}, onDelete() {}, onToggleDetail() {}, onLoadMore() {}, onRetry() {} };
  const empty = renderToStaticMarkup(createElement(MemoryView, { memories: [], query: "", state: "active", loading: false, error: undefined, hasMore: false, detailId: undefined, deletingId: undefined, ...handlers }));
  assert.match(empty, /A fresh start/);
  assert.match(empty, /Nothing is added automatically/);
  assert.match(empty, /Search memories/);
  const failedMarkup = renderToStaticMarkup(createElement(MemoryView, { memories: [], query: "", state: "active", loading: false, error: "Backend unreachable", hasMore: false, detailId: undefined, deletingId: undefined, ...handlers }));
  assert.match(failedMarkup, /Backend unreachable/);
  assert.match(failedMarkup, /Try again/);
  const memory: Memory = { id: "mem-1", category: "preference", content: "Prefer concise answers", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z", sourceConversationId: "conversation-1", importance: .7, confidence: .9, tags: ["style"], state: "active" };
  const populated = renderToStaticMarkup(createElement(MemoryView, { memories: [memory], query: "concise", state: "active", loading: false, error: undefined, hasMore: false, detailId: memory.id, deletingId: undefined, ...handlers }));
  assert.match(populated, /Prefer concise answers/);
  assert.match(populated, /SOURCE CONVERSATION/);
  const editor = renderToStaticMarkup(createElement(MemoryEditor, { memory: undefined, saving: false, error: undefined, onClose() {}, onSubmit() {} }));
  assert.match(editor, /role="dialog"/);
  assert.match(editor, /Save memory/);
  assert.match(editor, /What would you like Kara to remember/);
});

test("memory deletion requires an explicit affirmative confirmation", () => {
  let prompted = "";
  assert.equal(confirmMemoryDeletion({ content: "A saved preference" }, (message) => { prompted = message; return false; }), false);
  assert.match(prompted, /A saved preference/);
  assert.equal(confirmMemoryDeletion({ content: "A saved preference" }, () => true), true);
});

class FakeSocket implements StreamSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  send(data: string): void { this.sent.push(data); }
  close(): void { this.readyState = 3; this.onclose?.(); }
}

test("stream client sends v1 requests and cancellation and delivers only valid structured events", () => {
  const socket = new FakeSocket();
  const client = new ConversationStreamClient("ws://127.0.0.1:4318/api/v1/stream", () => socket);
  const states: string[] = [];
  const received: unknown[] = [];
  client.subscribeState((state) => states.push(state));
  client.subscribe((event) => received.push(event));
  client.connect();
  socket.readyState = 1; socket.onopen?.();
  client.send("conversation-1", "Hello", "request_12345678");
  client.send("conversation-1", "Inspect this", "request_12345679", [{ mediaType: "image/jpeg", data: "/9j/2Q==", width: 20, height: 10 }]);
  client.cancel("request_12345678");
  assert.deepEqual(socket.sent.map((item) => JSON.parse(item).type), ["conversation.send", "conversation.send", "conversation.cancel"]);
  assert.deepEqual(JSON.parse(socket.sent[1] ?? "{}").images, [{ mediaType: "image/jpeg", data: "/9j/2Q==", width: 20, height: 10 }]);
  socket.onmessage?.({ data: JSON.stringify({ version: 1, type: "assistant.delta", requestId: "request_12345678", conversationId: "conversation-1", text: "Hi" }) });
  socket.onmessage?.({ data: "{bad json" });
  socket.onmessage?.({ data: JSON.stringify({ version: 2, type: "assistant.delta", requestId: "x", conversationId: "conversation-1", text: "bad" }) });
  assert.equal(received.length, 1);
  assert.deepEqual(states, ["disconnected", "connecting", "connected"]);
  client.close();
  assert.equal(client.state, "disconnected");
});

test("stream event parsing rejects malformed events and completion is protocol agnostic", () => {
  assert.equal(parseEvent("not-json"), undefined);
  assert.equal(parseEvent(JSON.stringify({ version: 1, type: "assistant.delta", requestId: "r", conversationId: "c" })), undefined);
  const completion = parseEvent(JSON.stringify({ version: 1, type: "assistant.completed", requestId: "r", conversationId: "c", message: { role: "assistant", content: "Done" } }));
  assert.equal(completion?.type, "assistant.completed");
});
