import { desc, eq } from "drizzle-orm";
import { DatabaseOperationError, InvalidConfigurationError } from "../core/errors/index.js";
import { ConversationSettingsSchema } from "../config/schemas/conversation.schema.js";
import type { ConversationRole } from "../core/types/index.js";
import type { ConversationStore, NewConversationMessage } from "../conversations/conversation-store.js";
import type { Conversation, ConversationMessage, ConversationTurn, TurnCancellation, TurnDiagnostics } from "../conversations/types.js";
import { cloneConversation, cloneTurn } from "../conversations/types.js";
import type { KaraDatabase } from "./database.js";
import { conversations, messages, turns } from "./schema.js";

export class SQLiteConversationStore implements ConversationStore {
  constructor(private readonly database: KaraDatabase) {}

  async createConversation(conversation: Conversation): Promise<Conversation> {
    return guard("create conversation", () => {
      this.database.orm.insert(conversations).values({ ...conversation, title: conversation.title ?? null }).run();
      return cloneConversation(conversation);
    });
  }

  async getConversation(conversationId: string): Promise<Conversation | undefined> {
    return guard("get conversation", () => {
      const row = this.database.orm.select().from(conversations).where(eq(conversations.id, conversationId)).get();
      return row ? mapConversation(row) : undefined;
    });
  }

  async listConversations(): Promise<readonly Conversation[]> {
    return guard("list conversations", () => this.database.orm.select().from(conversations).orderBy(desc(conversations.lastActivityAt), conversations.id).all().map(mapConversation));
  }

  async updateConversation(conversationId: string, updates: { title?: string | undefined; status?: Conversation["status"]; settings?: Conversation["settings"]; lastActivityAt?: Date }): Promise<Conversation | undefined> {
    return guard("update conversation", () => {
      const set: Partial<typeof conversations.$inferInsert> = {};
      if (Object.hasOwn(updates, "title")) set.title = updates.title ?? null;
      if (updates.status !== undefined) set.status = updates.status;
      if (updates.settings !== undefined) set.settings = updates.settings;
      if (updates.lastActivityAt !== undefined) set.lastActivityAt = updates.lastActivityAt;
      this.database.orm.update(conversations).set(set).where(eq(conversations.id, conversationId)).run();
      const row = this.database.orm.select().from(conversations).where(eq(conversations.id, conversationId)).get();
      return row ? mapConversation(row) : undefined;
    });
  }

  async deleteConversation(conversationId: string): Promise<boolean> {
    return guard("delete conversation", () => this.database.transaction(() => {
      const existing = this.database.orm.select({ id: conversations.id }).from(conversations).where(eq(conversations.id, conversationId)).get();
      if (!existing) return false;
      this.database.orm.delete(conversations).where(eq(conversations.id, conversationId)).run();
      return true;
    }));
  }

  async listMessages(conversationId: string): Promise<readonly ConversationMessage[]> {
    return guard("list messages", () => this.database.orm.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(messages.sequence).all().map(mapMessage));
  }

  async appendMessage(conversationId: string, message: NewConversationMessage): Promise<ConversationMessage | undefined> {
    return guard("append message", () => this.database.transaction(() => {
      const conversation = this.database.orm.select().from(conversations).where(eq(conversations.id, conversationId)).get();
      if (!conversation) return undefined;
      const sequence = nextSequence(conversationId, this.database);
      this.insertMessage(conversationId, sequence, message);
      this.database.orm.update(conversations).set({ lastActivityAt: message.timestamp }).where(eq(conversations.id, conversationId)).run();
      const row = this.database.orm.select().from(messages).where(eq(messages.id, message.id)).get();
      if (!row) throw new DatabaseOperationError("read appended message");
      return mapMessage(row);
    }));
  }

  async appendUserAndStartTurn(conversationId: string, userMessage: NewConversationMessage, turn: ConversationTurn): Promise<{ conversation: Conversation; userMessage: ConversationMessage; turn: ConversationTurn; history: readonly ConversationMessage[] } | undefined> {
    return guard("start conversation turn", () => this.database.transaction(() => {
      const conversationRow = this.database.orm.select().from(conversations).where(eq(conversations.id, conversationId)).get();
      if (!conversationRow) return undefined;
      const history = this.database.orm.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(messages.sequence).all().map(mapMessage);
      const sequence = nextSequence(conversationId, this.database);
      this.insertMessage(conversationId, sequence, userMessage);
      const userRow = this.database.orm.select().from(messages).where(eq(messages.id, userMessage.id)).get();
      if (!userRow) throw new DatabaseOperationError("read inserted user message");
      const insertedUser = mapMessage(userRow);
      this.database.orm.insert(turns).values({ id: turn.id, conversationId, userMessageId: userMessage.id, assistantMessageId: turn.assistantMessageId ?? null, status: turn.status, startedAt: turn.startedAt, completedAt: turn.completedAt ?? null, cancellation: turn.cancellation, diagnostics: turn.diagnostics }).run();
      this.database.orm.update(conversations).set({ lastActivityAt: turn.startedAt }).where(eq(conversations.id, conversationId)).run();
      const updatedConversation = this.database.orm.select().from(conversations).where(eq(conversations.id, conversationId)).get();
      if (!updatedConversation) throw new DatabaseOperationError("read started conversation");
      return { conversation: mapConversation(updatedConversation), userMessage: insertedUser, turn: cloneTurn(turn), history };
    }));
  }

  async finalizeTurn(conversationId: string, turnId: string, status: "completed" | "failed" | "cancelled", completedAt: Date, updates: { assistantMessage?: NewConversationMessage; cancellation?: TurnCancellation; diagnostics?: TurnDiagnostics }): Promise<{ turn: ConversationTurn; assistantMessage?: ConversationMessage } | undefined> {
    return guard("finalize conversation turn", () => this.database.transaction(() => {
      const currentRow = this.database.orm.select().from(turns).where(eq(turns.id, turnId)).get();
      if (!currentRow || currentRow.conversationId !== conversationId || !["running", "pending"].includes(currentRow.status)) return undefined;
      let assistantMessage: ConversationMessage | undefined;
      if (status === "completed" && updates.assistantMessage) {
        const sequence = nextSequence(conversationId, this.database);
        this.insertMessage(conversationId, sequence, updates.assistantMessage);
        const assistantRow = this.database.orm.select().from(messages).where(eq(messages.id, updates.assistantMessage.id)).get();
        if (!assistantRow) throw new DatabaseOperationError("read inserted assistant message");
        assistantMessage = mapMessage(assistantRow);
      }
      this.database.orm.update(turns).set({ status, completedAt, assistantMessageId: assistantMessage?.id ?? null, cancellation: updates.cancellation, diagnostics: updates.diagnostics }).where(eq(turns.id, turnId)).run();
      this.database.orm.update(conversations).set({ lastActivityAt: completedAt }).where(eq(conversations.id, conversationId)).run();
      const row = this.database.orm.select().from(turns).where(eq(turns.id, turnId)).get();
      if (!row) throw new DatabaseOperationError("read finalized turn");
      return { turn: mapTurn(row), ...(assistantMessage === undefined ? {} : { assistantMessage }) };
    }));
  }

  async getTurn(conversationId: string, turnId: string): Promise<ConversationTurn | undefined> {
    return guard("get conversation turn", () => {
      const row = this.database.orm.select().from(turns).where(eq(turns.id, turnId)).get();
      return row?.conversationId === conversationId ? mapTurn(row) : undefined;
    });
  }

  async listTurns(conversationId: string): Promise<readonly ConversationTurn[]> {
    return guard("list conversation turns", () => this.database.orm.select().from(turns).where(eq(turns.conversationId, conversationId)).orderBy(turns.startedAt, turns.id).all().map(mapTurn));
  }

  private insertMessage(conversationId: string, sequence: number, message: NewConversationMessage): void {
    this.database.orm.insert(messages).values({
      id: message.id, conversationId, sequence, role: message.role, content: message.content, timestamp: message.timestamp,
      name: message.name ?? null, toolCallId: message.toolCallId ?? null, toolCalls: message.toolCalls, metadata: message.metadata,
      modelId: message.execution?.modelId ?? null, providerId: message.execution?.providerId ?? null,
    }).run();
  }
}

function nextSequence(conversationId: string, database: KaraDatabase): number {
  const row = database.client.prepare("SELECT COALESCE(MAX(sequence), 0) AS sequence FROM messages WHERE conversation_id = ?").get(conversationId) as { sequence: number };
  return row.sequence + 1;
}

function mapConversation(row: typeof conversations.$inferSelect): Conversation {
  const settings = ConversationSettingsSchema.safeParse(row.settings);
  if (!settings.success || !["active", "archived"].includes(row.status)) throw new InvalidConfigurationError("conversation-store", "Persisted conversation record is invalid.");
  return { id: row.id, status: row.status, createdAt: new Date(row.createdAt), lastActivityAt: new Date(row.lastActivityAt), personaRevision: row.personaRevision, settings: settings.data, ...(row.title === null ? {} : { title: row.title }) };
}

function mapMessage(row: typeof messages.$inferSelect): ConversationMessage {
  if (!["system", "user", "assistant", "tool"].includes(row.role)) throw new InvalidConfigurationError("conversation-store", "Persisted message role is invalid.");
  return {
    id: row.id, sequence: row.sequence, role: row.role as ConversationRole, content: row.content, timestamp: new Date(row.timestamp),
    ...(row.name === null ? {} : { name: row.name }), ...(row.toolCallId === null ? {} : { toolCallId: row.toolCallId }),
    ...(row.toolCalls == null ? {} : { toolCalls: row.toolCalls as NonNullable<ConversationMessage["toolCalls"]> }),
    ...(row.metadata == null ? {} : { metadata: row.metadata }),
    ...(row.modelId === null || row.providerId === null ? {} : { execution: { modelId: row.modelId, providerId: row.providerId } }),
  };
}

function mapTurn(row: typeof turns.$inferSelect): ConversationTurn {
  if (!["pending", "running", "completed", "failed", "cancelled"].includes(row.status)) throw new InvalidConfigurationError("conversation-store", "Persisted turn state is invalid.");
  return { id: row.id, conversationId: row.conversationId, userMessageId: row.userMessageId, status: row.status, startedAt: new Date(row.startedAt), ...(row.assistantMessageId === null ? {} : { assistantMessageId: row.assistantMessageId }), ...(row.completedAt === null ? {} : { completedAt: new Date(row.completedAt) }), ...(row.cancellation === null ? {} : { cancellation: row.cancellation }), ...(row.diagnostics === null ? {} : { diagnostics: row.diagnostics }) };
}

function guard<T>(operation: string, callback: () => T): T {
  try { return callback(); }
  catch (error) { if (error instanceof InvalidConfigurationError || error instanceof DatabaseOperationError) throw error; throw new DatabaseOperationError(operation); }
}
