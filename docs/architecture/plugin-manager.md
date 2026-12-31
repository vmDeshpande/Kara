# Plugin manager

The backend plugin manager discovers manifests first and imports plugin entry points only when initialization is requested. Discovery reads `kara.plugin.json` files in configured plugin directories and their immediate child directories. Symlinked plugin directories are not traversed.

## Manifest format

```json
{
  "id": "example.echo",
  "name": "Example Echo",
  "version": "1.0.0",
  "description": "An example plugin manifest.",
  "category": "tool",
  "capabilities": ["tool_calling"],
  "entryPoint": "dist/index.js",
  "requiredDependencies": [],
  "optionalDependencies": [],
  "requiredPermissions": []
}
```

Dependency `version` values, when supplied, are exact semantic versions. Version ranges are not supported. Entry points must be relative `.js`, `.mjs`, or `.cjs` files that resolve inside the plugin directory. The module must export a `Plugin` instance as its default export or as `plugin`; its metadata must match the manifest.

## Lifecycle and dependencies

Manifest discovery registers a validated plugin in `VALIDATING`. Initialization resolves required and present optional dependencies first, then imports and initializes the plugin. Successful initialization changes its state to `ACTIVE` and publishes its declared capabilities. Initialization failures are isolated and reported. Shutdown disposes dependents before their dependencies and removes capabilities as disposal begins.

Lifecycle events are synchronous and typed. Listener exceptions are retained by `PluginEventBus.getListenerFailures()` and do not interrupt manager operations.

## Permissions and trust boundary

Permission declarations use namespaced strings such as `network:outbound`. A plugin is rejected unless every requested permission is present in the configured `PluginPermissionPolicy` allowlist. The default policy denies all requested permissions.

This is declaration validation only. Plugins are dynamically imported into the backend process and can access the process’s operating-system privileges. The manager does not provide process isolation, filesystem restrictions, network filtering, or a security sandbox. Only install plugins the application operator trusts.

Initialization and disposal timeouts bound how long the manager waits. JavaScript promises cannot be forcibly stopped, so timed-out plugin code may continue running in-process after the manager marks the operation failed.
