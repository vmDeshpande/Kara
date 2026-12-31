# Plugin manifest reference

Manifests are JSON files named `kara.plugin.json` by default. The loader scans each configured plugin root and immediate child directories. `PluginManifestSchema` validates the full structure before entry-point import.

| Field | Requirement |
|---|---|
| `id` | Unique plugin identifier matching letters/numbers/dot/underscore/hyphen, beginning alphanumerically. |
| `name`, `description` | Non-empty strings. |
| `version` | Exact numeric semantic version, optionally with prerelease text; ranges are not supported. |
| `category` | `model`, `tool`, `memory`, `vision`, or `voice`. |
| `capabilities` | Unique capability strings matching the manifest schema. |
| `entryPoint` | Relative `.js`, `.mjs`, or `.cjs` file path. Absolute paths, URI schemes, NULs, and `..` segments are rejected; resolved symlinks are also checked at load time. |
| `requiredDependencies` | Array of `{ "id": string, "version"?: exactVersion }`; all must resolve before dependent initialization. |
| `optionalDependencies` | Same shape; absence is allowed and reported. |
| `requiredPermissions` | Unique `domain:action` strings checked by the configured permission policy. |

Self-dependencies and duplicate dependency IDs across required/optional lists are rejected. Runtime metadata must match manifest ID, name, version, description, category, and capability order/content. A manifest does not itself grant OS-level access or prove the plugin is safe.
