import type { ModelMessage, ModelResponse, ModelToolCall } from "../core/types/index.js";
import type { ConversationSettings } from "../config/schemas/conversation.schema.js";

export type ConversationStatus = "active" | "archived";
export type TurnStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export interface Conversation {
  readonly id: string;
  readonly createdAt: Date;
  readonly lastActivityAt: Date;
  readonly title?: string | undefined;
  readonly status: ConversationStatus;
  readonly personaRevision: number;
  readonly settings: ConversationSettings;
}

export interface ConversationMessage extends ModelMessage {
  readonly id: string;
  readonly sequence: number;
  readonly timestamp: Date;
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
  readonly toolCalls?: readonly ModelToolCall[];
  readonly execution?: { readonly modelId: string; readonly providerId: string };
}

export interface TurnDiagnostics {
  readonly modelId?: string;
  readonly providerId?: string;
  readonly attemptCount?: number;
  readonly errorCode?: string;
  readonly durationMs?: number;
  readonly contextHistoryTruncated?: boolean;
  readonly omittedHistoryMessages?: number;
  readonly includedSupplementalItems?: number;
  readonly omittedSupplementalItems?: number;
}

export interface TurnCancellation {
  readonly reason: "caller" | "consumer_stopped" | "timeout" | "unknown";
  readonly message?: string;
}

export interface ConversationTurn {
  readonly id: string;
  readonly conversationId: string;
  readonly userMessageId: string;
  readonly assistantMessageId?: string;
  readonly status: TurnStatus;
  readonly startedAt: Date;
  readonly completedAt?: Date;
  readonly cancellation?: TurnCancellation;
  readonly diagnostics?: TurnDiagnostics;
}

export interface HistorySnapshot {
  readonly conversation: Conversation;
  readonly messages: readonly ConversationMessage[];
}

export function toModelMessage(message: ConversationMessage): ModelMessage {
  return {
    role: message.role,
    content: message.content,
    ...(message.name === undefined ? {} : { name: message.name }),
    ...(message.toolCallId === undefined ? {} : { toolCallId: message.toolCallId }),
    ...(message.toolCalls === undefined ? {} : { toolCalls: message.toolCalls }),
  };
}

export function cloneConversation(conversation: Conversation): Conversation {
  return { ...conversation, createdAt: new Date(conversation.createdAt), lastActivityAt: new Date(conversation.lastActivityAt), settings: cloneSettings(conversation.settings) };
}

export function cloneMessage(message: ConversationMessage): ConversationMessage {
  return {
    ...message,
    timestamp: new Date(message.timestamp),
    ...(message.metadata === undefined ? {} : { metadata: { ...message.metadata } }),
    ...(message.toolCalls === undefined ? {} : { toolCalls: message.toolCalls.map((toolCall) => ({ ...toolCall, arguments: structuredClone(toolCall.arguments) })) }),
    ...(message.execution === undefined ? {} : { execution: { ...message.execution } }),
  };
}

export function cloneTurn(turn: ConversationTurn): ConversationTurn {
  return { ...turn, startedAt: new Date(turn.startedAt), ...(turn.completedAt === undefined ? {} : { completedAt: new Date(turn.completedAt) }), ...(turn.cancellation === undefined ? {} : { cancellation: { ...turn.cancellation } }), ...(turn.diagnostics === undefined ? {} : { diagnostics: { ...turn.diagnostics } }) };
}

function cloneSettings(settings: ConversationSettings): ConversationSettings {
  return { ...settings, requiredCapabilities: [...settings.requiredCapabilities], preferredCapabilities: [...settings.preferredCapabilities], preferredModelIds: [...settings.preferredModelIds], preferredProviderIds: [...settings.preferredProviderIds] };
}
