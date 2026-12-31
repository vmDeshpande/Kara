import type { Conversation, ConversationTurn, TurnStatus } from "./types.js";
import type { KaraError } from "../core/errors/index.js";

export interface ConversationEventMap {
  "conversation.created": { readonly conversationId: string; readonly personaRevision: number };
  "conversation.updated": { readonly conversationId: string; readonly changedFields: readonly string[] };
  "conversation.deleted": { readonly conversationId: string };
  "user.message.received": { readonly conversationId: string; readonly turnId: string; readonly messageId: string; readonly characterCount: number };
  "turn.started": { readonly conversationId: string; readonly turnId: string };
  "context.built": { readonly conversationId: string; readonly turnId: string; readonly messageCount: number; readonly historyTruncated: boolean; readonly omittedHistoryMessages: number; readonly includedSupplementalItems: number; readonly omittedSupplementalItems: number };
  "inference.started": { readonly conversationId: string; readonly turnId: string };
  "assistant.response.received": { readonly conversationId: string; readonly turnId: string; readonly characterCount: number };
  "turn.completed": { readonly conversationId: string; readonly turnId: string; readonly modelId: string; readonly providerId: string };
  "turn.failed": { readonly conversationId: string; readonly turnId: string; readonly status: TurnStatus; readonly error: KaraError };
  "turn.cancelled": { readonly conversationId: string; readonly turnId: string; readonly reason: string };
}

export type ConversationEventName = keyof ConversationEventMap;
export type ConversationEventListener<K extends ConversationEventName> = (payload: ConversationEventMap[K]) => void;
export interface ConversationListenerFailure { readonly event: ConversationEventName; readonly error: unknown }

export class ConversationEvents {
  readonly #listeners = new Map<ConversationEventName, Set<(payload: never) => void>>();
  readonly #failures: ConversationListenerFailure[] = [];
  on<K extends ConversationEventName>(event: K, listener: ConversationEventListener<K>): () => void {
    const listeners = this.#listeners.get(event) ?? new Set<(payload: never) => void>();
    listeners.add(listener as (payload: never) => void);
    this.#listeners.set(event, listeners);
    return () => this.off(event, listener);
  }
  off<K extends ConversationEventName>(event: K, listener: ConversationEventListener<K>): void { this.#listeners.get(event)?.delete(listener as (payload: never) => void); }
  emit<K extends ConversationEventName>(event: K, payload: ConversationEventMap[K]): void {
    for (const listener of this.#listeners.get(event) ?? []) {
      try { listener(payload as never); } catch (error) { this.#failures.push({ event, error }); }
    }
  }
  getListenerFailures(): readonly ConversationListenerFailure[] { return [...this.#failures]; }
}

export type ConversationEventConversation = Pick<Conversation, "id" | "status">;
export type ConversationEventTurn = Pick<ConversationTurn, "id" | "status">;
