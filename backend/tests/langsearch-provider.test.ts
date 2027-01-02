import assert from "node:assert/strict";
import test from "node:test";
import { LangSearchProvider } from "../src/tools/implementations/langsearch-provider.js";
import { createWebTools } from "../src/tools/implementations/milestone19-tools.js";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { ToolExecutionRuntime } from "../src/tools/tool-execution-runtime.js";

const endpoint = "https://api.langsearch.com/v1/web-search";

function codeOf(error: unknown): string | undefined {
  const candidate = error as { toolCode?: string; code?: string };
  return candidate.toolCode ?? candidate.code;
}

function mockResponse(init: {
  readonly status?: number;
  readonly body?: unknown;
  readonly raw?: string;
  readonly headers?: Record<string, string>;
}): Response {
  return new Response(init.raw ?? JSON.stringify(init.body ?? {}), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

function captureFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
) {
  const calls: Array<{ readonly url: string; readonly init: RequestInit }> = [];
  const fetch: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return handler(String(url), init ?? {});
  };
  return { calls, fetch };
}

test("LangSearch sends the documented request and normalizes results with usage", async () => {
  const { calls, fetch } = captureFetch(() =>
    mockResponse({
      body: {
        data: {
          webPages: {
            value: [
              {
                name: "Node.js",
                url: "https://nodejs.org/en",
                text: "Full node text",
                snippet: "Snippet one",
                datePublished: "2026-01-01T00:00:00Z",
              },
              {
                url: "https://example.org/missing",
                name: "Missing optional fields",
              },
              {
                name: "Text only",
                url: "https://example.org/text",
                text: "Body text",
              },
            ],
          },
        },
        usage: { input_tokens: 12, output_tokens: 7, total_tokens: 19 },
      },
    }),
  );
  const provider = new LangSearchProvider({
    apiKey: "test-key",
    fetch,
    endpoint,
  });
  const response = await provider.searchWithUsage("Node release", 3, {
    count: 3,
    fullText: true,
    maxTextLength: 120,
    freshness: "oneWeek",
    includeDomains: ["nodejs.org"],
    excludeDomains: ["spam.example"],
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, endpoint);
  assert.equal(calls[0]?.init.method, "POST");
  assert.equal(
    (calls[0]?.init.headers as Record<string, string>).authorization,
    "Bearer test-key",
  );
  const body = JSON.parse(String(calls[0]?.init.body)) as Record<
    string,
    unknown
  >;
  assert.equal(body.query, "Node release");
  assert.equal(body.count, 3);
  assert.deepEqual(body.contents, { text: { maxCharacters: 120 } });
  assert.equal(body.freshness, "oneWeek");
  assert.deepEqual(body.includeDomains, ["nodejs.org"]);
  assert.deepEqual(body.excludeDomains, ["spam.example"]);

  assert.deepEqual(response.results, [
    {
      title: "Node.js",
      url: "https://nodejs.org/en",
      snippet: "Snippet one",
      fullText: "Full node text",
      publishedAt: "2026-01-01T00:00:00Z",
    },
    {
      title: "Missing optional fields",
      url: "https://example.org/missing",
      snippet: "",
    },
    {
      title: "Text only",
      url: "https://example.org/text",
      snippet: "Body text",
      fullText: "Body text",
    },
  ]);
  assert.deepEqual(response.usage, {
    inputTokens: 12,
    outputTokens: 7,
    totalTokens: 19,
    raw: { input_tokens: 12, output_tokens: 7, total_tokens: 19 },
  });
});

test("LangSearch handles empty results and missing usage", async () => {
  const { fetch } = captureFetch(() =>
    mockResponse({ body: { data: { webPages: { value: [] } } } }),
  );
  const provider = new LangSearchProvider({ apiKey: "key", fetch });
  const response = await provider.searchWithUsage("nothing", 5);
  assert.deepEqual(response.results, []);
  assert.equal(response.usage, undefined);
});

test("LangSearch rejects missing key, invalid freshness, counts, and domains", async () => {
  assert.throws(
    () => new LangSearchProvider({ apiKey: " " }),
    (error) => codeOf(error) === "MISSING_API_KEY",
  );
  const { fetch } = captureFetch(() =>
    mockResponse({ body: { data: { webPages: { value: [] } } } }),
  );
  const provider = new LangSearchProvider({ apiKey: "key", fetch });
  await assert.rejects(
    () =>
      provider.searchWithUsage("q", 1, {
        count: 1,
        fullText: false,
        freshness: "yesterday",
      }),
    (error) => codeOf(error) === "INVALID_FRESHNESS",
  );
  await assert.rejects(
    () => provider.searchWithUsage("q", 0),
    (error) => codeOf(error) === "INVALID_COUNT",
  );
  await assert.rejects(
    () => provider.searchWithUsage("q", 51),
    (error) => codeOf(error) === "INVALID_COUNT",
  );
  await assert.rejects(
    () =>
      provider.searchWithUsage("q", 5, {
        count: 5,
        fullText: false,
        includeDomains: ["*.example"],
      }),
    (error) => codeOf(error) === "INVALID_DOMAINS",
  );
  await assert.rejects(
    () =>
      provider.searchWithUsage("q", 5, {
        count: 5,
        fullText: false,
        maxTextLength: 0,
      }),
    (error) => codeOf(error) === "INVALID_TEXT_LENGTH",
  );
});

test("LangSearch handles HTTP 401, 429, 500, invalid JSON, malformed responses, timeouts, and network failures", async () => {
  const unauthorized = new LangSearchProvider({
    apiKey: "key",
    fetch: async () => mockResponse({ status: 401, body: { error: "bad" } }),
  });
  await assert.rejects(
    () => unauthorized.search("q", 1),
    (error) => codeOf(error) === "SEARCH_AUTH_FAILED",
  );
  assert.ok(
    !String(
      (await unauthorized.search("q", 1).catch((error) => error)).message,
    ).includes("key"),
  );

  const limited = new LangSearchProvider({
    apiKey: "key",
    fetch: async () =>
      mockResponse({ status: 429, body: {}, headers: { "retry-after": "30" } }),
  });
  const rateError = await limited
    .search("q", 1)
    .catch((error) => error as Error & { code?: string });
  assert.equal(codeOf(rateError), "SEARCH_RATE_LIMITED");
  assert.match(rateError.message, /Retry-After: 30/);

  const server = new LangSearchProvider({
    apiKey: "key",
    fetch: async () => mockResponse({ status: 500, body: {} }),
  });
  await assert.rejects(
    () => server.search("q", 1),
    (error) => codeOf(error) === "SEARCH_SERVER_ERROR",
  );

  const invalidJson = new LangSearchProvider({
    apiKey: "key",
    fetch: async () => mockResponse({ raw: "not json" }),
  });
  await assert.rejects(
    () => invalidJson.search("q", 1),
    (error) => codeOf(error) === "SEARCH_INVALID_RESPONSE",
  );

  const wrongShape = new LangSearchProvider({
    apiKey: "key",
    fetch: async () => mockResponse({ body: { data: {} } }),
  });
  await assert.rejects(
    () => wrongShape.search("q", 1),
    (error) => codeOf(error) === "SEARCH_INVALID_RESPONSE",
  );

  const timeout = new LangSearchProvider({
    apiKey: "key",
    timeoutMs: 20,
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener(
          "abort",
          () => reject(new Error("aborted")),
          { once: true },
        );
      }),
  });
  await assert.rejects(
    () => timeout.search("q", 1),
    (error) => codeOf(error) === "SEARCH_TIMEOUT",
  );

  const network = new LangSearchProvider({
    apiKey: "key",
    fetch: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  await assert.rejects(
    () => network.search("q", 1),
    (error) => codeOf(error) === "SEARCH_NETWORK_FAILED",
  );
});

test("web_search uses LangSearch normalization, options, and never returns the API key", async () => {
  const { calls, fetch } = captureFetch(() =>
    mockResponse({
      body: {
        data: {
          webPages: {
            value: [
              {
                name: "Node",
                url: "https://nodejs.org",
                snippet: "snippet",
                text: "full",
                datePublished: "2026-02-01",
              },
            ],
          },
        },
        usage: { input_tokens: 3, output_tokens: 4 },
      },
    }),
  );
  const provider = new LangSearchProvider({
    apiKey: "super-secret-key",
    fetch,
  });
  const registry = new ToolRegistry();
  for (const tool of createWebTools(provider)) registry.register(tool);
  const runtime = new ToolExecutionRuntime(registry, {
    permissionPolicy: { allows: () => true },
  });
  const result = await runtime.execute({
    id: "w1",
    name: "web_search",
    arguments: {
      query: "Node",
      limit: 1,
      fullText: true,
      freshness: "oneMonth",
      excludeDomains: ["spam.example"],
    },
  });
  assert.equal(result.ok, true);
  const data = result.ok ? (result.data as Record<string, any>) : {};
  assert.equal(data.resultCount, 1);
  assert.equal(data.results[0].title, "Node");
  assert.equal(data.results[0].fullText, "full");
  assert.equal(data.usage.inputTokens, 3);
  assert.ok(!JSON.stringify(data).includes("super-secret-key"));
  const body = JSON.parse(String(calls[0]?.init.body)) as Record<
    string,
    unknown
  >;
  assert.equal(body.count, 1);
  assert.equal(body.freshness, "oneMonth");
  assert.deepEqual(body.excludeDomains, ["spam.example"]);
});

test("web_search returns unavailable without a configured provider", async () => {
  const registry = new ToolRegistry();
  for (const tool of createWebTools(undefined)) registry.register(tool);
  const runtime = new ToolExecutionRuntime(registry, {
    permissionPolicy: { allows: () => true },
  });
  const result = await runtime.execute({
    id: "w2",
    name: "web_search",
    arguments: { query: "x" },
  });
  assert.equal(result.ok, false);
  assert.equal((result.error as { code: string }).code, "TOOL_UNAVAILABLE");
});

test("provider-neutral search result type remains compatible with legacy providers", async () => {
  const registry = new ToolRegistry();
  const legacy = {
    search: async (_query: string, limit: number) =>
      [
        {
          title: "Legacy",
          url: "https://legacy.example",
          snippet: "Legacy snippet",
        },
      ].slice(0, limit),
  };
  for (const tool of createWebTools(legacy)) registry.register(tool);
  const runtime = new ToolExecutionRuntime(registry, {
    permissionPolicy: { allows: () => true },
  });
  const result = await runtime.execute({
    id: "w3",
    name: "web_search",
    arguments: { query: "legacy", limit: 1 },
  });
  assert.equal(result.ok, true);
  assert.ok(
    result.ok && (result.data as { results: unknown[] }).results.length === 1,
  );
});
