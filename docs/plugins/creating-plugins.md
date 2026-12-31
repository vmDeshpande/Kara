# Creating plugins

This guide describes the existing contract; it does not claim that the repository ships a general plugin SDK or package generator.

## Implement and declare

1. Implement the shared `Plugin` interface and a specialized category interface where applicable.
2. Export a constructed plugin instance as the entry module's default export or named `plugin` export.
3. Add `kara.plugin.json` containing metadata that exactly matches runtime `plugin.metadata`.
4. Keep the entry point inside the plugin directory. The loader resolves real paths and rejects paths that escape the root.
5. Declare only required capabilities, dependencies, and permissions.
6. Test initialization, health, disposal, failure, and dependency behavior using isolated fixtures.

Manifest discovery does not execute the entry point. Loading imports it, which executes module initialization code in the main backend process. Keep module top-level work minimal and treat third-party code as trusted code until process isolation exists.

Example shape (replace values with the plugin's real metadata):

```json
{
  "id": "example-plugin",
  "name": "Example plugin",
  "version": "1.0.0",
  "description": "Example category integration",
  "category": "memory",
  "capabilities": ["example_capability"],
  "entryPoint": "dist/index.js",
  "requiredDependencies": [],
  "optionalDependencies": [],
  "requiredPermissions": []
}
```

See the [manifest reference](plugin-manifest.md), [lifecycle architecture](../architecture/plugin-system.md), and [security limitations](permissions-security.md).
