export interface PluginPermissionPolicy {
  allows(pluginId: string, permission: string): boolean;
}

/** Explicit allowlist. This validates declarations; it does not sandbox plugin processes. */
export class AllowlistedPluginPermissionPolicy implements PluginPermissionPolicy {
  readonly #permissionsByPlugin: ReadonlyMap<string, ReadonlySet<string>>;

  constructor(permissionsByPlugin: ReadonlyMap<string, ReadonlySet<string>> = new Map()) {
    this.#permissionsByPlugin = permissionsByPlugin;
  }

  allows(pluginId: string, permission: string): boolean {
    return this.#permissionsByPlugin.get(pluginId)?.has(permission) ?? false;
  }
}
