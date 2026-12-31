import type { Plugin } from "../../core/types/plugin.js";

export interface VisionInput {
  readonly image: Uint8Array;
  readonly mediaType: string;
  readonly prompt?: string;
}

export interface VisionResult {
  readonly description: string;
  readonly labels: readonly string[];
}

export interface VisionPlugin extends Plugin {
  analyze(input: VisionInput): Promise<VisionResult>;
}
