import { InvalidConfigurationError } from "../core/errors/index.js";
import type { PluginManifest, PluginMetadata } from "../core/types/index.js";
import { PluginManifestSchema, PluginMetadataSchema } from "../config/schemas/plugin.schema.js";
import type { PluginPermissionPolicy } from "./permissions.js";

export class PluginValidator {
  constructor(private readonly permissions: PluginPermissionPolicy) {}

  validateManifest(input: unknown): PluginManifest {
    const result = PluginManifestSchema.safeParse(input);
    if (!result.success) {
      const details = result.error.issues.map((issue) => `${issue.path.join(".") || "manifest"}: ${issue.message}`).join("; ");
      throw new InvalidConfigurationError("plugin-manifest", details);
    }
    for (const permission of result.data.requiredPermissions) {
      if (!this.permissions.allows(result.data.id, permission)) {
        throw new InvalidConfigurationError("plugin-permissions", `Plugin '${result.data.id}' requests permission '${permission}' that is not allowlisted.`);
      }
    }
    return {
      ...result.data,
      requiredDependencies: result.data.requiredDependencies.map(({ id, version }) => ({
        id,
        ...(version === undefined ? {} : { version }),
      })),
      optionalDependencies: result.data.optionalDependencies.map(({ id, version }) => ({
        id,
        ...(version === undefined ? {} : { version }),
      })),
    };
  }

  validateMetadata(input: unknown): PluginMetadata {
    const result = PluginMetadataSchema.safeParse(input);
    if (!result.success) {
      const details = result.error.issues.map((issue) => `${issue.path.join(".") || "metadata"}: ${issue.message}`).join("; ");
      throw new InvalidConfigurationError("plugin-metadata", details);
    }
    for (const capability of result.data.capabilities) {
      if (!/^[a-z][a-z0-9_:-]*$/.test(capability)) {
        throw new InvalidConfigurationError("plugin-metadata", `Plugin '${result.data.id}' declares invalid capability '${capability}'.`);
      }
    }
    return result.data;
  }
}
