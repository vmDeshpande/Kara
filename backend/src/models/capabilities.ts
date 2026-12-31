import type { ModelCapability } from "../core/types/index.js";

export interface CapabilityValidationResult {
  readonly valid: boolean;
  readonly unsupportedCapabilities: readonly ModelCapability[];
}

export function validateModelCapabilities(
  declared: readonly ModelCapability[],
  supported: readonly ModelCapability[],
): CapabilityValidationResult {
  const supportedSet = new Set(supported);
  const unsupportedCapabilities = [...new Set(declared)].filter((capability) => !supportedSet.has(capability));
  return { valid: unsupportedCapabilities.length === 0, unsupportedCapabilities };
}
