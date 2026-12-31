# Plugin permissions and security

Manifests declare required permission strings. `AllowlistedPluginPermissionPolicy` grants a permission only when the configured plugin-specific allowlist contains it. The policy is checked during plugin validation/registration.

This mechanism is a declaration and manager-level gate only. Plugins are dynamically imported into the backend process and can use Node APIs available to that process after loading. It does not mediate every filesystem/network/terminal operation, create an OS sandbox, or isolate memory. Do not load untrusted third-party plugin code in a sensitive process.

Permission names should be narrow and explainable. Reject undeclared grants; do not interpret a capability as a permission. Future process isolation would require a separate design and threat model. See [SECURITY.md](../../SECURITY.md).
