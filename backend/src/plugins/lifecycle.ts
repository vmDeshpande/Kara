import type { PluginLifecycleState } from "../core/types/plugin.js";

const ALLOWED_TRANSITIONS: Readonly<Record<PluginLifecycleState, readonly PluginLifecycleState[]>> = {
  DISCOVERED: ["VALIDATING", "DISPOSING"],
  VALIDATING: ["INITIALIZING", "FAILED", "DISPOSING"],
  INITIALIZING: ["ACTIVE", "FAILED", "DISPOSING"],
  ACTIVE: ["FAILED", "DISPOSING"],
  FAILED: ["DISPOSING"],
  DISPOSING: ["DISPOSED", "FAILED"],
  DISPOSED: [],
};

export function canTransitionPluginLifecycle(
  current: PluginLifecycleState,
  next: PluginLifecycleState,
): boolean {
  return ALLOWED_TRANSITIONS[current].includes(next);
}
