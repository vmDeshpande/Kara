import type { PluginManifest } from "../core/types/index.js";
import type { DependencyResolutionIssue, DependencyResolutionReport } from "./types.js";

export class PluginDependencyResolver {
  resolve(manifests: readonly PluginManifest[]): DependencyResolutionReport {
    const byId = new Map(manifests.map((manifest) => [manifest.id, manifest]));
    const issues: DependencyResolutionIssue[] = [];
    const blocked = new Set<string>();
    const edges = new Map<string, Set<string>>();

    for (const manifest of manifests) {
      const dependencies = [
        ...manifest.requiredDependencies.map((dependency) => ({ dependency, required: true })),
        ...manifest.optionalDependencies.map((dependency) => ({ dependency, required: false })),
      ];
      for (const { dependency, required } of dependencies) {
        const found = byId.get(dependency.id);
        if (!found) {
          issues.push({
            pluginId: manifest.id,
            dependencyId: dependency.id,
            kind: required ? "missing-required" : "missing-optional",
            blocking: required,
          });
          if (required) blocked.add(manifest.id);
          continue;
        }
        if (dependency.version !== undefined && dependency.version !== found.version) {
          issues.push({
            pluginId: manifest.id,
            dependencyId: dependency.id,
            kind: "version-mismatch",
            expectedVersion: dependency.version,
            actualVersion: found.version,
            blocking: required,
          });
          if (required) blocked.add(manifest.id);
          continue;
        }
        const requirements = edges.get(manifest.id) ?? new Set<string>();
        requirements.add(dependency.id);
        edges.set(manifest.id, requirements);
      }
    }

    const cycles = findCycles(byId, edges);
    for (const cycle of cycles) cycle.forEach((pluginId) => blocked.add(pluginId));
    propagateBlocked(blocked, edges);

    const initializationOrder: string[] = [];
    const visited = new Set<string>();
    const addInDependencyOrder = (pluginId: string): void => {
      if (visited.has(pluginId) || blocked.has(pluginId)) return;
      visited.add(pluginId);
      for (const dependencyId of edges.get(pluginId) ?? []) addInDependencyOrder(dependencyId);
      initializationOrder.push(pluginId);
    };
    for (const manifest of manifests) addInDependencyOrder(manifest.id);

    return {
      valid: issues.every((issue) => !issue.blocking) && cycles.length === 0,
      initializationOrder,
      disposalOrder: [...initializationOrder].reverse(),
      blockedPluginIds: [...blocked],
      issues,
      cycles,
    };
  }
}

function findCycles(
  manifests: ReadonlyMap<string, PluginManifest>,
  edges: ReadonlyMap<string, ReadonlySet<string>>,
): string[][] {
  const completed = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const cycleKeys = new Set<string>();

  const visit = (pluginId: string): void => {
    const stackIndex = stack.indexOf(pluginId);
    if (stackIndex >= 0) {
      const cycle = [...stack.slice(stackIndex), pluginId];
      const key = [...new Set(cycle)].sort().join("|");
      if (!cycleKeys.has(key)) {
        cycleKeys.add(key);
        cycles.push(cycle);
      }
      return;
    }
    if (completed.has(pluginId) || !manifests.has(pluginId)) return;
    stack.push(pluginId);
    for (const dependencyId of edges.get(pluginId) ?? []) visit(dependencyId);
    stack.pop();
    completed.add(pluginId);
  };

  for (const pluginId of manifests.keys()) visit(pluginId);
  return cycles;
}

function propagateBlocked(blocked: Set<string>, edges: ReadonlyMap<string, ReadonlySet<string>>): void {
  let changed = true;
  while (changed) {
    changed = false;
    for (const [pluginId, dependencies] of edges) {
      if (!blocked.has(pluginId) && [...dependencies].some((dependencyId) => blocked.has(dependencyId))) {
        blocked.add(pluginId);
        changed = true;
      }
    }
  }
}
