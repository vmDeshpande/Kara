# Configuration reference

All schemas are implemented in `backend/src/config/schemas`. They validate constructor/request inputs; a central environment loader is not implemented.

| Schema | Main fields and behavior |
|---|---|
| `InferenceProviderConfigurationSchema` | Provider ID/name/type, HTTP(S) base URL, timeout default 30,000 ms and max 600,000; compatible provider key or key env name. URL credentials, query, and fragment are rejected. |
| `ModelConfigurationSchema` | Kara ID, provider ID and provider model ID, model type, declared capabilities, optional context/resource/generation metadata, availability and source. Unknowns are not fabricated. |
| `ModelResourceBudgetSchema` | Optional RAM bytes, VRAM bytes, CPU cores, and max loaded models. These are configured admission values, not telemetry. |
| `ModelSelectionPolicySchema` | Preferences-first/capabilities-first/priority-first policy and optional preferences/priorities. |
| `OrchestrationConfigurationSchema` | Request timeout default 120,000 ms; delegation timeout default 60,000 ms; max delegation depth default 1; fallback off by default. |
| `PersonaConfigurationSchema` | Name, identity, traits, communication style, tone, guidelines, preferences, boundaries, language preferences, and interaction style. |
| `ConversationConfigurationSchema` | Default model/capability preferences, history message cap default 40, context character cap default 32,000, recent-history truncation, request timeout default 120,000 ms. |
| `DatabaseConfigurationSchema` | Explicit `databasePath`, busy timeout default 5,000 ms and maximum 120,000 ms. |
| `MemoryConfigurationSchema` | Search limit defaults 8/maximum 40 and active-content deduplication default true. |
| `MemoryContextConfigurationSchema` | Disabled by default, max 6 memories, minimum relevance 0, optional category/tag filters. |
| `PluginManifestSchema` | Metadata, relative `.js`/`.mjs`/`.cjs` entry point, required/optional dependencies and permission declarations. |
| `ToolConfigurationSchema` | Validated tool metadata and definition; tool execution itself is not implemented. |

Exact defaults should be checked in source when extending a schema. See [configuration guide](../getting-started/configuration.md), [model architecture](../architecture/model-registry-scheduler.md), and [plugin manifest](../plugins/plugin-manifest.md).
