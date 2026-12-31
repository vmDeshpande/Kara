import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Plugin, PluginManifest } from "../src/core/types/index.js";
import { PluginDependencyResolver } from "../src/plugins/dependency-resolver.js";
import { PluginManager } from "../src/plugins/plugin-manager.js";
import { PluginRegistry } from "../src/plugins/plugin-registry.js";
import { AllowlistedPluginPermissionPolicy } from "../src/plugins/permissions.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  delete (globalThis as { __karaTrace?: string[] }).__karaTrace;
  delete (globalThis as { __karaFail?: string }).__karaFail;
  delete (globalThis as { __karaDisposeFail?: string }).__karaDisposeFail;
  delete (globalThis as { __karaHang?: string }).__karaHang;
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

test("registry registers, retrieves, filters, unregisters and rejects duplicate IDs", () => {
  const registry = new PluginRegistry();
  const tool = runtimePlugin("registry.tool", "tool", ["tool_calling"]);
  registry.register(tool);
  assert.equal(registry.get(tool.metadata.id), tool);
  assert.equal(registry.has(tool.metadata.id), true);
  assert.equal(registry.byCategory("tool").length, 1);
  assert.equal(registry.byCapability("tool_calling").length, 1);
  assert.throws(() => registry.register(tool), /already registered/);
  assert.equal(registry.unregister(tool.metadata.id), true);
  assert.equal(registry.has(tool.metadata.id), false);
});

test("discovery validates manifests without executing entry points until initialization", async () => {
  const directory = await temporaryDirectory();
  await addPlugin(directory, manifest("safe.plugin"));
  const manager = new PluginManager({ pluginDirectories: [directory] });
  const discovered = await manager.discoverPlugins();

  assert.equal(discovered.issues.length, 0);
  assert.equal(discovered.discovered.length, 1);
  assert.equal((globalThis as { __karaTrace?: string[] }).__karaTrace, undefined);
  assert.equal(manager.listPlugins()[0]?.state, "VALIDATING");

  await manager.initializePlugin("safe.plugin");
  assert.deepEqual((globalThis as { __karaTrace?: string[] }).__karaTrace, ["loaded:safe.plugin", "init:safe.plugin"]);
});

test("discovery rejects invalid manifest shape and unsafe entry paths", async () => {
  const directory = await temporaryDirectory();
  const invalidDirectory = path.join(directory, "invalid");
  await mkdir(invalidDirectory);
  await writeFile(path.join(invalidDirectory, "kara.plugin.json"), JSON.stringify({ ...manifest("bad.plugin"), entryPoint: "../outside.js" }));
  const manager = new PluginManager({ pluginDirectories: [directory] });
  const report = await manager.discoverPlugins();
  assert.equal(report.discovered.length, 0);
  assert.equal(report.issues.length, 1);
  assert.match(report.issues[0]?.error.message ?? "", /entry point/i);
});

test("permission declarations require an explicit allowlist", async () => {
  const directory = await temporaryDirectory();
  const permitted = manifest("permission.plugin", { requiredPermissions: ["network:outbound"] });
  await addPlugin(directory, permitted);
  const deniedManager = new PluginManager({ pluginDirectories: [directory] });
  assert.equal((await deniedManager.discoverPlugins()).issues.length, 1);

  const allowedManager = new PluginManager({
    pluginDirectories: [directory],
    permissionPolicy: new AllowlistedPluginPermissionPolicy(new Map([
      ["permission.plugin", new Set(["network:outbound"])],
    ])),
  });
  assert.equal((await allowedManager.discoverPlugins()).issues.length, 0);
});

test("dependency resolver orders dependencies and reports missing, optional, version and cycle cases", () => {
  const dependency = manifest("dep");
  const dependent = manifest("app", {
    requiredDependencies: [{ id: "dep", version: "1.0.0" }],
    optionalDependencies: [{ id: "optional" }],
  });
  const resolver = new PluginDependencyResolver();
  const report = resolver.resolve([dependent, dependency]);
  assert.deepEqual(report.initializationOrder, ["dep", "app"]);
  assert.deepEqual(report.disposalOrder, ["app", "dep"]);
  assert.equal(report.issues[0]?.kind, "missing-optional");
  assert.equal(report.valid, true);

  const missing = resolver.resolve([manifest("missing.user", { requiredDependencies: [{ id: "absent" }] })]);
  assert.equal(missing.blockedPluginIds.includes("missing.user"), true);
  assert.equal(missing.issues[0]?.kind, "missing-required");

  const mismatch = resolver.resolve([manifest("version.user", { requiredDependencies: [{ id: "dep", version: "2.0.0" }] }), dependency]);
  assert.equal(mismatch.issues.some((issue) => issue.kind === "version-mismatch" && issue.blocking), true);

  const cycle = resolver.resolve([
    manifest("cycle.a", { requiredDependencies: [{ id: "cycle.b" }] }),
    manifest("cycle.b", { requiredDependencies: [{ id: "cycle.a" }] }),
  ]);
  assert.equal(cycle.cycles.length, 1);
  assert.deepEqual(new Set(cycle.blockedPluginIds), new Set(["cycle.a", "cycle.b"]));
});

test("initialization follows dependency order and capabilities only appear after activation", async () => {
  const directory = await temporaryDirectory();
  await addPlugin(directory, manifest("dependency"));
  await addPlugin(directory, manifest("dependent", { requiredDependencies: [{ id: "dependency" }] }));
  const manager = new PluginManager({ pluginDirectories: [directory] });
  await manager.discoverPlugins();
  assert.deepEqual(manager.capabilities.findProviders("conversation"), []);

  const report = await manager.initializeAll();
  assert.deepEqual(report.initialized, ["dependency", "dependent"]);
  assert.deepEqual((globalThis as { __karaTrace?: string[] }).__karaTrace, [
    "loaded:dependency", "init:dependency", "loaded:dependent", "init:dependent",
  ]);
  assert.deepEqual(manager.capabilities.findProviders("conversation"), ["dependency", "dependent"]);
});

test("missing required dependencies block initialization while optional dependencies may be absent", async () => {
  const directory = await temporaryDirectory();
  await addPlugin(directory, manifest("blocked", { requiredDependencies: [{ id: "missing" }] }));
  await addPlugin(directory, manifest("optional.user", { optionalDependencies: [{ id: "missing" }] }));
  const manager = new PluginManager({ pluginDirectories: [directory] });
  await manager.discoverPlugins();
  const report = await manager.initializeAll();
  assert.equal(manager.getPlugin("blocked"), undefined);
  assert.equal(manager.getPlugin("optional.user") !== undefined, true);
  assert.equal(report.skipped.includes("blocked"), true);
  assert.equal(manager.listPlugins().find((record) => record.metadata.id === "blocked")?.state, "FAILED");
});

test("initialization failures are isolated and produce failure events", async () => {
  const directory = await temporaryDirectory();
  await addPlugin(directory, manifest("fails"));
  await addPlugin(directory, manifest("works"));
  (globalThis as { __karaFail?: string }).__karaFail = "fails";
  const manager = new PluginManager({ pluginDirectories: [directory] });
  const failedEvents: string[] = [];
  manager.events.on("plugin.failed", ({ pluginId }) => failedEvents.push(pluginId));
  await manager.discoverPlugins();
  const report = await manager.initializeAll();
  assert.equal(report.failed.length, 1);
  assert.deepEqual(failedEvents, ["fails"]);
  assert.equal(manager.listPlugins().find((record) => record.metadata.id === "works")?.state, "ACTIVE");
  assert.deepEqual(manager.capabilities.findProviders("conversation"), ["works"]);
});

test("lifecycle events are emitted and listener failures cannot interrupt manager work", async () => {
  const directory = await temporaryDirectory();
  await addPlugin(directory, manifest("events"));
  const manager = new PluginManager({ pluginDirectories: [directory] });
  const events: string[] = [];
  manager.events.on("plugin.discovered", () => { events.push("discovered"); throw new Error("listener fault"); });
  manager.events.on("plugin.validated", () => events.push("validated"));
  manager.events.on("plugin.registered", () => events.push("registered"));
  manager.events.on("plugin.initializing", () => events.push("initializing"));
  manager.events.on("plugin.activated", () => events.push("activated"));
  manager.events.on("plugin.disposing", () => events.push("disposing"));
  manager.events.on("plugin.disposed", () => events.push("disposed"));
  await manager.discoverPlugins();
  await manager.initializePlugin("events");
  const unloaded = await manager.unloadPlugin("events");
  assert.deepEqual(unloaded.failed, []);
  assert.deepEqual(events, ["discovered", "validated", "registered", "initializing", "activated", "disposing", "disposed"]);
  assert.equal(manager.events.getListenerFailures().length, 1);
});

test("unloading a dependency disposes active dependents first and removes capabilities", async () => {
  const directory = await temporaryDirectory();
  await addPlugin(directory, manifest("base"));
  await addPlugin(directory, manifest("child", { requiredDependencies: [{ id: "base" }] }));
  await addPlugin(directory, manifest("grandchild", { requiredDependencies: [{ id: "child" }] }));
  const manager = new PluginManager({ pluginDirectories: [directory] });
  await manager.discoverPlugins();
  await manager.initializeAll();
  const unloaded = await manager.unloadPlugin("base");
  assert.deepEqual(unloaded.disposed, ["grandchild", "child", "base"]);
  assert.deepEqual((globalThis as { __karaTrace?: string[] }).__karaTrace?.slice(-3), [
    "dispose:grandchild", "dispose:child", "dispose:base",
  ]);
  assert.deepEqual(manager.capabilities.findProviders("conversation"), []);
});

test("unloadAll gracefully disposes plugins and reports disposal failures", async () => {
  const directory = await temporaryDirectory();
  await addPlugin(directory, manifest("shutdown.one"));
  await addPlugin(directory, manifest("shutdown.two"));
  const manager = new PluginManager({ pluginDirectories: [directory] });
  await manager.discoverPlugins();
  await manager.initializeAll();
  (globalThis as { __karaDisposeFail?: string }).__karaDisposeFail = "shutdown.two";
  const report = await manager.unloadAll();
  assert.equal(report.disposed.length, 1);
  assert.equal(report.failed.length, 1);
  assert.equal(report.failed[0]?.pluginId, "shutdown.two");
  assert.equal(manager.listPlugins().find((record) => record.metadata.id === "shutdown.one")?.state, "DISPOSED");
  assert.equal(manager.listPlugins().find((record) => record.metadata.id === "shutdown.two")?.state, "FAILED");
});

test("initialization timeout marks the plugin failed and allows other plugins to proceed", async () => {
  const directory = await temporaryDirectory();
  await addPlugin(directory, manifest("hang"));
  await addPlugin(directory, manifest("after.hang"));
  (globalThis as { __karaHang?: string }).__karaHang = "hang";
  const manager = new PluginManager({ pluginDirectories: [directory], initializationTimeoutMs: 5 });
  await manager.discoverPlugins();
  const report = await manager.initializeAll();
  assert.equal(report.failed.some(({ pluginId, error }) => pluginId === "hang" && error.code === "TIMEOUT"), true);
  assert.equal(manager.listPlugins().find((record) => record.metadata.id === "hang")?.state, "FAILED");
  assert.equal(manager.listPlugins().find((record) => record.metadata.id === "after.hang")?.state, "ACTIVE");
});

test("runtime registration rejects duplicate IDs and enforces lifecycle transitions", () => {
  const manager = new PluginManager();
  const plugin = runtimePlugin("runtime", "tool", ["tool_calling"]);
  manager.registerPlugin(plugin);
  assert.throws(() => manager.registerPlugin(plugin), /already registered/);
  assert.equal(manager.listPlugins()[0]?.state, "VALIDATING");
});

function manifest(id: string, overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id,
    name: id,
    version: "1.0.0",
    description: `Plugin ${id}`,
    category: "tool",
    capabilities: ["conversation"],
    entryPoint: "index.mjs",
    requiredDependencies: [],
    optionalDependencies: [],
    requiredPermissions: [],
    ...overrides,
  };
}

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "kara-plugin-manager-"));
  temporaryDirectories.push(directory);
  return directory;
}

async function addPlugin(root: string, pluginManifest: PluginManifest): Promise<void> {
  const directory = path.join(root, pluginManifest.id);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "kara.plugin.json"), JSON.stringify(pluginManifest), "utf8");
  const metadata = JSON.stringify({
    id: pluginManifest.id,
    name: pluginManifest.name,
    version: pluginManifest.version,
    description: pluginManifest.description,
    category: pluginManifest.category,
    capabilities: pluginManifest.capabilities,
  });
  await writeFile(path.join(directory, "index.mjs"), `
const trace = globalThis.__karaTrace ??= [];
trace.push("loaded:${pluginManifest.id}");
export default {
  metadata: ${metadata},
  initialize: async () => { trace.push("init:${pluginManifest.id}"); if (globalThis.__karaFail === "${pluginManifest.id}") throw new Error("intentional init failure"); if (globalThis.__karaHang === "${pluginManifest.id}") await new Promise(() => {}); },
  dispose: async () => { trace.push("dispose:${pluginManifest.id}"); if (globalThis.__karaDisposeFail === "${pluginManifest.id}") throw new Error("intentional dispose failure"); },
  healthCheck: async () => ({ status: "healthy", checkedAt: new Date() }),
};
`, "utf8");
}

function runtimePlugin(id: string, category: Plugin["metadata"]["category"], capabilities: readonly string[]): Plugin {
  return {
    metadata: { id, name: id, version: "1.0.0", description: id, category, capabilities },
    initialize: async () => undefined,
    dispose: async () => undefined,
    healthCheck: async () => ({ status: "healthy", checkedAt: new Date() }),
  };
}
