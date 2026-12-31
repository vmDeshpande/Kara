import { InvalidConfigurationError, KaraError, OperationTimeoutError, PluginInitializationError } from "../core/errors/index.js";
import type { Plugin, PluginManifest, PluginMetadata } from "../core/types/index.js";
import { CapabilityRegistry } from "./capability-registry.js";
import { PluginDependencyResolver } from "./dependency-resolver.js";
import { PluginEventBus } from "./events.js";
import { PluginLoader, type DiscoveredPlugin } from "./plugin-loader.js";
import { PluginRegistry } from "./plugin-registry.js";
import { AllowlistedPluginPermissionPolicy, type PluginPermissionPolicy } from "./permissions.js";
import { PluginValidator } from "./plugin-validator.js";
import type { DependencyResolutionReport, InitializationFailure, InitializationReport, PluginDiscoveryIssue, PluginDiscoveryReport, PluginRecord, UnloadFailure, UnloadReport } from "./types.js";

export interface PluginManagerOptions {
  readonly pluginDirectories?: readonly string[];
  readonly permissionPolicy?: PluginPermissionPolicy;
  readonly initializationTimeoutMs?: number;
  readonly disposalTimeoutMs?: number;
  readonly manifestFileName?: string;
}

export class PluginManager {
  readonly registry = new PluginRegistry();
  readonly capabilities = new CapabilityRegistry();
  readonly events = new PluginEventBus();
  readonly #loader: PluginLoader;
  readonly #validator: PluginValidator;
  readonly #resolver = new PluginDependencyResolver();
  readonly #discovered = new Map<string, DiscoveredPlugin>();
  readonly #initializationTimeoutMs: number;
  readonly #disposalTimeoutMs: number;

  constructor(options: PluginManagerOptions = {}) {
    this.#validator = new PluginValidator(options.permissionPolicy ?? new AllowlistedPluginPermissionPolicy());
    this.#loader = new PluginLoader(options.pluginDirectories ?? [], this.#validator, options.manifestFileName);
    this.#initializationTimeoutMs = options.initializationTimeoutMs ?? 30_000;
    this.#disposalTimeoutMs = options.disposalTimeoutMs ?? 10_000;
  }

  async discoverPlugins(): Promise<PluginDiscoveryReport> {
    const { report, plugins } = await this.#loader.discoverPlugins();
    const issues: PluginDiscoveryIssue[] = [...report.issues];
    for (const discovered of plugins) {
      try {
        this.registry.registerManifest(discovered.manifest, discovered.directory);
        this.registry.transition(discovered.manifest.id, "VALIDATING");
        this.#discovered.set(discovered.manifest.id, discovered);
        this.events.emit("plugin.discovered", { manifest: discovered.manifest });
        this.events.emit("plugin.validated", { manifest: discovered.manifest, metadata: discovered.manifest });
        this.events.emit("plugin.registered", { metadata: discovered.manifest });
      } catch (error) {
        issues.push({
          manifestPath: discovered.manifestPath,
          pluginId: discovered.manifest.id,
          error: normalizeError(error, "plugin-registration", discovered.manifest.id),
        });
      }
    }
    return { discovered: plugins.map(({ manifest }) => manifest), issues };
  }

  registerPlugin(plugin: Plugin, manifest?: PluginManifest): void {
    const metadata = this.#validator.validateMetadata(plugin.metadata);
    if (manifest) {
      const validatedManifest = this.#validator.validateManifest(manifest);
      assertMetadataMatches(validatedManifest, metadata);
    }
    this.registry.register(plugin, manifest === undefined ? {} : { manifest });
    this.registry.transition(metadata.id, "VALIDATING");
    this.events.emit("plugin.validated", {
      metadata,
      ...(manifest === undefined ? {} : { manifest }),
    });
    this.events.emit("plugin.registered", { metadata });
  }

  async initializePlugin(pluginId: string): Promise<Plugin> {
    const record = this.registry.getRecord(pluginId);
    if (!record) throw new InvalidConfigurationError("plugin-manager", `Plugin '${pluginId}' is not registered.`);
    if (record.state === "ACTIVE" && record.plugin) return record.plugin;
    const dependencyReport = this.resolveDependencies();
    if (dependencyReport.blockedPluginIds.includes(pluginId)) {
      const error = new InvalidConfigurationError("plugin-dependencies", dependencyMessage(pluginId, dependencyReport));
      this.failRecord(pluginId, error);
      throw error;
    }
    await this.initializeResolved(pluginId, new Set());
    const initialized = this.registry.get(pluginId);
    if (!initialized) throw new InvalidConfigurationError("plugin-manager", `Plugin '${pluginId}' did not produce a runtime instance.`);
    return initialized;
  }

  async initializeAll(): Promise<InitializationReport> {
    const dependencyResolution = this.resolveDependencies();
    const initialized: string[] = [];
    const failed: InitializationFailure[] = [];
    const skipped: string[] = [];

    for (const pluginId of dependencyResolution.blockedPluginIds) {
      const error = new InvalidConfigurationError("plugin-dependencies", dependencyMessage(pluginId, dependencyResolution));
      this.failRecord(pluginId, error);
      failed.push({ pluginId, error });
      skipped.push(pluginId);
    }

    for (const pluginId of dependencyResolution.initializationOrder) {
      const before = this.registry.getRecord(pluginId)?.state;
      if (before === "ACTIVE") continue;
      try {
        await this.initializeResolved(pluginId, new Set());
        if (this.registry.getRecord(pluginId)?.state === "ACTIVE") initialized.push(pluginId);
      } catch (error) {
        const normalized = normalizeError(error, "plugin-manager", pluginId);
        failed.push({ pluginId, error: normalized });
      }
    }
    return { initialized, failed, skipped, dependencyResolution };
  }

  async unloadPlugin(pluginId: string): Promise<UnloadReport> {
    if (!this.registry.has(pluginId)) {
      return { disposed: [], failed: [{ pluginId, error: new InvalidConfigurationError("plugin-manager", `Plugin '${pluginId}' is not registered.`) }] };
    }
    const resolution = this.resolveDependencies();
    const impacted = this.collectActiveDependents(pluginId);
    const order = [...resolution.disposalOrder.filter((id) => impacted.has(id)), ...[...impacted].filter((id) => !resolution.disposalOrder.includes(id))];
    const disposed: string[] = [];
    const failed: UnloadFailure[] = [];
    for (const id of order) {
      const result = await this.disposeOne(id);
      if (result) failed.push({ pluginId: id, error: result });
      else disposed.push(id);
    }
    return { disposed, failed };
  }

  async unloadAll(): Promise<UnloadReport> {
    const resolution = this.resolveDependencies();
    const order = [
      ...resolution.disposalOrder,
      ...this.registry.list().map(({ metadata }) => metadata.id).reverse().filter((id) => !resolution.disposalOrder.includes(id)),
    ];
    const disposed: string[] = [];
    const failed: UnloadFailure[] = [];
    for (const pluginId of order) {
      const result = await this.disposeOne(pluginId);
      if (result) failed.push({ pluginId, error: result });
      else disposed.push(pluginId);
    }
    return { disposed, failed };
  }

  getPlugin(pluginId: string): Plugin | undefined {
    return this.registry.get(pluginId);
  }

  listPlugins(): readonly PluginRecord[] {
    return this.registry.list();
  }

  resolveDependencies(): DependencyResolutionReport {
    return this.#resolver.resolve(this.registry.list().map((record) => asResolverManifest(record)));
  }

  private async initializeResolved(pluginId: string, visiting: Set<string>): Promise<void> {
    const record = this.registry.getRecord(pluginId);
    if (!record) throw new InvalidConfigurationError("plugin-dependencies", `Required dependency '${pluginId}' is not registered.`);
    if (record.state === "ACTIVE") return;
    if (record.state === "FAILED" || record.state === "DISPOSING" || record.state === "DISPOSED") {
      throw new InvalidConfigurationError("plugin-dependencies", `Plugin '${pluginId}' is in state ${record.state} and cannot initialize.`);
    }
    if (visiting.has(pluginId)) throw new InvalidConfigurationError("plugin-dependencies", `Circular dependency detected while initializing '${pluginId}'.`);
    visiting.add(pluginId);
    try {
      for (const dependency of record.manifest?.requiredDependencies ?? []) {
        await this.initializeDependency(pluginId, dependency.id, dependency.version, visiting, true);
      }
      for (const dependency of record.manifest?.optionalDependencies ?? []) {
        const dependencyRecord = this.registry.getRecord(dependency.id);
        if (!dependencyRecord || (dependency.version !== undefined && dependency.version !== dependencyRecord.metadata.version)) continue;
        try {
          await this.initializeDependency(pluginId, dependency.id, dependency.version, visiting, false);
        } catch (error) {
          // The optional dependency already emitted a failure event; the dependent can still start.
          if (!(error instanceof Error)) throw error;
        }
      }
    } catch (error) {
      visiting.delete(pluginId);
      const failure = normalizeError(error, "plugin-dependencies", pluginId);
      this.failRecord(pluginId, failure);
      throw failure;
    }

    visiting.delete(pluginId);
    const current = this.registry.getRecord(pluginId);
    if (!current) throw new InvalidConfigurationError("plugin-manager", `Plugin '${pluginId}' disappeared during initialization.`);
    if (current.state === "VALIDATING") {
      this.registry.transition(pluginId, "INITIALIZING");
      this.events.emit("plugin.initializing", { pluginId, state: "INITIALIZING" });
    }
    try {
      let plugin = this.registry.get(pluginId);
      if (!plugin) {
        const discovered = this.#discovered.get(pluginId);
        if (!discovered) throw new InvalidConfigurationError("plugin-manager", `No approved entry point is available for '${pluginId}'.`);
        plugin = await this.#loader.loadPlugin(discovered);
        this.registry.attach(pluginId, plugin);
      }
      await withTimeout(plugin.initialize(), this.#initializationTimeoutMs, "plugin", "initialize", pluginId);
      this.registry.transition(pluginId, "ACTIVE");
      const activeRecord = this.registry.getRecord(pluginId);
      if (activeRecord) this.capabilities.activate(activeRecord);
      this.events.emit("plugin.activated", { metadata: plugin.metadata, state: "ACTIVE" });
    } catch (error) {
      const failure = error instanceof KaraError
        ? error
        : new PluginInitializationError(pluginId, `Plugin '${pluginId}' initialization failed: ${safeErrorMessage(error)}`);
      this.failRecord(pluginId, failure);
      throw failure;
    }
  }

  private async initializeDependency(
    dependentId: string,
    dependencyId: string,
    requiredVersion: string | undefined,
    visiting: Set<string>,
    required: boolean,
  ): Promise<void> {
    const dependency = this.registry.getRecord(dependencyId);
    if (!dependency) {
      if (required) throw new InvalidConfigurationError("plugin-dependencies", `Plugin '${dependentId}' requires missing dependency '${dependencyId}'.`);
      return;
    }
    if (requiredVersion !== undefined && dependency.metadata.version !== requiredVersion) {
      if (required) throw new InvalidConfigurationError("plugin-dependencies", `Plugin '${dependentId}' requires '${dependencyId}' version ${requiredVersion}; found ${dependency.metadata.version}.`);
      return;
    }
    try {
      await this.initializeResolved(dependencyId, visiting);
    } catch (error) {
      if (required) throw error;
    }
  }

  private async disposeOne(pluginId: string): Promise<KaraError | undefined> {
    const record = this.registry.getRecord(pluginId);
    if (!record || record.state === "DISPOSED") return undefined;
    try {
      if (record.state !== "DISPOSING") {
        this.registry.transition(pluginId, "DISPOSING");
        this.capabilities.deactivate(pluginId);
        this.events.emit("plugin.disposing", { pluginId, state: "DISPOSING" });
      }
      if (record.plugin) {
        await withTimeout(record.plugin.dispose(), this.#disposalTimeoutMs, "plugin", "dispose", pluginId);
      }
      this.registry.transition(pluginId, "DISPOSED");
      this.events.emit("plugin.disposed", { pluginId, state: "DISPOSED" });
      return undefined;
    } catch (error) {
      const failure = normalizeError(error, "plugin-disposal", pluginId);
      const current = this.registry.getRecord(pluginId);
      if (current?.state === "DISPOSING") this.registry.transition(pluginId, "FAILED", failure);
      this.capabilities.deactivate(pluginId);
      this.events.emit("plugin.failed", { pluginId, error: failure, state: "FAILED" });
      return failure;
    }
  }

  private failRecord(pluginId: string, error: KaraError): void {
    const current = this.registry.getRecord(pluginId);
    if (!current || current.state === "FAILED" || current.state === "DISPOSED" || current.state === "DISPOSING") return;
    this.registry.transition(pluginId, "FAILED", error);
    this.capabilities.deactivate(pluginId);
    this.events.emit("plugin.failed", { pluginId, error, state: "FAILED" });
  }

  private collectActiveDependents(pluginId: string): Set<string> {
    const impacted = new Set<string>([pluginId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const record of this.registry.list()) {
        if (record.state !== "ACTIVE" || impacted.has(record.metadata.id)) continue;
        const dependencies = [
          ...(record.manifest?.requiredDependencies ?? []),
          ...(record.manifest?.optionalDependencies ?? []),
        ];
        if (dependencies.some(({ id }) => impacted.has(id))) {
          impacted.add(record.metadata.id);
          changed = true;
        }
      }
    }
    return impacted;
  }
}

function asResolverManifest(record: PluginRecord): PluginManifest {
  return record.manifest ?? {
    ...record.metadata,
    entryPoint: "runtime.js",
    requiredDependencies: [],
    optionalDependencies: [],
    requiredPermissions: [],
  };
}

function assertMetadataMatches(manifest: PluginManifest, metadata: PluginMetadata): void {
  if (manifest.id !== metadata.id || manifest.name !== metadata.name || manifest.version !== metadata.version
    || manifest.description !== metadata.description || manifest.category !== metadata.category
    || manifest.capabilities.length !== metadata.capabilities.length
    || manifest.capabilities.some((capability, index) => capability !== metadata.capabilities[index])) {
    throw new InvalidConfigurationError("plugin-registration", `Plugin '${manifest.id}' metadata does not match its manifest.`);
  }
}

function dependencyMessage(pluginId: string, report: DependencyResolutionReport): string {
  const issues = report.issues.filter((issue) => issue.pluginId === pluginId && issue.blocking);
  const cycle = report.cycles.find((candidate) => candidate.includes(pluginId));
  if (cycle) return `Plugin '${pluginId}' is blocked by circular dependency: ${cycle.join(" -> ")}.`;
  return issues.length > 0
    ? `Plugin '${pluginId}' has unresolved dependencies: ${issues.map((issue) => `${issue.kind} '${issue.dependencyId}'`).join(", ")}.`
    : `Plugin '${pluginId}' is blocked by a dependency that could not be resolved.`;
}

function normalizeError(error: unknown, component: string, resourceId: string): KaraError {
  if (error instanceof InvalidConfigurationError || error instanceof PluginInitializationError || error instanceof OperationTimeoutError) return error;
  return new InvalidConfigurationError(component, `${resourceId}: ${safeErrorMessage(error)}`);
}

function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error.";
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  component: string,
  action: string,
  resourceId: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new OperationTimeoutError(component, action, resourceId)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
