# Plugin overview

Plugins implement the common `Plugin` lifecycle and one category: model, tool, memory, vision, or voice. The manager handles registration and lifecycle independent of inference providers. A plugin may declare capabilities, but the central active capability registry exposes them only after successful initialization.

`PluginManager` combines manifest discovery, validation, dependency resolution, permission checks, initialization/disposal, registry state, and typed events. Required dependencies must be available and version-compatible; optional missing dependencies are reported without blocking. Cycles block affected initialization.

The current loader examines a configured directory and its immediate plugin subdirectories for `kara.plugin.json`. It validates JSON first, then imports an approved entry point when loading. Imported plugin code runs in the backend process. Permission strings are declarations checked against policy, not operating-system isolation.

See [creating plugins](creating-plugins.md), [manifest reference](plugin-manifest.md), and [permissions and security](permissions-security.md).
