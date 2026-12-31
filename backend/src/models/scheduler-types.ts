import type { KaraError } from "../core/errors/index.js";

export const MODEL_LIFECYCLE_STATES = ["UNLOADED", "LOADING", "LOADED", "UNLOADING", "FAILED"] as const;
export type ModelLifecycleState = (typeof MODEL_LIFECYCLE_STATES)[number];

export interface ModelLease {
  readonly modelId: string;
  readonly released: boolean;
  release(): void;
}

export interface ModelSchedulerShutdownReport {
  readonly unloadedModelIds: readonly string[];
  readonly failures: readonly { readonly modelId: string; readonly error: KaraError }[];
}

export type ModelAdmissionReason =
  | "scheduler_shutdown"
  | "model_missing"
  | "model_unavailable"
  | "provider_unavailable"
  | "model_unloading"
  | "resource_requirements_unknown"
  | "resource_budget_exceeded"
  | "model_failed_unload";

export interface ModelAdmissionStatus {
  readonly admissible: boolean;
  readonly reason?: ModelAdmissionReason;
}

export type ModelEvictionPolicy = "lru" | "none";

export interface ModelSchedulerOptions {
  readonly resourceBudget?: {
    readonly ramBytes?: number;
    readonly vramBytes?: number;
    readonly cpuCores?: number;
  };
  readonly maxLoadedModels?: number;
  readonly evictionPolicy?: ModelEvictionPolicy;
  readonly operationTimeoutMs?: number;
}
