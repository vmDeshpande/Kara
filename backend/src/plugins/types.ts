import type { Plugin, PluginLifecycleState, PluginManifest, PluginMetadata } from "../core/types/index.js";
import type { KaraError } from "../core/errors/index.js";

export interface PluginRecord {
  readonly metadata: PluginMetadata;
  readonly manifest?: PluginManifest;
  readonly plugin?: Plugin;
  readonly pluginDirectory?: string;
  readonly state: PluginLifecycleState;
  readonly error?: KaraError;
}

export interface PluginDiscoveryIssue {
  readonly manifestPath: string;
  readonly pluginId?: string;
  readonly error: KaraError;
}

export interface PluginDiscoveryReport {
  readonly discovered: readonly PluginManifest[];
  readonly issues: readonly PluginDiscoveryIssue[];
}

export interface DependencyResolutionIssue {
  readonly pluginId: string;
  readonly dependencyId: string;
  readonly kind: "missing-required" | "missing-optional" | "version-mismatch";
  readonly blocking: boolean;
  readonly expectedVersion?: string;
  readonly actualVersion?: string;
}

export interface DependencyResolutionReport {
  readonly valid: boolean;
  readonly initializationOrder: readonly string[];
  readonly disposalOrder: readonly string[];
  readonly blockedPluginIds: readonly string[];
  readonly issues: readonly DependencyResolutionIssue[];
  readonly cycles: readonly (readonly string[])[];
}

export interface InitializationFailure {
  readonly pluginId: string;
  readonly error: KaraError;
}

export interface InitializationReport {
  readonly initialized: readonly string[];
  readonly failed: readonly InitializationFailure[];
  readonly skipped: readonly string[];
  readonly dependencyResolution: DependencyResolutionReport;
}

export interface UnloadFailure {
  readonly pluginId: string;
  readonly error: KaraError;
}

export interface UnloadReport {
  readonly disposed: readonly string[];
  readonly failed: readonly UnloadFailure[];
}
