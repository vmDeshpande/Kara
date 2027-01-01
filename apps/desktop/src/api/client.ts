export interface ApiEnvelope<T> { readonly ok: true; readonly data: T; }
export interface ApiFailure { readonly ok: false; readonly error: { readonly code: string; readonly message: string }; }
export interface Page<T> { readonly items: readonly T[]; readonly total: number; readonly limit: number; readonly offset: number; }
export interface Conversation { readonly id: string; readonly createdAt: string; readonly lastActivityAt: string; readonly title?: string; readonly status: "active" | "archived"; readonly personaRevision: number; readonly settings: Readonly<Record<string, unknown>>; }
export interface Message { readonly id: string; readonly sequence: number; readonly timestamp: string; readonly role: "system" | "user" | "assistant" | "tool"; readonly content: string; readonly name?: string; readonly toolCallId?: string; readonly toolCalls?: readonly { readonly id: string; readonly name: string; readonly arguments: Readonly<Record<string, unknown>> }[]; }
export interface Model { readonly id: string; readonly displayName: string; readonly providerId: string; readonly providerModelId: string; readonly modelType: string; readonly capabilities: readonly string[]; readonly verifiedCapabilities: readonly string[]; readonly availability: "available" | "unavailable" | "unknown"; readonly contextWindow?: number; readonly imageInput?: boolean; readonly multipleImageInput?: boolean; readonly supportedImageFormats?: readonly ("image/png" | "image/jpeg")[]; readonly maxImages?: number; }
export interface ScreenDisplay { readonly id: string; readonly name: string; readonly primary: boolean; readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }; readonly workArea: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }; readonly scaleFactor: number; }
export interface ScreenCaptureResult { readonly display: ScreenDisplay; readonly image: { readonly mediaType: "image/png" | "image/jpeg"; readonly data: string; readonly width: number; readonly height: number }; }
export interface Tool { readonly id: string; readonly name: string; readonly description: string; readonly requiredPermissions: readonly string[]; readonly available: boolean; }
export interface Persona { readonly revision: number; readonly configuration: { readonly name: string; readonly identity: string; readonly coreTraits: readonly string[]; readonly communicationStyle: string; readonly tone: string; readonly behavioralGuidelines: readonly string[]; readonly responsePreferences: readonly string[]; readonly boundaries: readonly string[]; readonly languagePreferences: readonly string[]; readonly defaultInteractionStyle: string }; readonly updatedAt: string; readonly systemInstruction: string; }
export interface Approval { readonly toolId: string; readonly toolCallId: string; readonly permissions: readonly string[]; readonly expiresAt: string; }
export interface Memory { readonly id: string; readonly category: "episodic" | "semantic" | "preference" | "procedural"; readonly content: string; readonly createdAt: string; readonly updatedAt: string; readonly sourceConversationId?: string; readonly sourceMessageId?: string; readonly importance: number; readonly confidence: number; readonly tags: readonly string[]; readonly state: "active" | "archived"; readonly metadata?: Readonly<Record<string, string | number | boolean>>; }
export interface MemorySearchResult { readonly memory: Memory; readonly relevance: number; }
export interface Reminder { readonly id: string; readonly title: string; readonly dueAt: string; readonly timezone: string; readonly recurrence: "none" | "daily" | "weekly"; readonly recurrenceWeekday?: number; readonly state: "active" | "completed" | "cancelled"; readonly nextRunAt?: string; readonly lastDeliveredAt?: string; readonly createdAt: string; readonly updatedAt: string; readonly completedAt?: string; readonly metadata?: Readonly<Record<string, string | number | boolean>> }
export interface WorkflowStep { readonly id: string; readonly toolName: string; readonly input: Readonly<Record<string, unknown>>; readonly dependsOn?: readonly string[]; readonly description?: string; readonly requireApproval?: boolean }
export interface Workflow { readonly id: string; readonly name: string; readonly status: "created" | "pending_approval" | "scheduled" | "running" | "waiting" | "completed" | "failed" | "cancelled"; readonly enabled: boolean; readonly timezone: string; readonly scheduledAt?: string; readonly nextRunAt?: string; readonly definition: { readonly name: string; readonly description?: string; readonly steps: readonly WorkflowStep[]; readonly schedule?: { readonly kind: "once" | "daily" | "weekly"; readonly at: string; readonly timezone: string; readonly weekday?: number; readonly endAt?: string; readonly enabled: boolean }; readonly maxDurationMs?: number; readonly timeoutMsPerStep?: number }; readonly currentStep: number; readonly createdAt: string; readonly updatedAt: string; readonly startedAt?: string; readonly completedAt?: string; readonly error?: { readonly code: string; readonly message: string } }
export interface WorkflowExecution { readonly id: string; readonly workflowId: string; readonly status: "running" | "waiting" | "completed" | "failed" | "cancelled"; readonly currentStep: number; readonly startedAt: string; readonly completedAt?: string; readonly error?: { readonly code: string; readonly message: string }; readonly result?: Readonly<Record<string, unknown>>; readonly approvalRefs: readonly string[] }
export interface WorkflowNotification { readonly id: string; readonly type: "reminder_due" | "workflow_started" | "workflow_completed" | "workflow_failed" | "approval_required"; readonly title: string; readonly message: string; readonly createdAt: string; readonly readAt?: string; readonly relatedId?: string }
export interface WorkflowProposal { readonly id: string; readonly conversationId?: string; readonly kind: "create_reminder" | "create_workflow" | "edit_reminder" | "complete_reminder" | "delete_reminder" | "cancel_workflow" | "enable_workflow" | "disable_workflow"; readonly status: "pending" | "confirmed" | "rejected" | "expired"; readonly payload: Readonly<Record<string, unknown>>; readonly explanation: string; readonly expiresAt: string; readonly createdAt: string; readonly confirmedAt?: string; readonly artifactId?: string }
export interface InterruptedWorkflow { readonly workflow: Workflow; readonly execution?: WorkflowExecution; readonly steps: readonly { readonly id: string; readonly stepId: string; readonly stepIndex: number; readonly toolName: string; readonly status: "pending" | "running" | "completed" | "failed" | "cancelled" | "uncertain"; readonly retryability: "safe" | "review" | "unsafe"; readonly approvalRef?: string; readonly error?: { readonly code: string; readonly message: string } }[] }

export class ApiError extends Error { constructor(readonly code: string, message: string, readonly status: number) { super(message); this.name = "ApiError"; } }
export class KaraApi {
  constructor(readonly baseUrl = configuredBaseUrl(), private readonly fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init)) {}
  health(): Promise<{ status: string; dependencies: { database: string; providersConfigured: number } }> { return this.get("/health"); }
  conversations(limit = 100, offset = 0): Promise<Page<Conversation>> { return this.get(`/conversations?limit=${limit}&offset=${offset}`); }
  conversation(id: string): Promise<Conversation> { return this.get(`/conversations/${encodeURIComponent(id)}`); }
  createConversation(title?: string): Promise<Conversation> { return this.post("/conversations", title ? { title } : {}); }
  deleteConversation(id: string): Promise<void> { return this.request(`/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }); }
  messages(id: string, limit = 200, offset = 0): Promise<Page<Message>> { return this.get(`/conversations/${encodeURIComponent(id)}/messages?limit=${limit}&offset=${offset}`); }
  sendMessage(id: string, content: string): Promise<unknown> { return this.post(`/conversations/${encodeURIComponent(id)}/messages`, { content }); }
  models(): Promise<readonly Model[]> { return this.get("/models"); }
  activeModel(): Promise<{ readonly modelId: string | null; readonly model: Model | null }> { return this.get("/models/active"); }
  selectActiveModel(modelId: string): Promise<{ readonly modelId: string; readonly model: Model }> { return this.request("/models/active", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ modelId }) }); }
  screenCaptureStatus(): Promise<{ readonly enabled: boolean; readonly provider: string; readonly nativeWindowsSupported: boolean }> { return this.get("/screen-capture/status"); }
  screenDisplays(): Promise<{ readonly displays: readonly ScreenDisplay[] }> { return this.get("/screen-capture/displays"); }
  captureScreen(input: { readonly displayId?: string; readonly format?: "image/png" | "image/jpeg"; readonly maxDimension?: number; readonly quality?: number; readonly region?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } } = {}, signal?: AbortSignal): Promise<ScreenCaptureResult> {
    return this.request("/screen-capture/capture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), ...(signal ? { signal } : {}) });
  }
  requestVoiceStatus(): Promise<{ readonly enabled: boolean; readonly maxRecordingMs: number; readonly maxAudioBytes: number; readonly language?: string; readonly speechSpeed: number; readonly sttProviderId?: string; readonly ttsProviderId?: string; readonly sttProviders: readonly unknown[]; readonly ttsProviders: readonly unknown[] }> { return this.get("/voice/status"); }
  voiceTranscribe(input: { readonly data: string; readonly mediaType: "audio/webm" | "audio/wav" | "audio/mp4" | "audio/mpeg" | "audio/ogg"; readonly durationMs: number; readonly language?: string }, signal?: AbortSignal): Promise<{ readonly text: string; readonly language?: string; readonly confidence?: number }> {
    return this.request("/voice/transcribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), ...(signal ? { signal } : {}) });
  }
  voiceSynthesize(input: { readonly text: string; readonly language?: string; readonly voiceId?: string; readonly speed?: number; readonly format?: "audio/mpeg" | "audio/wav" | "audio/ogg" }, signal?: AbortSignal): Promise<{ readonly data: string; readonly mediaType: "audio/mpeg" | "audio/wav" | "audio/ogg"; readonly durationMs?: number }> {
    return this.request("/voice/synthesize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), ...(signal ? { signal } : {}) });
  }
  reminders(): Promise<{ readonly items: readonly Reminder[] }> { return this.get("/reminders"); }
  createReminder(input: { readonly title: string; readonly dueAt: string; readonly timezone: string; readonly recurrence?: "none" | "daily" | "weekly"; readonly recurrenceWeekday?: number }): Promise<Reminder> { return this.post("/reminders", input); }
  updateReminder(id: string, input: Partial<{ readonly title: string; readonly dueAt: string; readonly timezone: string; readonly recurrence: "none" | "daily" | "weekly"; readonly recurrenceWeekday: number; readonly state: "active" | "completed" | "cancelled" }>): Promise<Reminder> { return this.request(`/reminders/${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
  completeReminder(id: string): Promise<Reminder> { return this.post(`/reminders/${encodeURIComponent(id)}/complete`, {}); }
  deleteReminder(id: string): Promise<void> { return this.request(`/reminders/${encodeURIComponent(id)}`, { method: "DELETE" }); }
  workflows(): Promise<{ readonly items: readonly Workflow[] }> { return this.get("/workflows"); }
  createWorkflow(input: { readonly name: string; readonly timezone: string; readonly description?: string; readonly schedule?: Workflow["definition"]["schedule"]; readonly steps: readonly WorkflowStep[]; readonly conversationId?: string }): Promise<Workflow> { return this.post("/workflows", input); }
  updateWorkflow(id: string, input: Partial<{ readonly name: string; readonly timezone: string; readonly enabled: boolean; readonly status: "scheduled" | "cancelled"; readonly schedule: Workflow["definition"]["schedule"] }>): Promise<Workflow> { return this.request(`/workflows/${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
  runWorkflow(id: string): Promise<WorkflowExecution> { return this.post(`/workflows/${encodeURIComponent(id)}/run`, {}); }
  cancelWorkflow(id: string): Promise<Workflow> { return this.post(`/workflows/${encodeURIComponent(id)}/cancel`, {}); }
  disableWorkflow(id: string): Promise<Workflow> { return this.post(`/workflows/${encodeURIComponent(id)}/disable`, {}); }
  deleteWorkflow(id: string): Promise<void> { return this.request(`/workflows/${encodeURIComponent(id)}`, { method: "DELETE" }); }
  workflowExecutions(id: string): Promise<{ readonly items: readonly WorkflowExecution[] }> { return this.get(`/workflows/${encodeURIComponent(id)}/executions`); }
  notifications(): Promise<{ readonly items: readonly WorkflowNotification[] }> { return this.get("/notifications"); }
  markNotificationRead(id: string): Promise<{ readonly read: boolean }> { return this.post(`/notifications/${encodeURIComponent(id)}/read`, {}); }
  interpretWorkflowRequest(text: string, timezone: string, conversationId?: string): Promise<{ readonly intent: unknown; readonly proposal?: WorkflowProposal }> { return this.post("/workflow-authoring/interpret", { text, timezone, ...(conversationId ? { conversationId } : {}) }); }
  workflowProposals(): Promise<{ readonly items: readonly WorkflowProposal[] }> { return this.get("/workflow-proposals"); }
  confirmWorkflowProposal(id: string): Promise<unknown> { return this.post(`/workflow-proposals/${encodeURIComponent(id)}/confirm`, {}); }
  rejectWorkflowProposal(id: string): Promise<WorkflowProposal> { return this.post(`/workflow-proposals/${encodeURIComponent(id)}/reject`, {}); }
  interruptedWorkflows(): Promise<{ readonly items: readonly InterruptedWorkflow[] }> { return this.get("/workflows/interrupted"); }
  acknowledgeInterruptedWorkflow(id: string): Promise<Workflow> { return this.post(`/workflows/${encodeURIComponent(id)}/acknowledge-interruption`, {}); }
  rerunWorkflowSafely(id: string): Promise<WorkflowExecution> { return this.post(`/workflows/${encodeURIComponent(id)}/rerun-safe`, {}); }
  availableModels(): Promise<readonly (Model & { readonly available: true })[]> { return this.get("/models/available"); }
  tools(): Promise<readonly Tool[]> { return this.get("/tools"); }
  persona(): Promise<Persona> { return this.get("/persona"); }
  approvals(): Promise<readonly Approval[]> { return this.get("/approvals"); }
  memories(options: { readonly limit?: number; readonly offset?: number; readonly state?: Memory["state"] } = {}): Promise<readonly Memory[]> {
    const params = new URLSearchParams({ limit: String(options.limit ?? 50), offset: String(options.offset ?? 0) });
    if (options.state) params.set("state", options.state);
    return this.get(`/memories?${params.toString()}`);
  }
  searchMemories(query: string, options: { readonly limit?: number; readonly offset?: number; readonly state?: Memory["state"] } = {}): Promise<readonly MemorySearchResult[]> {
    return this.post("/memories/search", { query, limit: options.limit ?? 50, offset: options.offset ?? 0, ...(options.state ? { state: options.state } : {}) });
  }
  createMemory(input: { readonly category: Memory["category"]; readonly content: string; readonly importance: number; readonly confidence: number; readonly tags: readonly string[] }): Promise<{ readonly memory: Memory; readonly duplicate: boolean }> { return this.post("/memories", input); }
  updateMemory(id: string, input: Partial<Pick<Memory, "category" | "content" | "importance" | "confidence" | "tags">>): Promise<Memory> { return this.request(`/memories/${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }); }
  deleteMemory(id: string): Promise<void> { return this.request(`/memories/${encodeURIComponent(id)}`, { method: "DELETE" }); }
  decideApproval(id: string, action: "approve" | "deny" | "revoke"): Promise<{ toolCallId: string; decision: string }> { return this.post(`/approvals/${encodeURIComponent(id)}/${action}`, {}); }
  private get<T>(path: string): Promise<T> { return this.request(path, { method: "GET" }); }
  private post<T>(path: string, body: unknown): Promise<T> { return this.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  private async request<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try { response = await this.fetcher(`${this.baseUrl}/api/v1${path}`, init); }
    catch {
      throw new ApiError("BACKEND_UNREACHABLE", "Kara could not reach the backend. Check that it is running.", 0);
    }
    if (response.status === 204) return undefined as T;
    let envelope: ApiEnvelope<T> | ApiFailure;
    try { envelope = await response.json() as ApiEnvelope<T> | ApiFailure; }
    catch { throw new ApiError("INVALID_RESPONSE", "The backend returned an unreadable response.", response.status); }
    if (!response.ok || !envelope.ok) {
      const error = "error" in envelope ? envelope.error : { code: "HTTP_ERROR", message: "The request failed." };
      throw new ApiError(error.code, error.message, response.status);
    }
    return envelope.data;
  }
}
function configuredBaseUrl(): string {
  const value = (import.meta as ImportMeta & { readonly env?: { readonly VITE_KARA_API_URL?: string } }).env?.VITE_KARA_API_URL;
  return (value ?? "http://127.0.0.1:4318").replace(/\/$/, "");
}
