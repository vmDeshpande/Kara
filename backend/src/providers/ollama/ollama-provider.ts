import {
  InferenceProviderError,
  InvalidConfigurationError,
  OperationTimeoutError,
} from "../../core/errors/index.js";
import type {
  ProviderModelDefinition,
  ModelRequest,
  ModelResponse,
  ModelResponseChunk,
  ModelToolCall,
  ProviderCapability,
  ProviderHealth,
  ProviderMetadata,
} from "../../core/types/index.js";
import type { InferenceProvider } from "../interfaces/inference-provider.js";
import { OllamaProviderConfigurationSchema, type OllamaProviderConfiguration } from "../../config/schemas/provider.schema.js";
import {
  assertRecord,
  assertSuccessfulResponse,
  isRecord,
  ProviderHttpClient,
  readJsonResponse,
  readLines,
  requiredString,
} from "../http-client.js";

const OLLAMA_CAPABILITIES: readonly ProviderCapability[] = [
  "health_check", "model_listing", "text_generation", "streaming_generation", "model_loading", "model_unloading",
];

export class OllamaProvider implements InferenceProvider {
  readonly type = "ollama" as const;
  readonly id: string;
  readonly name: string;
  readonly capabilities = OLLAMA_CAPABILITIES;
  readonly metadata: ProviderMetadata;
  readonly #client: ProviderHttpClient;
  #disposed = false;

  constructor(configuration: unknown, fetchImplementation: typeof fetch = globalThis.fetch) {
    const parsed = OllamaProviderConfigurationSchema.safeParse(configuration);
    if (!parsed.success) {
      throw new InvalidConfigurationError("ollama-provider", parsed.error.issues.map(({ message }) => message).join("; "));
    }
    const config: OllamaProviderConfiguration = parsed.data;
    this.id = config.id;
    this.name = config.name;
    this.metadata = { id: config.id, name: config.name, type: this.type, capabilities: this.capabilities };
    this.#client = new ProviderHttpClient(config.id, config.baseUrl, config.timeoutMs, fetchImplementation);
  }

  async connect(): Promise<void> {
    this.ensureUsable();
    const health = await this.healthCheck();
    if (health.status !== "healthy") {
      throw new InferenceProviderError(this.id, "PROVIDER_CONNECTION_FAILED", "Could not connect to the configured Ollama provider.", "connect");
    }
  }

  async healthCheck(): Promise<ProviderHealth> {
    this.ensureUsable();
    try {
      const request = await this.#client.request("api/tags", { method: "GET" }, undefined, "health check");
      try {
        assertSuccessfulResponse(request, this.id, "health check");
        return { status: "healthy", checkedAt: new Date() };
      } finally {
        request.finish();
      }
    } catch (error) {
      return { status: "unhealthy", checkedAt: new Date(), message: safeDiagnostic(error) };
    }
  }

  async discoverModels(): Promise<readonly ProviderModelDefinition[]> {
    this.ensureUsable();
    const request = await this.#client.request("api/tags", { method: "GET" }, undefined, "list models");
    const body = await readJsonResponse(request, this.id, "list models");
    if (!isRecord(body) || !Array.isArray(body.models)) {
      throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Ollama returned an invalid model list.", "list models");
    }
    return body.models.map((item, index) => {
      const model = assertRecord(item, this.id, "list models", `model at index ${index}`);
      const modelId = typeof model.model === "string" ? model.model : model.name;
      const id = requiredString(modelId, this.id, "list models", `models[${index}].name`);
      return { providerModelId: id, displayName: id };
    });
  }

  async generate(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
    this.ensureUsable();
    const managed = await this.#client.request("api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(toOllamaRequest(request, false)),
    }, signal, "generate");
    const body = await readJsonResponse(managed, this.id, "generate");
    return parseOllamaResponse(body, this.id, request.modelId);
  }

  async *generateStream(request: ModelRequest, signal?: AbortSignal): AsyncIterable<ModelResponseChunk> {
    this.ensureUsable();
    const managed = await this.#client.request("api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(toOllamaRequest(request, true)),
    }, signal, "stream generation");
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const cancelReader = (): void => { void reader?.cancel().catch(() => undefined); };
    try {
      assertSuccessfulResponse(managed, this.id, "stream generation");
      if (!managed.response.body) {
        throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Ollama response did not contain a stream.", "stream generation");
      }
      reader = managed.response.body.getReader();
      managed.signal.addEventListener("abort", cancelReader, { once: true });
      let receivedTerminalChunk = false;
      for await (const line of readLines(reader)) {
        managed.throwIfAborted("stream generation");
        if (line.trim().length === 0) continue;
        let parsed: unknown;
        try { parsed = JSON.parse(line) as unknown; }
        catch { throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Ollama returned malformed streaming JSON.", "stream generation"); }
        const chunk = assertRecord(parsed, this.id, "stream generation", "stream chunk");
        if (typeof chunk.error === "string") {
          throw new InferenceProviderError(this.id, "PROVIDER_FAILURE", "Ollama reported a generation failure.", "stream generation");
        }
        if (typeof chunk.done !== "boolean") {
          throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Ollama stream chunk is missing its completion flag.", "stream generation");
        }
        const message = chunk.message === undefined ? {} : assertRecord(chunk.message, this.id, "stream generation", "message");
        const content = typeof message.content === "string" ? message.content : "";
        const toolCalls = parseOllamaToolCalls(message.tool_calls, this.id, "stream generation");
        if (chunk.done) receivedTerminalChunk = true;
        yield {
          modelId: typeof chunk.model === "string" ? chunk.model : request.modelId,
          content,
          done: chunk.done,
          ...(toolCalls.length === 0 ? {} : { toolCalls }),
        };
        if (chunk.done) {
          break;
        }
      }
      if (!receivedTerminalChunk) {
        managed.throwIfAborted("stream generation");
        throw new InferenceProviderError(this.id, "MALFORMED_RESPONSE", "Ollama stream ended before its completion chunk.", "stream generation");
      }
    } catch (error) {
      if (error instanceof InferenceProviderError || error instanceof OperationTimeoutError) throw error;
      if (managed.signal.aborted) throw managed.toError(error, "stream generation");
      throw new InferenceProviderError(this.id, "PROVIDER_FAILURE", "Ollama stream could not be read.", "stream generation");
    } finally {
      managed.signal.removeEventListener("abort", cancelReader);
      if (reader) {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      managed.finish();
    }
  }

  async loadModel(providerModelId: string, signal?: AbortSignal): Promise<void> {
    this.ensureUsable();
    const request = await this.#client.request("api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: providerModelId, prompt: "", stream: false }),
    }, signal, "load model");
    await readJsonResponse(request, this.id, "load model");
  }

  async unloadModel(providerModelId: string, signal?: AbortSignal): Promise<void> {
    this.ensureUsable();
    const request = await this.#client.request("api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: providerModelId, prompt: "", stream: false, keep_alive: 0 }),
    }, signal, "unload model");
    await readJsonResponse(request, this.id, "unload model");
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    this.#client.dispose();
  }

  private ensureUsable(): void {
    if (this.#disposed) throw new InferenceProviderError(this.id, "UNSUPPORTED_OPERATION", "Provider has been disposed.", "use provider");
  }
}

function toOllamaRequest(request: ModelRequest, stream: boolean): Record<string, unknown> {
  const options: Record<string, number> = {};
  if (request.temperature !== undefined) options.temperature = request.temperature;
  if (request.maxOutputTokens !== undefined) options.num_predict = request.maxOutputTokens;
  return {
    model: request.modelId,
    messages: request.messages.map(({ role, content, name, toolCalls, images }) => ({ role, content, ...(images?.length ? { images: images.map((image) => image.data) } : {}), ...(name === undefined ? {} : { name }), ...(toolCalls === undefined ? {} : { tool_calls: toolCalls.map((call) => ({ function: { name: call.name, arguments: call.arguments } })) }) })),
    stream,
    ...(Object.keys(options).length === 0 ? {} : { options }),
    ...(request.tools === undefined ? {} : {
      tools: request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      })),
    }),
  };
}

function parseOllamaResponse(value: unknown, providerId: string, requestedModelId: string): ModelResponse {
  const body = assertRecord(value, providerId, "generate", "response");
  if (typeof body.error === "string") {
    throw new InferenceProviderError(providerId, "PROVIDER_FAILURE", "Ollama reported a generation failure.", "generate");
  }
  const message = assertRecord(body.message, providerId, "generate", "message");
  if (typeof message.content !== "string" || body.done !== true) {
    throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Ollama response is incomplete.", "generate");
  }
  const toolCalls = parseOllamaToolCalls(message.tool_calls, providerId, "generate");
  const modelId = typeof body.model === "string" ? body.model : requestedModelId;
  const usage = {
    ...(typeof body.prompt_eval_count === "number" ? { inputTokens: body.prompt_eval_count } : {}),
    ...(typeof body.eval_count === "number" ? { outputTokens: body.eval_count } : {}),
  };
  const finishReason = toolCalls.length > 0 ? "tool_calls" : body.done_reason === "length" ? "length" : "completed";
  return {
    modelId,
    content: message.content,
    toolCalls,
    finishReason,
    ...(Object.keys(usage).length === 0 ? {} : { usage }),
  };
}

function parseOllamaToolCalls(value: unknown, providerId: string, operation: string): ModelToolCall[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Ollama returned invalid tool calls.", operation);
  }
  return value.map((item, index) => {
    const call = assertRecord(item, providerId, operation, `tool call at index ${index}`);
    const fn = assertRecord(call.function, providerId, operation, `tool function at index ${index}`);
    const name = requiredString(fn.name, providerId, operation, `tool_calls[${index}].function.name`);
    let args: unknown = fn.arguments;
    if (typeof args === "string") {
      try { args = JSON.parse(args) as unknown; }
      catch { throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Ollama returned invalid tool arguments.", operation); }
    }
    if (!isRecord(args)) {
      throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", "Ollama returned invalid tool arguments.", operation);
    }
    return { id: typeof call.id === "string" ? call.id : `${name}-${index}`, name, arguments: args };
  });
}

function safeDiagnostic(error: unknown): string {
  if (error instanceof InferenceProviderError) return error.code === "AUTHENTICATION_FAILED" ? "Provider authentication failed." : "Provider is unavailable.";
  if (error instanceof OperationTimeoutError) return "Provider health check timed out.";
  return "Provider is unavailable.";
}
