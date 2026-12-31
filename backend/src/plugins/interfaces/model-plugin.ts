import type { ModelDefinition, Plugin } from "../../core/types/index.js";

export interface ModelPlugin extends Plugin {
  listModels(): Promise<readonly ModelDefinition[]>;
}
