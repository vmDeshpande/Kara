import { ContextBuilder } from "../conversations/context-builder.js";
import { ConversationEngine, type ConversationOrchestrator } from "../conversations/conversation-engine.js";
import { ConversationManager } from "../conversations/conversation-manager.js";
import { ModelDefinitionSchema } from "../config/schemas/model.schema.js";
import { KaraDatabase } from "../database/database.js";
import { SQLiteConversationStore } from "../database/sqlite-conversation-store.js";
import { SQLiteMemoryRepository } from "../database/sqlite-memory-repository.js";
import { SQLitePersonaRevisionRepository } from "../database/sqlite-persona-repository.js";
import { MemoryContextProvider } from "../memory/memory-context-provider.js";
import { MemoryEngine } from "../memory/memory-engine.js";
import { ModelRouter } from "../models/model-router.js";
import { ModelScheduler } from "../models/model-scheduler.js";
import { OrchestrationEngine } from "../models/orchestration-engine.js";
import { DefaultModelRegistry } from "../models/model-registry.js";
import { OllamaProvider } from "../providers/ollama/ollama-provider.js";
import { OpenAICompatibleProvider } from "../providers/openai-compatible/openai-compatible-provider.js";
import { ProviderRegistry } from "../providers/provider-registry.js";
import { PersonaManager } from "../persona/persona-manager.js";
import { PuppeteerBrowserService } from "../tools/browser/puppeteer-browser-service.js";
import { createBuiltinToolRegistry } from "../tools/builtins.js";
import { ToolApprovalManager } from "../tools/approval.js";
import { ToolExecutionRuntime } from "../tools/tool-execution-runtime.js";
import { ToolCatalog } from "../tools/tool-catalog.js";
import { AllowlistedPluginPermissionPolicy } from "../plugins/permissions.js";
import type { BackendApplicationConfig } from "./config.js";
import type { BackendServices } from "./services.js";
import { WindowsScreenCaptureProvider } from "../observation/windows-screen-capture-provider.js";
import { ScreenCaptureService } from "../observation/screen-capture-service.js";
import { VoiceProviderRegistry } from "../voice/voice-provider-registry.js";
import { VoiceSessionManager } from "../voice/voice-session-manager.js";
import { OpenAICompatibleVoiceProvider } from "../voice/openai-compatible-voice-provider.js";
import { WorkflowEngine } from "../workflows/workflow-engine.js";
import { WorkflowAuthoringService } from "../workflows/authoring-service.js";
import { ActiveModelManager } from "../models/active-model-manager.js";

export interface CompositionDependencies { readonly orchestrator?: ConversationOrchestrator; }

export function composeBackendServices(config: BackendApplicationConfig, dependencies: CompositionDependencies = {}): BackendServices {
  const database = new KaraDatabase({ databasePath: config.databasePath }).open();
  try {
    const persona = new PersonaManager(config.persona, new SQLitePersonaRevisionRepository(database));
    const conversations = new ConversationManager(persona, new SQLiteConversationStore(database), {
      maxToolCallsPerTurn: config.conversation.maxToolCallsPerTurn,
      maxToolCallIterations: config.conversation.maxToolCallIterations,
      maxAgentDurationMs: config.conversation.maxAgentDurationMs,
      maxConsecutiveFailures: config.conversation.maxConsecutiveFailures,
    });
    const memoryRepository = new SQLiteMemoryRepository(database);
    const memory = new MemoryEngine(memoryRepository, memoryRepository);
    const providers = new ProviderRegistry();
    for (const definition of config.providers) {
      providers.register(definition.type === "ollama" ? new OllamaProvider(definition) : new OpenAICompatibleProvider(definition));
    }
    const models = new DefaultModelRegistry(providers);
    for (const definition of config.models) {
      const parsed = ModelDefinitionSchema.safeParse(definition);
      if (!parsed.success) throw new Error("Configured model is invalid.");
      const model = parsed.data;
      models.register({
        id: model.id, displayName: model.displayName, providerId: model.providerId, providerModelId: model.providerModelId, modelType: model.modelType,
        capabilities: model.capabilities, availability: model.availability, source: model.source, verifiedCapabilities: model.verifiedCapabilities,
        ...(model.imageInput === undefined ? {} : { imageInput: model.imageInput }),
        ...(model.multipleImageInput === undefined ? {} : { multipleImageInput: model.multipleImageInput }),
        ...(model.supportedImageFormats === undefined ? {} : { supportedImageFormats: model.supportedImageFormats }),
        ...(model.maxImages === undefined ? {} : { maxImages: model.maxImages }),
        ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
        ...(model.resourceRequirements === undefined ? {} : { resourceRequirements: {
          ...(model.resourceRequirements.ramBytes === undefined ? {} : { ramBytes: model.resourceRequirements.ramBytes }),
          ...(model.resourceRequirements.vramBytes === undefined ? {} : { vramBytes: model.resourceRequirements.vramBytes }),
          ...(model.resourceRequirements.cpuCores === undefined ? {} : { cpuCores: model.resourceRequirements.cpuCores }),
        } }),
        ...(model.generationDefaults === undefined ? {} : { generationDefaults: {
          ...(model.generationDefaults.temperature === undefined ? {} : { temperature: model.generationDefaults.temperature }),
          ...(model.generationDefaults.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.generationDefaults.maxOutputTokens }),
        } }),
      });
    }
    const scheduler = new ModelScheduler(models, providers);
    const router = new ModelRouter(models, providers, scheduler);
    const activeModels = new ActiveModelManager(database, models, providers, scheduler);
    const orchestration = dependencies.orchestrator ?? new OrchestrationEngine(models, providers, scheduler, router);
    const screenCapture = new ScreenCaptureService(new WindowsScreenCaptureProvider(), {
      enabled: config.screenCaptureEnabled,
      maxConcurrent: config.screenCaptureMaxConcurrent,
    });
    const browserService = new PuppeteerBrowserService();
    const tools = createBuiltinToolRegistry({
      allowedRoots: process.env.KARA_FILESYSTEM_ALLOWED_ROOTS?.split(/[,;]/).map((root) => root.trim()).filter(Boolean) ?? [],
      screenCapture: {
        enumerateDisplays: () => screenCapture.enumerateDisplays(),
        capture: (request) => screenCapture.capture(request),
      },
      browserService,
    });
    const approvals = new ToolApprovalManager();
    const permissionPolicy = new AllowlistedPluginPermissionPolicy(new Map(Object.entries(config.toolPermissionAllowlist).map(([toolId, permissions]) => [toolId, new Set(permissions)])));
    const toolRuntime = new ToolExecutionRuntime(tools, { approvalProvider: approvals, permissionPolicy, requireApproval: (tool) => tool.requiredPermissions.length > 0 });
    const contextBuilder = new ContextBuilder({ maxHistoryMessages: 40, maxContextCharacters: 32_000, historyTruncation: "recent" }, new MemoryContextProvider(memory, config.memoryContext));
    const activeModelProvider = { getPreferredModelId: () => activeModels.activeModelId };
    const conversationEngine = new ConversationEngine(conversations, persona, contextBuilder, orchestration, {
      maxToolCallsPerTurn: config.conversation.maxToolCallsPerTurn,
      maxToolCallIterations: config.conversation.maxToolCallIterations,
      maxAgentDurationMs: config.conversation.maxAgentDurationMs,
      maxConsecutiveFailures: config.conversation.maxConsecutiveFailures,
    }, undefined, toolRuntime, new ToolCatalog(tools), activeModelProvider, {
      supportsVision: (modelId) => {
        const model = models.get(modelId);
        return model !== undefined && (model.capabilities.includes("vision") || model.imageInput === true);
      },
    });
    const voiceProviders = new VoiceProviderRegistry();
    for (const definition of config.voiceProviders) {
      const provider = new OpenAICompatibleVoiceProvider({
        id: definition.id,
        name: definition.name,
        baseUrl: definition.baseUrl,
        ...(definition.apiKeyEnv === undefined ? {} : { apiKeyEnv: definition.apiKeyEnv }),
        ...(definition.apiKey === undefined ? {} : { apiKey: definition.apiKey }),
        ...(definition.sttModelId === undefined ? {} : { sttModelId: definition.sttModelId }),
        ...(definition.ttsModelId === undefined ? {} : { ttsModelId: definition.ttsModelId }),
      });
      if (definition.sttModelId) voiceProviders.registerSTT(provider);
      if (definition.ttsModelId) voiceProviders.registerTTS(provider);
    }
    const voice = new VoiceSessionManager(voiceProviders, {
      enabled: config.voice.enabled,
      ...(config.voice.sttProviderId === undefined ? {} : { sttProviderId: config.voice.sttProviderId }),
      ...(config.voice.ttsProviderId === undefined ? {} : { ttsProviderId: config.voice.ttsProviderId }),
      maxRecordingMs: config.voice.maxRecordingMs,
      maxAudioBytes: config.voice.maxAudioBytes,
      maxConcurrentOperations: config.voice.maxConcurrentOperations,
      ...(config.voice.language === undefined ? {} : { language: config.voice.language }),
      speechSpeed: config.voice.speechSpeed,
    });
    const workflows = new WorkflowEngine(database, toolRuntime, { maxConcurrent: config.workflows.maxConcurrent, tickMs: config.workflows.tickMs, maxOutputCharacters: config.workflows.maxOutputCharacters });
    workflows.start();
    const authoring = new WorkflowAuthoringService(database, tools, toolRuntime, workflows.store);
    return { database, persona, conversations, conversationEngine, providers, models, scheduler, tools, toolRuntime, approvals, memory, screenCapture, browserService, voiceProviders, voice, workflows, authoring, activeModels };
  } catch (error) { database.close(); throw error; }
}
