export type StreamConnectionState = "connecting" | "connected" | "disconnected" | "error";
export type StreamEvent =
  | { readonly version: 1; readonly type: "conversation.started"; readonly requestId: string; readonly conversationId: string }
  | { readonly version: 1; readonly type: "assistant.delta"; readonly requestId: string; readonly conversationId: string; readonly turnId?: string; readonly text: string }
  | { readonly version: 1; readonly type: "tool.call.started"; readonly requestId: string; readonly conversationId: string; readonly toolCallId: string; readonly toolName: string }
  | { readonly version: 1; readonly type: "tool.execution.status"; readonly requestId: string; readonly conversationId: string; readonly toolCallId: string; readonly status: string }
  | { readonly version: 1; readonly type: "approval.required"; readonly requestId: string; readonly conversationId: string; readonly toolCallId: string; readonly toolName: string }
  | { readonly version: 1; readonly type: "tool.result.available"; readonly requestId: string; readonly conversationId: string; readonly toolCallId: string; readonly toolName: string; readonly result: unknown }
  | { readonly version: 1; readonly type: "assistant.completed"; readonly requestId: string; readonly conversationId: string; readonly message: unknown }
  | { readonly version: 1; readonly type: "error" | "cancelled"; readonly requestId: string; readonly conversationId?: string; readonly code: string; readonly message: string };
export interface StreamSocket { readonly readyState: number; onopen: (() => void) | null; onmessage: ((event: { data: unknown }) => void) | null; onclose: (() => void) | null; onerror: (() => void) | null; send(data: string): void; close(): void; }
export type StreamEventHandler = (event: StreamEvent) => void;
export type StateHandler = (state: StreamConnectionState) => void;
export interface StreamImage { readonly mediaType: "image/png" | "image/jpeg"; readonly data: string; readonly width: number; readonly height: number; }
const validTypes = new Set(["conversation.started", "assistant.delta", "tool.call.started", "tool.execution.status", "approval.required", "tool.result.available", "assistant.completed", "error", "cancelled"]);

export class ConversationStreamClient {
  #socket: StreamSocket | undefined;
  #listeners = new Set<StreamEventHandler>();
  #stateListeners = new Set<StateHandler>();
  #state: StreamConnectionState = "disconnected";
  #closedByUser = false;
  constructor(private readonly url = configuredWebSocketUrl(), private readonly makeSocket: (url: string) => StreamSocket = (target) => new WebSocket(target) as unknown as StreamSocket) {}
  get state(): StreamConnectionState { return this.#state; }
  subscribe(handler: StreamEventHandler): () => void { this.#listeners.add(handler); return () => this.#listeners.delete(handler); }
  subscribeState(handler: StateHandler): () => void { this.#stateListeners.add(handler); handler(this.#state); return () => this.#stateListeners.delete(handler); }
  connect(): void {
    if (this.#socket && this.#socket.readyState < 2 && this.#state !== "error") return;
    if (this.#socket && this.#socket.readyState < 2) this.#socket.close();
    this.#closedByUser = false; this.setState("connecting");
    const socket = this.makeSocket(this.url); this.#socket = socket;
    socket.onopen = () => { if (this.#socket === socket) this.setState("connected"); };
    socket.onmessage = ({ data }) => { if (this.#socket !== socket) return; const parsed = parseEvent(data); if (parsed) for (const listener of this.#listeners) listener(parsed); };
    socket.onerror = () => { if (this.#socket === socket) this.setState("error"); };
    socket.onclose = () => { if (this.#socket === socket) this.setState(this.#closedByUser ? "disconnected" : "error"); };
  }
  send(conversationId: string, content: string, requestId: string, images?: readonly StreamImage[]): void {
    if (!this.#socket || this.#socket.readyState !== 1) throw new Error("The backend stream is not connected.");
    this.#socket.send(JSON.stringify({ version: 1, type: "conversation.send", requestId, conversationId, content, ...(images?.length ? { images } : {}) }));
  }
  cancel(requestId: string): void { if (this.#socket?.readyState === 1) this.#socket.send(JSON.stringify({ version: 1, type: "conversation.cancel", requestId })); }
  close(): void { this.#closedByUser = true; this.#socket?.close(); this.#socket = undefined; this.setState("disconnected"); this.#listeners.clear(); this.#stateListeners.clear(); }
  private setState(state: StreamConnectionState): void { this.#state = state; for (const listener of this.#stateListeners) listener(state); }
}
export function parseEvent(raw: unknown): StreamEvent | undefined {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) as Record<string, unknown> : raw && typeof raw === "object" && "toString" in raw ? JSON.parse(String(raw)) as Record<string, unknown> : undefined;
    if (!value || value.version !== 1 || typeof value.type !== "string" || !validTypes.has(value.type) || typeof value.requestId !== "string") return undefined;
    if (value.type !== "error" && value.type !== "cancelled" && typeof value.conversationId !== "string") return undefined;
    if (value.type === "assistant.delta" && typeof value.text !== "string") return undefined;
    return value as unknown as StreamEvent;
  } catch { return undefined; }
}
export function configuredWebSocketUrl(apiUrl = configuredApiUrl()): string { const url = new URL(apiUrl); url.protocol = url.protocol === "https:" ? "wss:" : "ws:"; url.pathname = "/api/v1/stream"; url.search = ""; return url.toString(); }
function configuredApiUrl(): string { const env = (import.meta as ImportMeta & { readonly env?: { readonly VITE_KARA_API_URL?: string } }).env; return env?.VITE_KARA_API_URL ?? "http://127.0.0.1:4318"; }
