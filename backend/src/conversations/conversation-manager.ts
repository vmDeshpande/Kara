import { randomUUID } from "node:crypto";
import { ConversationNotFoundError, InvalidConfigurationError, InvalidTurnStateError } from "../core/errors/index.js";
import type { ModelMessage, ModelToolCall } from "../core/types/index.js";
import { ConversationConfigurationSchema, ConversationCreateSchema, ConversationSettingsSchema, ConversationUserMessageSchema, type ConversationConfiguration, type ConversationCreateInput, type ConversationSettings } from "../config/schemas/conversation.schema.js";
import type { PersonaManager } from "../persona/persona-manager.js";
import { ConversationEvents } from "./events.js";
import { InMemoryConversationStore, type ConversationStore } from "./conversation-store.js";
import type { Conversation, ConversationMessage, ConversationTurn, HistorySnapshot, TurnCancellation, TurnDiagnostics } from "./types.js";

export interface BeginTurnResult {
  readonly conversation: Conversation;
  readonly userMessage: ConversationMessage;
  readonly turn: ConversationTurn;
  readonly history: readonly ConversationMessage[];
}

export interface FinalizeTurnResult {
  readonly turn: ConversationTurn;
  readonly assistantMessage?: ConversationMessage;
}

export interface AddConversationMessage extends ModelMessage {
  readonly metadata?: Readonly<Record<string, string | number | boolean>>;
  readonly toolCalls?: readonly ModelToolCall[];
  readonly execution?: { readonly modelId: string; readonly providerId: string };
}

export class ConversationManager {
  readonly events = new ConversationEvents();
  readonly #configuration: ConversationConfiguration;
  readonly #locks = new Map<string, AsyncMutex>();

  constructor(
    private readonly persona: PersonaManager,
    private readonly store: ConversationStore = new InMemoryConversationStore(),
    configuration: Partial<ConversationConfiguration> = {},
    private readonly now: () => Date = () => new Date(),
  ) {
    const parsed = ConversationConfigurationSchema.safeParse(configuration);
    if (!parsed.success) throw new InvalidConfigurationError("conversation", "Conversation configuration is invalid.");
    this.#configuration = parsed.data;
  }

  async createConversation(input: ConversationCreateInput = {}): Promise<Conversation> {
    const parsed = ConversationCreateSchema.safeParse(input);
    if (!parsed.success) throw new InvalidConfigurationError("conversation", "Conversation creation input is invalid.");
    const settingsResult = ConversationSettingsSchema.safeParse({ ...this.#configuration.defaultSettings, ...parsed.data.settings });
    if (!settingsResult.success) throw new InvalidConfigurationError("conversation", "Conversation settings are invalid.");
    const now = this.now();
    const activePersona = this.persona.getActivePersona();
    const conversation: Conversation = {
      id: randomUUID(), createdAt: now, lastActivityAt: now, status: "active", personaRevision: activePersona.revision,
      settings: settingsResult.data,
      ...(parsed.data.title === undefined ? {} : { title: parsed.data.title }),
    };
    const created = await this.store.createConversation(conversation);
    this.events.emit("conversation.created", { conversationId: created.id, personaRevision: created.personaRevision });
    return created;
  }

  getConversation(conversationId: string): Promise<Conversation | undefined> { return this.store.getConversation(conversationId); }
  listConversations(): Promise<readonly Conversation[]> { return this.store.listConversations(); }
  getHistory(conversationId: string): Promise<HistorySnapshot | undefined> { return this.historySnapshot(conversationId); }
  getMessages(conversationId: string): Promise<readonly ConversationMessage[]> { return this.store.listMessages(conversationId); }
  getTurn(conversationId: string, turnId: string): Promise<ConversationTurn | undefined> { return this.store.getTurn(conversationId, turnId); }
  listTurns(conversationId: string): Promise<readonly ConversationTurn[]> { return this.store.listTurns(conversationId); }

  async updateConversation(conversationId: string, updates: { title?: string | null; status?: "active" | "archived"; settings?: Partial<ConversationSettings> }): Promise<Conversation | undefined> {
    return this.withLock(conversationId, async () => {
      const current = await this.store.getConversation(conversationId);
      if (!current) return undefined;
      const next: { title?: string | undefined; status?: "active" | "archived"; settings?: ConversationSettings; lastActivityAt?: Date } = {};
      if (updates.title !== undefined) {
        if (updates.title === null) next.title = undefined;
        else {
          const result = ConversationCreateSchema.safeParse({ title: updates.title });
          if (!result.success) throw new InvalidConfigurationError("conversation", "Conversation title is invalid.");
          next.title = result.data.title;
        }
      }
      if (updates.status !== undefined) next.status = updates.status;
      if (updates.settings !== undefined) {
        const parsed = ConversationSettingsSchema.safeParse({ ...current.settings, ...updates.settings });
        if (!parsed.success) throw new InvalidConfigurationError("conversation", "Conversation settings are invalid.");
        next.settings = parsed.data;
      }
      next.lastActivityAt = this.now();
      const updated = await this.store.updateConversation(conversationId, next);
      if (updated) this.events.emit("conversation.updated", { conversationId, changedFields: Object.keys(updates) });
      return updated;
    });
  }

  async deleteConversation(conversationId: string): Promise<boolean> {
    return this.withLock(conversationId, async () => {
      const deleted = await this.store.deleteConversation(conversationId);
      if (deleted) this.events.emit("conversation.deleted", { conversationId });
      this.#locks.delete(conversationId);
      return deleted;
    });
  }

  async addMessage(conversationId: string, input: AddConversationMessage): Promise<ConversationMessage> {
    return this.withLock(conversationId, async () => {
      const conversation = await this.requireActiveConversation(conversationId);
      if (typeof input.content !== "string" || !input.content.trim()) throw new InvalidConfigurationError("conversation", "Message content cannot be empty.");
      const message = this.newMessage(input);
      const stored = await this.store.appendMessage(conversationId, message);
      if (!stored) throw new ConversationNotFoundError(conversationId);
      void conversation;
      this.events.emit("conversation.updated", { conversationId, changedFields: ["messages", "lastActivityAt"] });
      return stored;
    });
  }

  async beginTurn(conversationId: string, input: { content: string; metadata?: Readonly<Record<string, string | number | boolean>> }): Promise<BeginTurnResult> {
    return this.withLock(conversationId, async () => {
      const validated = ConversationUserMessageSchema.safeParse(input);
      if (!validated.success) throw new InvalidConfigurationError("conversation", "User message is invalid.");
      const conversation = await this.requireActiveConversation(conversationId);
      if (!this.persona.getRevision(conversation.personaRevision)) throw new InvalidConfigurationError("conversation", "Conversation references an unavailable persona revision.");
      const startedAt = this.now();
      const turn: ConversationTurn = { id: randomUUID(), conversationId, userMessageId: randomUUID(), status: "running", startedAt };
      const message = this.newMessage({ role: "user", content: validated.data.content, ...(validated.data.metadata === undefined ? {} : { metadata: validated.data.metadata }) }, turn.userMessageId, startedAt);
      const result = await this.store.appendUserAndStartTurn(conversationId, message, turn);
      if (!result) throw new ConversationNotFoundError(conversationId);
      this.events.emit("user.message.received", { conversationId, turnId: turn.id, messageId: result.userMessage.id, characterCount: result.userMessage.content.length });
      this.events.emit("turn.started", { conversationId, turnId: turn.id });
      this.events.emit("conversation.updated", { conversationId, changedFields: ["messages", "lastActivityAt"] });
      return result;
    });
  }

  async finalizeTurn(conversationId: string, turnId: string, status: "completed" | "failed" | "cancelled", options: { assistant?: AddConversationMessage; cancellation?: TurnCancellation; diagnostics?: TurnDiagnostics } = {}): Promise<FinalizeTurnResult> {
    return this.withLock(conversationId, async () => {
      if (status === "completed" && !options.assistant) throw new InvalidConfigurationError("conversation", "A completed turn requires an assistant message.");
      if (status === "completed" && options.assistant?.role !== "assistant") throw new InvalidConfigurationError("conversation", "A completed turn requires an assistant response.");
      const assistantMessage = options.assistant ? this.newMessage(options.assistant) : undefined;
      const result = await this.store.finalizeTurn(conversationId, turnId, status, this.now(), {
        ...(assistantMessage === undefined ? {} : { assistantMessage }),
        ...(options.cancellation === undefined ? {} : { cancellation: options.cancellation }),
        ...(options.diagnostics === undefined ? {} : { diagnostics: options.diagnostics }),
      });
      if (!result) throw new InvalidTurnStateError(turnId, status);
      this.events.emit("conversation.updated", { conversationId, changedFields: ["messages", "lastActivityAt", "turns"] });
      return result;
    });
  }

  async appendToolMessage(conversationId: string, input: Omit<AddConversationMessage, "role">): Promise<ConversationMessage> {
    return this.withLock(conversationId, async () => {
      if (!input.toolCallId || !input.name) throw new InvalidConfigurationError("conversation", "Tool messages require a call ID and tool name.");
      const message = this.newMessage({ ...input, role: "tool" });
      const stored = await this.store.appendMessage(conversationId, message);
      if (!stored) throw new InvalidConfigurationError("conversation", "Conversation is unavailable.");
      this.events.emit("conversation.updated", { conversationId, changedFields: ["messages", "lastActivityAt"] });
      return stored;
    });
  }

  async appendToolCallAssistantMessage(conversationId: string, input: Pick<AddConversationMessage, "content" | "toolCalls" | "execution" | "metadata">): Promise<ConversationMessage> {
    return this.withLock(conversationId, async () => {
      const stored = await this.store.appendMessage(conversationId, this.newMessage({ role: "assistant", ...input }));
      if (!stored) throw new InvalidConfigurationError("conversation", "Conversation is unavailable.");
      this.events.emit("conversation.updated", { conversationId, changedFields: ["messages", "lastActivityAt"] });
      return stored;
    });
  }

  private async historySnapshot(conversationId: string): Promise<HistorySnapshot | undefined> {
    return this.withLock(conversationId, async () => {
      const conversation = await this.store.getConversation(conversationId);
      if (!conversation) return undefined;
      return { conversation, messages: await this.store.listMessages(conversationId) };
    });
  }

  private async requireActiveConversation(conversationId: string): Promise<Conversation> {
    const conversation = await this.store.getConversation(conversationId);
    if (!conversation) throw new ConversationNotFoundError(conversationId);
    if (conversation.status !== "active") throw new InvalidConfigurationError("conversation", "Archived conversations cannot receive messages.");
    return conversation;
  }

  private newMessage(input: AddConversationMessage, id: string = randomUUID(), timestamp = this.now()): Omit<ConversationMessage, "sequence"> {
    return {
      id, role: input.role, content: input.content, timestamp,
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.toolCallId === undefined ? {} : { toolCallId: input.toolCallId }),
      ...(input.metadata === undefined ? {} : { metadata: { ...input.metadata } }),
      ...(input.toolCalls === undefined ? {} : { toolCalls: input.toolCalls.map((call) => ({ ...call, arguments: structuredClone(call.arguments) })) }),
      ...(input.execution === undefined ? {} : { execution: { ...input.execution } }),
    };
  }

  private withLock<T>(conversationId: string, operation: () => Promise<T>): Promise<T> {
    let lock = this.#locks.get(conversationId);
    if (!lock) { lock = new AsyncMutex(); this.#locks.set(conversationId, lock); }
    return lock.runExclusive(operation);
  }
}

class AsyncMutex {
  #tail: Promise<void> = Promise.resolve();
  async runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => { release = resolve; });
    const previous = this.#tail;
    this.#tail = current;
    await previous;
    try { return await operation(); } finally { release(); }
  }
}
