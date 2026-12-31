import type { ModelDefinition, ModelResourceRequirements } from "../core/types/index.js";
import type { ModelResourceBudgetSchema } from "../config/schemas/model.schema.js";
import type { z } from "zod";

export type ModelResourceBudget = z.output<typeof ModelResourceBudgetSchema>;
export type ResourceAdmissionFailure = "unknown-requirements" | "requirements-exceed-budget" | "capacity-exceeded";

export interface ResourceAdmissionAssessment {
  readonly fits: boolean;
  readonly failure?: ResourceAdmissionFailure;
}

export interface ResourceUsageSnapshot {
  readonly reservedModels: number;
  readonly ramBytes: number;
  readonly vramBytes: number;
  readonly cpuCores: number;
  readonly unknownRamModels: number;
  readonly unknownVramModels: number;
  readonly unknownCpuModels: number;
}

export class ModelResourceManager {
  readonly #reservations = new Map<string, ModelResourceRequirements | undefined>();

  constructor(readonly budget: ModelResourceBudget = {}) {}

  assess(model: ModelDefinition, excluding: ReadonlySet<string> = new Set()): ResourceAdmissionAssessment {
    const requirements = model.resourceRequirements;
    for (const dimension of ["ramBytes", "vramBytes", "cpuCores"] as const) {
      const limit = this.budget[dimension];
      if (limit === undefined) continue;
      const required = requirements?.[dimension];
      if (required === undefined) return { fits: false, failure: "unknown-requirements" };
      if (required > limit) return { fits: false, failure: "requirements-exceed-budget" };
    }

    const counted = [...this.#reservations.entries()].filter(([modelId]) => !excluding.has(modelId));
    if (this.budget.maxLoadedModels !== undefined && counted.length + 1 > this.budget.maxLoadedModels) {
      return { fits: false, failure: "capacity-exceeded" };
    }
    for (const dimension of ["ramBytes", "vramBytes", "cpuCores"] as const) {
      const limit = this.budget[dimension];
      if (limit === undefined) continue;
      const used = counted.reduce((total, [, reservation]) => total + (reservation?.[dimension] ?? 0), 0);
      const required = requirements?.[dimension] ?? 0;
      if (used + required > limit) return { fits: false, failure: "capacity-exceeded" };
    }
    return { fits: true };
  }

  reserve(model: ModelDefinition): void {
    this.#reservations.set(model.id, model.resourceRequirements === undefined ? undefined : { ...model.resourceRequirements });
  }

  release(modelId: string): void {
    this.#reservations.delete(modelId);
  }

  hasReservation(modelId: string): boolean {
    return this.#reservations.has(modelId);
  }

  snapshot(): ResourceUsageSnapshot {
    let ramBytes = 0;
    let vramBytes = 0;
    let cpuCores = 0;
    let unknownRamModels = 0;
    let unknownVramModels = 0;
    let unknownCpuModels = 0;
    for (const requirements of this.#reservations.values()) {
      if (requirements?.ramBytes === undefined) unknownRamModels += 1;
      if (requirements?.vramBytes === undefined) unknownVramModels += 1;
      if (requirements?.cpuCores === undefined) unknownCpuModels += 1;
      ramBytes += requirements?.ramBytes ?? 0;
      vramBytes += requirements?.vramBytes ?? 0;
      cpuCores += requirements?.cpuCores ?? 0;
    }
    return { reservedModels: this.#reservations.size, ramBytes, vramBytes, cpuCores, unknownRamModels, unknownVramModels, unknownCpuModels };
  }
}
