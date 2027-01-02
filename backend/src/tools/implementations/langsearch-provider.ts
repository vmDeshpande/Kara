import { ToolRegistryError } from "../tool-errors.js";

export interface WebSearchOptions {
  readonly count: number;
  readonly fullText: boolean;
  readonly maxTextLength?: number;
  readonly freshness?: string;
  readonly includeDomains?: readonly string[];
  readonly excludeDomains?: readonly string[];
}

export interface WebSearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  readonly fullText?: string;
  readonly publishedAt?: string;
}

export interface WebSearchUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
  readonly raw?: Readonly<Record<string, unknown>>;
}

export interface WebSearchResponse {
  readonly results: readonly WebSearchResult[];
  readonly usage?: WebSearchUsage;
}

export interface WebProvider {
  search(
    query: string,
    limit: number,
    options?: WebSearchOptions,
  ): Promise<readonly WebSearchResult[]>;
  searchWithUsage?(
    query: string,
    limit: number,
    options?: WebSearchOptions,
  ): Promise<WebSearchResponse>;
}

const DEFAULT_ENDPOINT = "https://api.langsearch.com/v1/web-search";
const MAX_COUNT = 50;
const MAX_TEXT_LENGTH = 20_000;
const MAX_DOMAINS = 100;
const FRESHNESS_VALUES = new Set([
  "noLimit",
  "oneDay",
  "oneWeek",
  "oneMonth",
  "oneYear",
]);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function validateFreshness(value: string): string {
  if (FRESHNESS_VALUES.has(value)) return value;
  const range = value.split("..");
  if (range.length === 2) {
    const [start, end] = range;
    if (
      start !== undefined &&
      end !== undefined &&
      isUtcDate(start) &&
      isUtcDate(end) &&
      start <= end
    )
      return value;
  }
  if (isUtcDate(value)) return value;
  throw new ToolRegistryError(
    "INVALID_FRESHNESS",
    `Invalid freshness value "${value}". Use noLimit, oneDay, oneWeek, oneMonth, oneYear, a UTC date, or an inclusive start..end date range.`,
  );
}

export function normalizeCount(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > MAX_COUNT)
    throw new ToolRegistryError(
      "INVALID_COUNT",
      `Result count must be an integer between 1 and ${MAX_COUNT}.`,
    );
  return value;
}

export function validateDomains(
  values: readonly string[] | undefined,
  label: string,
): readonly string[] | undefined {
  if (values === undefined) return undefined;
  if (values.length > MAX_DOMAINS)
    throw new ToolRegistryError(
      "INVALID_DOMAINS",
      `${label} may contain at most ${MAX_DOMAINS} entries.`,
    );
  const normalized = values.map((value) => value.trim().toLowerCase());
  if (
    normalized.some(
      (value) =>
        value.length === 0 || value.includes("*") || value.includes("?"),
    )
  )
    throw new ToolRegistryError(
      "INVALID_DOMAINS",
      `${label} entries must be plain domain names without wildcards.`,
    );
  return normalized;
}

export class LangSearchProvider implements WebProvider {
  readonly #apiKey: string;
  readonly #endpoint: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: {
    readonly apiKey: string;
    readonly endpoint?: string;
    readonly fetch?: typeof fetch;
    readonly timeoutMs?: number;
  }) {
    if (options.apiKey.trim().length === 0)
      throw new ToolRegistryError(
        "MISSING_API_KEY",
        "LangSearch API key is required.",
      );
    const endpoint = options.endpoint ?? DEFAULT_ENDPOINT;
    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      throw new ToolRegistryError(
        "INVALID_ENDPOINT",
        "LangSearch endpoint is not a valid URL.",
      );
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
      throw new ToolRegistryError(
        "INVALID_ENDPOINT",
        "LangSearch endpoint must use HTTP or HTTPS.",
      );
    this.#apiKey = options.apiKey;
    this.#endpoint = parsed.toString();
    this.#fetch = options.fetch ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
  }

  async search(
    query: string,
    limit: number,
    options?: WebSearchOptions,
  ): Promise<readonly WebSearchResult[]> {
    return (await this.searchWithUsage(query, limit, options)).results;
  }

  async searchWithUsage(
    query: string,
    limit: number,
    options?: WebSearchOptions,
  ): Promise<WebSearchResponse> {
    if (query.trim().length === 0)
      throw new ToolRegistryError(
        "INVALID_QUERY",
        "Search query must not be empty.",
      );
    const count = normalizeCount(limit);
    const resolved = options ?? { count, fullText: true };
    const freshness =
      resolved.freshness === undefined
        ? undefined
        : validateFreshness(resolved.freshness);
    const includeDomains = validateDomains(
      resolved.includeDomains,
      "includeDomains",
    );
    const excludeDomains = validateDomains(
      resolved.excludeDomains,
      "excludeDomains",
    );
    const maxTextLength =
      resolved.maxTextLength === undefined
        ? undefined
        : normalizeTextLength(resolved.maxTextLength);
    const body: Record<string, unknown> = { query, count };
    if (resolved.fullText)
      body.contents =
        maxTextLength === undefined
          ? { text: true }
          : { text: { maxCharacters: maxTextLength } };
    if (freshness !== undefined) body.freshness = freshness;
    if (includeDomains !== undefined && includeDomains.length > 0)
      body.includeDomains = includeDomains;
    if (excludeDomains !== undefined && excludeDomains.length > 0)
      body.excludeDomains = excludeDomains;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    let response: Response;
    try {
      response = await this.#fetch(this.#endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.#apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted)
        throw new ToolRegistryError(
          "SEARCH_TIMEOUT",
          "LangSearch request timed out.",
        );
      throw new ToolRegistryError(
        "SEARCH_NETWORK_FAILED",
        error instanceof Error
          ? `LangSearch request failed: ${error.message}`
          : "LangSearch request failed.",
      );
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 401)
      throw new ToolRegistryError(
        "SEARCH_AUTH_FAILED",
        "LangSearch authentication failed (HTTP 401). Check KARA_LANGSEARCH_API_KEY.",
      );
    if (response.status === 403)
      throw new ToolRegistryError(
        "SEARCH_FORBIDDEN",
        "LangSearch access was denied (HTTP 403).",
      );
    if (response.status === 429)
      throw new ToolRegistryError(
        "SEARCH_RATE_LIMITED",
        rateLimitMessage(response),
      );
    if (response.status >= 500)
      throw new ToolRegistryError(
        "SEARCH_SERVER_ERROR",
        `LangSearch returned HTTP ${response.status}.`,
      );
    if (!response.ok)
      throw new ToolRegistryError(
        "SEARCH_FAILED",
        `LangSearch returned HTTP ${response.status}.`,
      );

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ToolRegistryError(
        "SEARCH_INVALID_RESPONSE",
        "LangSearch returned invalid JSON.",
      );
    }
    if (typeof payload !== "object" || payload === null)
      throw new ToolRegistryError(
        "SEARCH_INVALID_RESPONSE",
        "LangSearch response is not an object.",
      );
    const data = (payload as { data?: unknown }).data;
    const webPages =
      typeof data === "object" && data !== null
        ? (data as { webPages?: unknown }).webPages
        : undefined;
    const value =
      typeof webPages === "object" && webPages !== null
        ? (webPages as { value?: unknown }).value
        : undefined;
    if (!Array.isArray(value))
      throw new ToolRegistryError(
        "SEARCH_INVALID_RESPONSE",
        "LangSearch response is missing data.webPages.value.",
      );
    const results = value.slice(0, count).map((item) => normalizeResult(item));
    const usage = parseUsage((payload as { usage?: unknown }).usage);
    return { results, ...(usage === undefined ? {} : { usage }) };
  }
}

function normalizeResult(item: unknown): WebSearchResult {
  if (typeof item !== "object" || item === null)
    return { title: "", url: "", snippet: "" };
  const record = item as Record<string, unknown>;
  const url = typeof record.url === "string" ? record.url : "";
  const title =
    typeof record.name === "string"
      ? record.name
      : typeof record.title === "string"
        ? record.title
        : "";
  const text = typeof record.text === "string" ? record.text : undefined;
  const snippet =
    typeof record.snippet === "string"
      ? record.snippet
      : text === undefined
        ? ""
        : text.slice(0, 500);
  const publishedAt =
    typeof record.datePublished === "string"
      ? record.datePublished
      : typeof record.date_published === "string"
        ? record.date_published
        : undefined;
  return {
    title,
    url,
    snippet,
    ...(text === undefined ? {} : { fullText: text }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
  };
}

function parseUsage(value: unknown): WebSearchUsage | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const input = numberValue(record.input_tokens ?? record.inputTokens);
  const output = numberValue(record.output_tokens ?? record.outputTokens);
  const total = numberValue(record.total_tokens ?? record.totalTokens);
  if (input === undefined && output === undefined && total === undefined)
    return undefined;
  return {
    ...(input === undefined ? {} : { inputTokens: input }),
    ...(output === undefined ? {} : { outputTokens: output }),
    ...(total === undefined ? {} : { totalTokens: total }),
    raw: record,
  };
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function normalizeTextLength(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > MAX_TEXT_LENGTH)
    throw new ToolRegistryError(
      "INVALID_TEXT_LENGTH",
      `Maximum text length must be an integer between 1 and ${MAX_TEXT_LENGTH}.`,
    );
  return value;
}

function isUtcDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function rateLimitMessage(response: Response): string {
  const retryAfter = response.headers.get("retry-after");
  const reset =
    response.headers.get("x-ratelimit-reset") ??
    response.headers.get("retry-after-date");
  return `LangSearch rate limit or allowance exceeded (HTTP 429)${retryAfter ? `; Retry-After: ${retryAfter}` : ""}${reset ? `; reset: ${reset}` : ""}. Reduce request rate or wait for the daily allowance reset; do not retry aggressively.`;
}
