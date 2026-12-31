import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { ConversationRole } from "../core/types/index.js";
import type { ConversationSettings } from "../config/schemas/conversation.schema.js";
import type { ConversationStatus, TurnCancellation, TurnDiagnostics, TurnStatus } from "../conversations/types.js";
import type { PersonaConfiguration } from "../config/schemas/persona.schema.js";
import type { MemoryCategory, MemoryMetadata, MemoryState } from "../memory/types.js";

export const conversations = sqliteTable("conversations", {
  id: text("id").primaryKey(),
  title: text("title"),
  status: text("status").$type<ConversationStatus>().notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  lastActivityAt: integer("last_activity_at", { mode: "timestamp_ms" }).notNull(),
  personaRevision: integer("persona_revision").notNull(),
  settings: text("settings", { mode: "json" }).$type<ConversationSettings>().notNull(),
});

export const messages = sqliteTable("messages", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  sequence: integer("sequence").notNull(),
  role: text("role").$type<ConversationRole>().notNull(),
  content: text("content").notNull(),
  timestamp: integer("timestamp", { mode: "timestamp_ms" }).notNull(),
  name: text("name"),
  toolCallId: text("tool_call_id"),
  toolCalls: text("tool_calls", { mode: "json" }).$type<readonly unknown[]>(),
  metadata: text("metadata", { mode: "json" }).$type<Readonly<Record<string, string | number | boolean>>>(),
  modelId: text("model_id"),
  providerId: text("provider_id"),
}, (table) => [uniqueIndex("messages_conversation_sequence_uq").on(table.conversationId, table.sequence), index("messages_conversation_idx").on(table.conversationId)]);

export const turns = sqliteTable("turns", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  userMessageId: text("user_message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  assistantMessageId: text("assistant_message_id").references(() => messages.id, { onDelete: "set null" }),
  status: text("status").$type<TurnStatus>().notNull(),
  startedAt: integer("started_at", { mode: "timestamp_ms" }).notNull(),
  completedAt: integer("completed_at", { mode: "timestamp_ms" }),
  cancellation: text("cancellation", { mode: "json" }).$type<TurnCancellation>(),
  diagnostics: text("diagnostics", { mode: "json" }).$type<TurnDiagnostics>(),
}, (table) => [index("turns_conversation_idx").on(table.conversationId, table.startedAt)]);

export const personaRevisions = sqliteTable("persona_revisions", {
  revision: integer("revision").primaryKey(),
  configuration: text("configuration", { mode: "json" }).$type<PersonaConfiguration>().notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const applicationSettings = sqliteTable("application_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const memories = sqliteTable("memories", {
  id: text("id").primaryKey(),
  category: text("category").$type<MemoryCategory>().notNull(),
  content: text("content").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  sourceConversationId: text("source_conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  sourceMessageId: text("source_message_id").references(() => messages.id, { onDelete: "set null" }),
  importance: real("importance").notNull(),
  confidence: real("confidence").notNull(),
  tags: text("tags", { mode: "json" }).$type<readonly string[]>().notNull(),
  state: text("state").$type<MemoryState>().notNull(),
  metadata: text("metadata", { mode: "json" }).$type<MemoryMetadata>(),
  duplicateKey: text("duplicate_key").notNull(),
}, (table) => [index("memories_category_state_idx").on(table.category, table.state), index("memories_updated_idx").on(table.updatedAt)]);

export const memorySchema = { conversations, messages, turns, personaRevisions, applicationSettings, memories };
