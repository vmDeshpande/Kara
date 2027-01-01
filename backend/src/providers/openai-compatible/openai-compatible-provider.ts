import {
  InferenceProviderError,
  InvalidConfigurationError,
  OperationTimeoutError,
} from "../../core/errors/index.js";
import type {
  ModelRequest,
  ModelResponse,
  ModelResponseChunk,
  ModelToolCall,
  ModelToolCallDelta,
  ProviderModelDefinition,
  ProviderCapability,
  ProviderHealth,
  ProviderMetadata,
} from "../../core/types/index.js";
import type { InferenceProvider } from "../interfaces/inference-provider.js";
import {
  OpenAICompatibleProviderConfigurationSchema,
  type OpenAICompatibleProviderConfiguration,
} from "../../config/schemas/provider.schema.js";
import {
  assertRecord,
  assertSuccessfulResponse,
  isRecord,
  ProviderHttpClient,
  readJsonResponse,
  readLines,
  requiredString,
} from "../http-client.js";

const OPENAI_COMPATIBLE_CAPABILITIES: readonly ProviderCapability[] = [
  "health_check", "model_listing", "text_generation", "streaming_generation",
];

export interface OpenAICompatibleProviderOptions {
  readonly environment?: NodeJS.ProcessEnv;
}

export class OpenAICompatibleProvider implements InferenceProvider {
  readonly type = "openai-compatible" as const;
  readonly id: string;
  readonly name: string;
  readonly capabilities = OPENAI_COMPATIBLE_CAPABILITIES;
  readonly metadata: ProviderMetadata;
  readonly #client: ProviderHttpClient;
  readonly #apiKey: string | undefined;
  #disposed = false;

  constructor(
    configuration: unknown,
    fetchImplementation: typeof fetch = globalThis.fetch,
    options: OpenAICompatibleProviderOptions = {},
  ) {
    const parsed = OpenAICompatibleProviderConfigurationSchema.safeParse(configuration);
    if (!parsed.success) {
      throw new InvalidConfigurationError("openai-compatible-provider", parsed.error.issues.map(({ message }) => message).join("; "));
    }
    const config: OpenAICompatibleProviderConfiguration = parsed.data;
    const environment = options.environment ?? process.env;
    this.#apiKey = config.apiKey ?? environment[config.apiKeyEnv];
    this.id = config.id;
    this.name = config.name;
    this.metadata = { id: config.id, name: config.name, type: this.type, capabilities: this.capabilities };
    this.#client = new ProviderHttpClient(config.id, config.baseUrl, config.timeoutMs, fetchImplementation);
  }

  async connect(): Promise<void> {
    this.ensureUsable();
    const health = await this.healthCheck();
    if (health.status === "unhealthy") {
      const code = health.message === "Provider authentication failed." ? "AUTHENTICATION_FAILED" : "PROVIDER_CONNECTION_FAILED";
      throw new InferenceProviderError(this.id, code, health.message ?? "Could not connect to the configured provider.", "connect");
    }
  }

  async healthCheck(): Promise<ProviderHealth> {
    this.ensureUsable();
    try {
      const request = await this.#client.request("models", { method: "GET", headers: this.headers() }, undefined, "list models");
      try {
        assertSuccessfulResponse(request, this.id, "list models");
        return { status: "healthy", checkedAt: new Date() };
      } finally {
        request.finish();
      }
    } catch (error) {
      return {
        status: error instanceof InferenceProviderError && error.code === "UNSUPPORTED_OPERATION" ? "degraded" : "unhealthy",
        checkedAt: new Date(),
        message: error instanceof InferenceProviderError && error.code === "AUTHENTICATION_FAILED"
          ? "Provider authentication failed."
          : error instanceof InferenceProviderError && error.code === "UNSUPPORTED_OPERATION"
            ? "Provider is reachable but does not expose model listing."
            : "Provider is unavailable.",
      };
    }
  }

  async discoverModels(): Promise<readonly ProviderModelDefinition[]> {
    this.ensureUsable();
    const request = await this.#client.request("models", { method: "GET", headers: this.headers() }, undefined, "list models");
    const body = await readJsonResponse(request, this.id, "list models");
    if (!isRecord(body) || !Array.isArray(body.data)) {
      throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Provider returned an invalid model list.", "list models");
    }
    return body.data.map((item, index) => {
      const model = assertRecord(item, this.id, "list models", `model at index ${index}`);
      const id = requiredString(model.id, this.id, "list models", `data[${index}].id`);
      return { providerModelId: id, displayName: id };
    });
  }

  async generate(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    this.ensureUsable();
    const managed = await this.#client.request("chat/completions", {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(toChatCompletionRequest(request, false)),
    }, signal, "generate");
    const body = await readJsonResponse(managed, this.id, "generate");
    return parseChatCompletion(body, this.id, request.modelId);
  }

  async *generateStream(request: ModelRequest, signal?: AbortSignal): AsyncIterable<ModelResponseChunk> {
    this.ensureUsable();
    const managed = await this.#client.request("chat/completions", {
      method: "POST",
      headers: this.headers(true),
      body: JSON.stringify(toChatCompletionRequest(request, true)),
    }, signal, "stream generation");
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const cancelReader = (): void => { void reader?.cancel().catch(() => undefined); };
    try {
      assertSuccessfulResponse(managed, this.id, "stream generation");
      if (!managed.response.body) {
        throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Provider response did not contain an SSE stream.", "stream generation");
      }
      reader = managed.response.body.getReader();
      managed.signal.addEventListener("abort", cancelReader, { once: true });
      let dataLines: string[] = [];
      let receivedDone = false;
      const processFrame = (data: string): ModelResponseChunk | undefined => {
        if (data.trim() === "[DONE]") {
          receivedDone = true;
          return { modelId: request.modelId, content: "", done: true };
        }
        let parsed: unknown;
        try { parsed = JSON.parse(data) as unknown; }
        catch { throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Provider returned malformed SSE JSON.", "stream generation"); }
        const event = assertRecord(parsed, this.id, "stream generation", "SSE event");
        if (event.error !== undefined) {
          throw new InferenceProviderError(this.id, "PROVIDER_FAILURE", "Provider reported a streaming failure.", "stream generation");
        }
        if (!Array.isArray(event.choices)) {
          throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Provider SSE event is missing choices.", "stream generation");
        }
        const choice = event.choices[0];
        if (choice === undefined) return undefined;
        const parsedChoice = assertRecord(choice, this.id, "stream generation", "choice");
        const delta = parsedChoice.delta === undefined ? {} : assertRecord(parsedChoice.delta, this.id, "stream generation", "delta");
        const content = typeof delta.content === "string" ? delta.content : "";
        const toolCallDeltas = parseToolCallDeltas(delta.tool_calls, this.id);
        if (content.length === 0 && toolCallDeltas.length === 0) return undefined;
        return {
          modelId: request.modelId,
          content,
          done: false,
          ...(toolCallDeltas.length === 0 ? {} : { toolCallDeltas }),
        };
      };

      for await (const line of readLines(reader)) {
        managed.throwIfAborted("stream generation");
        if (line.length === 0) {
          if (dataLines.length > 0) {
            const chunk = processFrame(dataLines.join("\n"));
            dataLines = [];
            if (chunk) yield chunk;
            if (receivedDone) {
              break;
            }
          }
          continue;
        }
        if (line.startsWith(":")) continue;
        if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
      }
      if (!receivedDone && dataLines.length > 0) {
        const chunk = processFrame(dataLines.join("\n"));
        if (chunk) yield chunk;
      }
      if (!receivedDone) {
        managed.throwIfAborted("stream generation");
        throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Provider SSE stream ended before [DONE].", "stream generation");
      }
    } catch (error) {
      if (error instanceof InferenceProviderError || error instanceof OperationTimeoutError) throw error;
      if (managed.signal.aborted) throw managed.toError(error, "stream generation");
      throw new InferenceProviderError(this.id, "PROVIDER_FAILURE", "Provider SSE stream could not be read.", "stream generation");
    } finally {
      managed.signal.removeEventListener("abort", cancelReader);
      if (reader) {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      managed.finish();
    }
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#client.dispose();
  }

  private headers(json = false): HeadersInit {
    return {
      ...(json ? { "content-type": "application/json" } : {}),
      ...(this.#apiKey === undefined ? {} : { authorization: `Bearer ${this.#apiKey}` }),
    };
  }

  private ensureUsable(): void {
    if (this.#disposed) throw new InferenceProviderError(this.id, "UNSUPPORTED_OPERATION", "Provider has been disposed.", "use provider");
  }
}

function toChatCompletionRequest(request: ModelRequest, stream: boolean): Record<string, unknown> {
  return {
    model: request.modelId,
    messages: request.messages.map(({ role, content, name, toolCallId, toolCalls, images }) => ({
      role,
      content: images?.length ? [{ type: "text", text: content }, ...images.map((image) => ({ type: "image_url", image_url: { url: `data:${image.mediaType};base64,${image.data}` } }))] : content,
      ...(name === undefined ? {} : { name }),
      ...(toolCallId === undefined ? {} : { tool_call_id: toolCallId }),
      ...(toolCalls === undefined ? {} : { tool_calls: toolCalls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) }),
    })),
    stream,
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.maxOutputTokens === undefined ? {} : { max_tokens: request.maxOutputTokens }),
    ...(request.tools === undefined ? {} : {
      tools: request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      })),
    }),
  };
}

function parseChatCompletion(value: unknown, providerId: string, requestedModelId: string): ModelResponse {
  const body = assertRecord(value, providerId, "generate", "response");
  if (body.error !== undefined) {
    throw new InferenceProviderError(providerId, "PROVIDER_FAILURE", "Provider reported a generation failure.", "generate");
  }
  if (!Array.isArray(body.choices) || body.choices.length === 0) {
    throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Provider response is missing choices.", "generate");
  }
  const choice = assertRecord(body.choices[0], providerId, "generate", "choice");
  const message = assertRecord(choice.message, providerId, "generate", "message");
  if (message.content !== null && typeof message.content !== "string") {
    throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Provider response contains invalid message content.", "generate");
  }
  const toolCalls = parseCompleteToolCalls(message.tool_calls, providerId);
  const usageValue = body.usage;
  const usageRecord = isRecord(usageValue) ? usageValue : {};
  const usage = {
    ...(typeof usageRecord.prompt_tokens === "number" ? { inputTokens: usageRecord.prompt_tokens } : {}),
    ...(typeof usageRecord.completion_tokens === "number" ? { outputTokens: usageRecord.completion_tokens } : {}),
  };
  const modelId = typeof body.model === "string" ? body.model : requestedModelId;
  const finishReason = toolCalls.length > 0 || choice.finish_reason === "tool_calls"
    ? "tool_calls"
    : choice.finish_reason === "length"
      ? "length"
      : choice.finish_reason === "stop"
        ? "completed"
        : "unknown";
  return {
    modelId,
    content: typeof message.content === "string" ? message.content : "",
    toolCalls,
    finishReason,
    ...(Object.keys(usage).length === 0 ? {} : { usage }),
  };
}

function parseCompleteToolCalls(value: unknown, providerId: string): ModelToolCall[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Provider returned invalid tool calls.", "generate");
  return value.map((item, index) => {
    const call = assertRecord(item, providerId, "generate", `tool call at index ${index}`);
    const fn = assertRecord(call.function, providerId, "generate", `tool function at index ${index}`);
    const id = requiredString(call.id, providerId, "generate", `tool_calls[${index}].id`);
    const name = requiredString(fn.name, providerId, "generate", `tool_calls[${index}].function.name`);
    if (typeof fn.arguments !== "string") {
      throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Provider returned invalid tool arguments.", "generate");
    }
    let args: unknown;
    try { args = JSON.parse(fn.arguments) as unknown; }
    catch { throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Provider returned invalid tool arguments.", "generate"); }
    if (!isRecord(args)) throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Provider returned invalid tool arguments.", "generate");
    return { id, name, arguments: args };
  });
}

function parseToolCallDeltas(value: unknown, providerId: string): ModelToolCallDelta[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Provider returned invalid tool call deltas.", "stream generation");
  }
  return value.map((item, index) => {
    const delta = assertRecord(item, providerId, "stream generation", `tool call delta at index ${index}`);
    if (typeof delta.index !== "number" || !Number.isInteger(delta.index)) {
      throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Provider returned a tool call delta without a valid index.", "stream generation");
    }
    const fn = delta.function === undefined ? {} : assertRecord(delta.function, providerId, "stream generation", "tool function delta");
    return {
      index: delta.index,
      ...(typeof delta.id === "string" ? { id: delta.id } : {}),
      ...(typeof fn.name === "string" ? { name: fn.name } : {}),
      ...(typeof fn.arguments === "string" ? { argumentsFragment: fn.arguments } : {}),
    };
  });
}
