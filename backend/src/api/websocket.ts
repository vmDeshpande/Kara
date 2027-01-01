import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import type { BackendApplicationConfig } from "../app/config.js";
import type { BackendServices } from "../app/services.js";
import { VisionImagesSchema } from "../vision/image-input.js";

const ClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ version: z.literal(1), type: z.literal("conversation.send"), requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/), conversationId: z.string().min(1).max(128), content: z.string().max(32_000), images: VisionImagesSchema, timeoutMs: z.number().int().positive().max(600_000).optional() }).strict().superRefine((message, context) => { if (!message.content.trim() && !message.images?.length) context.addIssue({ code: "custom", path: ["content"], message: "Text or images are required." }); }),
  z.object({ version: z.literal(1), type: z.literal("conversation.cancel"), requestId: z.string().regex(/^[a-zA-Z0-9_-]{8,128}$/) }).strict(),
]);
type SendMessage = Extract<z.output<typeof ClientMessageSchema>, { type: "conversation.send" }>;
interface Seen { readonly at: number; }
const REQUEST_ID_TTL_MS = 24 * 60 * 60 * 1000;
const REQUEST_ID_CAPACITY = 10_000;

export class ConversationWebSocketServer {
  readonly #server: WebSocketServer;
  readonly #seen = new Map<string, Seen>();
  readonly #connections = new Set<WebSocket>();
  #closing = false;
  constructor(private readonly services: BackendServices, private readonly config: BackendApplicationConfig) {
    this.#server = new WebSocketServer({ noServer: true, maxPayload: config.websocketMaxPayloadBytes, perMessageDeflate: false });
    this.#server.on("connection", (socket) => this.accept(socket));
  }
  attach(server: Server): void {
    server.on("upgrade", (request, socket, head) => {
      let url: URL;
      try { url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`); } catch { socket.destroy(); return; }
      if (url.pathname !== this.config.websocketPath || this.#closing) { socket.destroy(); return; }
      if (this.#connections.size >= this.config.websocketMaxConnections) { socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
      const origin = request.headers.origin;
      if (origin && !this.config.corsOrigins.includes(origin)) { socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); socket.destroy(); return; }
      this.#server.handleUpgrade(request, socket, head, (websocket) => this.#server.emit("connection", websocket, request));
    });
  }
  async close(timeoutMs = 2_000): Promise<void> {
    this.#closing = true;
    for (const socket of this.#connections) socket.close(1001, "Server shutting down");
    const timer = setTimeout(() => { for (const socket of this.#connections) socket.terminate(); }, timeoutMs);
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
    clearTimeout(timer);
  }
  private accept(socket: WebSocket): void {
    this.#connections.add(socket);
    const active = new Map<string, AbortController>();
    socket.on("message", (raw) => {
      let value: unknown;
      try { value = JSON.parse(raw.toString()); } catch { send(socket, { version: 1, type: "error", requestId: "", code: "INVALID_JSON", message: "Message must be valid JSON." }); return; }
      const parsed = ClientMessageSchema.safeParse(value);
      if (!parsed.success) { send(socket, { version: 1, type: "error", requestId: requestIdOf(value), code: "INVALID_MESSAGE", message: "Streaming message is invalid." }); return; }
      const message = parsed.data;
      if (message.type === "conversation.cancel") {
        const controller = active.get(message.requestId);
        if (controller) controller.abort();
        else send(socket, { version: 1, type: "error", requestId: message.requestId, code: "REQUEST_NOT_ACTIVE", message: "Request is not active on this connection." });
        return;
      }
      if (active.size >= this.config.websocketMaxRequestsPerConnection) { send(socket, { version: 1, type: "error", requestId: message.requestId, conversationId: message.conversationId, code: "CONNECTION_BUSY", message: "Too many active requests on this connection." }); return; }
      if (this.#closing) { send(socket, { version: 1, type: "error", requestId: message.requestId, conversationId: message.conversationId, code: "SHUTTING_DOWN", message: "Backend is shutting down." }); return; }
      if (!this.claim(message)) { send(socket, { version: 1, type: "error", requestId: message.requestId, conversationId: message.conversationId, code: "DUPLICATE_REQUEST_ID", message: "Request ID has already been used; replay is not supported." }); return; }
      const controller = new AbortController(); active.set(message.requestId, controller);
      void this.stream(socket, message, controller).finally(() => active.delete(message.requestId));
    });
    socket.on("close", () => { this.#connections.delete(socket); for (const controller of active.values()) controller.abort(); active.clear(); });
    socket.on("error", () => { for (const controller of active.values()) controller.abort(); });
  }
  private claim(message: SendMessage): boolean {
    const now = Date.now();
    for (const [key, value] of this.#seen) if (now - value.at > REQUEST_ID_TTL_MS) this.#seen.delete(key);
    const key = `${message.conversationId}:${message.requestId}`;
    if (this.#seen.has(key) || this.#seen.size >= REQUEST_ID_CAPACITY) return false;
    this.#seen.set(key, { at: now }); return true;
  }
  private async stream(socket: WebSocket, message: SendMessage, controller: AbortController): Promise<void> {
    send(socket, { version: 1, type: "conversation.started", requestId: message.requestId, conversationId: message.conversationId });
    try {
      for await (const event of this.services.conversationEngine.stream({ conversationId: message.conversationId, content: message.content, ...(message.images === undefined ? {} : { images: message.images }), ...(message.timeoutMs === undefined ? {} : { timeoutMs: message.timeoutMs }) }, { signal: controller.signal })) {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (event.type === "chunk") send(socket, { version: 1, type: "assistant.delta", requestId: message.requestId, conversationId: message.conversationId, turnId: event.turnId, text: event.chunk });
        else if (event.type === "tool_call_started") send(socket, { version: 1, type: "tool.call.started", requestId: message.requestId, conversationId: message.conversationId, turnId: event.turnId, toolCallId: event.toolCallId, toolName: event.toolName });
        else if (event.type === "approval_required") send(socket, { version: 1, type: "approval.required", requestId: message.requestId, conversationId: message.conversationId, turnId: event.turnId, toolCallId: event.toolCallId, toolName: event.toolName });
        else if (event.type === "tool_execution_status") send(socket, { version: 1, type: "tool.execution.status", requestId: message.requestId, conversationId: message.conversationId, turnId: event.turnId, toolCallId: event.toolCallId, status: event.status });
        else if (event.type === "tool_result") send(socket, { version: 1, type: "tool.result.available", requestId: message.requestId, conversationId: message.conversationId, turnId: event.turnId, toolCallId: event.toolCallId, toolName: event.toolName, result: event.result });
        else if (event.type === "complete") send(socket, { version: 1, type: "assistant.completed", requestId: message.requestId, conversationId: message.conversationId, turnId: event.turn.id, message: event.assistantMessage });
        else if (event.type === "error") send(socket, { version: 1, type: event.error.code === "CANCELLED" ? "cancelled" : "error", requestId: message.requestId, conversationId: message.conversationId, turnId: event.turnId, code: event.error.code, message: safeError(event.error.code) });
      }
    } catch { send(socket, { version: 1, type: controller.signal.aborted ? "cancelled" : "error", requestId: message.requestId, conversationId: message.conversationId, code: controller.signal.aborted ? "CANCELLED" : "INTERNAL_ERROR", message: controller.signal.aborted ? "Request cancelled." : "Conversation request failed." }); }
  }
}
function send(socket: WebSocket, event: Readonly<Record<string, unknown>>): void { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event)); }
function requestIdOf(value: unknown): string { return value && typeof value === "object" && "requestId" in value && typeof value.requestId === "string" ? value.requestId.slice(0, 128) : ""; }
function safeError(code: string): string { return code === "CANCELLED" ? "Request cancelled." : "Conversation request failed."; }
