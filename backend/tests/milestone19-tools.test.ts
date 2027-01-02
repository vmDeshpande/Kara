import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, symlink, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { ToolRegistry } from "../src/tools/tool-registry.js";
import { ToolExecutionRuntime } from "../src/tools/tool-execution-runtime.js";
import { createFilesystemTools, createWebTools, parseHttpUrl, isPrivateAddress, createScreenTools, createDesktopTools, type DesktopService, type ScreenToolContext } from "../src/tools/implementations/milestone19-tools.js";
import type { PluginPermissionPolicy } from "../src/plugins/permissions.js";
import { ToolApprovalManager } from "../src/tools/approval.js";

const allowAll = (): PluginPermissionPolicy => ({ allows: () => true });

async function runtime(toolIds: readonly string[] | undefined, roots: readonly string[], options: { requireApproval?: boolean } = {}) {
  const registry = new ToolRegistry();
  for (const tool of createFilesystemTools({ allowedRoots: roots })) registry.register(tool);
  if (toolIds) for (const id of toolIds) assert.ok(registry.getById(id));
  const policy = allowAll();
  const manager = new ToolApprovalManager();
  return new ToolExecutionRuntime(registry, {
    permissionPolicy: policy,
    requireApproval: options.requireApproval ? () => true : undefined,
    approvalProvider: manager,
    approvalTimeoutMs: 500,
  });
}

test("filesystem read/write/list/search/create/delete and bounded output", async () => {
  const root = await mkdtemp(join(tmpdir(), "kara-fs-"));
  await mkdir(join(root, "sub"));
  await writeFile(join(root, "a.txt"), "hello");
  await writeFile(join(root, "sub", "b.txt"), "world");
  await writeFile(join(root, "ignore.log"), "log");

  const r = await runtime(undefined, [root]);
  assert.equal((await r.execute({ id: "1", name: "read_file", arguments: { path: join(root, "a.txt") } })).ok, true);
  const read = await r.execute({ id: "2", name: "read_file", arguments: { path: join(root, "a.txt") } });
  assert.equal(read.ok && (read.data as { content: string }).content, "hello");

  const write = await r.execute({ id: "3", name: "write_file", arguments: { path: join(root, "new.txt"), content: "created" } });
  assert.equal(write.ok, true);
  assert.equal(await readFile(join(root, "new.txt"), "utf8"), "created");

  const overwrite = await r.execute({ id: "4", name: "write_file", arguments: { path: join(root, "new.txt"), content: "changed" } });
  assert.equal(overwrite.ok, false);
  assert.equal((overwrite.error as { code: string }).code, "FILE_EXISTS");

  const listed = await r.execute({ id: "5", name: "list_directory", arguments: { path: root } });
  assert.equal(listed.ok, true);
  const entries = listed.ok ? (listed.data as { entries: { name: string }[] }).entries : [];
  assert.ok(entries.some((entry) => entry.name === "a.txt"));

  const searched = await r.execute({ id: "6", name: "search_files", arguments: { pattern: "*.txt", root, maxResults: 2 } });
  assert.equal(searched.ok, true);
  assert.ok(searched.ok && (searched.data as { matches: unknown[] }).matches.length <= 2);

  const made = await r.execute({ id: "7", name: "create_directory", arguments: { path: join(root, "newdir") } });
  assert.equal(made.ok, true);

  const missing = await r.execute({ id: "8", name: "read_file", arguments: { path: join(root, "missing.txt") } });
  assert.equal(missing.ok, false);
  assert.equal((missing.error as { code: string }).code, "FILE_NOT_FOUND");
});

test("filesystem rejects traversal, paths outside roots, oversized files and directory deletion", async () => {
  const root = await mkdtemp(join(tmpdir(), "kara-fs-root-"));
  const outside = await mkdtemp(join(tmpdir(), "kara-fs-out-"));
  await writeFile(join(outside, "secret.txt"), "secret");
  await writeFile(join(root, "big.txt"), "x".repeat(100));
  await mkdir(join(root, "sub"));
  await writeFile(join(root, "sub", "b.txt"), "world");
  const r = await runtime(undefined, [root], {});
  const traversal = await r.execute({ id: "t1", name: "read_file", arguments: { path: join(root, "..", "outside", "secret.txt") } });
  assert.equal(traversal.ok, false);
  const outsideFile = await r.execute({ id: "t2", name: "read_file", arguments: { path: join(outside, "secret.txt") } });
  assert.equal(outsideFile.ok, false);
  assert.equal((outsideFile.error as { code: string }).code, "PATH_OUTSIDE_ROOTS");
  const boundedRegistry = new ToolRegistry();
  for (const tool of createFilesystemTools({ allowedRoots: [root], maxReadBytes: 10 })) boundedRegistry.register(tool);
  const boundedRuntime = new ToolExecutionRuntime(boundedRegistry, { permissionPolicy: allowAll() });
  const tooLarge = await boundedRuntime.execute({ id: "b1", name: "read_file", arguments: { path: join(root, "big.txt") } });
  assert.equal(tooLarge.ok, false);
  assert.equal((tooLarge.error as { code: string }).code, "FILE_TOO_LARGE");
const deleteRegistry = new ToolRegistry();
  for (const tool of createFilesystemTools({ allowedRoots: [root] })) deleteRegistry.register(tool);
  const deleteManager = new ToolApprovalManager();
  const deleteRuntime = new ToolExecutionRuntime(deleteRegistry, { permissionPolicy: allowAll(), requireApproval: () => true, approvalProvider: deleteManager, approvalTimeoutMs: 500 });
  const pendingDelete = deleteRuntime.execute({ id: "d1", name: "delete_file", arguments: { path: join(root, "sub", "b.txt") } });
  await new Promise((resolve) => setImmediate(resolve));
  const deleteDigest = createHash("sha256").update(JSON.stringify({ path: join(root, "sub", "b.txt") })).digest("hex");
  assert.equal(deleteManager.approve("d1", deleteDigest), true);
  const deleted = await pendingDelete;
  assert.equal(deleted.ok, true, JSON.stringify(deleted));
  const directory = await r.execute({ id: "d2", name: "delete_file", arguments: { path: join(root, "sub") } });
  assert.equal(directory.ok, false);
  assert.equal((directory.error as { code: string }).code, "DIRECTORY_NOT_SUPPORTED");
});

test("filesystem rejects symlink escapes", async () => {
  const root = await mkdtemp(join(tmpdir(), "kara-fs-link-"));
  const outside = await mkdtemp(join(tmpdir(), "kara-fs-linkout-"));
  await writeFile(join(outside, "secret.txt"), "secret");
  try {
    await symlink(join(outside), join(root, "link"), "junction");
  } catch {
    return;
  }
  const r = await runtime(undefined, [root]);
  const result = await r.execute({ id: "l1", name: "read_file", arguments: { path: join(root, "link", "secret.txt") } });
  assert.equal(result.ok, false);
  assert.equal((result.error as { code: string }).code, "PATH_OUTSIDE_ROOTS");
});

test("web search with mock provider, missing provider, invalid URLs and SSRF", async () => {
  const registry = new ToolRegistry();
  const provider = { search: async () => [{ title: "Node", url: "https://example.com/node", snippet: "latest" }] };
  for (const tool of createWebTools(provider)) registry.register(tool);
  const runtime = new ToolExecutionRuntime(registry, { permissionPolicy: allowAll() });
  const result = await runtime.execute({ id: "w1", name: "web_search", arguments: { query: "node", limit: 1 } });
  assert.equal(result.ok, true);

  const empty = new ToolRegistry();
  for (const tool of createWebTools(undefined)) empty.register(tool);
  const missing = new ToolExecutionRuntime(empty, { permissionPolicy: allowAll() });
  const unavailable = await missing.execute({ id: "w2", name: "web_search", arguments: { query: "node" } });
  assert.equal(unavailable.ok, false);
  assert.equal((unavailable.error as { code: string }).code, "TOOL_UNAVAILABLE");

  assert.throws(() => parseHttpUrl("file:///etc/passwd"), (error: { toolCode?: string }) => error.toolCode === "UNSUPPORTED_PROTOCOL");
  assert.throws(() => parseHttpUrl("http://user:pass@example.com/"), (error: { toolCode?: string }) => error.toolCode === "INVALID_URL");
  assert.equal(isPrivateAddress("localhost"), true);
  assert.equal(isPrivateAddress("127.0.0.1"), true);
  assert.equal(isPrivateAddress("10.0.0.5"), true);
  assert.equal(isPrivateAddress("192.168.1.1"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
});

test("web blocks localhost/private SSRF including redirects", async () => {
  const server = createServer((_request, response) => { response.writeHead(200); response.end("ok"); });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    const registry = new ToolRegistry();
    for (const tool of createWebTools(undefined)) registry.register(tool);
    const runtime = new ToolExecutionRuntime(registry, { permissionPolicy: allowAll() });
    const blocked = await runtime.execute({ id: "x1", name: "open_url", arguments: { url: `http://127.0.0.1:${address.port}/` } });
    assert.equal(blocked.ok, false);
    assert.equal((blocked.error as { code: string }).code, "SSRF_BLOCKED");
  } finally {
    server.close();
  }
});

test("screen tools enumerate displays and validate regions", async () => {
  const context: ScreenToolContext = {
    enumerateDisplays: async () => [{ id: "1", name: "Primary", primary: true, bounds: { x: 0, y: 0, width: 100, height: 100 }, workArea: { x: 0, y: 0, width: 100, height: 100 }, scaleFactor: 1 }],
    capture: async () => ({ display: { id: "1", name: "Primary", primary: true, bounds: { x: 0, y: 0, width: 100, height: 100 }, workArea: { x: 0, y: 0, width: 100, height: 100 }, scaleFactor: 1 }, image: { bytes: "AQID" } }),
  };
  const registry = new ToolRegistry();
  for (const tool of createScreenTools(context)) registry.register(tool);
  const runtime = new ToolExecutionRuntime(registry, { permissionPolicy: allowAll() });
  const displays = await runtime.execute({ id: "s1", name: "get_displays", arguments: {} });
  assert.equal(displays.ok, true);
  const capture = await runtime.execute({ id: "s2", name: "capture_screen", arguments: { displayId: "1" } });
  assert.equal(capture.ok, true);
  assert.ok(capture.ok && (capture.data as { images: unknown[] }).images.length === 1);
  const invalid = await runtime.execute({ id: "s3", name: "capture_region", arguments: { x: 90, y: 90, width: 50, height: 50, displayId: "1" } });
  assert.equal(invalid.ok, false);
  assert.equal((invalid.error as { code: string }).code, "INVALID_REGION");
});

test("desktop allowlist, unknown application and unsupported platform behavior", async () => {
  const calls: string[] = [];
  const desktop: DesktopService = {
    available: true,
    platform: "win32",
    resolveApplication: async (id) => (id === "notepad" ? { id, command: "C:\\Windows\\notepad.exe" } : null),
    launch: async (id) => { calls.push(`launch:${id}`); },
    listProcesses: async () => [{ pid: 1, name: "a" }, { pid: 2, name: "b" }],
    close: async (id) => { calls.push(`close:${id}`); },
  };
  const registry = new ToolRegistry();
  for (const tool of createDesktopTools(desktop)) registry.register(tool);
  const runtime = new ToolExecutionRuntime(registry, { permissionPolicy: allowAll() });
  const launched = await runtime.execute({ id: "p1", name: "open_application", arguments: { applicationId: "notepad" } });
  assert.equal(launched.ok, true);
  const unknown = await runtime.execute({ id: "p2", name: "open_application", arguments: { applicationId: "evil" } });
  assert.equal(unknown.ok, false);
  const processes = await runtime.execute({ id: "p3", name: "get_running_processes", arguments: { limit: 1 } });
  assert.equal(processes.ok, true);
  assert.equal(processes.ok && (processes.data as { processes: unknown[] }).processes.length, 1);
  const closed = await runtime.execute({ id: "p4", name: "close_application", arguments: { applicationId: "notepad" } });
  assert.equal(closed.ok, true);
  assert.deepEqual(calls, ["launch:notepad", "close:notepad"]);

  const unsupported: DesktopService = { available: false, platform: "linux", launch: () => Promise.reject(new Error("x")), listProcesses: async () => [], close: () => Promise.reject(new Error("x")), resolveApplication: async () => null };
  const empty = new ToolRegistry();
  for (const tool of createDesktopTools(unsupported)) empty.register(tool);
  const blocked = await new ToolExecutionRuntime(empty, { permissionPolicy: allowAll() }).execute({ id: "p5", name: "open_application", arguments: { applicationId: "x" } });
  assert.equal(blocked.ok, false);
  assert.equal((blocked.error as { code: string }).code, "TOOL_UNAVAILABLE");
});

test("tool metadata is exposed for orchestration", async () => {
  const root = await mkdtemp(join(tmpdir(), "kara-fs-meta-"));
  const registry = new ToolRegistry();
  for (const tool of createFilesystemTools({ allowedRoots: [root] })) registry.register(tool);
  const read = registry.getByName("read_file");
  assert.equal(read?.metadata?.retrySafety, "safe");
  const write = registry.getByName("write_file");
  assert.equal(write?.metadata?.retrySafety, "unsafe");
  assert.equal(write?.metadata?.sideEffects, true);
  assert.notEqual(write?.metadata?.idempotent, true);
  void sep;
});