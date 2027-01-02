import type { ConversationEngine } from "../conversations/conversation-engine.js";
import type { ConversationManager } from "../conversations/conversation-manager.js";
import type { MemoryEngine } from "../memory/memory-engine.js";
import type { DefaultModelRegistry } from "../models/model-registry.js";
import type { ModelScheduler } from "../models/model-scheduler.js";
import type { ProviderRegistry } from "../providers/provider-registry.js";
import type { PersonaManager } from "../persona/persona-manager.js";
import type { ToolApprovalManager } from "../tools/approval.js";
import type { ToolExecutionRuntime } from "../tools/tool-execution-runtime.js";
import type { ToolRegistry } from "../tools/tool-registry.js";
import type { KaraDatabase } from "../database/database.js";
import type { ScreenCaptureService } from "../observation/screen-capture-service.js";
import type { BrowserService } from "../tools/browser/types.js";
import type { VoiceProviderRegistry } from "../voice/voice-provider-registry.js";
import type { VoiceSessionManager } from "../voice/voice-session-manager.js";
import type { WorkflowEngine } from "../workflows/workflow-engine.js";
import type { WorkflowAuthoringService } from "../workflows/authoring-service.js";
import type { ActiveModelManager } from "../models/active-model-manager.js";

export interface BackendServices {
  readonly database: KaraDatabase;
  readonly persona: PersonaManager;
  readonly conversations: ConversationManager;
  readonly conversationEngine: ConversationEngine;
  readonly providers: ProviderRegistry;
  readonly models: DefaultModelRegistry;
  readonly scheduler: ModelScheduler;
  readonly tools: ToolRegistry;
  readonly toolRuntime: ToolExecutionRuntime;
  readonly approvals: ToolApprovalManager;
  readonly memory: MemoryEngine;
  readonly screenCapture: ScreenCaptureService;
  readonly browserService: BrowserService;
  readonly voiceProviders: VoiceProviderRegistry;
  readonly voice: VoiceSessionManager;
  readonly workflows: WorkflowEngine;
  readonly authoring: WorkflowAuthoringService;
  readonly activeModels: ActiveModelManager;
}
