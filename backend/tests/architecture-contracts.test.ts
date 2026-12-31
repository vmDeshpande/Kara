import assert from "node:assert/strict";
import test from "node:test";
import { validateModelCapabilities } from "../src/models/capabilities.js";
import { canTransitionPluginLifecycle } from "../src/plugins/lifecycle.js";
import {
  ModelConfigurationSchema,
  ModelRequestSchema,
  PluginManifestSchema,
  ProviderConfigurationSchema,
  ToolConfigurationSchema,
  ToolDefinitionSchema,
} from "../src/config/schemas/index.js";

test("plugin manifest validation accepts valid metadata and rejects invalid versions", () => {
  const valid = {
    id: "sample.tool",
    name: "Sample Tool",
    version: "1.2.3",
    description: "A test plugin.",
    category: "tool",
    capabilities: ["structured-result"],
    entryPoint: "dist/index.js",
    requiredDependencies: [],
    optionalDependencies: [],
    requiredPermissions: [],
  };
  assert.equal(PluginManifestSchema.safeParse(valid).success, true);
  assert.equal(PluginManifestSchema.safeParse({ ...valid, version: "latest" }).success, false);
  assert.equal(PluginManifestSchema.safeParse({ ...valid, capabilities: ["same", "same"] }).success, false);
});

test("model capability configuration accepts known unique capabilities", () => {
  const config = {
    id: "model-a",
    displayName: "Model A",
    providerId: "provider-a",
    providerModelId: "provider-specific-model-a",
    capabilities: ["conversation", "coding"],
  };
  assert.equal(ModelConfigurationSchema.safeParse(config).success, true);
  assert.equal(ModelConfigurationSchema.safeParse({ ...config, capabilities: ["conversation", "conversation"] }).success, false);

  const checked = validateModelCapabilities(["conversation", "vision"], ["conversation"]);
  assert.equal(checked.valid, false);
  assert.deepEqual(checked.unsupportedCapabilities, ["vision"]);
});

test("model request validation rejects empty messages and invalid options", () => {
  assert.equal(ModelRequestSchema.safeParse({
    modelId: "model-a",
    messages: [{ role: "user", content: "Hello" }],
    requiredCapabilities: ["conversation"],
  }).success, true);
  assert.equal(ModelRequestSchema.safeParse({ modelId: "model-a", messages: [] }).success, false);
  assert.equal(ModelRequestSchema.safeParse({
    modelId: "model-a",
    messages: [{ role: "user", content: "Hello" }],
    temperature: 3,
  }).success, false);
});

test("tool definition and configuration validation check execution contracts", () => {
  const definition = {
    id: "sample.echo",
    name: "Echo",
    description: "Returns supplied text.",
    inputSchema: ModelRequestSchema,
    requiredPermissions: ["sample.echo"],
    execute: async () => ({ ok: true as const, data: { echoed: true } }),
  };
  assert.equal(ToolDefinitionSchema.safeParse(definition).success, true);
  assert.equal(ToolDefinitionSchema.safeParse({ ...definition, execute: undefined }).success, false);
  assert.equal(ToolConfigurationSchema.safeParse({ id: "sample.echo", requiredPermissions: ["sample.echo"] }).success, true);
  assert.equal(ToolConfigurationSchema.safeParse({ id: "", requiredPermissions: [] }).success, false);
});

test("provider configuration rejects missing identity and applies safe defaults", () => {
  assert.deepEqual(ProviderConfigurationSchema.parse({ id: "provider-a", name: "Provider A" }), {
    id: "provider-a",
    name: "Provider A",
    enabled: true,
    settings: {},
  });
  assert.equal(ProviderConfigurationSchema.safeParse({ id: "", name: "Provider A" }).success, false);
});

test("plugin lifecycle only permits declared transitions", () => {
  assert.equal(canTransitionPluginLifecycle("DISCOVERED", "VALIDATING"), true);
  assert.equal(canTransitionPluginLifecycle("INITIALIZING", "ACTIVE"), true);
  assert.equal(canTransitionPluginLifecycle("DISPOSED", "ACTIVE"), false);
  assert.equal(canTransitionPluginLifecycle("DISCOVERED", "ACTIVE"), false);
});
