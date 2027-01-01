import { z } from "zod";
import type { ModelToolDescriptor } from "../core/types/index.js";
import { ToolRegistry } from "./tool-registry.js";
import type { ToolDefinition } from "./types/tool-definition.js";

export interface ToolCatalogContext { readonly available?: (tool: ToolDefinition) => boolean; readonly modelSupportsToolCalling: boolean; readonly verifiedToolCalling: boolean; }
export class ToolCatalog {
  constructor(private readonly registry: ToolRegistry) {}
  descriptors(context: ToolCatalogContext): readonly ModelToolDescriptor[] {
    if (!context.modelSupportsToolCalling || !context.verifiedToolCalling) return [];
    return this.registry.list().filter((tool) => this.registry.isAvailable(tool.id) && (context.available?.(tool) ?? true)).map((tool) => {
      const schema = z.toJSONSchema(tool.inputSchema) as Record<string, unknown>;
      if (!schema || schema.type !== "object" || "$ref" in schema) throw new Error(`Tool '${tool.id}' schema cannot be safely exposed.`);
      return { name: tool.name, description: tool.description, inputSchema: schema };
    });
  }
}
