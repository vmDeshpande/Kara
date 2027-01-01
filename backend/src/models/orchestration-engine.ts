import { randomUUID } from "node:crypto";
import { KaraError, OperationTimeoutError, UnsupportedCapabilityError } from "../core/errors/index.js";
import type { ModelRequest, ModelResponse, ModelResponseChunk } from "../core/types/index.js";
import { OrchestrationConfigurationSchema, OrchestrationRequestSchema, SpecialistTaskSchema, type OrchestrationConfiguration, type OrchestrationRequest, type SpecialistTask } from "../config/schemas/orchestration.schema.js";
import type { ProviderRegistry } from "../providers/provider-registry.js";
import type { DefaultModelRegistry } from "./model-registry.js";
import type { ModelScheduler } from "./model-scheduler.js";
import { ModelRouter, type RoutingDecision } from "./model-router.js";
import { OrchestrationEvents } from "./orchestration-events.js";

export interface OrchestrationResult {
  readonly requestId: string;
  readonly modelId: string;
  readonly providerId: string;
  readonly response: ModelResponse;
  readonly routing: RoutingDecision;
  readonly attemptCount: number;
  readonly completedAt: Date;
  readonly delegated?: { readonly parentRequestId: string; readonly task: SpecialistTask; readonly depth: number };
}

export type OrchestrationStreamEvent =
  | { readonly type: "chunk"; readonly requestId: string; readonly modelId: string; readonly chunk: ModelResponseChunk }
  | { readonly type: "complete"; readonly result: Omit<OrchestrationResult, "response">; readonly finishReason: ModelResponse["finishReason"] }
  | { readonly type: "error"; readonly requestId: string; readonly error: KaraError };

export class OrchestrationFailure extends KaraError {
  constructor(message: string, code: "MODEL_ROUTING_FAILED" | "ORCHESTRATION_FAILED" | "DELEGATION_DEPTH_EXCEEDED", readonly routing?: RoutingDecision, readonly attempts: readonly { modelId: string; code: string }[] = []) {
    super(message, code, { component: "orchestration" });
  }
}

interface ExecutionContext {
  readonly delegated?: { readonly parentRequestId: string; readonly task: SpecialistTask; readonly depth: number };
}

export class OrchestrationEngine {
  readonly events = new OrchestrationEvents();
  readonly #configuration: OrchestrationConfiguration;

  constructor(
    private readonly models: DefaultModelRegistry,
    private readonly providers: ProviderRegistry,
    private readonly scheduler: ModelScheduler,
    private readonly router: ModelRouter,
    configuration: Partial<OrchestrationConfiguration> = {},
  ) {
    const parsed = OrchestrationConfigurationSchema.safeParse(configuration);
    if (!parsed.success) throw new KaraError("Invalid orchestration configuration.", "INVALID_CONFIGURATION", { component: "orchestration", operation: "validate" });
    this.#configuration = parsed.data;
  }

  execute(input: OrchestrationRequest, options: { signal?: AbortSignal } = {}): Promise<OrchestrationResult> {
    return this.executeWithContext(input, options, {});
  }

  executeSpecialist(taskInput: SpecialistTask, input: OrchestrationRequest, options: { parentRequestId: string; depth?: number; signal?: AbortSignal }): Promise<OrchestrationResult> {
    const taskResult = SpecialistTaskSchema.safeParse(taskInput);
    if (!taskResult.success) return Promise.reject(new KaraError("Invalid specialist task.", "INVALID_CONFIGURATION", { component: "orchestration", operation: "delegate" }));
    const depth = options.depth ?? 1;
    if (depth > this.#configuration.maxDelegationDepth) return Promise.reject(new OrchestrationFailure("Maximum specialist delegation depth exceeded.", "DELEGATION_DEPTH_EXCEEDED"));
    const capability = taskResult.data;
    const req = OrchestrationRequestSchema.parse({ ...input, requiredCapabilities: unique([...(input.requiredCapabilities ?? []), capability]) });
    return this.executeWithContext(req, options.signal ? { signal: options.signal } : {}, { delegated: { parentRequestId: options.parentRequestId, task: capability, depth } });
  }

  stream(input: OrchestrationRequest, options: { signal?: AbortSignal } = {}): AsyncIterable<OrchestrationStreamEvent> {
    return managedStream((signal) => this.streamWithContext(input, signal ? { signal } : {}, {}), options.signal);
  }

  streamSpecialist(taskInput: SpecialistTask, input: OrchestrationRequest, options: { parentRequestId: string; depth?: number; signal?: AbortSignal }): AsyncIterable<OrchestrationStreamEvent> {
    const taskResult = SpecialistTaskSchema.safeParse(taskInput);
    if (!taskResult.success) return managedStream(() => oneEvent({ type: "error", requestId: input.requestId ?? "", error: new KaraError("Invalid specialist task.", "INVALID_CONFIGURATION", { component: "orchestration", operation: "delegate" }) }), options.signal);
    const depth = options.depth ?? 1;
    if (depth > this.#configuration.maxDelegationDepth) return managedStream(() => oneEvent({ type: "error", requestId: input.requestId ?? "", error: new OrchestrationFailure("Maximum specialist delegation depth exceeded.", "DELEGATION_DEPTH_EXCEEDED") }), options.signal);
    const capability = taskResult.data;
    const parsed = OrchestrationRequestSchema.safeParse({ ...input, requiredCapabilities: unique([...(input.requiredCapabilities ?? []), capability]) });
    if (!parsed.success) return managedStream(() => oneEvent({ type: "error", requestId: input.requestId ?? "", error: invalidRequestError() }), options.signal);
    return managedStream((signal) => this.streamWithContext(parsed.data, signal ? { signal } : {}, { delegated: { parentRequestId: options.parentRequestId, task: capability, depth } }), options.signal);
  }

  private async executeWithContext(input: OrchestrationRequest, options: { signal?: AbortSignal }, context: ExecutionContext): Promise<OrchestrationResult> {
    const request = parseRequest(input);
    const requestId = request.requestId ?? randomUUID();
    const timeout = context.delegated ? this.#configuration.delegationTimeoutMs : this.#configuration.requestTimeoutMs;
    const scope = createAbortScope(options.signal, request.timeoutMs ?? timeout);
    this.events.emit("request.received", { requestId, kind: context.delegated ? "delegated" : "primary", ...(context.delegated ? { specialistTask: context.delegated.task } : {}) });
    if (context.delegated) this.events.emit("delegation.started", { requestId, parentRequestId: context.delegated.parentRequestId, task: context.delegated.task, depth: context.delegated.depth });
    try {
      const routed = this.route({ ...request, requestId });
      const candidates = candidatesFrom(routed);
      if (!candidates.length) throw new OrchestrationFailure("No eligible model satisfies the request's verified capabilities and admission requirements.", "MODEL_ROUTING_FAILED", routed);
      const failures: Array<{ modelId: string; code: string }> = [];
      const allowedRetries = request.idempotent || this.#configuration.fallback.allowNonIdempotent ? this.#configuration.fallback.maxRetries : 0;
      for (let index = 0; index < Math.min(candidates.length, allowedRetries + 1); index += 1) {
        const candidate = candidates[index];
        if (!candidate) continue;
        if (index > 0) this.events.emit("fallback.selected", { requestId, failedModelId: candidates[index - 1]?.modelId ?? "", modelId: candidate.modelId, failureCode: failures.at(-1)?.code ?? "UNKNOWN" });
        try {
          const response = await this.invoke(candidate.modelId, request, requestId, scope.signal);
          return { requestId, modelId: candidate.modelId, providerId: candidate.providerId, response, routing: routed, attemptCount: index + 1, completedAt: new Date(), ...(context.delegated ? { delegated: context.delegated } : {}) };
        } catch (error) {
          const failure = normalizeError(error);
          failures.push({ modelId: candidate.modelId, code: failure.code });
          if (scope.signal.aborted || !this.#configuration.fallback.retryableErrorCodes.includes(failure.code as never)) throw failure;
        }
      }
      throw new OrchestrationFailure("All permitted model attempts failed.", "ORCHESTRATION_FAILED", routed, failures);
    } catch (error) {
      const failure = normalizeError(error);
      if (failure.code === "CANCELLED" || scope.signal.aborted) this.events.emit("request.cancelled", { requestId });
      else this.events.emit("inference.failed", { requestId, error: failure });
      throw failure;
    } finally { scope.dispose(); }
  }

  private async *streamWithContext(input: OrchestrationRequest, options: { signal?: AbortSignal }, context: ExecutionContext): AsyncIterable<OrchestrationStreamEvent> {
    const requestResult = OrchestrationRequestSchema.safeParse(input);
    if (!requestResult.success) { yield { type: "error", requestId: input.requestId ?? "", error: invalidRequestError() }; return; }
    const request = requestResult.data;
    const requestId = request.requestId ?? randomUUID();
    const timeout = context.delegated ? this.#configuration.delegationTimeoutMs : this.#configuration.requestTimeoutMs;
    const scope = createAbortScope(options.signal, request.timeoutMs ?? timeout);
    this.events.emit("request.received", { requestId, kind: context.delegated ? "delegated" : "primary", ...(context.delegated ? { specialistTask: context.delegated.task } : {}) });
    if (context.delegated) this.events.emit("delegation.started", { requestId, parentRequestId: context.delegated.parentRequestId, task: context.delegated.task, depth: context.delegated.depth });
    let emitted = false;
    let completed = false;
    try {
      const routed = this.route({ ...request, requestId }, true);
      const candidates = candidatesFrom(routed);
      if (!candidates.length) throw new OrchestrationFailure("No eligible streaming model satisfies the request.", "MODEL_ROUTING_FAILED", routed);
      const failures: Array<{ modelId: string; code: string }> = [];
      const allowedRetries = request.idempotent || this.#configuration.fallback.allowNonIdempotent ? this.#configuration.fallback.maxRetries : 0;
      for (let index = 0; index < Math.min(candidates.length, allowedRetries + 1); index += 1) {
        const candidate = candidates[index];
        if (!candidate) continue;
        if (index > 0) this.events.emit("fallback.selected", { requestId, failedModelId: candidates[index - 1]?.modelId ?? "", modelId: candidate.modelId, failureCode: failures.at(-1)?.code ?? "UNKNOWN" });
        const model = this.models.get(candidate.modelId);
        const provider = model ? this.providers.get(model.providerId) : undefined;
        if (!model || !provider) continue;
        let lease: ReturnType<ModelScheduler["acquireLease"]> | undefined;
        let iterator: AsyncIterator<import("../core/types/index.js").ModelResponseChunk> | undefined;
        let content = "";
        let finishReason: ModelResponse["finishReason"] = "unknown";
        let streamFinished = false;
        try {
          this.events.emit("model.loading.started", { requestId, modelId: model.id });
          await raceAbort(this.scheduler.loadModel(model.id), scope.signal);
          lease = this.scheduler.acquireLease(model.id);
          this.events.emit("model.ready", { requestId, modelId: model.id });
          const providerRequest = makeProviderRequest(model, request);
          this.events.emit("inference.started", { requestId, modelId: model.id, providerId: model.providerId });
          iterator = provider.generateStream(providerRequest, scope.signal)[Symbol.asyncIterator]();
          while (true) {
            const next = await raceAbort(iterator.next(), scope.signal);
            if (next.done) break;
            const chunk = { ...next.value, modelId: model.id };
            content += chunk.content;
            if (chunk.done) {
              streamFinished = true;
              finishReason = chunk.toolCalls?.length ? "tool_calls" : "completed";
            }
            emitted = true;
            yield { type: "chunk", requestId, modelId: model.id, chunk };
            if (chunk.done) break;
          }
          if (scope.signal.aborted) throw abortError(scope.signal);
          if (!streamFinished) throw new KaraError("Provider stream ended before its completion marker.", "MALFORMED_RESPONSE", { component: "orchestration", operation: "stream", resourceId: model.id });
          const result = { requestId, modelId: model.id, providerId: model.providerId, routing: routed, attemptCount: index + 1, completedAt: new Date(), ...(context.delegated ? { delegated: context.delegated } : {}) };
          this.events.emit("inference.completed", { requestId, modelId: model.id, providerId: model.providerId, attemptCount: index + 1 });
          completed = true;
          yield { type: "complete", result, finishReason };
          return;
        } catch (error) {
          const failure = normalizeError(error);
          failures.push({ modelId: model.id, code: failure.code });
          if (emitted || scope.signal.aborted || index >= allowedRetries || !this.#configuration.fallback.retryableErrorCodes.includes(failure.code as never)) throw failure;
        } finally {
          if (iterator?.return) void Promise.resolve(iterator.return()).catch(() => undefined);
          if (lease) { lease.release(); this.events.emit("model.lease.released", { requestId, modelId: model.id }); }
        }
      }
      throw new OrchestrationFailure("All permitted streaming attempts failed.", "ORCHESTRATION_FAILED", undefined, failures);
    } catch (error) {
      const failure = normalizeError(error);
      if (failure.code === "CANCELLED" || scope.signal.aborted) this.events.emit("request.cancelled", { requestId });
      else this.events.emit("inference.failed", { requestId, error: failure });
      yield { type: "error", requestId, error: failure };
    } finally {
      if (!completed && !scope.signal.aborted) this.events.emit("request.cancelled", { requestId });
      scope.dispose();
    }
  }

  private route(request: OrchestrationRequest, streaming = false): RoutingDecision {
    const routingRequest = { requiredCapabilities: request.requiredCapabilities, preferredCapabilities: request.preferredCapabilities, preferredModelIds: request.preferredModelIds, preferredProviderIds: request.preferredProviderIds, streaming, ...(request.imageCount === undefined ? {} : { imageCount: request.imageCount }), ...(request.imageFormats === undefined ? {} : { imageFormats: request.imageFormats }) };
    this.events.emit("routing.started", { requestId: request.requestId ?? "" });
    const decision = this.router.route(routingRequest);
    for (const rejection of decision.rejections) this.events.emit("model.rejected", { requestId: request.requestId ?? "", rejection });
    if (decision.selectedModelId && decision.providerId) this.events.emit("model.selected", { requestId: request.requestId ?? "", modelId: decision.selectedModelId, providerId: decision.providerId, reason: decision.selectionReason });
    return decision;
  }

  private async invoke(modelId: string, request: OrchestrationRequest, requestId: string, signal: AbortSignal): Promise<ModelResponse> {
    const model = this.models.get(modelId);
    const provider = model ? this.providers.get(model.providerId) : undefined;
    if (!model || !provider) throw new KaraError("Selected model or provider is no longer registered.", "MODEL_UNAVAILABLE", { component: "orchestration", resourceId: modelId });
    this.events.emit("model.loading.started", { requestId, modelId });
    await raceAbort(this.scheduler.loadModel(modelId), signal);
    this.events.emit("model.ready", { requestId, modelId });
    const lease = this.scheduler.acquireLease(modelId);
    try {
      this.events.emit("inference.started", { requestId, modelId, providerId: model.providerId });
      const response = await raceAbort(provider.generate(makeProviderRequest(model, request), signal), signal);
      this.events.emit("inference.completed", { requestId, modelId, providerId: model.providerId, attemptCount: 1 });
      return { ...response, modelId };
    } finally {
      lease.release();
      this.events.emit("model.lease.released", { requestId, modelId });
    }
  }
}

function makeProviderRequest(model: NonNullable<ReturnType<DefaultModelRegistry["get"]>>, request: OrchestrationRequest): ModelRequest {
  const temperature = request.temperature ?? model.generationDefaults?.temperature;
  const maxOutputTokens = request.maxOutputTokens ?? model.generationDefaults?.maxOutputTokens;
  return {
    modelId: model.providerModelId,
    messages: request.messages.map((message) => ({
      role: message.role,
      content: message.content,
      ...(message.name === undefined ? {} : { name: message.name }),
      ...(message.toolCallId === undefined ? {} : { toolCallId: message.toolCallId }),
      ...(message.toolCalls === undefined ? {} : { toolCalls: message.toolCalls }),
      ...(message.images === undefined ? {} : { images: message.images }),
    })),
    requiredCapabilities: request.requiredCapabilities,
    ...(request.tools === undefined ? {} : { tools: request.tools }),
    ...(temperature === undefined ? {} : { temperature }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    metadata: request.metadata,
  };
}

function candidatesFrom(decision: RoutingDecision): Array<{ modelId: string; providerId: string }> {
  if (!decision.selectedModelId || !decision.providerId) return [];
  return [{ modelId: decision.selectedModelId, providerId: decision.providerId }, ...decision.eligibleAlternatives];
}

function parseRequest(input: OrchestrationRequest): OrchestrationRequest {
  const result = OrchestrationRequestSchema.safeParse(input);
  if (!result.success) throw invalidRequestError();
  return result.data;
}

function invalidRequestError(): KaraError { return new KaraError("Orchestration request is invalid.", "INVALID_CONFIGURATION", { component: "orchestration", operation: "validate-request" }); }
function normalizeError(error: unknown): KaraError { return error instanceof KaraError ? error : new KaraError("Orchestration operation failed.", "ORCHESTRATION_FAILED", { component: "orchestration" }); }
function unique<T>(values: readonly T[]): T[] { return [...new Set(values)]; }

async function* oneEvent<T>(event: T): AsyncIterable<T> { yield event; }

function managedStream<T>(create: (signal: AbortSignal) => AsyncIterable<T>, parent?: AbortSignal): AsyncIterableIterator<T> {
  const controller = new AbortController();
  const onParent = () => controller.abort(parent?.reason);
  if (parent?.aborted) onParent(); else parent?.addEventListener("abort", onParent, { once: true });
  const iterator = create(controller.signal)[Symbol.asyncIterator]();
  let closed = false;
  return {
    next: async () => {
      const result = await iterator.next();
      if (result.done) { closed = true; parent?.removeEventListener("abort", onParent); }
      return result;
    },
    return: async () => {
      if (closed) return { done: true, value: undefined };
      closed = true;
      controller.abort(new KaraError("Stream consumer stopped reading.", "CANCELLED", { component: "orchestration" }));
      parent?.removeEventListener("abort", onParent);
      return iterator.return ? iterator.return() : { done: true, value: undefined };
    },
    throw: async (error?: unknown) => {
      closed = true;
      controller.abort(error);
      parent?.removeEventListener("abort", onParent);
      if (iterator.throw) return iterator.throw(error);
      throw error;
    },
    [Symbol.asyncIterator]() { return this; },
  };
}

function createAbortScope(parent: AbortSignal | undefined, timeoutMs: number): { signal: AbortSignal; dispose(): void } {
  const controller = new AbortController();
  const onParent = () => controller.abort(parent?.reason);
  if (parent?.aborted) onParent(); else parent?.addEventListener("abort", onParent, { once: true });
  const timer = setTimeout(() => controller.abort(new OperationTimeoutError("orchestration", "request")), timeoutMs);
  return { signal: controller.signal, dispose: () => { clearTimeout(timer); parent?.removeEventListener("abort", onParent); } };
}

function abortError(signal: AbortSignal): KaraError {
  if (signal.reason instanceof OperationTimeoutError) return signal.reason;
  if (signal.reason instanceof KaraError) return signal.reason;
  return new KaraError("Orchestration request was cancelled.", "CANCELLED", { component: "orchestration" });
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then((value) => { signal.removeEventListener("abort", onAbort); resolve(value); }, (error: unknown) => { signal.removeEventListener("abort", onAbort); reject(error); });
  });
}
