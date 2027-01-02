import { z } from "zod";
import type { ToolDefinition } from "./types/tool-definition.js";
import { ToolRegistry } from "./tool-registry.js";
import {
  createBrowserTools,
  createDesktopTools,
  createDesktopPlatformService,
  createFilesystemTools,
  createScreenTools,
  createWebTools,
  parseHttpUrl,
} from "./implementations/milestone19-tools.js";
import { LangSearchProvider } from "./implementations/langsearch-provider.js";
import { PuppeteerBrowserService } from "./browser/puppeteer-browser-service.js";
import type {
  ScreenToolContext,
  WebProvider,
} from "./implementations/milestone19-tools.js";

export interface BuiltinToolOptions {
  readonly allowedRoots?: readonly string[];
  readonly screenCapture?: ScreenToolContext;
  readonly browserService?: import("./browser/types.js").BrowserService;
}

export interface ScreenCaptureServiceLike {
  readonly enabled: boolean;
  enumerateDisplays(options?: {
    readonly signal?: AbortSignal;
  }): Promise<readonly import("../observation/types.js").ScreenDisplay[]>;
  capture(
    request: import("../observation/types.js").ScreenCaptureRequest,
    options?: { readonly signal?: AbortSignal },
  ): Promise<import("../observation/types.js").ScreenCaptureResult>;
}

export function createCalculatorTool(): ToolDefinition {
  const schema = z
    .object({
      operation: z.enum(["add", "subtract", "multiply", "divide"]),
      left: z.number().finite(),
      right: z.number().finite(),
    })
    .strict();
  return {
    id: "kara.calculator",
    name: "calculator",
    description: "Perform a basic arithmetic operation on two finite numbers.",
    inputSchema: schema,
    requiredPermissions: [],
    async execute(input) {
      const { operation, left, right } = schema.parse(input);
      if (operation === "divide" && right === 0)
        return {
          ok: false,
          error: {
            code: "DIVISION_BY_ZERO",
            message: "Cannot divide by zero.",
          },
        };
      const data =
        operation === "add"
          ? left + right
          : operation === "subtract"
            ? left - right
            : operation === "multiply"
              ? left * right
              : left / right;
      if (!Number.isFinite(data))
        return {
          ok: false,
          error: {
            code: "NON_FINITE_RESULT",
            message: "The result is not finite.",
          },
        };
      return { ok: true, data: { result: data } };
    },
  };
}
export function createDateTimeTool(
  clock: () => Date = () => new Date(),
): ToolDefinition {
  const schema = z.object({}).strict();
  return {
    id: "kara.datetime",
    name: "current_datetime",
    description:
      "Return the current system date and time with timezone information.",
    inputSchema: schema,
    requiredPermissions: [],
    async execute() {
      const date = clock();
      return {
        ok: true,
        data: {
          iso: date.toISOString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          offsetMinutes: date.getTimezoneOffset(),
        },
      };
    },
  };
}
export function createBuiltinToolRegistry(
  options: BuiltinToolOptions = {},
  clock?: () => Date,
) {
  const registry = new ToolRegistry();
  registry.register(createCalculatorTool());
  registry.register(createDateTimeTool(clock));
  const roots =
    options.allowedRoots ??
    (process.env.KARA_FILESYSTEM_ALLOWED_ROOTS ?? "")
      .split(/[,;]/)
      .map((root) => root.trim())
      .filter(Boolean);
  for (const tool of createFilesystemTools({ allowedRoots: roots }))
    registry.register(tool);
  const screen: ScreenToolContext | undefined = options.screenCapture
    ? {
        enumerateDisplays: () => options.screenCapture!.enumerateDisplays(),
        capture: (request) => options.screenCapture!.capture(request),
      }
    : undefined;
  for (const tool of createScreenTools(screen)) registry.register(tool);
  for (const tool of createWebTools(createWebProvider()))
    registry.register(tool);
  for (const tool of createBrowserTools(options.browserService ?? new PuppeteerBrowserService()))
    registry.register(tool);
  for (const tool of createDesktopTools(createDesktopPlatformService()))
    registry.register(tool);
  return registry;
}

interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
  fullText?: string;
  publishedAt?: string;
}

function createWebProvider(): WebProvider | undefined {
  const langSearchKey = process.env.KARA_LANGSEARCH_API_KEY;
  if (langSearchKey)
    return new LangSearchProvider({
      apiKey: langSearchKey,
      ...(process.env.KARA_LANGSEARCH_ENDPOINT === undefined
        ? {}
        : { endpoint: process.env.KARA_LANGSEARCH_ENDPOINT }),
    });
  const mock = process.env.KARA_WEB_SEARCH_PROVIDER;
  if (mock === "mock") {
    const raw = process.env.KARA_WEB_SEARCH_MOCK_JSON;
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as readonly WebSearchHit[];
      return { search: async () => parsed.slice(0, 5) };
    } catch {
      return undefined;
    }
  }
  const endpoint = process.env.KARA_WEB_SEARCH_ENDPOINT;
  const apiKey = process.env.KARA_WEB_SEARCH_API_KEY;
  if (!endpoint || !apiKey) return undefined;
  return {
    async search(query, limit, options) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query,
          count: limit,
          ...(options?.fullText
            ? {
                contents: {
                  text:
                    options.maxTextLength === undefined
                      ? true
                      : { maxCharacters: options.maxTextLength },
                },
              }
            : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok)
        throw new Error(`Search provider returned HTTP ${response.status}.`);
      const parsed = (await response.json()) as {
        results?: readonly {
          title?: string;
          url?: string;
          link?: string;
          snippet?: string;
          description?: string;
          text?: string;
          datePublished?: string;
        }[];
      };
      return (parsed.results ?? [])
        .slice(0, limit)
        .map((r) => ({
          title: r.title ?? r.link ?? "Untitled",
          url: r.url ?? r.link ?? "",
          snippet: r.snippet ?? r.description ?? r.text ?? "",
          ...(r.text === undefined ? {} : { fullText: r.text }),
          ...(r.datePublished === undefined
            ? {}
            : { publishedAt: r.datePublished }),
        }));
    },
  };
}
