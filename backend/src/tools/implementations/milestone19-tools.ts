import { z } from "zod";
import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { lookup as dnsLookup } from "node:dns/promises";
import {
  access,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { ToolDefinition } from "../types/tool-definition.js";
import { ToolRegistryError } from "../tool-errors.js";
import type { BrowserService } from "../browser/types.js";
import type {
  WebSearchOptions,
  WebSearchResponse,
} from "./langsearch-provider.js";
export interface FilesystemServiceOptions {
  readonly allowedRoots: readonly string[];
  readonly maxReadBytes?: number;
  readonly maxOutputEntries?: number;
  readonly maxSearchResults?: number;
}
export interface ScreenToolContext {
  readonly enumerateDisplays: () => Promise<readonly ScreenDisplayLike[]>;
  readonly capture: (request: {
    readonly displayId?: string;
    readonly region?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
    readonly format?: "image/png" | "image/jpeg";
  }) => Promise<{
    readonly display: ScreenDisplayLike;
    readonly image: unknown;
  }>;
}
export interface ScreenDisplayLike {
  readonly id: string;
  readonly name: string;
  readonly primary: boolean;
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly workArea: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly scaleFactor: number;
}
export interface DesktopService {
  readonly available: boolean;
  readonly platform: NodeJS.Platform;
  launch(applicationId: string, args: readonly string[]): Promise<unknown>;
  listProcesses(): Promise<readonly ProcessInfo[]>;
  close(applicationId: string): Promise<unknown>;
  resolveApplication(id: string): Promise<{
    readonly id: string;
    readonly command: string;
    readonly args?: readonly string[];
    readonly processName?: string;
  } | null>;
}
export interface ProcessInfo {
  readonly pid: number;
  readonly name: string;
  readonly commandLine?: string;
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
export interface WebSearchResult {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  readonly fullText?: string;
  readonly publishedAt?: string;
}
function fail(code: string, message: string): Promise<never> {
  return Promise.reject(new ToolRegistryError(code, message));
}
function permissionDenied(message: string): Promise<never> {
  return fail("PERMISSION_DENIED", message);
}
function unavailable(message: string): Promise<never> {
  return fail("TOOL_UNAVAILABLE", message);
}
function badInput(code: string, message: string): Promise<never> {
  return fail(code, message);
}
function metadata(
  extra: NonNullable<ToolDefinition["metadata"]>,
): NonNullable<ToolDefinition["metadata"]> {
  return {
    sideEffects: false,
    idempotent: true,
    retrySafety: "safe",
    timeoutMs: 10_000,
    maxOutputBytes: 64_000,
    ...extra,
  };
}
function makeTool<TInput, TOutput>(
  definition: ToolDefinition<TInput, TOutput>,
  meta?: NonNullable<ToolDefinition["metadata"]>,
): ToolDefinition<TInput, TOutput> {
  return meta === undefined
    ? definition
    : { ...definition, metadata: { ...definition.metadata, ...meta } };
}
function safePath(
  input: unknown,
  roots: readonly string[],
  options: { readonly create?: boolean } = {},
): string {
  const raw = typeof input === "string" ? input : "";
  if (raw.trim().length === 0)
    throw new ToolRegistryError(
      "INVALID_PATH",
      "A non-empty path is required.",
    );
  if (raw.includes("\0"))
    throw new ToolRegistryError(
      "INVALID_PATH",
      "Paths must not contain NUL characters.",
    );
  const normalized = resolve(raw);
  const allowed = roots.map((root) => resolve(root));
  const within = allowed.some((root) => {
    const rel = relative(root, normalized);
    return (
      rel === "" ||
      (!rel.startsWith(".." + sep) &&
        rel !== ".." &&
        !rel.split(sep).includes(".."))
    );
  });
  if (!within)
    throw new ToolRegistryError(
      "PATH_OUTSIDE_ROOTS",
      "Path is outside the permitted filesystem roots.",
    );
  return normalized;
}
async function canonicalPath(
  target: string,
  create: boolean,
  roots: readonly string[],
): Promise<string> {
  try {
    const real = await realpath(target);
    if (
      !roots.some((root) => {
        const rel = relative(resolve(root), real);
        return rel === "" || (!rel.startsWith(".." + sep) && rel !== "..");
      })
    )
      throw new ToolRegistryError(
        "PATH_OUTSIDE_ROOTS",
        "Resolved path escapes the permitted filesystem roots.",
      );
    return real;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" && !create)
      throw new ToolRegistryError("FILE_NOT_FOUND", "File does not exist.");
    if (create && code === "ENOENT") {
      const parent = await realpath(dirname(target));
      if (
        !roots.some((root) => {
          const rel = relative(resolve(root), parent);
          return rel === "" || (!rel.startsWith(".." + sep) && rel !== "..");
        })
      )
        throw new ToolRegistryError(
          "PATH_OUTSIDE_ROOTS",
          "Parent directory is outside the permitted filesystem roots.",
        );
      return join(parent, basename(target));
    }
    throw error;
  }
}
export function createFilesystemTools(
  options: FilesystemServiceOptions,
): readonly ToolDefinition[] {
  const roots = options.allowedRoots;
  const maxRead = options.maxReadBytes ?? 8 * 1024 * 1024;
  const maxEntries = options.maxOutputEntries ?? 200;
  const maxSearch = options.maxSearchResults ?? 100;
  if (roots.length === 0) {
    return [
      makeTool({
        id: "kara.filesystem.read",
        name: "read_file",
        description: "Read a text file from a permitted directory.",
        inputSchema: z.object({ path: z.string().min(1) }).strict(),
        requiredPermissions: ["filesystem:read"],
        async execute() {
          return unavailable(
            "No filesystem roots are configured. Set KARA_FILESYSTEM_ALLOWED_ROOTS.",
          );
        },
      }),
    ];
  }
  const readTool = makeTool(
    {
      id: "kara.filesystem.read",
      name: "read_file",
      description:
        "Read a UTF-8 text file within permitted roots. Returns content, size, and metadata.",
      inputSchema: z
        .object({
          path: z.string().min(1),
          maxBytes: z.number().int().positive().max(maxRead).optional(),
        })
        .strict(),
      requiredPermissions: ["filesystem:read"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        const path = await canonicalPath(
          safePath(input.path, roots),
          false,
          roots,
        );
        const info = await stat(path).catch(() => {
          throw new ToolRegistryError("FILE_NOT_FOUND", "File does not exist.");
        });
        if (info.isDirectory())
          throw new ToolRegistryError(
            "IS_A_DIRECTORY",
            "Path is a directory; use list_directory.",
          );
        if (info.size > maxRead)
          throw new ToolRegistryError(
            "FILE_TOO_LARGE",
            `File is ${info.size} bytes; the limit is ${maxRead} bytes.`,
          );
        const limit = Math.min(input.maxBytes ?? maxRead, maxRead);
        const buffer = await readFile(path, { flag: "r" });
        if (buffer.byteLength > limit)
          throw new ToolRegistryError(
            "FILE_TOO_LARGE",
            `File is ${buffer.byteLength} bytes; the limit is ${limit} bytes.`,
          );
        let text: string;
        try {
          text = buffer.toString("utf8");
        } catch {
          throw new ToolRegistryError(
            "UNSUPPORTED_ENCODING",
            "File is not valid UTF-8 text.",
          );
        }
        if (buffer.includes(0))
          throw new ToolRegistryError(
            "UNSUPPORTED_FILE",
            "Binary files are not supported.",
          );
        return {
          ok: true,
          data: {
            path,
            size: buffer.byteLength,
            content: text,
            truncated: false,
          },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  const writeTool = makeTool(
    {
      id: "kara.filesystem.write",
      name: "write_file",
      description:
        "Create or overwrite a text file. Overwrites require explicit approval.",
      inputSchema: z
        .object({
          path: z.string().min(1),
          content: z.string(),
          overwrite: z.boolean().default(false),
        })
        .strict(),
      requiredPermissions: ["filesystem:write"],
      metadata: metadata({
        sideEffects: true,
        idempotent: false,
        retrySafety: "unsafe",
      }),
      async execute(input) {
        const target = await canonicalPath(
          safePath(input.path, roots, { create: true }),
          true,
          roots,
        );
        if (input.overwrite) {
          const info = await stat(target).catch(() => null);
          if (!info)
            throw new ToolRegistryError(
              "FILE_NOT_FOUND",
              "Cannot overwrite a file that does not exist.",
            );
          if (info.isDirectory())
            throw new ToolRegistryError(
              "IS_A_DIRECTORY",
              "Path is a directory.",
            );
        } else {
          try {
            await access(target, constants.F_OK);
            throw new ToolRegistryError(
              "FILE_EXISTS",
              "File already exists; set overwrite to true only with approval.",
            );
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
        }
        await writeFile(target, input.content, { encoding: "utf8" });
        return {
          ok: true,
          data: { path: target, bytes: Buffer.byteLength(input.content) },
        };
      },
    },
    metadata({ sideEffects: true, idempotent: false, retrySafety: "unsafe" }),
  );
  const listTool = makeTool(
    {
      id: "kara.filesystem.list",
      name: "list_directory",
      description: "List files and directories within a permitted directory.",
      inputSchema: z
        .object({
          path: z.string().min(1).default("."),
          maxEntries: z.number().int().positive().max(maxEntries).optional(),
        })
        .strict(),
      requiredPermissions: ["filesystem:read"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        const target = await canonicalPath(
          safePath(input.path, roots, { create: true }),
          true,
          roots,
        );
        const entries = await readdir(target, { withFileTypes: true });
        const limit = Math.min(input.maxEntries ?? maxEntries, maxEntries);
        const items = entries.slice(0, limit).map((entry) => ({
          name: entry.name,
          type: entry.isDirectory()
            ? "directory"
            : entry.isFile()
              ? "file"
              : "other",
          path: join(target, entry.name),
        }));
        return {
          ok: true,
          data: {
            path: target,
            entries: items,
            truncated: entries.length > limit,
            nextCursor: entries.length > limit ? String(limit) : undefined,
          },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  const searchTool = makeTool(
    {
      id: "kara.filesystem.search",
      name: "search_files",
      description: "Search for files by name pattern within permitted roots.",
      inputSchema: z
        .object({
          pattern: z.string().min(1),
          root: z.string().optional(),
          maxResults: z.number().int().positive().max(maxSearch).optional(),
        })
        .strict(),
      requiredPermissions: ["filesystem:read"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        const root = await canonicalPath(
          safePath(input.root ?? ".", roots, { create: true }),
          true,
          roots,
        );
        const limit = Math.min(input.maxResults ?? maxSearch, maxSearch);
        const matches: Array<{ path: string; name: string; type: string }> = [];
        const walk = async (dir: string) => {
          if (matches.length >= limit) return;
          const entries = await readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (matches.length >= limit) break;
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
              if (entry.name !== "node_modules" && entry.name !== ".git")
                await walk(full);
            } else if (
              entry.isFile() &&
              matchesPattern(entry.name, input.pattern)
            )
              matches.push({ path: full, name: entry.name, type: "file" });
          }
        };
        await walk(root);
        return {
          ok: true,
          data: { root, matches, truncated: matches.length >= limit },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  const mkdirTool = makeTool(
    {
      id: "kara.filesystem.mkdir",
      name: "create_directory",
      description: "Create a directory within permitted roots.",
      inputSchema: z
        .object({
          path: z.string().min(1),
          recursive: z.boolean().default(true),
        })
        .strict(),
      requiredPermissions: ["filesystem:write"],
      metadata: metadata({
        sideEffects: true,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        const target = await canonicalPath(
          safePath(input.path, roots, { create: true }),
          true,
          roots,
        );
        const info = await stat(target).catch(() => null);
        if (info?.isDirectory())
          return { ok: true, data: { path: target, created: false } };
        await mkdir(target, { recursive: input.recursive });
        return { ok: true, data: { path: target, created: true } };
      },
    },
    metadata({ sideEffects: true, idempotent: true, retrySafety: "safe" }),
  );
  const deleteTool = makeTool(
    {
      id: "kara.filesystem.delete",
      name: "delete_file",
      description:
        "Delete a single file. Directories are not supported and deletion requires approval.",
      inputSchema: z.object({ path: z.string().min(1) }).strict(),
      requiredPermissions: ["filesystem:delete"],
      metadata: metadata({
        sideEffects: true,
        idempotent: false,
        retrySafety: "unsafe",
      }),
      async execute(input) {
        const target = await canonicalPath(
          safePath(input.path, roots),
          false,
          roots,
        );
        const info = await lstat(target).catch(() => {
          throw new ToolRegistryError("FILE_NOT_FOUND", "File does not exist.");
        });
        if (info.isDirectory())
          throw new ToolRegistryError(
            "DIRECTORY_NOT_SUPPORTED",
            "Directory deletion is not supported.",
          );
        await unlink(target);
        return { ok: true, data: { path: target, deleted: true } };
      },
    },
    metadata({ sideEffects: true, idempotent: false, retrySafety: "unsafe" }),
  );
  return [readTool, writeTool, listTool, searchTool, mkdirTool, deleteTool];
}
function matchesPattern(name: string, pattern: string): boolean {
  if (pattern.includes("*")) {
    const regex = new RegExp(
      `^${pattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")
        .replace(/\?/g, ".")}$`,
      "i",
    );
    return regex.test(name);
  }
  return name.toLowerCase().includes(pattern.toLowerCase());
}
export function createWebTools(
  provider: WebProvider | undefined,
): readonly ToolDefinition[] {
  const search = makeTool(
    {
      id: "kara.web.search",
      name: "web_search",
      description:
        "Search the web and return titles, URLs, snippets, optional full text, and publication dates.",
      inputSchema: z
        .object({
          query: z.string().min(1),
          limit: z.number().int().min(1).max(50).default(5),
          fullText: z.boolean().default(true),
          maxTextLength: z.number().int().min(1).max(20_000).optional(),
          freshness: z.string().optional(),
          includeDomains: z.array(z.string().min(1)).max(100).optional(),
          excludeDomains: z.array(z.string().min(1)).max(100).optional(),
        })
        .strict(),
      requiredPermissions: ["web:search"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        if (!provider)
          return unavailable(
            "Web search is not configured. Set KARA_LANGSEARCH_API_KEY (or a compatible provider endpoint).",
          );
        const options: WebSearchOptions = {
          count: input.limit,
          fullText: input.fullText,
          ...(input.maxTextLength === undefined
            ? {}
            : { maxTextLength: input.maxTextLength }),
          ...(input.freshness === undefined
            ? {}
            : { freshness: input.freshness }),
          ...(input.includeDomains === undefined
            ? {}
            : { includeDomains: input.includeDomains }),
          ...(input.excludeDomains === undefined
            ? {}
            : { excludeDomains: input.excludeDomains }),
        };
        try {
          const response =
            provider.searchWithUsage !== undefined
              ? await provider.searchWithUsage(
                  input.query,
                  input.limit,
                  options,
                )
              : {
                  results: await provider.search(
                    input.query,
                    input.limit,
                    options,
                  ),
                };
          const results = response.results
            .slice(0, input.limit)
            .map((result) => ({
              title: result.title,
              url: result.url,
              snippet: result.snippet,
              ...(result.fullText === undefined
                ? {}
                : { fullText: result.fullText }),
              ...(result.publishedAt === undefined
                ? {}
                : { publishedAt: result.publishedAt }),
            }));
          return {
            ok: true,
            data: {
              query: input.query,
              resultCount: results.length,
              results,
              ...(response.usage === undefined
                ? {}
                : { usage: response.usage }),
            },
          };
        } catch (error) {
          if (error instanceof ToolRegistryError) throw error;
          throw new ToolRegistryError(
            "SEARCH_FAILED",
            error instanceof Error ? error.message : "Search failed.",
          );
        }
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  const fetchPage = async (
    url: string,
  ): Promise<{
    readonly title: string;
    readonly finalUrl: string;
    readonly content: string;
    readonly status: number;
  }> => {
    const parsed = parseHttpUrl(url);
    await assertPublicHost(new URL(parsed).hostname);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const redirectCount: string[] = [];
    let current = parsed;
    try {
      for (let hop = 0; hop < 5; hop++) {
        const response = await fetch(current, {
          redirect: "manual",
          headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
          signal: controller.signal,
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (!location)
            throw new ToolRegistryError(
              "INVALID_RESPONSE",
              "Redirect without a Location header.",
            );
          const next = parseHttpUrl(new URL(location, current).toString());
          await assertPublicHost(new URL(next).hostname);
          current = next;
          redirectCount.push(current);
          continue;
        }
        if (!response.ok)
          throw new ToolRegistryError(
            "FETCH_FAILED",
            `HTTP ${response.status} while fetching ${current}.`,
          );
        const length = Number(response.headers.get("content-length") ?? "0");
        if (length > 2_000_000)
          throw new ToolRegistryError(
            "RESPONSE_TOO_LARGE",
            "Response exceeds the size limit.",
          );
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.byteLength > 2_000_000)
          throw new ToolRegistryError(
            "RESPONSE_TOO_LARGE",
            "Response exceeds the size limit.",
          );
        const text = buffer.toString("utf8");
        return {
          title: extractTitle(text),
          finalUrl: response.url || current,
          content: extractText(text),
          status: response.status,
        };
      }
      throw new ToolRegistryError("TOO_MANY_REDIRECTS", "Too many redirects.");
    } finally {
      clearTimeout(timer);
    }
  };
  const openUrl = makeTool(
    {
      id: "kara.web.open_url",
      name: "open_url",
      description:
        "Fetch an HTTP(S) URL and return metadata and a text excerpt.",
      inputSchema: z
        .object({
          url: z.string().min(1),
          maxCharacters: z.number().int().min(100).max(200_000).default(10_000),
        })
        .strict(),
      requiredPermissions: ["web:read"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        const page = await fetchPage(input.url);
        return {
          ok: true,
          data: {
            url: page.finalUrl,
            title: page.title,
            status: page.status,
            content: page.content.slice(0, input.maxCharacters),
            truncated: page.content.length > input.maxCharacters,
          },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  const readWebpage = makeTool(
    {
      id: "kara.web.read_webpage",
      name: "read_webpage",
      description: "Extract readable text from an HTTP(S) page.",
      inputSchema: z
        .object({
          url: z.string().min(1),
          maxCharacters: z.number().int().min(100).max(200_000).default(20_000),
        })
        .strict(),
      requiredPermissions: ["web:read"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        const page = await fetchPage(input.url);
        return {
          ok: true,
          data: {
            url: page.finalUrl,
            title: page.title,
            content: page.content.slice(0, input.maxCharacters),
            truncated: page.content.length > input.maxCharacters,
          },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  return [search, openUrl, readWebpage];
}
export async function assertPublicHost(hostname: string): Promise<void> {
  if (isPrivateAddress(hostname))
    throw new ToolRegistryError(
      "SSRF_BLOCKED",
      "URL targets a private or internal address.",
    );
  if (hostname.includes(":")) return;
  try {
    const addresses = await dnsLookup(hostname, { all: true, verbatim: true });
    if (addresses.some((address) => isPrivateAddress(address.address)))
      throw new ToolRegistryError(
        "SSRF_BLOCKED",
        "URL resolves to a private or internal address.",
      );
  } catch (error) {
    if (error instanceof ToolRegistryError) throw error;
    throw new ToolRegistryError(
      "DNS_RESOLUTION_FAILED",
      "Could not resolve the URL host.",
    );
  }
}
export function parseHttpUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ToolRegistryError("INVALID_URL", "Invalid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new ToolRegistryError(
      "UNSUPPORTED_PROTOCOL",
      "Only HTTP and HTTPS URLs are supported.",
    );
  if (url.username || url.password)
    throw new ToolRegistryError(
      "INVALID_URL",
      "Credentials in URLs are not supported.",
    );
  return url.toString();
}
export function isPrivateAddress(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    host.endsWith(".local")
  )
    return true;
  if (host === "0.0.0.0" || host === "::" || host === "[::]") return true;
  if (host.startsWith("::ffff:")) return isPrivateAddress(host.slice(7));
  if (host.includes(":")) {
    if (host === "::1") return true;
    if (
      host.startsWith("fe80") ||
      host.startsWith("fc") ||
      host.startsWith("fd")
    )
      return true;
  }
  if (/^\d+(\.\d+){3}$/.test(host)) {
    const octets = host.split(".").map(Number);
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255))
      return true;
    const a = octets[0] ?? 0;
    const b = octets[1] ?? 0;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a === 169 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    )
      return true;
  }
  return false;
}
function extractTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match
    ? decodeEntities(match[1] ?? "")
        .trim()
        .slice(0, 500)
    : "";
}
function extractText(html: string): string {
  const withoutScripts = html.replace(
    /<(script|style|noscript)[\s\S]*?<\/\1>/gi,
    " ",
  );
  const withoutTags = withoutScripts.replace(/<[^>]+>/g, " ");
  const decoded = decodeEntities(withoutTags)
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return decoded.slice(0, 100_000);
}
function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}
export function createBrowserTools(
  service: BrowserService | undefined,
): readonly ToolDefinition[] {
  const unavailableBrowser = (): Promise<never> =>
    unavailable(
      "Browser automation is unavailable. Ensure Puppeteer and a managed browser are installed.",
    );
  const navigation = (result: {
    readonly url: string;
    readonly finalUrl: string;
    readonly title: string;
    readonly status: number;
  }) => ({
    ok: true as const,
    data: {
      url: result.url,
      finalUrl: result.finalUrl,
      title: result.title,
      status: result.status,
    },
  });
  const open = makeTool(
    {
      id: "kara.browser.open",
      name: "browser_open",
      description:
        "Open a URL in the controlled browser session and return page metadata.",
      inputSchema: z.object({ url: z.string().min(1) }).strict(),
      requiredPermissions: ["browser:navigate"],
      metadata: metadata({
        sideEffects: false,
        idempotent: false,
        retrySafety: "unsafe",
        timeoutMs: 30_000,
      }),
      async execute(input) {
        if (!service) return unavailableBrowser();
        return navigation(await service.open(input.url));
      },
    },
    metadata({
      sideEffects: false,
      idempotent: false,
      retrySafety: "unsafe",
      timeoutMs: 30_000,
    }),
  );
  const navigate = makeTool(
    {
      id: "kara.browser.navigate",
      name: "browser_navigate",
      description: "Navigate the controlled browser page to another URL.",
      inputSchema: z.object({ url: z.string().min(1) }).strict(),
      requiredPermissions: ["browser:navigate"],
      metadata: metadata({
        sideEffects: false,
        idempotent: false,
        retrySafety: "unsafe",
        timeoutMs: 30_000,
      }),
      async execute(input) {
        if (!service) return unavailableBrowser();
        return navigation(await service.navigate(input.url));
      },
    },
    metadata({
      sideEffects: false,
      idempotent: false,
      retrySafety: "unsafe",
      timeoutMs: 30_000,
    }),
  );
  const click = makeTool(
    {
      id: "kara.browser.click",
      name: "browser_click",
      description:
        "Click an element by validated CSS selector. Consequential actions require approval.",
      inputSchema: z.object({ selector: z.string().min(1) }).strict(),
      requiredPermissions: ["browser:click"],
      metadata: metadata({
        sideEffects: true,
        idempotent: false,
        retrySafety: "unsafe",
        timeoutMs: 30_000,
      }),
      async execute(input) {
        if (!service) return unavailableBrowser();
        const result = await service.click(input.selector);
        return { ok: true as const, data: result };
      },
    },
    metadata({
      sideEffects: true,
      idempotent: false,
      retrySafety: "unsafe",
      timeoutMs: 30_000,
    }),
  );
  const type = makeTool(
    {
      id: "kara.browser.type",
      name: "browser_type",
      description:
        "Type text into an element by validated CSS selector. Does not submit forms.",
      inputSchema: z
        .object({ selector: z.string().min(1), text: z.string() })
        .strict(),
      requiredPermissions: ["browser:type"],
      metadata: metadata({
        sideEffects: true,
        idempotent: false,
        retrySafety: "unsafe",
        timeoutMs: 30_000,
      }),
      async execute(input) {
        if (!service) return unavailableBrowser();
        const result = await service.type(input.selector, input.text);
        return { ok: true as const, data: result };
      },
    },
    metadata({
      sideEffects: true,
      idempotent: false,
      retrySafety: "unsafe",
      timeoutMs: 30_000,
    }),
  );
  const screenshot = makeTool(
    {
      id: "kara.browser.screenshot",
      name: "browser_screenshot",
      description:
        "Capture the controlled browser page as an image. Full-page and viewport modes are supported.",
      inputSchema: z
        .object({
          fullPage: z.boolean().default(false),
          maxDimension: z.number().int().positive().max(4096).default(2048),
          maxBytes: z.number().int().positive().max(16_000_000).optional(),
        })
        .strict(),
      requiredPermissions: ["browser:capture"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
        timeoutMs: 30_000,
      }),
      async execute(input) {
        if (!service) return unavailableBrowser();
        const result = await service.screenshot({
          fullPage: input.fullPage,
          maxDimension: input.maxDimension,
          ...(input.maxBytes === undefined ? {} : { maxBytes: input.maxBytes }),
        });
        return {
          ok: true as const,
          data: {
            images: [result.image],
            url: result.url,
            finalUrl: result.finalUrl,
            title: result.title,
            fullPage: result.fullPage,
            width: result.width,
            height: result.height,
            bytes: result.bytes,
          },
        };
      },
    },
    metadata({
      sideEffects: false,
      idempotent: true,
      retrySafety: "safe",
      timeoutMs: 30_000,
    }),
  );
  return [open, navigate, click, type, screenshot];
}
export function createDesktopTools(
  desktop: DesktopService | undefined,
): readonly ToolDefinition[] {
  const unavailableDesktop = (): Promise<never> =>
    unavailable("Desktop integration is unavailable on this platform.");
  const launch = makeTool(
    {
      id: "kara.desktop.launch",
      name: "open_application",
      description: "Launch an allowlisted application by identifier.",
      inputSchema: z
        .object({
          applicationId: z.string().min(1),
          args: z.array(z.string()).max(10).default([]),
        })
        .strict(),
      requiredPermissions: ["desktop:launch"],
      metadata: metadata({
        sideEffects: true,
        idempotent: false,
        retrySafety: "unsafe",
      }),
      async execute(input) {
        if (!desktop?.available) return unavailableDesktop();
        const app = await desktop.resolveApplication(input.applicationId);
        if (!app)
          throw new ToolRegistryError(
            "APPLICATION_NOT_ALLOWED",
            "Application is not in the allowlist.",
          );
        if (input.args.length > 0 && !app.args)
          throw new ToolRegistryError(
            "ARGUMENTS_NOT_ALLOWED",
            "This application does not accept custom launch arguments.",
          );
        await desktop.launch(app.id, input.args);
        return { ok: true, data: { applicationId: app.id } };
      },
    },
    metadata({ sideEffects: true, idempotent: false, retrySafety: "unsafe" }),
  );
  const processes = makeTool(
    {
      id: "kara.desktop.processes",
      name: "get_running_processes",
      description: "Return a bounded list of running processes.",
      inputSchema: z
        .object({ limit: z.number().int().min(1).max(200).default(50) })
        .strict(),
      requiredPermissions: ["desktop:processes"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        if (!desktop?.available) return unavailableDesktop();
        const all = await desktop.listProcesses();
        return {
          ok: true,
          data: {
            processes: all.slice(0, input.limit),
            truncated: all.length > input.limit,
          },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  const close = makeTool(
    {
      id: "kara.desktop.close",
      name: "close_application",
      description:
        "Close an allowlisted application. Termination requires approval.",
      inputSchema: z.object({ applicationId: z.string().min(1) }).strict(),
      requiredPermissions: ["desktop:close"],
      metadata: metadata({
        sideEffects: true,
        idempotent: false,
        retrySafety: "unsafe",
      }),
      async execute(input) {
        if (!desktop?.available) return unavailableDesktop();
        if (!(await desktop.resolveApplication(input.applicationId)))
          throw new ToolRegistryError(
            "APPLICATION_NOT_ALLOWED",
            "Application is not in the allowlist.",
          );
        await desktop.close(input.applicationId);
        return {
          ok: true,
          data: { applicationId: input.applicationId, closed: true },
        };
      },
    },
    metadata({ sideEffects: true, idempotent: false, retrySafety: "unsafe" }),
  );
  return [launch, processes, close];
}
export function createScreenTools(
  context: ScreenToolContext | undefined,
): readonly ToolDefinition[] {
  const unavailableScreen = (): Promise<never> =>
    unavailable(
      "Screen capture is disabled or unavailable. Set KARA_SCREEN_CAPTURE_ENABLED=true.",
    );
  const displays = makeTool(
    {
      id: "kara.screen.displays",
      name: "get_displays",
      description: "Return available displays and their bounds.",
      inputSchema: z.object({}).strict(),
      requiredPermissions: ["screen:capture"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute() {
        if (!context) return unavailableScreen();
        return {
          ok: true,
          data: { displays: await context.enumerateDisplays() },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  const capture = makeTool(
    {
      id: "kara.screen.capture",
      name: "capture_screen",
      description: "Capture a display or the primary display as an image.",
      inputSchema: z
        .object({
          displayId: z.string().optional(),
          format: z.enum(["image/png", "image/jpeg"]).default("image/png"),
          maxDimension: z.number().int().positive().max(4096).default(2048),
        })
        .strict(),
      requiredPermissions: ["screen:capture"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        if (!context) return unavailableScreen();
        const display = input.displayId
          ? ((await context.enumerateDisplays()).find(
              (d) => d.id === input.displayId,
            ) ?? (await fail("DISPLAY_NOT_FOUND", "Display was not found.")))
          : (await context.enumerateDisplays()).find((d) => d.primary);
        if (!display)
          throw new ToolRegistryError(
            "DISPLAY_NOT_FOUND",
            "No display matched.",
          );
        const result = await context.capture({
          displayId: display.id,
          format: input.format,
        });
        return {
          ok: true,
          data: { display, images: [result.image], format: input.format },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  const region = makeTool(
    {
      id: "kara.screen.capture_region",
      name: "capture_region",
      description: "Capture a screen region within a display.",
      inputSchema: z
        .object({
          x: z.number().int(),
          y: z.number().int(),
          width: z.number().int().positive().max(8192),
          height: z.number().int().positive().max(8192),
          displayId: z.string().optional(),
          format: z.enum(["image/png", "image/jpeg"]).default("image/png"),
        })
        .strict(),
      requiredPermissions: ["screen:capture"],
      metadata: metadata({
        sideEffects: false,
        idempotent: true,
        retrySafety: "safe",
      }),
      async execute(input) {
        if (!context) return unavailableScreen();
        const display = input.displayId
          ? ((await context.enumerateDisplays()).find(
              (d) => d.id === input.displayId,
            ) ?? (await fail("DISPLAY_NOT_FOUND", "Display was not found.")))
          : (await context.enumerateDisplays()).find((d) => d.primary);
        if (!display)
          throw new ToolRegistryError(
            "DISPLAY_NOT_FOUND",
            "No display matched.",
          );
        const bounds = display.bounds;
        if (
          input.x < bounds.x ||
          input.y < bounds.y ||
          input.x + input.width > bounds.x + bounds.width ||
          input.y + input.height > bounds.y + bounds.height
        )
          throw new ToolRegistryError(
            "INVALID_REGION",
            "Region is outside the display bounds.",
          );
        const result = await context.capture({
          displayId: display.id,
          region: {
            x: input.x,
            y: input.y,
            width: input.width,
            height: input.height,
          },
          format: input.format,
        });
        return {
          ok: true,
          data: {
            display,
            region: {
              x: input.x,
              y: input.y,
              width: input.width,
              height: input.height,
            },
            images: [result.image],
            format: input.format,
          },
        };
      },
    },
    metadata({ sideEffects: false, idempotent: true, retrySafety: "safe" }),
  );
  return [displays, capture, region];
}
export function createDesktopPlatformService(): DesktopService {
  const platform = process.platform;
  if (platform !== "win32")
    return {
      available: false,
      platform,
      launch: () =>
        Promise.reject(
          new ToolRegistryError(
            "UNSUPPORTED_PLATFORM",
            "Desktop integration is Windows-first.",
          ),
        ),
      listProcesses: () => Promise.resolve([]),
      close: () =>
        Promise.reject(
          new ToolRegistryError(
            "UNSUPPORTED_PLATFORM",
            "Desktop integration is Windows-first.",
          ),
        ),
      resolveApplication: () => Promise.resolve(null),
    };
  const allowlist = parseAllowlist();
  return {
    available: true,
    platform,
    async resolveApplication(id) {
      return allowlist.get(id) ?? null;
    },
    async launch(id, args) {
      const app = allowlist.get(id);
      if (!app)
        throw new ToolRegistryError(
          "APPLICATION_NOT_ALLOWED",
          "Application is not in the allowlist.",
        );
      const allowedArgs = app.args ?? [];
      if (
        args.some((arg) => allowedArgs.length > 0 && !allowedArgs.includes(arg))
      )
        throw new ToolRegistryError(
          "ARGUMENTS_NOT_ALLOWED",
          "Launch arguments are not allowed for this application.",
        );
      await new Promise<void>((resolve, reject) => {
        const child = spawn(app.command, args, {
          windowsHide: true,
          stdio: "ignore",
        });
        child.once("error", reject);
        child.once("spawn", resolve);
      });
    },
    async listProcesses() {
      const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"]);
      const lines = stdout
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0)
        .slice(0, 200);
      const processes = lines
        .slice(0, 100)
        .map((line) => {
          const parts = line
            .split(/","/)
            .map((part) => part.replace(/^"|"$/g, ""));
          return {
            pid: Number(parts[1] ?? 0),
            name: parts[0] ?? "",
          } as ProcessInfo;
        })
        .filter((p) => p.pid > 0);
      return processes;
    },
    async close(id) {
      const app = allowlist.get(id);
      if (!app || !app.processName)
        throw new ToolRegistryError(
          "APPLICATION_NOT_ALLOWED",
          "Application is not in the allowlist.",
        );
      const processName = app.processName;
      await new Promise<void>((resolve, reject) => {
        execFile("taskkill", ["/IM", processName, "/F"], {}, (error) =>
          error ? reject(error) : resolve(),
        );
      });
    },
  };
}
function execFileAsync(
  file: string,
  args: readonly string[],
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, [...args], { windowsHide: true }, (error, stdout, stderr) =>
      error ? reject(error) : resolve({ stdout, stderr }),
    );
  });
}
function parseAllowlist(): Map<
  string,
  {
    id: string;
    command: string;
    args?: readonly string[];
    processName?: string;
  }
> {
  const raw = process.env.KARA_ALLOWED_APPLICATIONS_JSON;
  const map = new Map<
    string,
    {
      id: string;
      command: string;
      args?: readonly string[];
      processName?: string;
    }
  >();
  if (!raw) return map;
  try {
    const parsed = JSON.parse(raw) as Record<
      string,
      { command?: string; args?: readonly string[]; processName?: string }
    >;
    for (const [id, config] of Object.entries(parsed)) {
      if (config.command)
        map.set(id, {
          id,
          command: config.command,
          ...(config.args === undefined ? {} : { args: config.args }),
          ...(config.processName === undefined
            ? {}
            : { processName: config.processName }),
        });
    }
  } catch {
    /* invalid allowlist means no entries */
  }
  return map;
}
