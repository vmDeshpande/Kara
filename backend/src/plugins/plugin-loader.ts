import { realpath, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { InvalidConfigurationError } from "../core/errors/index.js";
import type { Plugin, PluginManifest } from "../core/types/index.js";
import type { PluginDiscoveryIssue, PluginDiscoveryReport } from "./types.js";
import { PluginValidator } from "./plugin-validator.js";

export interface DiscoveredPlugin {
  readonly manifest: PluginManifest;
  readonly directory: string;
  readonly manifestPath: string;
}

export class PluginLoader {
  constructor(
    private readonly pluginDirectories: readonly string[],
    private readonly validator: PluginValidator,
    private readonly manifestFileName = "kara.plugin.json",
  ) {}

  async discoverPlugins(): Promise<{ readonly report: PluginDiscoveryReport; readonly plugins: readonly DiscoveredPlugin[] }> {
    const plugins: DiscoveredPlugin[] = [];
    const issues: PluginDiscoveryIssue[] = [];
    const manifestPaths: string[] = [];

    for (const configuredDirectory of this.pluginDirectories) {
      const root = path.resolve(configuredDirectory);
      try {
        const rootStats = await stat(root);
        if (!rootStats.isDirectory()) throw new Error("Configured plugin location is not a directory.");
        if (await this.hasManifest(root)) manifestPaths.push(path.join(root, this.manifestFileName));
        const children = await readdir(root, { withFileTypes: true });
        for (const child of children) {
          if (child.isDirectory()) {
            const directory = path.join(root, child.name);
            if (await this.hasManifest(directory)) manifestPaths.push(path.join(directory, this.manifestFileName));
          }
        }
      } catch (error) {
        issues.push({
          manifestPath: path.join(root, this.manifestFileName),
          error: new InvalidConfigurationError("plugin-discovery", `Cannot inspect plugin directory '${root}': ${safeErrorMessage(error)}`),
        });
      }
    }

    const seenIds = new Set<string>();
    for (const manifestPath of manifestPaths) {
      try {
        const raw: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
        const manifest = this.validator.validateManifest(raw);
        if (seenIds.has(manifest.id)) {
          throw new InvalidConfigurationError("plugin-discovery", `Duplicate plugin ID '${manifest.id}' was found.`);
        }
        seenIds.add(manifest.id);
        plugins.push({ manifest, directory: path.dirname(manifestPath), manifestPath });
      } catch (error) {
        const pluginId = getCandidatePluginId(error);
        issues.push({
          manifestPath,
          ...(pluginId === undefined ? {} : { pluginId }),
          error: error instanceof InvalidConfigurationError
            ? error
            : new InvalidConfigurationError("plugin-discovery", `Cannot read manifest '${manifestPath}': ${safeErrorMessage(error)}`),
        });
      }
    }

    return {
      plugins,
      report: { discovered: plugins.map(({ manifest }) => manifest), issues },
    };
  }

  async loadPlugin(discovered: DiscoveredPlugin): Promise<Plugin> {
    const root = await realpath(discovered.directory);
    const entryPoint = path.resolve(root, discovered.manifest.entryPoint);
    const entryRealPath = await realpath(entryPoint);
    const relative = path.relative(root, entryRealPath);
    if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new InvalidConfigurationError("plugin-entry-point", `Plugin '${discovered.manifest.id}' entry point resolves outside its plugin directory.`);
    }
    const entryStats = await stat(entryRealPath);
    if (!entryStats.isFile()) {
      throw new InvalidConfigurationError("plugin-entry-point", `Plugin '${discovered.manifest.id}' entry point is not a file.`);
    }

    const imported: unknown = await import(pathToFileURL(entryRealPath).href);
    const moduleValue = imported as { default?: unknown; plugin?: unknown };
    const candidate = moduleValue.default ?? moduleValue.plugin;
    if (!isPlugin(candidate)) {
      throw new InvalidConfigurationError("plugin-entry-point", `Plugin '${discovered.manifest.id}' entry point must export a Plugin as default or 'plugin'.`);
    }
    assertMetadataMatches(discovered.manifest, candidate);
    return candidate;
  }

  private async hasManifest(directory: string): Promise<boolean> {
    try {
      const details = await stat(path.join(directory, this.manifestFileName));
      return details.isFile();
    } catch {
      return false;
    }
  }
}

function isPlugin(value: unknown): value is Plugin {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<Plugin>;
  return typeof candidate.metadata === "object" && candidate.metadata !== null
    && typeof candidate.initialize === "function"
    && typeof candidate.dispose === "function"
    && typeof candidate.healthCheck === "function";
}

function assertMetadataMatches(manifest: PluginManifest, plugin: Plugin): void {
  const metadata = plugin.metadata;
  const sameCapabilities = metadata.capabilities.length === manifest.capabilities.length
    && metadata.capabilities.every((capability, index) => capability === manifest.capabilities[index]);
  if (metadata.id !== manifest.id || metadata.name !== manifest.name || metadata.version !== manifest.version
    || metadata.description !== manifest.description || metadata.category !== manifest.category || !sameCapabilities) {
    throw new InvalidConfigurationError("plugin-entry-point", `Plugin '${manifest.id}' runtime metadata does not match its manifest.`);
  }
}

function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error.";
}

function getCandidatePluginId(error: unknown): string | undefined {
  if (!(error instanceof InvalidConfigurationError)) return undefined;
  const match = /Plugin '([^']+)'/.exec(error.message);
  return match?.[1];
}
