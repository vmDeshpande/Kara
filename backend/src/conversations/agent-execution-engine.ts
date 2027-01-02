import { ConversationEngine } from "./conversation-engine.js";

/** Dedicated multi-step agent execution engine. It owns the bounded tool orchestration loop and reuses the existing conversation, tool, approval, and model services. */
export class AgentExecutionEngine extends ConversationEngine {}
export type { ConversationOrchestrator, ConversationStreamEvent, ConversationTurnRequest, ConversationTurnResult } from "./conversation-engine.js";