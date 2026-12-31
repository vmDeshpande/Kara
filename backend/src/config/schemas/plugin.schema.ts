import { z } from "zod";
import { PLUGIN_CATEGORIES } from "../../core/types/index.js";

const pluginIdSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i);
const capabilitySchema = z.string().regex(/^[a-z][a-z0-9_:-]*$/);
const permissionSchema = z.string().regex(/^[a-z][a-z0-9_-]*:[a-z][a-z0-9._-]*$/);
const versionSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

export const PluginMetadataSchema = z.object({
  id: pluginIdSchema,
  name: z.string().min(1),
  version: versionSchema,
  description: z.string().min(1),
  category: z.enum(PLUGIN_CATEGORIES),
  capabilities: z.array(capabilitySchema).refine((items) => new Set(items).size === items.length, {
    message: "Capabilities must be unique.",
  }),
}).strict();

const dependencySchema = z.object({
  id: pluginIdSchema,
  version: versionSchema.optional(),
}).strict();

export const PluginManifestSchema = PluginMetadataSchema.extend({
  entryPoint: z.string().min(1).refine((entryPoint) => {
    if (entryPoint.includes("\0") || /^[a-z][a-z0-9+.-]*:/i.test(entryPoint)) return false;
    if (entryPoint.startsWith("/") || entryPoint.startsWith("\\") || /^[a-z]:/i.test(entryPoint)) return false;
    const segments = entryPoint.split(/[\\/]+/);
    return segments.every((segment) => segment !== ".." && segment !== "")
      && /\.(?:js|mjs|cjs)$/i.test(entryPoint);
  }, "Entry point must be a relative JavaScript module path inside the plugin directory."),
  requiredDependencies: z.array(dependencySchema),
  optionalDependencies: z.array(dependencySchema),
  requiredPermissions: z.array(permissionSchema).refine((items) => new Set(items).size === items.length, {
    message: "Required permissions must be unique.",
  }),
}).strict().superRefine((manifest, context) => {
  const ids = new Set<string>();
  for (const dependency of [...manifest.requiredDependencies, ...manifest.optionalDependencies]) {
    if (dependency.id === manifest.id) {
      context.addIssue({ code: "custom", path: ["requiredDependencies"], message: "A plugin cannot depend on itself." });
    }
    if (ids.has(dependency.id)) {
      context.addIssue({ code: "custom", path: ["requiredDependencies"], message: `Dependency '${dependency.id}' is declared more than once.` });
    }
    ids.add(dependency.id);
  }
});

export type PluginManifestInput = z.input<typeof PluginManifestSchema>;
export type ValidatedPluginManifest = z.output<typeof PluginManifestSchema>;
