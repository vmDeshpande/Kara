export type PluginId = string;

export const PLUGIN_CATEGORIES = ["model", "tool", "memory", "vision", "voice"] as const;
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

export const PLUGIN_LIFECYCLE_STATES = [
  "DISCOVERED",
  "VALIDATING",
  "INITIALIZING",
  "ACTIVE",
  "FAILED",
  "DISPOSING",
  "DISPOSED",
] as const;
export type PluginLifecycleState = (typeof PLUGIN_LIFECYCLE_STATES)[number];

export interface PluginMetadata {
  readonly id: PluginId;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly category: PluginCategory;
  readonly capabilities: readonly string[];
}

export type PluginHealthStatus = "healthy" | "degraded" | "unhealthy";

export interface PluginHealth {
  readonly status: PluginHealthStatus;
  readonly checkedAt: Date;
  readonly message?: string;
}

export interface Plugin {
  readonly metadata: PluginMetadata;
  initialize(): Promise<void>;
  dispose(): Promise<void>;
  healthCheck(): Promise<PluginHealth>;
}

export interface PluginDependency {
  readonly id: PluginId;
  /** Exact semantic version. Range syntax is intentionally not supported yet. */
  readonly version?: string;
}

export interface PluginManifest extends PluginMetadata {
  readonly entryPoint: string;
  readonly requiredDependencies: readonly PluginDependency[];
  readonly optionalDependencies: readonly PluginDependency[];
  readonly requiredPermissions: readonly string[];
}
