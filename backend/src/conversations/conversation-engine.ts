import { randomUUID } from "node:crypto";
import { KaraError, InvalidConfigurationError } from "../core/errors/index.js";
import type { ModelToolCall } from "../core/types/index.js";
import { ConversationConfigurationSchema, ConversationTurnRequestSchema, type ConversationConfiguration, type ConversationTurnRequestInput } from "../config/schemas/conversation.schema.js";
import type { OrchestrationRequest } from "../config/schemas/orchestration.schema.js";
import type { OrchestrationResult, OrchestrationStreamEvent } from "../models/orchestration-engine.js";
import type { PersonaManager } from "../persona/persona-manager.js";
import { ContextBuilder, type ContextBuildResult } from "./context-builder.js";
import { ConversationManager } from "./conversation-manager.js";
import type { ConversationMessage, ConversationTurn, TurnCancellation, TurnDiagnostics } from "./types.js";

export interface ConversationOrchestrator {
  execute(request: OrchestrationRequest, options?: { signal?: AbortSignal }): Promise<OrchestrationResult>;
  stream(request: OrchestrationRequest, options?: { signal?: AbortSignal }): AsyncIterable<OrchestrationStreamEvent>;
}

export type ConversationTurnRequest = ConversationTurnRequestInput;

export interface ConversationTurnResult {
  readonly turn: ConversationTurn;
  readonly userMessage: ConversationMessage;
  readonly assistantMessage: ConversationMessage;
  readonly context: ContextBuildResult;
  readonly orchestration: OrchestrationResult;
}

export type ConversationStreamEvent =
  | { readonly type: "chunk"; readonly conversationId: string; readonly turnId: string; readonly chunk: string }
  | { readonly type: "complete"; readonly conversationId: string; readonly turn: ConversationTurn; readonly assistantMessage: ConversationMessage; readonly context: ContextBuildResult }
  | { readonly type: "error"; readonly conversationId: string; readonly turnId: string; readonly error: KaraError };

export class ConversationEngine {
  readonly #configuration: ConversationConfiguration;
  constructor(
    private readonly conversations: ConversationManager,
    private readonly persona: PersonaManager,
    private readonly contextBuilder: ContextBuilder,
    private readonly orchestration: ConversationOrchestrator,
    configuration: Partial<ConversationConfiguration> = {},
    private readonly now: () => Date = () => new Date(),
  ) {
    const parsed = ConversationConfigurationSchema.safeParse(configuration);
    if (!parsed.success) throw new InvalidConfigurationError("conversation-engine", "Conversation engine configuration is invalid.");
    this.#configuration = parsed.data;
  }

  async sendMessage(input: ConversationTurnRequest, options: { signal?: AbortSignal } = {}): Promise<ConversationTurnResult> {
    const prepared = this.prepareInput(input);
    const started = await this.conversations.beginTurn(prepared.conversationId, { content: prepared.content });
    let context: ContextBuildResult | undefined;
    try {
      context = await this.buildContext(started, prepared);
      this.emitContext(started, context);
      this.conversations.events.emit("inference.started", { conversationId: prepared.conversationId, turnId: started.turn.id });
      const result = await this.orchestration.execute(this.orchestrationRequest(started, context, prepared), options.signal ? { signal: options.signal } : {});
      const assistantInput = {
        role: "assistant" as const,
        content: result.response.content,
        execution: { modelId: result.modelId, providerId: result.providerId },
        ...(result.response.toolCalls.length ? { toolCalls: result.response.toolCalls } : {}),
        metadata: { finishReason: result.response.finishReason, ...(result.response.usage?.inputTokens === undefined ? {} : { inputTokens: result.response.usage.inputTokens }), ...(result.response.usage?.outputTokens === undefined ? {} : { outputTokens: result.response.usage.outputTokens }) },
      };
      this.conversations.events.emit("assistant.response.received", { conversationId: prepared.conversationId, turnId: started.turn.id, characterCount: result.response.content.length });
      const finalized = await this.conversations.finalizeTurn(prepared.conversationId, started.turn.id, "completed", { assistant: assistantInput, diagnostics: diagnostics(result, context, started.turn.startedAt, this.now()) });
      this.conversations.events.emit("turn.completed", { conversationId: prepared.conversationId, turnId: started.turn.id, modelId: result.modelId, providerId: result.providerId });
      return { turn: finalized.turn, userMessage: started.userMessage, assistantMessage: finalized.assistantMessage as ConversationMessage, context, orchestration: result };
    } catch (error) {
      const failure = normalizeError(error);
      const cancelled = failure.code === "CANCELLED" || (options.signal?.aborted ?? false);
      const timeout = failure.code === "TIMEOUT";
      const status = cancelled || timeout ? "cancelled" : "failed";
      const cancellation = status === "cancelled" ? { reason: timeout ? "timeout" as const : cancelled ? "caller" as const : "unknown" as const, message: failure.code } : undefined;
      await this.conversations.finalizeTurn(prepared.conversationId, started.turn.id, status, {
        ...(cancellation === undefined ? {} : { cancellation }),
        diagnostics: { errorCode: failure.code, durationMs: this.now().getTime() - started.turn.startedAt.getTime(), ...(context ? { contextHistoryTruncated: context.historyTruncated, omittedHistoryMessages: context.omittedHistoryMessages, includedSupplementalItems: context.includedSupplementalItems, omittedSupplementalItems: context.omittedSupplementalItems } : {}) },
      });
      if (status === "cancelled") this.conversations.events.emit("turn.cancelled", { conversationId: prepared.conversationId, turnId: started.turn.id, reason: cancellation?.reason ?? "unknown" });
      else this.conversations.events.emit("turn.failed", { conversationId: prepared.conversationId, turnId: started.turn.id, status, error: failure });
      throw error;
    }
  }

  stream(input: ConversationTurnRequest, options: { signal?: AbortSignal } = {}): AsyncIterableIterator<ConversationStreamEvent> {
    return manageStream((signal) => this.streamTurn(input, signal ? { signal } : {}), options.signal);
  }

  private async *streamTurn(input: ConversationTurnRequest, options: { signal?: AbortSignal }): AsyncIterable<ConversationStreamEvent> {
    let prepared: ConversationTurnRequest;
    try { prepared = this.prepareInput(input); }
    catch (error) { yield { type: "error", conversationId: input.conversationId, turnId: "", error: normalizeError(error) }; return; }
    let started: Awaited<ReturnType<ConversationManager["beginTurn"]>>;
    try { started = await this.conversations.beginTurn(prepared.conversationId, { content: prepared.content }); }
    catch (error) { yield { type: "error", conversationId: prepared.conversationId, turnId: "", error: normalizeError(error) }; return; }
    let context: ContextBuildResult | undefined;
    let terminal = false;
    let content = "";
    let toolCalls: ModelToolCall[] = [];
    try {
      context = await this.buildContext(started, prepared);
      this.emitContext(started, context);
      this.conversations.events.emit("inference.started", { conversationId: prepared.conversationId, turnId: started.turn.id });
      let orchestrationComplete = false;
      for await (const event of this.orchestration.stream(this.orchestrationRequest(started, context, prepared), options.signal ? { signal: options.signal } : {})) {
        if (event.type === "chunk") {
          content += event.chunk.content;
          if (event.chunk.toolCalls) toolCalls.push(...event.chunk.toolCalls);
          if (event.chunk.content) yield { type: "chunk", conversationId: prepared.conversationId, turnId: started.turn.id, chunk: event.chunk.content };
        } else if (event.type === "error") {
          const failure = event.error;
          const status = failure.code === "CANCELLED" || failure.code === "TIMEOUT" ? "cancelled" : "failed";
          const cancellation: TurnCancellation | undefined = status === "cancelled" ? { reason: failure.code === "TIMEOUT" ? "timeout" : "caller", message: failure.code } : undefined;
          await this.conversations.finalizeTurn(prepared.conversationId, started.turn.id, status, { ...(cancellation ? { cancellation } : {}), diagnostics: { errorCode: failure.code, durationMs: this.now().getTime() - started.turn.startedAt.getTime(), contextHistoryTruncated: context.historyTruncated, omittedHistoryMessages: context.omittedHistoryMessages, includedSupplementalItems: context.includedSupplementalItems, omittedSupplementalItems: context.omittedSupplementalItems } });
          terminal = true;
          this.emitFailure(prepared.conversationId, started.turn.id, status, failure, cancellation);
          yield { type: "error", conversationId: prepared.conversationId, turnId: started.turn.id, error: failure };
          return;
        } else {
          orchestrationComplete = true;
          const assistant: AddAssistantMessage = { role: "assistant", content, execution: { modelId: event.result.modelId, providerId: event.result.providerId }, ...(toolCalls.length ? { toolCalls } : {}), metadata: { finishReason: event.finishReason, attemptCount: event.result.attemptCount } };
          this.conversations.events.emit("assistant.response.received", { conversationId: prepared.conversationId, turnId: started.turn.id, characterCount: content.length });
          const finalized = await this.conversations.finalizeTurn(prepared.conversationId, started.turn.id, "completed", { assistant, diagnostics: { modelId: event.result.modelId, providerId: event.result.providerId, attemptCount: event.result.attemptCount, durationMs: this.now().getTime() - started.turn.startedAt.getTime(), contextHistoryTruncated: context.historyTruncated, omittedHistoryMessages: context.omittedHistoryMessages, includedSupplementalItems: context.includedSupplementalItems, omittedSupplementalItems: context.omittedSupplementalItems } });
          terminal = true;
          this.conversations.events.emit("turn.completed", { conversationId: prepared.conversationId, turnId: started.turn.id, modelId: event.result.modelId, providerId: event.result.providerId });
          yield { type: "complete", conversationId: prepared.conversationId, turn: finalized.turn, assistantMessage: finalized.assistantMessage as ConversationMessage, context };
          return;
        }
      }
      if (!orchestrationComplete && !terminal) throw new KaraError("Orchestration stream ended without completion.", "MALFORMED_RESPONSE", { component: "conversation-engine", operation: "stream" });
    } catch (error) {
      if (terminal) return;
      const failure = normalizeError(error);
      const cancelled = failure.code === "CANCELLED" || failure.code === "TIMEOUT" || (options.signal?.aborted ?? false);
      const status = cancelled ? "cancelled" : "failed";
      const cancellation: TurnCancellation | undefined = cancelled ? { reason: failure.code === "TIMEOUT" ? "timeout" : "caller", message: failure.code } : undefined;
      await this.conversations.finalizeTurn(prepared.conversationId, started.turn.id, status, { ...(cancellation ? { cancellation } : {}), diagnostics: { errorCode: failure.code, durationMs: this.now().getTime() - started.turn.startedAt.getTime(), ...(context ? { contextHistoryTruncated: context.historyTruncated, omittedHistoryMessages: context.omittedHistoryMessages, includedSupplementalItems: context.includedSupplementalItems, omittedSupplementalItems: context.omittedSupplementalItems } : {}) } });
      terminal = true;
      this.emitFailure(prepared.conversationId, started.turn.id, status, failure, cancellation);
      yield { type: "error", conversationId: prepared.conversationId, turnId: started.turn.id, error: failure };
    } finally {
      if (!terminal) {
        const cancellation: TurnCancellation = { reason: "consumer_stopped", message: "Stream consumer stopped before orchestration completed." };
        await this.conversations.finalizeTurn(prepared.conversationId, started.turn.id, "cancelled", { cancellation, diagnostics: { errorCode: "CANCELLED", ...(context ? { contextHistoryTruncated: context.historyTruncated, omittedHistoryMessages: context.omittedHistoryMessages } : {}) } });
        this.conversations.events.emit("turn.cancelled", { conversationId: prepared.conversationId, turnId: started.turn.id, reason: cancellation.reason });
      }
    }
  }

  private prepareInput(input: ConversationTurnRequest): ConversationTurnRequest {
    const parsed = ConversationTurnRequestSchema.safeParse(input);
    if (!parsed.success) throw new InvalidConfigurationError("conversation-engine", "Conversation turn request is invalid.");
    return parsed.data;
  }

  private async buildContext(started: Awaited<ReturnType<ConversationManager["beginTurn"]>>, request: ConversationTurnRequest): Promise<ContextBuildResult> {
    const persona = this.persona.getRevision(started.conversation.personaRevision);
    if (!persona) throw new InvalidConfigurationError("conversation-engine", "Conversation persona revision is unavailable.");
    return this.contextBuilder.build({ conversationId: started.conversation.id, persona, history: started.history, currentUserMessage: started.userMessage.content, ...(request.requestInstructions === undefined ? {} : { requestInstructions: request.requestInstructions }) });
  }

  private orchestrationRequest(started: Awaited<ReturnType<ConversationManager["beginTurn"]>>, context: ContextBuildResult, input: ConversationTurnRequest) {
    const settings = started.conversation.settings;
    const timeoutMs = input.timeoutMs ?? settings.timeoutMs ?? this.#configuration.requestTimeoutMs;
    return {
      requestId: started.turn.id,
      messages: context.messages.map((message) => ({ ...message })),
      requiredCapabilities: [...(input.requiredCapabilities ?? settings.requiredCapabilities)],
      preferredCapabilities: [...(input.preferredCapabilities ?? settings.preferredCapabilities)],
      preferredModelIds: [...(input.preferredModelIds ?? settings.preferredModelIds)],
      preferredProviderIds: [...(input.preferredProviderIds ?? settings.preferredProviderIds)],
      ...((input.temperature ?? settings.temperature) === undefined ? {} : { temperature: input.temperature ?? settings.temperature }),
      ...((input.maxOutputTokens ?? settings.maxOutputTokens) === undefined ? {} : { maxOutputTokens: input.maxOutputTokens ?? settings.maxOutputTokens }),
      timeoutMs,
      idempotent: false,
      metadata: { conversationId: started.conversation.id, turnId: started.turn.id, personaRevision: context.personaRevision },
    };
  }

  private emitContext(started: Awaited<ReturnType<ConversationManager["beginTurn"]>>, context: ContextBuildResult): void {
    this.conversations.events.emit("context.built", { conversationId: started.conversation.id, turnId: started.turn.id, messageCount: context.messages.length, historyTruncated: context.historyTruncated, omittedHistoryMessages: context.omittedHistoryMessages, includedSupplementalItems: context.includedSupplementalItems, omittedSupplementalItems: context.omittedSupplementalItems });
  }

  private emitFailure(conversationId: string, turnId: string, status: "failed" | "cancelled", error: KaraError, cancellation?: TurnCancellation): void {
    if (status === "cancelled") this.conversations.events.emit("turn.cancelled", { conversationId, turnId, reason: cancellation?.reason ?? "unknown" });
    else this.conversations.events.emit("turn.failed", { conversationId, turnId, status, error });
  }
}

type AddAssistantMessage = NonNullable<Parameters<ConversationManager["finalizeTurn"]>[3]>["assistant"];

function diagnostics(result: OrchestrationResult, context: ContextBuildResult, startedAt: Date, now: Date): TurnDiagnostics {
  return { modelId: result.modelId, providerId: result.providerId, attemptCount: result.attemptCount, durationMs: now.getTime() - startedAt.getTime(), contextHistoryTruncated: context.historyTruncated, omittedHistoryMessages: context.omittedHistoryMessages, includedSupplementalItems: context.includedSupplementalItems, omittedSupplementalItems: context.omittedSupplementalItems };
}

function normalizeError(error: unknown): KaraError {
  if (error instanceof KaraError) return error;
  return new KaraError("Conversation operation failed.", "ORCHESTRATION_FAILED", { component: "conversation-engine" });
}

function manageStream(create: (signal: AbortSignal) => AsyncIterable<ConversationStreamEvent>, parent?: AbortSignal): AsyncIterableIterator<ConversationStreamEvent> {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parent?.reason);
  if (parent?.aborted) abortFromParent(); else parent?.addEventListener("abort", abortFromParent, { once: true });
  const iterator = create(controller.signal)[Symbol.asyncIterator]();
  return {
    next: () => iterator.next(),
    return: async () => {
      controller.abort(new KaraError("Conversation stream consumer stopped.", "CANCELLED", { component: "conversation-engine" }));
      parent?.removeEventListener("abort", abortFromParent);
      return iterator.return ? iterator.return() : { done: true, value: undefined };
    },
    throw: async (error?: unknown) => {
      controller.abort(error);
      parent?.removeEventListener("abort", abortFromParent);
      if (iterator.throw) return iterator.throw(error);
      throw error;
    },
    [Symbol.asyncIterator]() { return this; },
  };
}
