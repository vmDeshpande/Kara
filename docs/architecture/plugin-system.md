# Plugin system

`PluginManager` coordinates `PluginLoader`, `PluginValidator`, `PluginRegistry`, `PluginDependencyResolver`, a permission policy, lifecycle transitions, `CapabilityRegistry`, and typed `PluginEventBus` events.

## Discovery and initialization

`PluginLoader.discoverPlugins()` inspects configured roots and immediate child directories for `kara.plugin.json`, reads JSON, and validates manifests. It does not import entry-point code. `loadPlugin()` resolves the entry point and checks that its real path remains inside the plugin directory, then imports a default or named `plugin` export and verifies that runtime metadata matches the manifest. Initialization follows dependency-first order. Required missing/version-incompatible dependencies block; optional misses are reported but do not block. Cycles are identified and prevented from initialization.

Lifecycle states are `DISCOVERED`, `VALIDATING`, `INITIALIZING`, `ACTIVE`, `FAILED`, `DISPOSING`, and `DISPOSED`. Active capabilities are registered only after successful initialization and removed on unload. Plugin listener errors are retained/reported without taking down manager operations.

## Permissions and trust

Manifests declare permission strings such as `filesystem:read`. `AllowlistedPluginPermissionPolicy` grants only explicitly configured grants. This is an in-process policy check, not sandboxing: plugin modules execute with the backend process's Node.js privileges. See [plugin permissions and security](../plugins/permissions-security.md).

## Specialized contracts

The shared plugin lifecycle is used by model, tool, memory, vision, and voice plugin interfaces. Those interfaces define subsystem-specific operations; the presence of a contract does not mean tool execution, vision, or voice functionality is implemented. The persistent memory plugin is the current concrete memory adapter. The Kokoro-82M sidecar is a separate local service, not a plugin, and the desktop voice client is UI-level rather than a backend plugin.

Related: [manifest reference](../plugins/plugin-manifest.md), [plugin creation](../plugins/creating-plugins.md), [security policy](../../SECURITY.md).
