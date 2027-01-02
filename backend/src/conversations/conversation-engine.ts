import { randomUUID } from "node:crypto";
import { KaraError, InvalidConfigurationError } from "../core/errors/index.js";
import type { ModelToolCall, ModelToolCallDelta } from "../core/types/index.js";
import {
  ConversationConfigurationSchema,
  ConversationTurnRequestSchema,
  type ConversationConfiguration,
  type ConversationTurnRequestInput,
} from "../config/schemas/conversation.schema.js";
import type { OrchestrationRequest } from "../config/schemas/orchestration.schema.js";
import type {
  OrchestrationResult,
  OrchestrationStreamEvent,
} from "../models/orchestration-engine.js";
import type { PersonaManager } from "../persona/persona-manager.js";
import { ContextBuilder, type ContextBuildResult } from "./context-builder.js";
import { ConversationManager } from "./conversation-manager.js";
import type {
  ConversationMessage,
  ConversationTurn,
  TurnCancellation,
  TurnDiagnostics,
} from "./types.js";
import type { ToolExecutionRuntime } from "../tools/tool-execution-runtime.js";
import { ToolCatalog } from "../tools/tool-catalog.js";
import {
  TransientImageStore,
  extractToolImages,
  imageSummary,
  serializeToolResult,
  stripToolImages,
} from "../tools/tool-images.js";
import type { VisionImageInput } from "../vision/types.js";
import type { ModelMessage } from "../core/types/index.js";
export interface ConversationOrchestrator {
  execute(
    request: OrchestrationRequest,
    options?: { signal?: AbortSignal },
  ): Promise<OrchestrationResult>;
  stream(
    request: OrchestrationRequest,
    options?: { signal?: AbortSignal },
  ): AsyncIterable<OrchestrationStreamEvent>;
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
  | {
      readonly type: "chunk";
      readonly conversationId: string;
      readonly turnId: string;
      readonly chunk: string;
    }
  | {
      readonly type: "tool_call_started";
      readonly conversationId: string;
      readonly turnId: string;
      readonly toolCallId: string;
      readonly toolName: string;
    }
  | {
      readonly type: "approval_required";
      readonly conversationId: string;
      readonly turnId: string;
      readonly toolCallId: string;
      readonly toolName: string;
    }
  | {
      readonly type: "tool_execution_status";
      readonly conversationId: string;
      readonly turnId: string;
      readonly toolCallId: string;
      readonly status: "started" | "completed" | "failed";
    }
  | {
      readonly type: "tool_result";
      readonly conversationId: string;
      readonly turnId: string;
      readonly toolCallId: string;
      readonly toolName: string;
      readonly result: import("../core/types/index.js").ToolExecutionResult<unknown>;
    }
  | {
      readonly type: "complete";
      readonly conversationId: string;
      readonly turn: ConversationTurn;
      readonly assistantMessage: ConversationMessage;
      readonly context: ContextBuildResult;
    }
  | {
      readonly type: "error";
      readonly conversationId: string;
      readonly turnId: string;
      readonly error: KaraError;
    };
export class ConversationEngine {
  readonly #configuration: ConversationConfiguration;
  constructor(
    private readonly conversations: ConversationManager,
    private readonly persona: PersonaManager,
    private readonly contextBuilder: ContextBuilder,
    private readonly orchestration: ConversationOrchestrator,
    configuration: Partial<ConversationConfiguration> = {},
    private readonly now: () => Date = () => new Date(),
    private readonly toolRuntime?: ToolExecutionRuntime,
    private readonly toolCatalog?: ToolCatalog,
    private readonly activeModelProvider?: {
      readonly getPreferredModelId: () => string | undefined;
    },
    private readonly modelSupport?: {
      readonly supportsVision: (modelId: string) => boolean;
    },
  ) {
    const parsed = ConversationConfigurationSchema.safeParse(configuration);
    if (!parsed.success)
      throw new InvalidConfigurationError(
        "conversation-engine",
        "Conversation engine configuration is invalid.",
      );
    this.#configuration = parsed.data;
  }
  async sendMessage(
    input: ConversationTurnRequest,
    options: { signal?: AbortSignal } = {},
  ): Promise<ConversationTurnResult> {
    const prepared = this.prepareInput(input);
    const started = await this.conversations.beginTurn(
      prepared.conversationId,
      {
        content: persistedContent(
          prepared.content,
          prepared.images?.length ?? 0,
        ),
      },
    );
    let context: ContextBuildResult | undefined;
    const imageStore = new TransientImageStore();
      const agentStartedAt = this.now().getTime();
      const recentCallSignatures: string[] = [];
      let consecutiveFailureSignature: string | undefined;
      let consecutiveFailureCount = 0;
    try {
      context = await this.buildContext(started, prepared);
      this.emitContext(started, context);
      this.conversations.events.emit("inference.started", {
        conversationId: prepared.conversationId,
        turnId: started.turn.id,
      });
      let request: OrchestrationRequest = this.orchestrationRequest(
        started,
        context,
        prepared,
      );
      const descriptors =
        this.toolRuntime && this.toolCatalog
          ? this.toolCatalog.descriptors({
              modelSupportsToolCalling: true,
              verifiedToolCalling: true,
            })
          : [];
      if (descriptors.length)
        request = {
          ...request,
          requiredCapabilities: [
            ...new Set([
              ...request.requiredCapabilities,
              "tool_calling" as const,
            ]),
          ],
          tools: [...descriptors],
        };
      let result = await this.orchestration.execute(
        request,
        options.signal ? { signal: options.signal } : {},
      );
      const toolCalls = [...result.response.toolCalls];
      let executedCalls = 0;
      for (
        let iteration = 0;
        result.response.toolCalls.length &&
        iteration < this.#configuration.maxToolCallIterations;
        iteration += 1
) {
  if (this.now().getTime() - agentStartedAt >= this.#configuration.maxAgentDurationMs)
    throw new KaraError(
      "Execution duration budget exhausted.",
      "BUDGET_EXHAUSTED",
      { component: "agent", operation: "duration" },
    );
  if (!this.toolRuntime || !descriptors.length) break;
        const calls = result.response.toolCalls;
        const currentModel = result.modelId;
        await this.conversations.appendToolCallAssistantMessage(
          prepared.conversationId,
          {
            content: result.response.content,
            toolCalls: [...calls],
            execution: {
              modelId: result.modelId,
              providerId: result.providerId,
            },
            metadata: { turnId: started.turn.id },
          },
        );
        request = {
          ...request,
          messages: [
            ...request.messages,
            {
              role: "assistant",
              content: result.response.content,
              toolCalls: [...calls],
            },
          ],
        };
        const withImageMessages: ModelMessage[] = [];
        const textOnlyMessages: ModelMessage[] = [];
        let anyImages = false;
        for (const call of calls) {
          if (this.now().getTime() - agentStartedAt >= this.#configuration.maxAgentDurationMs)
            throw new KaraError(
              "Execution duration budget exhausted.",
              "BUDGET_EXHAUSTED",
              { component: "agent", operation: "duration" },
            );
          const callSignature = `${call.name}:${this.stableStringify(call.arguments)}`;
          if (recentCallSignatures.includes(callSignature))
            throw new KaraError(
              "Repeated identical tool call detected.",
              "LOOP_DETECTED",
              { component: "agent", operation: "loop" },
            );
          recentCallSignatures.push(callSignature);
          if (recentCallSignatures.length > 20) recentCallSignatures.shift();
          if (executedCalls >= this.#configuration.maxToolCallsPerTurn)
            throw new KaraError(
              "Maximum tool calls per turn exceeded.",
              "TOOL_EXECUTION_FAILED",
              { component: "tool", operation: "max-calls" },
            );
          executedCalls += 1;
          const outcome = await this.toolRuntime.execute(
            call,
            options.signal ? { signal: options.signal } : {},
          );
          const images = outcome.ok
            ? extractToolImages(outcome.data).filter((image) =>
                imageStore.add(image, {
                  conversationId: prepared.conversationId,
                  turnId: started.turn.id,
                  toolCallId: call.id,
                }),
              )
  : [];
          if (!outcome.ok) {
            const failureSignature = `${call.name}:${outcome.error.code}:${outcome.error.message}`;
            if (failureSignature === consecutiveFailureSignature)
              consecutiveFailureCount += 1;
            else {
              consecutiveFailureSignature = failureSignature;
              consecutiveFailureCount = 1;
            }
            if (
              consecutiveFailureCount >=
              this.#configuration.maxConsecutiveFailures
            )
              throw new KaraError(
                "Consecutive identical tool failures exceeded the configured limit.",
                "CONSECUTIVE_FAILURES",
                { component: "agent", operation: "failure-loop" },
              );
          } else {
            consecutiveFailureSignature = undefined;
            consecutiveFailureCount = 0;
          }
const serialized = serializeToolResult(outcome);
          await this.conversations.appendToolMessage(prepared.conversationId, {
            content: serialized,
            name: call.name,
            toolCallId: call.id,
            metadata: {
              ok: outcome.ok,
              turnId: started.turn.id,
              ...(images.length > 0
                ? {
                    imageCount: images.length,
                    imageBytes: imageSummary(images).bytes,
                  }
                : {}),
            },
          });
          const base = {
            role: "tool" as const,
            content: serialized,
            name: call.name,
            toolCallId: call.id,
          };
          const withImages =
            images.length > 0 ? { ...base, images: [...images] } : base;
          withImageMessages.push(withImages);
          textOnlyMessages.push(
            images.length > 0
              ? {
                  ...base,
                  content: `${serialized}\n\n[Image result omitted: the active model does not support vision.]`,
                }
              : base,
          );
          if (images.length > 0) anyImages = true;
          if (this.now().getTime() - agentStartedAt >= this.#configuration.maxAgentDurationMs)
            throw new KaraError(
              "Execution duration budget exhausted.",
              "BUDGET_EXHAUSTED",
              { component: "agent", operation: "duration" },
            );
        }
        const withImagesRequest = this.withMessages(request, withImageMessages);
        const textOnlyRequest = this.withMessages(request, textOnlyMessages);
        const supportsVision =
          this.modelSupport === undefined ||
          this.modelSupport.supportsVision(currentModel);
        if (anyImages && this.modelSupport !== undefined && !supportsVision) {
          const routed = await this.orchestration.execute(
            {
              ...withImagesRequest,
              requiredCapabilities: [
                ...new Set([
                  ...withImagesRequest.requiredCapabilities,
                  "vision" as const,
                ]),
              ],
            },
            options.signal ? { signal: options.signal } : {},
          );
          if (this.modelSupport.supportsVision(routed.modelId)) {
            result = routed;
            request = withImagesRequest;
          } else {
            result = await this.orchestration.execute(
              textOnlyRequest,
              options.signal ? { signal: options.signal } : {},
            );
            request = textOnlyRequest;
          }
        } else {
          result = await this.orchestration.execute(
            withImagesRequest,
            options.signal ? { signal: options.signal } : {},
          );
          request = withImagesRequest;
        }
        toolCalls.push(...result.response.toolCalls);
      }
      imageStore.clear();
      if (result.response.toolCalls.length)
        throw new KaraError(
          "Maximum tool-call iterations exceeded.",
          "TOOL_EXECUTION_FAILED",
          { component: "tool", operation: "max-iterations" },
        );
      const assistantInput = {
        role: "assistant" as const,
        content: result.response.content,
        execution: { modelId: result.modelId, providerId: result.providerId },
        ...(toolCalls.length ? { toolCalls } : {}),
        metadata: {
          finishReason: result.response.finishReason,
          ...(result.response.usage?.inputTokens === undefined
            ? {}
            : { inputTokens: result.response.usage.inputTokens }),
          ...(result.response.usage?.outputTokens === undefined
            ? {}
            : { outputTokens: result.response.usage.outputTokens }),
        },
      };
      this.conversations.events.emit("assistant.response.received", {
        conversationId: prepared.conversationId,
        turnId: started.turn.id,
        characterCount: result.response.content.length,
      });
      const finalized = await this.conversations.finalizeTurn(
        prepared.conversationId,
        started.turn.id,
        "completed",
        {
          assistant: assistantInput,
          diagnostics: diagnostics(
            result,
            context,
            started.turn.startedAt,
            this.now(),
          ),
        },
      );
      this.conversations.events.emit("turn.completed", {
        conversationId: prepared.conversationId,
        turnId: started.turn.id,
        modelId: result.modelId,
        providerId: result.providerId,
      });
      return {
        turn: finalized.turn,
        userMessage: started.userMessage,
        assistantMessage: finalized.assistantMessage as ConversationMessage,
        context,
        orchestration: result,
      };
    } catch (error) {
      imageStore.clear();
      const normalized = normalizeError(error);
      const failure =
        options.signal?.aborted &&
        normalized.code !== "CANCELLED" &&
        normalized.code !== "TIMEOUT"
          ? new KaraError("Conversation request was cancelled.", "CANCELLED", {
              component: "conversation-engine",
              operation: "execute",
            })
          : normalized;
      const cancelled =
        failure.code === "CANCELLED" || (options.signal?.aborted ?? false);
      const timeout = failure.code === "TIMEOUT";
      const status = cancelled || timeout ? "cancelled" : "failed";
      const cancellation =
        status === "cancelled"
          ? {
              reason: timeout
                ? ("timeout" as const)
                : cancelled
                  ? ("caller" as const)
                  : ("unknown" as const),
              message: failure.code,
            }
          : undefined;
      await this.conversations.finalizeTurn(
        prepared.conversationId,
        started.turn.id,
        status,
        {
          ...(cancellation === undefined ? {} : { cancellation }),
          diagnostics: {
            errorCode: failure.code,
            durationMs: this.now().getTime() - started.turn.startedAt.getTime(),
            ...(context
              ? {
                  contextHistoryTruncated: context.historyTruncated,
                  omittedHistoryMessages: context.omittedHistoryMessages,
                  includedSupplementalItems: context.includedSupplementalItems,
                  omittedSupplementalItems: context.omittedSupplementalItems,
                }
              : {}),
          },
        },
      );
      if (status === "cancelled")
        this.conversations.events.emit("turn.cancelled", {
          conversationId: prepared.conversationId,
          turnId: started.turn.id,
          reason: cancellation?.reason ?? "unknown",
        });
      else
        this.conversations.events.emit("turn.failed", {
          conversationId: prepared.conversationId,
          turnId: started.turn.id,
          status,
          error: failure,
        });
      throw error;
    }
  }
  stream(
    input: ConversationTurnRequest,
    options: { signal?: AbortSignal } = {},
  ): AsyncIterableIterator<ConversationStreamEvent> {
    return manageStream(
      (signal) => this.streamTurn(input, signal ? { signal } : {}),
      options.signal,
    );
  }
  private async *streamTurn(
    input: ConversationTurnRequest,
    options: { signal?: AbortSignal },
  ): AsyncIterable<ConversationStreamEvent> {
    let prepared: ConversationTurnRequest;
    try {
      prepared = this.prepareInput(input);
    } catch (error) {
      yield {
        type: "error",
        conversationId: input.conversationId,
        turnId: "",
        error: normalizeError(error),
      };
      return;
    }
    let started: Awaited<ReturnType<ConversationManager["beginTurn"]>>;
    try {
      started = await this.conversations.beginTurn(prepared.conversationId, {
        content: persistedContent(
          prepared.content,
          prepared.images?.length ?? 0,
        ),
      });
    } catch (error) {
      yield {
        type: "error",
        conversationId: prepared.conversationId,
        turnId: "",
        error: normalizeError(error),
      };
      return;
    }
    let context: ContextBuildResult | undefined;
    let terminal = false;
    const imageStore = new TransientImageStore();
      const agentStartedAt = this.now().getTime();
      const recentCallSignatures: string[] = [];
      let consecutiveFailureSignature: string | undefined;
      let consecutiveFailureCount = 0;
    try {
      context = await this.buildContext(started, prepared);
      this.emitContext(started, context);
      this.conversations.events.emit("inference.started", {
        conversationId: prepared.conversationId,
        turnId: started.turn.id,
      });
      let request: OrchestrationRequest = this.orchestrationRequest(
        started,
        context,
        prepared,
      );
      const descriptors =
        this.toolRuntime && this.toolCatalog
          ? this.toolCatalog.descriptors({
              modelSupportsToolCalling: true,
              verifiedToolCalling: true,
            })
          : [];
      if (descriptors.length)
        request = {
          ...request,
          requiredCapabilities: [
            ...new Set([
              ...request.requiredCapabilities,
              "tool_calling" as const,
            ]),
          ],
          tools: [...descriptors],
        };
      let totalCalls = 0;
      let final:
        | {
            content: string;
            modelId: string;
            providerId: string;
            attemptCount: number;
            finishReason: string;
          }
        | undefined;
      for (
        let iteration = 0;
        iteration <= this.#configuration.maxToolCallIterations;
        iteration += 1
) {
  if (this.now().getTime() - agentStartedAt >= this.#configuration.maxAgentDurationMs)
    throw new KaraError(
      "Execution duration budget exhausted.",
      "BUDGET_EXHAUSTED",
      { component: "agent", operation: "duration" },
    );
  let responseContent = "";
        let completed:
          | Extract<OrchestrationStreamEvent, { type: "complete" }>
          | undefined;
        const deltas = new Map<
          number,
          { id: string; name: string; args: string }
        >();
        let completeCalls: ModelToolCall[] | undefined;
        for await (const event of this.orchestration.stream(
          request,
          options.signal ? { signal: options.signal } : {},
        )) {
          if (event.type === "error") throw event.error;
          if (event.type === "complete") {
            completed = event;
            continue;
          }
          responseContent += event.chunk.content;
          if (event.chunk.toolCallDeltas)
            accumulateToolCallDeltas(deltas, event.chunk.toolCallDeltas);
          if (event.chunk.toolCalls?.length)
            completeCalls = [...event.chunk.toolCalls];
          if (event.chunk.content)
            yield {
              type: "chunk",
              conversationId: prepared.conversationId,
              turnId: started.turn.id,
              chunk: event.chunk.content,
            };
        }
        if (!completed)
          throw new KaraError(
            "Orchestration stream ended without completion.",
            "MALFORMED_RESPONSE",
            { component: "conversation-engine", operation: "stream" },
          );
        const calls = completeCalls ?? finishToolCallDeltas(deltas);
        if (completed.finishReason === "tool_calls" && calls.length === 0)
          throw new KaraError(
            "Provider finished a tool-call response without complete calls.",
            "MALFORMED_RESPONSE",
            { component: "conversation-engine", operation: "stream-tools" },
          );
        if (!calls.length) {
          final = {
            content: responseContent,
            modelId: completed.result.modelId,
            providerId: completed.result.providerId,
            attemptCount: completed.result.attemptCount,
            finishReason: completed.finishReason,
          };
          break;
        }
        if (!this.toolRuntime || descriptors.length === 0)
          throw new KaraError(
            "Model returned tool calls when tools were not available.",
            "MALFORMED_RESPONSE",
            { component: "conversation-engine", operation: "stream-tools" },
          );
        if (iteration === this.#configuration.maxToolCallIterations)
          throw new KaraError(
            "Maximum tool-call iterations exceeded.",
            "TOOL_EXECUTION_FAILED",
            { component: "tool", operation: "max-iterations" },
          );
        totalCalls += calls.length;
        if (totalCalls > this.#configuration.maxToolCallsPerTurn)
          throw new KaraError(
            "Maximum tool calls per turn exceeded.",
            "TOOL_EXECUTION_FAILED",
            { component: "tool", operation: "max-calls" },
          );
        await this.conversations.appendToolCallAssistantMessage(
          prepared.conversationId,
          {
            content: responseContent,
            toolCalls: calls,
            execution: {
              modelId: completed.result.modelId,
              providerId: completed.result.providerId,
            },
            metadata: { turnId: started.turn.id },
          },
        );
        request = {
          ...request,
          messages: [
            ...request.messages,
            {
              role: "assistant",
              content: responseContent,
              toolCalls: calls.map((call) => ({
                id: call.id,
                name: call.name,
                arguments: { ...call.arguments },
              })),
            },
          ],
        };
        for (const call of calls) {
          if (this.now().getTime() - agentStartedAt >= this.#configuration.maxAgentDurationMs)
            throw new KaraError(
              "Execution duration budget exhausted.",
              "BUDGET_EXHAUSTED",
              { component: "agent", operation: "duration" },
            );
          const callSignature = `${call.name}:${this.stableStringify(call.arguments)}`;
          if (recentCallSignatures.includes(callSignature))
            throw new KaraError(
              "Repeated identical tool call detected.",
              "LOOP_DETECTED",
              { component: "agent", operation: "loop" },
            );
          recentCallSignatures.push(callSignature);
          if (recentCallSignatures.length > 20) recentCallSignatures.shift();
          yield {
            type: "tool_call_started",
            conversationId: prepared.conversationId,
            turnId: started.turn.id,
            toolCallId: call.id,
            toolName: call.name,
          };
          if (this.toolRuntime.requiresApproval(call.name))
            yield {
              type: "approval_required",
              conversationId: prepared.conversationId,
              turnId: started.turn.id,
              toolCallId: call.id,
              toolName: call.name,
            };
          yield {
            type: "tool_execution_status",
            conversationId: prepared.conversationId,
            turnId: started.turn.id,
            toolCallId: call.id,
            status: "started",
          };
          const outcome = await this.toolRuntime.execute(
            call,
            options.signal ? { signal: options.signal } : {},
          );
          yield {
            type: "tool_execution_status",
            conversationId: prepared.conversationId,
            turnId: started.turn.id,
            toolCallId: call.id,
            status: outcome.ok ? "completed" : "failed",
          };
          const images = outcome.ok
            ? extractToolImages(outcome.data).filter((image) =>
                imageStore.add(image, {
                  conversationId: prepared.conversationId,
                  turnId: started.turn.id,
                  toolCallId: call.id,
                }),
              )
  : [];
          if (!outcome.ok) {
            const failureSignature = `${call.name}:${outcome.error.code}:${outcome.error.message}`;
            if (failureSignature === consecutiveFailureSignature)
              consecutiveFailureCount += 1;
            else {
              consecutiveFailureSignature = failureSignature;
              consecutiveFailureCount = 1;
            }
            if (
              consecutiveFailureCount >=
              this.#configuration.maxConsecutiveFailures
            )
              throw new KaraError(
                "Consecutive identical tool failures exceeded the configured limit.",
                "CONSECUTIVE_FAILURES",
                { component: "agent", operation: "failure-loop" },
              );
          } else {
            consecutiveFailureSignature = undefined;
            consecutiveFailureCount = 0;
          }
const serialized = serializeToolResult(outcome);
          const supportsVision =
            this.modelSupport === undefined ||
            this.modelSupport.supportsVision(completed.result.modelId);
          const toolMessage: ModelMessage = {
            role: "tool",
            content:
              images.length > 0 && !supportsVision
                ? `${serialized}\n\n[Image result omitted: the active model does not support vision.]`
                : serialized,
            name: call.name,
            toolCallId: call.id,
            ...(images.length > 0 && supportsVision
              ? { images: [...images] }
              : {}),
          };
          yield {
            type: "tool_result",
            conversationId: prepared.conversationId,
            turnId: started.turn.id,
            toolCallId: call.id,
            toolName: call.name,
            result: outcome.ok
              ? { ok: true, data: stripToolImages(outcome.data) }
              : outcome,
          };
          await this.conversations.appendToolMessage(prepared.conversationId, {
            content: serialized,
            name: call.name,
            toolCallId: call.id,
            metadata: {
              ok: outcome.ok,
              turnId: started.turn.id,
              ...(images.length > 0
                ? {
                    imageCount: images.length,
                    imageBytes: imageSummary(images).bytes,
                  }
                : {}),
            },
          });
          request = this.withMessages(request, [toolMessage]);
          if (this.now().getTime() - agentStartedAt >= this.#configuration.maxAgentDurationMs)
            throw new KaraError(
              "Execution duration budget exhausted.",
              "BUDGET_EXHAUSTED",
              { component: "agent", operation: "duration" },
            );
        }
      }
      if (!final)
        throw new KaraError(
          "Maximum tool-call iterations exceeded.",
          "TOOL_EXECUTION_FAILED",
          { component: "tool", operation: "max-iterations" },
        );
      const assistant: AddAssistantMessage = {
        role: "assistant",
        content: final.content,
        execution: { modelId: final.modelId, providerId: final.providerId },
        metadata: {
          finishReason: final.finishReason,
          attemptCount: final.attemptCount,
        },
      };
      this.conversations.events.emit("assistant.response.received", {
        conversationId: prepared.conversationId,
        turnId: started.turn.id,
        characterCount: final.content.length,
      });
      const finalized = await this.conversations.finalizeTurn(
        prepared.conversationId,
        started.turn.id,
        "completed",
        {
          assistant,
          diagnostics: {
            modelId: final.modelId,
            providerId: final.providerId,
            attemptCount: final.attemptCount,
            durationMs: this.now().getTime() - started.turn.startedAt.getTime(),
            contextHistoryTruncated: context.historyTruncated,
            omittedHistoryMessages: context.omittedHistoryMessages,
            includedSupplementalItems: context.includedSupplementalItems,
            omittedSupplementalItems: context.omittedSupplementalItems,
          },
        },
      );
      terminal = true;
      this.conversations.events.emit("turn.completed", {
        conversationId: prepared.conversationId,
        turnId: started.turn.id,
        modelId: final.modelId,
        providerId: final.providerId,
      });
      yield {
        type: "complete",
        conversationId: prepared.conversationId,
        turn: finalized.turn,
        assistantMessage: finalized.assistantMessage as ConversationMessage,
        context,
      };
    } catch (error) {
      if (terminal) return;
      const normalized = normalizeError(error);
      const failure =
        options.signal?.aborted &&
        normalized.code !== "CANCELLED" &&
        normalized.code !== "TIMEOUT"
          ? new KaraError("Conversation request was cancelled.", "CANCELLED", {
              component: "conversation-engine",
              operation: "stream",
            })
          : normalized;
      const cancelled =
        failure.code === "CANCELLED" ||
        failure.code === "TIMEOUT" ||
        (options.signal?.aborted ?? false);
      const status = cancelled ? "cancelled" : "failed";
      const cancellation: TurnCancellation | undefined = cancelled
        ? {
            reason: failure.code === "TIMEOUT" ? "timeout" : "caller",
            message: failure.code,
          }
        : undefined;
      await this.conversations.finalizeTurn(
        prepared.conversationId,
        started.turn.id,
        status,
        {
          ...(cancellation ? { cancellation } : {}),
          diagnostics: {
            errorCode: failure.code,
            durationMs: this.now().getTime() - started.turn.startedAt.getTime(),
            ...(context
              ? {
                  contextHistoryTruncated: context.historyTruncated,
                  omittedHistoryMessages: context.omittedHistoryMessages,
                  includedSupplementalItems: context.includedSupplementalItems,
                  omittedSupplementalItems: context.omittedSupplementalItems,
                }
              : {}),
          },
        },
      );
      terminal = true;
      this.emitFailure(
        prepared.conversationId,
        started.turn.id,
        status,
        failure,
        cancellation,
      );
      yield {
        type: "error",
        conversationId: prepared.conversationId,
        turnId: started.turn.id,
        error: failure,
      };
    } finally {
      imageStore.clear();
      if (!terminal) {
        const cancellation: TurnCancellation = {
          reason: "consumer_stopped",
          message: "Stream consumer stopped before orchestration completed.",
        };
        await this.conversations.finalizeTurn(
          prepared.conversationId,
          started.turn.id,
          "cancelled",
          {
            cancellation,
            diagnostics: {
              errorCode: "CANCELLED",
              ...(context
                ? {
                    contextHistoryTruncated: context.historyTruncated,
                    omittedHistoryMessages: context.omittedHistoryMessages,
                  }
                : {}),
            },
          },
        );
        this.conversations.events.emit("turn.cancelled", {
          conversationId: prepared.conversationId,
          turnId: started.turn.id,
          reason: cancellation.reason,
        });
      }
    }
  }
  private prepareInput(
    input: ConversationTurnRequest,
  ): ConversationTurnRequest {
    const parsed = ConversationTurnRequestSchema.safeParse(input);
    if (!parsed.success)
      throw new InvalidConfigurationError(
        "conversation-engine",
        "Conversation turn request is invalid.",
      );
    return parsed.data;
  }
  private async buildContext(
    started: Awaited<ReturnType<ConversationManager["beginTurn"]>>,
    request: ConversationTurnRequest,
  ): Promise<ContextBuildResult> {
    const persona = this.persona.getPersonaForRevision(
      started.conversation.personaRevision,
    );
    if (!persona)
      throw new InvalidConfigurationError(
        "conversation-engine",
        "Conversation persona revision is unavailable.",
      );
    return this.contextBuilder.build({
      conversationId: started.conversation.id,
      persona,
      history: started.history,
      currentUserMessage:
        request.content.trim() || "Please analyze the attached image.",
      ...(request.images?.length ? { images: request.images } : {}),
      ...(request.requestInstructions === undefined
        ? {}
        : { requestInstructions: request.requestInstructions }),
    });
  }
  private withMessages(request: OrchestrationRequest, messages: readonly ModelMessage[]): OrchestrationRequest {
    return { ...request, messages: [...request.messages, ...messages] as typeof request.messages };
  }

  private stableStringify(value: unknown): string {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value))
      return `[${value.map((item) => this.stableStringify(item)).join(",")}]`;
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left.localeCompare(right),
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${this.stableStringify(item)}`)
      .join(",")}}`;
  }

  private orchestrationRequest(
    started: Awaited<ReturnType<ConversationManager["beginTurn"]>>,
    context: ContextBuildResult,
    input: ConversationTurnRequest,
  ) {
    const settings = started.conversation.settings;
    const timeoutMs =
      input.timeoutMs ??
      settings.timeoutMs ??
      this.#configuration.requestTimeoutMs;
    return {
      requestId: started.turn.id,
      messages: context.messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.name === undefined ? {} : { name: message.name }),
        ...(message.toolCallId === undefined
          ? {}
          : { toolCallId: message.toolCallId }),
        ...(message.toolCalls
          ? {
              toolCalls: message.toolCalls.map((call) => ({
                id: call.id,
                name: call.name,
                arguments: { ...call.arguments },
              })),
            }
          : {}),
        ...(message.images === undefined
          ? {}
          : { images: [...message.images] }),
      })),
      requiredCapabilities: [
        ...new Set([
          ...(input.requiredCapabilities ?? settings.requiredCapabilities),
          ...(input.images?.length ? ["vision" as const] : []),
        ]),
      ],
      ...(input.images?.length ? { imageCount: input.images.length } : {}),
      ...(input.images?.length
        ? {
            imageFormats: [
              ...new Set(input.images.map((image) => image.mediaType)),
            ],
          }
        : {}),
      preferredCapabilities: [
        ...(input.preferredCapabilities ?? settings.preferredCapabilities),
      ],
      preferredModelIds: uniqueModelIds([
        ...(input.preferredModelIds ?? settings.preferredModelIds),
        ...(this.activeModelProvider?.getPreferredModelId()
          ? [this.activeModelProvider.getPreferredModelId()!]
          : []),
      ]),
      preferredProviderIds: [
        ...(input.preferredProviderIds ?? settings.preferredProviderIds),
      ],
      ...((input.temperature ?? settings.temperature) === undefined
        ? {}
        : { temperature: input.temperature ?? settings.temperature }),
      ...((input.maxOutputTokens ?? settings.maxOutputTokens) === undefined
        ? {}
        : {
            maxOutputTokens: input.maxOutputTokens ?? settings.maxOutputTokens,
          }),
      timeoutMs,
      idempotent: false,
      metadata: {
        conversationId: started.conversation.id,
        turnId: started.turn.id,
        personaRevision: context.personaRevision,
      },
    };
  }
  private emitContext(
    started: Awaited<ReturnType<ConversationManager["beginTurn"]>>,
    context: ContextBuildResult,
  ): void {
    this.conversations.events.emit("context.built", {
      conversationId: started.conversation.id,
      turnId: started.turn.id,
      messageCount: context.messages.length,
      historyTruncated: context.historyTruncated,
      omittedHistoryMessages: context.omittedHistoryMessages,
      includedSupplementalItems: context.includedSupplementalItems,
      omittedSupplementalItems: context.omittedSupplementalItems,
    });
  }
  private emitFailure(
    conversationId: string,
    turnId: string,
    status: "failed" | "cancelled",
    error: KaraError,
    cancellation?: TurnCancellation,
  ): void {
    if (status === "cancelled")
      this.conversations.events.emit("turn.cancelled", {
        conversationId,
        turnId,
        reason: cancellation?.reason ?? "unknown",
      });
    else
      this.conversations.events.emit("turn.failed", {
        conversationId,
        turnId,
        status,
        error,
      });
  }
}
type AddAssistantMessage = NonNullable<
  Parameters<ConversationManager["finalizeTurn"]>[3]
>["assistant"];
function persistedContent(content: string, imageCount: number): string {
  const text = content.trim();
  return [
    text,
    imageCount
      ? `[${imageCount} image attachment${imageCount === 1 ? "" : "s"}; image data was transient and is not stored]`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
function accumulateToolCallDeltas(
  target: Map<number, { id: string; name: string; args: string }>,
  deltas: readonly ModelToolCallDelta[],
): void {
  for (const delta of deltas) {
    if (!Number.isSafeInteger(delta.index) || delta.index < 0)
      throw new KaraError(
        "Tool-call delta index is invalid.",
        "MALFORMED_RESPONSE",
        { component: "conversation-engine", operation: "stream-tools" },
      );
    const current = target.get(delta.index) ?? { id: "", name: "", args: "" };
    target.set(delta.index, {
      id: current.id + (delta.id ?? ""),
      name: current.name + (delta.name ?? ""),
      args: current.args + (delta.argumentsFragment ?? ""),
    });
  }
}
function finishToolCallDeltas(
  deltas: Map<number, { id: string; name: string; args: string }>,
): ModelToolCall[] {
  return [...deltas.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, partial]) => {
      if (!partial.id || !partial.name || !partial.args)
        throw new KaraError(
          "Tool-call stream ended with incomplete data.",
          "MALFORMED_RESPONSE",
          { component: "conversation-engine", operation: "stream-tools" },
        );
      let args: unknown;
      try {
        args = JSON.parse(partial.args);
      } catch {
        throw new KaraError(
          "Tool-call arguments are malformed JSON.",
          "MALFORMED_RESPONSE",
          { component: "conversation-engine", operation: "stream-tools" },
        );
      }
      if (!args || typeof args !== "object" || Array.isArray(args))
        throw new KaraError(
          "Tool-call arguments must be a JSON object.",
          "MALFORMED_RESPONSE",
          { component: "conversation-engine", operation: "stream-tools" },
        );
      return {
        id: partial.id,
        name: partial.name,
        arguments: args as Record<string, unknown>,
      };
    });
}
function diagnostics(
  result: OrchestrationResult,
  context: ContextBuildResult,
  startedAt: Date,
  now: Date,
): TurnDiagnostics {
  return {
    modelId: result.modelId,
    providerId: result.providerId,
    attemptCount: result.attemptCount,
    durationMs: now.getTime() - startedAt.getTime(),
    contextHistoryTruncated: context.historyTruncated,
    omittedHistoryMessages: context.omittedHistoryMessages,
    includedSupplementalItems: context.includedSupplementalItems,
    omittedSupplementalItems: context.omittedSupplementalItems,
  };
}
function normalizeError(error: unknown): KaraError {
  if (error instanceof KaraError) return error;
  return new KaraError(
    "Conversation operation failed.",
    "ORCHESTRATION_FAILED",
    { component: "conversation-engine" },
  );
}
function uniqueModelIds(values: readonly (string | undefined)[]): string[] {
  return [
    ...new Set(
      values.filter(
        (value): value is string =>
          typeof value === "string" && value.length > 0,
      ),
    ),
  ];
}
function manageStream(
  create: (signal: AbortSignal) => AsyncIterable<ConversationStreamEvent>,
  parent?: AbortSignal,
): AsyncIterableIterator<ConversationStreamEvent> {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parent?.reason);
  if (parent?.aborted) abortFromParent();
  else parent?.addEventListener("abort", abortFromParent, { once: true });
  const iterator = create(controller.signal)[Symbol.asyncIterator]();
  return {
    next: () => iterator.next(),
    return: async () => {
      controller.abort(
        new KaraError("Conversation stream consumer stopped.", "CANCELLED", {
          component: "conversation-engine",
        }),
      );
      parent?.removeEventListener("abort", abortFromParent);
      return iterator.return
        ? iterator.return()
        : { done: true, value: undefined };
    },
    throw: async (error?: unknown) => {
      controller.abort(error);
      parent?.removeEventListener("abort", abortFromParent);
      if (iterator.throw) return iterator.throw(error);
      throw error;
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}
