import assert from "node:assert/strict";
import test from "node:test";
import type { InferenceProvider } from "../src/providers/interfaces/inference-provider.js";
import { OllamaProvider } from "../src/providers/ollama/ollama-provider.js";
import { OpenAICompatibleProvider } from "../src/providers/openai-compatible/openai-compatible-provider.js";
import { ProviderRegistry } from "../src/providers/provider-registry.js";
import { InferenceProviderConfigurationSchema } from "../src/config/schemas/provider.schema.js";

const ollamaConfig = {
  id: "local-inference",
  name: "Local inference",
  type: "ollama",
  baseUrl: "http://127.0.0.1:11434",
  timeoutMs: 100,
};

const compatibleConfig = {
  id: "compatible-inference",
  name: "Compatible endpoint",
  type: "openai-compatible",
  baseUrl: "https://inference.example/v1",
  apiKey: "secret-test-key",
  timeoutMs: 100,
};

test("provider registry prevents duplicates and disposes before unregistering", async () => {
  let disposed = 0;
  const provider = fakeProvider("registered", async () => { disposed += 1; });
  const registry = new ProviderRegistry();
  registry.register(provider);
  assert.equal(registry.get("registered"), provider);
  assert.equal(registry.list().length, 1);
  assert.throws(() => registry.register(provider), /already registered/);
  assert.equal(await registry.unregister("registered"), true);
  assert.equal(disposed, 1);
  assert.equal(registry.has("registered"), false);
  assert.equal(await registry.unregister("registered"), false);
});

test("provider configuration validates type, HTTP base URL, timeout and secret sources", () => {
  assert.equal(InferenceProviderConfigurationSchema.safeParse(ollamaConfig).success, true);
  assert.equal(InferenceProviderConfigurationSchema.safeParse(compatibleConfig).success, true);
  assert.equal(InferenceProviderConfigurationSchema.safeParse({ ...ollamaConfig, type: "other" }).success, false);
  assert.equal(InferenceProviderConfigurationSchema.safeParse({ ...ollamaConfig, baseUrl: "file:///tmp/provider" }).success, false);
  assert.equal(InferenceProviderConfigurationSchema.safeParse({ ...ollamaConfig, baseUrl: "https://user:pass@example.com" }).success, false);
  assert.equal(InferenceProviderConfigurationSchema.safeParse({ ...ollamaConfig, timeoutMs: 0 }).success, false);
  assert.equal(InferenceProviderConfigurationSchema.safeParse({ ...compatibleConfig, apiKey: "" }).success, false);
});

test("Ollama health check and model listing use its HTTP API", async () => {
  const calls: string[] = [];
  const provider = new OllamaProvider(ollamaConfig, fetchStub((url) => {
    calls.push(url.pathname);
    return jsonResponse({ models: [{ name: "model-from-server:latest" }] });
  }));
  assert.equal((await provider.healthCheck()).status, "healthy");
  const models = await provider.discoverModels();
  assert.equal(models[0]?.providerModelId, "model-from-server:latest");
  assert.deepEqual(calls, ["/api/tags", "/api/tags"]);
});

test("Ollama non-streaming generation forwards messages and options", async () => {
  let sentBody: Record<string, unknown> | undefined;
  const provider = new OllamaProvider(ollamaConfig, fetchStub((_url, init) => {
    sentBody = JSON.parse(String(init.body)) as Record<string, unknown>;
    return jsonResponse({
      model: "model-from-request",
      message: { role: "assistant", content: "Hello" },
      done: true,
      prompt_eval_count: 3,
      eval_count: 2,
    });
  }));
  const response = await provider.generate({
    modelId: "model-from-request",
    messages: [{ role: "system", content: "Be concise." }, { role: "user", content: "Hi", images: [{ mediaType: "image/jpeg", data: "/9j/2Q==", width: 2, height: 2 }] }],
    temperature: 0.25,
    maxOutputTokens: 64,
  });
  assert.equal(response.content, "Hello");
  assert.deepEqual(response.usage, { inputTokens: 3, outputTokens: 2 });
  assert.equal(sentBody?.stream, false);
  assert.deepEqual(sentBody?.options, { temperature: 0.25, num_predict: 64 });
  assert.deepEqual((sentBody?.messages as Array<{ images?: string[] }>)[1]?.images, ["/9j/2Q=="]);
});

test("Ollama streaming yields chunks incrementally and completes on the terminal line", async () => {
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
      streamController.enqueue(bytes('{"model":"chosen-at-runtime","message":{"content":"A"},"done":false}\n'));
    },
  });
  const provider = new OllamaProvider(ollamaConfig, fetchStub(() => new Response(body)));
  const iterator = provider.generateStream({ modelId: "chosen-at-runtime", messages: [{ role: "user", content: "Hi" }] })[Symbol.asyncIterator]();
  assert.deepEqual(await iterator.next(), { value: { modelId: "chosen-at-runtime", content: "A", done: false }, done: false });
  controller?.enqueue(bytes('{"model":"chosen-at-runtime","message":{"content":"B"},"done":true}\n'));
  assert.deepEqual(await iterator.next(), { value: { modelId: "chosen-at-runtime", content: "B", done: true }, done: false });
  await iterator.return?.();
});

test("Ollama request cancellation is classified without leaking transport details", async () => {
  const provider = new OllamaProvider(ollamaConfig, fetchStub((_url, init) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  })));
  const controller = new AbortController();
  const pending = provider.generate({ modelId: "no-fixed-model", messages: [{ role: "user", content: "Hi" }] }, controller.signal);
  controller.abort();
  await assert.rejects(pending, (error: unknown) => hasCode(error, "CANCELLED"));
});

test("Ollama stream cancellation and early return release the response reader", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes('{"model":"runtime-model","message":{"content":"first"},"done":false}\n'));
    },
    cancel() { cancelled = true; },
  });
  const provider = new OllamaProvider(ollamaConfig, fetchStub(() => new Response(body)));
  const iterator = provider.generateStream({ modelId: "runtime-model", messages: [{ role: "user", content: "Hi" }] })[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value?.content, "first");
  await iterator.return?.();
  assert.equal(cancelled, true);
});

test("Ollama malformed and incomplete responses produce structured errors", async () => {
  const malformed = new OllamaProvider(ollamaConfig, fetchStub(() => jsonResponse({ models: "invalid" })));
  await assert.rejects(malformed.discoverModels(), (error: unknown) => hasCode(error, "MALFORMED_RESPONSE"));
  const incomplete = new OllamaProvider(ollamaConfig, fetchStub(() => jsonResponse({ model: "runtime-model", message: { content: "partial" }, done: false })));
  await assert.rejects(incomplete.generate({ modelId: "runtime-model", messages: [{ role: "user", content: "Hi" }] }), (error: unknown) => hasCode(error, "MALFORMED_RESPONSE"));
});

test("Ollama connection failures are structured", async () => {
  const provider = new OllamaProvider(ollamaConfig, fetchStub(() => { throw new TypeError("secret should not appear"); }));
  await assert.rejects(provider.discoverModels(), (error: unknown) => hasCode(error, "PROVIDER_CONNECTION_FAILED")
    && !String(error).includes("secret should not appear"));
});

test("OpenAI-compatible provider lists models and creates chat completions", async () => {
  const urls: string[] = [];
  let sentBody: Record<string, unknown> | undefined;
  const provider = new OpenAICompatibleProvider(compatibleConfig, fetchStub((url, init) => {
    urls.push(url.toString());
    if (url.pathname.endsWith("/models")) return jsonResponse({ data: [{ id: "available-at-runtime" }] });
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>; sentBody = sent;
    assert.equal(sent.stream, false);
    return jsonResponse({
      model: "available-at-runtime",
      choices: [{ message: { role: "assistant", content: "Hello" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 5, completion_tokens: 2 },
    });
  }));
  const models = await provider.discoverModels();
  assert.equal(models[0]?.providerModelId, "available-at-runtime");
  const response = await provider.generate({
    modelId: "available-at-runtime",
    messages: [{ role: "user", content: "Describe", images: [{ mediaType: "image/jpeg", data: "/9j/2Q==", width: 2, height: 2 }] }],
  });
  assert.equal(response.content, "Hello");
  assert.deepEqual(response.usage, { inputTokens: 5, outputTokens: 2 });
  assert.equal(urls[0], "https://inference.example/v1/models");
  assert.equal(urls[1], "https://inference.example/v1/chat/completions");
  const serializedMessages = sentBody?.messages as Array<{ content: unknown }>;
  assert.deepEqual(serializedMessages[0]?.content, [{ type: "text", text: "Describe" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/2Q==" } }]);
});

test("OpenAI-compatible SSE streaming yields incremental content and tool-call deltas", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
      controller.enqueue(bytes('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","function":{"name":"echo","arguments":"{\\"text\\":"}}]}}]}\n\n'));
      controller.enqueue(bytes('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"ok\\"}"}}]}}]}\n\n'));
      controller.enqueue(bytes("data: [DONE]\n\n"));
      controller.close();
    },
  });
  const provider = new OpenAICompatibleProvider(compatibleConfig, fetchStub(() => new Response(body)));
  const chunks: ModelResponseChunkShape[] = [];
  for await (const chunk of provider.generateStream({ modelId: "runtime-model", messages: [{ role: "user", content: "Hi" }] })) chunks.push(chunk);
  assert.equal(chunks[0]?.content, "hi");
  assert.deepEqual(chunks[1]?.toolCallDeltas, [{ index: 0, id: "call-1", name: "echo", argumentsFragment: "{\"text\":" }]);
  assert.equal(chunks.at(-1)?.done, true);
});

test("OpenAI-compatible authentication errors and API keys remain redacted", async () => {
  let authorization = "";
  const provider = new OpenAICompatibleProvider(compatibleConfig, fetchStub((_url, init) => {
    const headers = new Headers(init.headers);
    authorization = headers.get("authorization") ?? "";
    return jsonResponse({ error: { message: "do not echo this" } }, 401);
  }));
  await assert.rejects(provider.discoverModels(), (error: unknown) => hasCode(error, "AUTHENTICATION_FAILED")
    && !String(error).includes("secret-test-key") && !String(error).includes("do not echo this"));
  assert.equal(authorization, "Bearer secret-test-key");
  assert.equal(JSON.stringify(provider).includes("secret-test-key"), false);
});

test("OpenAI-compatible provider can resolve its API key from an environment variable", async () => {
  let authorization = "";
  const config = { ...compatibleConfig, apiKey: undefined, apiKeyEnv: "KARA_TEST_PROVIDER_KEY" };
  const provider = new OpenAICompatibleProvider(config, fetchStub((_url, init) => {
    authorization = new Headers(init.headers).get("authorization") ?? "";
    return jsonResponse({ data: [] });
  }), { environment: { KARA_TEST_PROVIDER_KEY: "environment-secret" } });
  await provider.discoverModels();
  assert.equal(authorization, "Bearer environment-secret");
  assert.equal(JSON.stringify(provider).includes("environment-secret"), false);
});

test("OpenAI-compatible listing can be unsupported without blocking connection", async () => {
  const provider = new OpenAICompatibleProvider(compatibleConfig, fetchStub(() => jsonResponse({ error: "unsupported" }, 404)));
  assert.equal((await provider.healthCheck()).status, "degraded");
  await provider.connect();
  await assert.rejects(provider.discoverModels(), (error: unknown) => hasCode(error, "UNSUPPORTED_OPERATION"));
});

test("OpenAI-compatible timeout is reported distinctly", async () => {
  const config = { ...compatibleConfig, timeoutMs: 5 };
  const provider = new OpenAICompatibleProvider(config, fetchStub((_url, init) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  })));
  await assert.rejects(provider.discoverModels(), (error: unknown) => hasCode(error, "TIMEOUT"));
});

test("early OpenAI-compatible stream termination cancels the response body", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes('data: {"choices":[{"delta":{"content":"first"}}]}\n\n'));
    },
    cancel() { cancelled = true; },
  });
  const provider = new OpenAICompatibleProvider(compatibleConfig, fetchStub(() => new Response(body)));
  const iterator = provider.generateStream({ modelId: "runtime-model", messages: [{ role: "user", content: "Hi" }] })[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value?.content, "first");
  await iterator.return?.();
  assert.equal(cancelled, true);
});

test("OpenAI-compatible incomplete SSE streams fail instead of returning partial success", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'));
      controller.close();
    },
  });
  const provider = new OpenAICompatibleProvider(compatibleConfig, fetchStub(() => new Response(body)));
  await assert.rejects(async () => {
    for await (const _chunk of provider.generateStream({ modelId: "runtime-model", messages: [{ role: "user", content: "Hi" }] })) {
      // Drain the stream to verify EOF validation.
    }
  }, (error: unknown) => hasCode(error, "MALFORMED_RESPONSE"));
});

type ModelResponseChunkShape = {
  readonly content: string;
  readonly done: boolean;
  readonly toolCallDeltas?: readonly { readonly index: number; readonly id?: string; readonly name?: string; readonly argumentsFragment?: string }[];
};

function fetchStub(handler: (url: URL, init: RequestInit) => Response | Promise<Response>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => handler(new URL(input.toString()), init ?? {})) as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function hasCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function fakeProvider(id: string, dispose: () => Promise<void>): InferenceProvider {
  return {
    id,
    name: id,
    type: "ollama",
    capabilities: ["health_check"],
    metadata: { id, name: id, type: "ollama", capabilities: ["health_check"] },
    connect: async () => undefined,
    healthCheck: async () => ({ status: "healthy", checkedAt: new Date() }),
    discoverModels: async () => [],
    generate: async () => ({ modelId: "dynamic", content: "", toolCalls: [], finishReason: "completed" }),
    generateStream: async function* () {},
    dispose,
  };
}
