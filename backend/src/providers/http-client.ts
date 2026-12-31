import {
  InferenceProviderError,
  OperationTimeoutError,
} from "../core/errors/index.js";

export interface ManagedResponse {
  readonly response: Response;
  readonly signal: AbortSignal;
  readonly finish: () => void;
  readonly toError: (error: unknown, operation: string) => Error;
  readonly throwIfAborted: (operation: string) => void;
}

export class ProviderHttpClient {
  readonly #controllers = new Set<AbortController>();
  #disposed = false;

  constructor(
    readonly providerId: string,
    readonly baseUrl: string,
    readonly timeoutMs: number,
    private readonly fetchImplementation: typeof fetch = globalThis.fetch,
  ) {}

  async request(
    route: string,
    init: RequestInit,
    externalSignal: AbortSignal | undefined,
    operation: string,
  ): Promise<ManagedResponse> {
    if (this.#disposed) {
      throw new InferenceProviderError(this.providerId, "UNSUPPORTED_OPERATION", "Provider has been disposed.", operation);
    }
    const controller = new AbortController();
    this.#controllers.add(controller);
    let timedOut = false;
    const onExternalAbort = (): void => controller.abort(externalSignal?.reason);
    if (externalSignal?.aborted) controller.abort(externalSignal.reason);
    else externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error("Request timeout."));
    }, this.timeoutMs);

    const finish = (): void => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
      this.#controllers.delete(controller);
    };
    const toError = (error: unknown, currentOperation: string): Error => {
      if (timedOut) return new OperationTimeoutError("provider", currentOperation, this.providerId);
      if (externalSignal?.aborted) {
        return new InferenceProviderError(this.providerId, "CANCELLED", "Provider request was cancelled.", currentOperation);
      }
      if (error instanceof Error && error.name === "AbortError") {
        return new InferenceProviderError(this.providerId, "CANCELLED", "Provider request was cancelled.", currentOperation);
      }
      return new InferenceProviderError(this.providerId, "PROVIDER_CONNECTION_FAILED", "Provider request could not be completed.", currentOperation);
    };
    const throwIfAborted = (currentOperation: string): void => {
      if (timedOut) throw new OperationTimeoutError("provider", currentOperation, this.providerId);
      if (externalSignal?.aborted || controller.signal.aborted) {
        throw new InferenceProviderError(this.providerId, "CANCELLED", "Provider request was cancelled.", currentOperation);
      }
    };

    try {
      const base = this.baseUrl.endsWith("/") ? this.baseUrl : `${this.baseUrl}/`;
      const response = await this.fetchImplementation(new URL(route, base), {
        ...init,
        signal: controller.signal,
      });
      return { response, signal: controller.signal, finish, toError, throwIfAborted };
    } catch (error) {
      finish();
      throw toError(error, operation);
    }
  }

  dispose(): void {
    this.#disposed = true;
    for (const controller of this.#controllers) controller.abort(new Error("Provider disposed."));
    this.#controllers.clear();
  }
}

export function assertSuccessfulResponse(
  request: ManagedResponse,
  providerId: string,
  operation: string,
): void {
  if (request.response.ok) return;
  const status = request.response.status;
  const code = status === 401 || status === 403
    ? "AUTHENTICATION_FAILED"
    : (status === 404 || status === 405) && operation === "list models"
      ? "UNSUPPORTED_OPERATION"
      : status === 404 && operation === "generate"
        ? "MODEL_UNAVAILABLE"
        : "PROVIDER_FAILURE";
  const message = code === "AUTHENTICATION_FAILED"
    ? "Provider authentication failed."
    : code === "UNSUPPORTED_OPERATION"
      ? "Provider does not support model listing."
      : code === "MODEL_UNAVAILABLE"
        ? "Requested model is unavailable from this provider."
        : `Provider returned HTTP ${status}.`;
  throw new InferenceProviderError(providerId, code, message, operation, status);
}

export async function readJsonResponse(
  request: ManagedResponse,
  providerId: string,
  operation: string,
): Promise<unknown> {
  try {
    assertSuccessfulResponse(request, providerId, operation);
    const body: unknown = await request.response.json();
    request.throwIfAborted(operation);
    return body;
  } catch (error) {
    if (error instanceof InferenceProviderError || error instanceof OperationTimeoutError) throw error;
    if (request.signal.aborted) throw request.toError(error, operation);
    throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", `Provider returned invalid JSON while attempting to ${operation}.`, operation);
  } finally {
    request.finish();
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requiredString(value: unknown, providerId: string, operation: string, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", `Provider response is missing '${field}'.`, operation);
  }
  return value;
}

export async function* readLines(reader: ReadableStreamDefaultReader<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      yield buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
    }
    if (done) break;
  }
  if (buffer.length > 0) yield buffer.replace(/\r$/, "");
}

export function assertRecord(value: unknown, providerId: string, operation: string, label: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new InferenceProviderError(providerId, "MALFORMED_RESPONSE", `Provider returned an invalid ${label}.`, operation);
  }
  return value;
}
