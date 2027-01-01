import type { ToolDefinition } from "./types/tool-definition.js";
import { ToolRegistryError } from "./tool-errors.js";
import { ToolEvents } from "./events.js";

const NAME = /^[a-z][a-z0-9_]{0,63}$/;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,127}$/;

export class ToolRegistry {
  readonly events = new ToolEvents();
  #byId = new Map<string, ToolDefinition>();
  #byName = new Map<string, ToolDefinition>();
  #availability = new Map<string, boolean>();

  register(tool: ToolDefinition): void {
    if (!ID.test(tool.id) || !NAME.test(tool.name) || !tool.description.trim() || !Array.isArray(tool.requiredPermissions)
      || new Set(tool.requiredPermissions).size !== tool.requiredPermissions.length || tool.requiredPermissions.some((p) => !/^[a-z][a-z0-9_-]*:[a-z][a-z0-9._-]*$/.test(p))
      || typeof tool.execute !== "function" || !tool.inputSchema || typeof tool.inputSchema.safeParse !== "function") throw new ToolRegistryError("INVALID_TOOL", "Tool metadata is invalid.");
    if (this.#byId.has(tool.id)) throw new ToolRegistryError("DUPLICATE_TOOL_ID", "A tool with this ID is already registered.");
    if (this.#byName.has(tool.name)) throw new ToolRegistryError("DUPLICATE_TOOL_NAME", "A tool with this name is already registered.");
    this.#byId.set(tool.id, tool); this.#byName.set(tool.name, tool); this.#availability.set(tool.id, true);
    this.events.emit("tool.registered", { toolId: tool.id, name: tool.name });
  }
  getById(id: string): ToolDefinition | undefined { return this.#byId.get(id); }
  getByName(name: string): ToolDefinition | undefined { return this.#byName.get(name); }
  list(): readonly ToolDefinition[] { return [...this.#byId.values()]; }
  isAvailable(id: string): boolean { return this.#availability.get(id) ?? false; }
  setAvailable(id: string, available: boolean): boolean { if (!this.#byId.has(id)) return false; this.#availability.set(id, available); return true; }
  unregister(id: string): boolean { const tool = this.#byId.get(id); if (!tool) return false; this.#byId.delete(id); this.#byName.delete(tool.name); this.#availability.delete(id); this.events.emit("tool.unregistered", { toolId: id }); return true; }
}
