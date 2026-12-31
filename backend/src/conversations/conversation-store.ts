import type { Conversation, ConversationMessage, ConversationTurn, TurnCancellation, TurnDiagnostics } from "./types.js";
import { cloneConversation, cloneMessage, cloneTurn } from "./types.js";

export type NewConversationMessage = Omit<ConversationMessage, "sequence">;

/** Storage boundary intended for a later transactional persistent adapter. */
export interface ConversationStore {
  createConversation(conversation: Conversation): Promise<Conversation>;
  getConversation(conversationId: string): Promise<Conversation | undefined>;
  listConversations(): Promise<readonly Conversation[]>;
  updateConversation(conversationId: string, updates: { title?: string | undefined; status?: Conversation["status"]; settings?: Conversation["settings"]; lastActivityAt?: Date }): Promise<Conversation | undefined>;
  deleteConversation(conversationId: string): Promise<boolean>;
  listMessages(conversationId: string): Promise<readonly ConversationMessage[]>;
  appendMessage(conversationId: string, message: NewConversationMessage): Promise<ConversationMessage | undefined>;
  appendUserAndStartTurn(conversationId: string, userMessage: NewConversationMessage, turn: ConversationTurn): Promise<{ conversation: Conversation; userMessage: ConversationMessage; turn: ConversationTurn; history: readonly ConversationMessage[] } | undefined>;
  finalizeTurn(conversationId: string, turnId: string, status: "completed" | "failed" | "cancelled", completedAt: Date, updates: { assistantMessage?: NewConversationMessage; cancellation?: TurnCancellation; diagnostics?: TurnDiagnostics }): Promise<{ turn: ConversationTurn; assistantMessage?: ConversationMessage } | undefined>;
  getTurn(conversationId: string, turnId: string): Promise<ConversationTurn | undefined>;
  listTurns(conversationId: string): Promise<readonly ConversationTurn[]>;
}

/** In-memory implementation returns detached snapshots to prevent mutable state leaks. */
export class InMemoryConversationStore implements ConversationStore {
  readonly #conversations = new Map<string, Conversation>();
  readonly #messages = new Map<string, ConversationMessage[]>();
  readonly #turns = new Map<string, ConversationTurn[]>();

  async createConversation(conversation: Conversation): Promise<Conversation> {
    if (this.#conversations.has(conversation.id)) throw new Error(`Conversation '${conversation.id}' already exists.`);
    this.#conversations.set(conversation.id, cloneConversation(conversation));
    this.#messages.set(conversation.id, []);
    this.#turns.set(conversation.id, []);
    return cloneConversation(conversation);
  }

  async getConversation(conversationId: string): Promise<Conversation | undefined> {
    const conversation = this.#conversations.get(conversationId);
    return conversation ? cloneConversation(conversation) : undefined;
  }

  async listConversations(): Promise<readonly Conversation[]> {
    return [...this.#conversations.values()].map(cloneConversation).sort((left, right) => right.lastActivityAt.getTime() - left.lastActivityAt.getTime() || left.id.localeCompare(right.id));
  }

  async updateConversation(conversationId: string, updates: { title?: string | undefined; status?: Conversation["status"]; settings?: Conversation["settings"]; lastActivityAt?: Date }): Promise<Conversation | undefined> {
    const current = this.#conversations.get(conversationId);
    if (!current) return undefined;
    const next = cloneConversation({ ...current, ...updates });
    this.#conversations.set(conversationId, next);
    return cloneConversation(next);
  }

  async deleteConversation(conversationId: string): Promise<boolean> {
    this.#messages.delete(conversationId);
    this.#turns.delete(conversationId);
    return this.#conversations.delete(conversationId);
  }

  async listMessages(conversationId: string): Promise<readonly ConversationMessage[]> {
    return (this.#messages.get(conversationId) ?? []).map(cloneMessage);
  }

  async appendMessage(conversationId: string, message: NewConversationMessage): Promise<ConversationMessage | undefined> {
    const conversation = this.#conversations.get(conversationId);
    const messages = this.#messages.get(conversationId);
    if (!conversation || !messages) return undefined;
    const stored = cloneMessage({ ...message, sequence: messages.length + 1 });
    messages.push(stored);
    this.#conversations.set(conversationId, cloneConversation({ ...conversation, lastActivityAt: message.timestamp }));
    return cloneMessage(stored);
  }

  async appendUserAndStartTurn(conversationId: string, userMessage: NewConversationMessage, turn: ConversationTurn): Promise<{ conversation: Conversation; userMessage: ConversationMessage; turn: ConversationTurn; history: readonly ConversationMessage[] } | undefined> {
    const conversation = this.#conversations.get(conversationId);
    const messages = this.#messages.get(conversationId);
    const turns = this.#turns.get(conversationId);
    if (!conversation || !messages || !turns) return undefined;
    const history = messages.map(cloneMessage);
    const storedMessage = cloneMessage({ ...userMessage, sequence: messages.length + 1 });
    const storedTurn = cloneTurn(turn);
    messages.push(storedMessage);
    turns.push(storedTurn);
    this.#conversations.set(conversationId, cloneConversation({ ...conversation, lastActivityAt: turn.startedAt }));
    return { conversation: cloneConversation(this.#conversations.get(conversationId) as Conversation), userMessage: cloneMessage(storedMessage), turn: cloneTurn(storedTurn), history };
  }

  async finalizeTurn(conversationId: string, turnId: string, status: "completed" | "failed" | "cancelled", completedAt: Date, updates: { assistantMessage?: NewConversationMessage; cancellation?: TurnCancellation; diagnostics?: TurnDiagnostics }): Promise<{ turn: ConversationTurn; assistantMessage?: ConversationMessage } | undefined> {
    const turns = this.#turns.get(conversationId);
    const messages = this.#messages.get(conversationId);
    const turnIndex = turns?.findIndex((turn) => turn.id === turnId) ?? -1;
    if (!turns || !messages || turnIndex < 0) return undefined;
    const current = turns[turnIndex];
    if (!current || (current.status !== "running" && current.status !== "pending")) return undefined;
    let assistantMessage: ConversationMessage | undefined;
    if (status === "completed" && updates.assistantMessage) {
      assistantMessage = cloneMessage({ ...updates.assistantMessage, sequence: messages.length + 1 });
      messages.push(assistantMessage);
    }
    const completed: ConversationTurn = {
      ...current,
      status,
      completedAt: new Date(completedAt),
      ...(assistantMessage === undefined ? {} : { assistantMessageId: assistantMessage.id }),
      ...(updates.cancellation === undefined ? {} : { cancellation: { ...updates.cancellation } }),
      ...(updates.diagnostics === undefined ? {} : { diagnostics: { ...updates.diagnostics } }),
    };
    turns[turnIndex] = cloneTurn(completed);
    const conversation = this.#conversations.get(conversationId);
    if (conversation) this.#conversations.set(conversationId, cloneConversation({ ...conversation, lastActivityAt: completedAt }));
    return { turn: cloneTurn(completed), ...(assistantMessage === undefined ? {} : { assistantMessage: cloneMessage(assistantMessage) }) };
  }

  async getTurn(conversationId: string, turnId: string): Promise<ConversationTurn | undefined> {
    const turn = this.#turns.get(conversationId)?.find((candidate) => candidate.id === turnId);
    return turn ? cloneTurn(turn) : undefined;
  }

  async listTurns(conversationId: string): Promise<readonly ConversationTurn[]> {
    return (this.#turns.get(conversationId) ?? []).map(cloneTurn);
  }
}
