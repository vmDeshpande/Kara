import express, { type ErrorRequestHandler, type Request, type Response, type RequestHandler } from "express";
import { z } from "zod";
import { ConversationCreateSchema } from "../config/schemas/conversation.schema.js";
import { VisionImagesSchema } from "../vision/image-input.js";
import { MemoryCreateSchema, MemoryFilterSchema, MemoryUpdateSchema } from "../config/schemas/memory.schema.js";
import { PersonaConfigurationSchema } from "../config/schemas/persona.schema.js";
import { InvalidConfigurationError, KaraError } from "../core/errors/index.js";
import type { ModelDefinition } from "../core/types/index.js";
import type { BackendApplicationConfig } from "../app/config.js";
import type { BackendServices } from "../app/services.js";
import { ReminderCreateSchema, ReminderUpdateSchema, WorkflowCreateSchema, WorkflowUpdateSchema } from "../workflows/schemas.js";
import { ProposalParseSchema } from "../workflows/authoring-schemas.js";

export interface ApiLogger { info?(message: string, fields?: Readonly<Record<string, string | number>>): void; warn?(message: string, fields?: Readonly<Record<string, string | number>>): void; error?(message: string, fields?: Readonly<Record<string, string | number>>): void; }
export function createHttpApplication(services: BackendServices, config: BackendApplicationConfig, logger: ApiLogger = console, shuttingDown: () => boolean = () => false): express.Express {
  const app = express();
  const requestControllers = new WeakMap<Request, AbortController>();
  const activeControllers = new Set<AbortController>();
  app.locals.cancelActiveRequests = () => { for (const controller of activeControllers) controller.abort(); };
  app.disable("x-powered-by");
  app.use((request, response, next) => {
    response.setHeader("X-Content-Type-Options", "nosniff"); response.setHeader("X-Frame-Options", "DENY"); response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cache-Control", "no-store");
    const origin = request.header("origin");
    if (origin && config.corsOrigins.includes(origin)) { response.setHeader("Access-Control-Allow-Origin", origin); response.setHeader("Vary", "Origin"); response.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS"); response.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Request-Id"); }
    else if (origin) return fail(response, 403, "CORS_ORIGIN_DENIED", "Request origin is not allowed.");
    if (request.method === "OPTIONS") return response.status(204).end();
    if (shuttingDown()) return fail(response, 503, "SHUTTING_DOWN", "Backend is shutting down.");
    if (activeControllers.size >= config.maxConcurrentHttpRequests) return fail(response, 503, "SERVER_BUSY", "Backend request capacity is busy.");
    const controller = new AbortController(); requestControllers.set(request, controller); activeControllers.add(controller);
    response.on("close", () => { if (!response.writableEnded) controller.abort(); activeControllers.delete(controller); });
    next();
  });
  app.use(express.json({ limit: config.requestBodyLimitBytes, strict: true }));
  app.use((request, response, next) => {
    const started = Date.now(); response.on("finish", () => logger.info?.("http.request", { method: request.method, path: request.path, status: response.statusCode, durationMs: Date.now() - started })); next();
  });

  app.get("/health", (_request, response) => ok(response, { status: "healthy", dependencies: { database: services.database.isOpen ? "ready" : "unavailable", providersConfigured: services.providers.list().length } }));
  const api = express.Router();
  api.get("/health", (_request, response) => ok(response, { status: "healthy", dependencies: { database: services.database.isOpen ? "ready" : "unavailable", providersConfigured: services.providers.list().length } }));

  api.get("/conversations", route(async (request, response) => {
    const page = pagination(request); const rows = await services.conversations.listConversations();
    ok(response, { items: rows.slice(page.offset, page.offset + page.limit), total: rows.length, limit: page.limit, offset: page.offset });
  }));
  api.post("/conversations", route(async (request, response) => {
    const input = parseBody(ConversationCreateSchema, request.body); ok(response, await services.conversations.createConversation(input), 201);
  }));
  api.get("/conversations/:id", route(async (request, response) => {
    const conversation = await services.conversations.getConversation(idParam(request));
    if (!conversation) throw new HttpProblem(404, "CONVERSATION_NOT_FOUND", "Conversation was not found.");
    ok(response, conversation);
  }));
  api.delete("/conversations/:id", route(async (request, response) => {
    if (!await services.conversations.deleteConversation(idParam(request))) throw new HttpProblem(404, "CONVERSATION_NOT_FOUND", "Conversation was not found.");
    response.status(204).end();
  }));
  api.get("/conversations/:id/messages", route(async (request, response) => {
    const id = idParam(request); if (!await services.conversations.getConversation(id)) throw new HttpProblem(404, "CONVERSATION_NOT_FOUND", "Conversation was not found.");
    const page = pagination(request); const rows = await services.conversations.getMessages(id);
    ok(response, { items: rows.slice(page.offset, page.offset + page.limit), total: rows.length, limit: page.limit, offset: page.offset });
  }));
  api.post("/conversations/:id/messages", route(async (request, response) => {
    const id = idParam(request); const body = parseBody(z.object({ content: z.string().max(32_000), images: VisionImagesSchema, timeoutMs: z.number().int().positive().max(600_000).optional() }).strict().superRefine((input, context) => { if (!input.content.trim() && !input.images?.length) context.addIssue({ code: "custom", path: ["content"], message: "Message text or an image is required." }); }), request.body);
    const signal = requestControllers.get(request)?.signal;
    const result = await services.conversationEngine.sendMessage({ ...body, conversationId: id }, signal ? { signal } : {}); ok(response, result);
  }));

  api.get("/models", (_request, response) => ok(response, services.models.list().map(publicModel)));
  api.get("/models/active", (_request, response) => ok(response, {
    modelId: services.activeModels.activeModelId ?? null,
    model: services.activeModels.getActive() ? publicModel(services.activeModels.getActive()!) : null,
  }));
  api.put("/models/active", route(async (request, response) => {
    const body = parseBody(z.object({ modelId: z.string().trim().min(1).max(128) }).strict(), request.body);
    const model = services.activeModels.select(body.modelId);
    ok(response, { modelId: model.id, model: publicModel(model) });
  }));
  api.get("/models/available", (_request, response) => ok(response, services.models.list().filter((model) => model.availability === "available" && services.scheduler.assessLoad(model.id).admissible).map((model) => ({ ...publicModel(model), available: true }))));
  api.get("/models/:id", (request, response) => { const model = services.models.get(idParam(request)); if (!model) throw new HttpProblem(404, "MODEL_NOT_FOUND", "Model was not found."); ok(response, publicModel(model)); });
  api.get("/screen-capture/status", (_request, response) => ok(response, {
    enabled: services.screenCapture.isEnabled,
    provider: services.screenCapture.providerName,
    nativeWindowsSupported: process.platform === "win32",
  }));
  api.get("/screen-capture/displays", route(async (request, response) => {
    const signal = requestControllers.get(request)?.signal;
    const displays = await services.screenCapture.enumerateDisplays(signal ? { signal } : {});
    ok(response, { displays });
  }));
  api.post("/screen-capture/capture", route(async (request, response) => {
    const body = parseBody(z.object({
      displayId: z.string().trim().min(1).max(128).optional(),
      format: z.enum(["image/png", "image/jpeg"]).default("image/jpeg"),
      maxDimension: z.number().int().positive().max(2560).default(2560),
      quality: z.number().int().min(40).max(100).default(82),
      region: z.object({
        x: z.number().int().nonnegative(),
        y: z.number().int().nonnegative(),
        width: z.number().int().positive().max(4096),
        height: z.number().int().positive().max(4096),
      }).strict().optional(),
    }).strict(), request.body);
    const signal = requestControllers.get(request)?.signal;
    const captureRequest = {
      format: body.format,
      maxDimension: body.maxDimension,
      quality: body.quality,
      ...(body.displayId === undefined ? {} : { displayId: body.displayId }),
      ...(body.region === undefined ? {} : { region: body.region }),
    };
    const result = await services.screenCapture.capture(captureRequest, signal ? { signal } : {});
    VisionImagesSchema.parse([result.image]);
    ok(response, result);
  }));
  api.get("/voice/status", (_request, response) => ok(response, {
    ...services.voice.status,
    sttProviders: services.voiceProviders.listSTT().map((provider) => ({ id: provider.id, name: provider.name, local: provider.local, formats: provider.formats })),
    ttsProviders: services.voiceProviders.listTTS().map((provider) => ({ id: provider.id, name: provider.name, local: provider.local, formats: provider.formats, voices: provider.voices })),
  }));
  api.post("/voice/transcribe", route(async (request, response) => {
    const body = parseBody(z.object({
      data: z.string().min(1),
      mediaType: z.enum(["audio/webm", "audio/wav", "audio/mp4", "audio/mpeg", "audio/ogg"]),
      durationMs: z.number().int().positive().max(300_000),
      language: z.string().min(2).max(35).optional(),
    }).strict(), request.body);
    const bytes = Buffer.from(body.data, "base64");
    if (bytes.byteLength < 1) throw new HttpProblem(400, "INVALID_REQUEST", "Audio data is invalid.");
    const signal = requestControllers.get(request)?.signal;
    const result = await services.voice.transcribe({
      audio: { data: bytes, mediaType: body.mediaType, durationMs: body.durationMs, ...(body.language ? { language: body.language } : {}) },
      ...(body.language ? { language: body.language } : {}),
    }, signal ? { signal } : {});
    ok(response, result);
  }));
  api.post("/voice/synthesize", route(async (request, response) => {
    const body = parseBody(z.object({
      text: z.string().trim().min(1).max(32_000),
      language: z.string().min(2).max(35).optional(),
      voiceId: z.string().min(1).max(128).optional(),
      speed: z.number().min(0.5).max(2).optional(),
      format: z.enum(["audio/mpeg", "audio/wav", "audio/ogg"]).optional(),
    }).strict(), request.body);
    const signal = requestControllers.get(request)?.signal;
    const synthesizeRequest = {
      text: body.text,
      ...(body.language === undefined ? {} : { language: body.language }),
      ...(body.voiceId === undefined ? {} : { voiceId: body.voiceId }),
      ...(body.speed === undefined ? {} : { speed: body.speed }),
      ...(body.format === undefined ? {} : { format: body.format }),
    };
    const result = await services.voice.synthesize(synthesizeRequest, signal ? { signal } : {});
    ok(response, { data: Buffer.from(result.data).toString("base64"), mediaType: result.mediaType, ...(result.durationMs === undefined ? {} : { durationMs: result.durationMs }) });
  }));
  api.post("/workflow-authoring/interpret", route(async (request, response) => {
    const body = parseBody(ProposalParseSchema, request.body);
    const timezone = body.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const interpreted = services.authoring.interpret(body.text, timezone, body.conversationId);
    ok(response, interpreted);
  }));
  api.get("/workflow-proposals", (_request, response) => ok(response, { items: services.authoring.proposals.list() }));
  api.get("/workflow-proposals/:id", (request, response) => {
    const proposal = services.authoring.proposals.get(idParam(request));
    if (!proposal) throw new HttpProblem(404, "PROPOSAL_NOT_FOUND", "Proposal was not found.");
    ok(response, proposal);
  });
  api.post("/workflow-proposals/:id/confirm", (request, response) => {
    const result = services.authoring.confirm(idParam(request));
    if (result.error) throw new HttpProblem(result.proposal.status === "expired" ? 410 : 409, "PROPOSAL_INVALID", result.error);
    ok(response, result);
  });
  api.post("/workflow-proposals/:id/reject", (request, response) => {
    const proposal = services.authoring.reject(idParam(request));
    if (!proposal) throw new HttpProblem(404, "PROPOSAL_NOT_FOUND", "Proposal was not found.");
    ok(response, proposal);
  });
  api.get("/reminders", (_request, response) => ok(response, { items: services.workflows.store.listReminders() }));
  api.post("/reminders", route(async (request, response) => {
    const body = parseBody(ReminderCreateSchema, request.body);
    assertTimezone(body.timezone);
    const dueAt = new Date(body.dueAt);
    if (!Number.isFinite(dueAt.getTime())) throw new HttpProblem(400, "INVALID_REQUEST", "Reminder date is invalid.");
    const reminder = services.workflows.store.createReminder({
      title: body.title, dueAt, timezone: body.timezone, recurrence: body.recurrence,
      ...(body.recurrenceWeekday === undefined ? {} : { recurrenceWeekday: body.recurrenceWeekday }),
      ...(body.metadata === undefined ? {} : { metadata: body.metadata }),
    });
    ok(response, reminder, 201);
  }));
  api.put("/reminders/:id", route(async (request, response) => {
    const body = parseBody(ReminderUpdateSchema, request.body);
    if (body.timezone) assertTimezone(body.timezone);
    const reminder = services.workflows.store.updateReminder(idParam(request), {
      ...(body.title === undefined ? {} : { title: body.title }),
      ...(body.dueAt === undefined ? {} : { dueAt: new Date(body.dueAt) }),
      ...(body.timezone === undefined ? {} : { timezone: body.timezone }),
      ...(body.recurrence === undefined ? {} : { recurrence: body.recurrence }),
      ...(body.recurrenceWeekday === undefined ? {} : { recurrenceWeekday: body.recurrenceWeekday }),
      ...(body.state === undefined ? {} : { state: body.state }),
    });
    if (!reminder) throw new HttpProblem(404, "REMINDER_NOT_FOUND", "Reminder was not found.");
    ok(response, reminder);
  }));
  api.post("/reminders/:id/complete", route(async (request, response) => {
    const reminder = services.workflows.store.updateReminder(idParam(request), { state: "completed" });
    if (!reminder) throw new HttpProblem(404, "REMINDER_NOT_FOUND", "Reminder was not found.");
    ok(response, reminder);
  }));
  api.delete("/reminders/:id", (request, response) => {
    if (!services.workflows.store.deleteReminder(idParam(request))) throw new HttpProblem(404, "REMINDER_NOT_FOUND", "Reminder was not found.");
    response.status(204).end();
  });
  api.get("/workflows", (_request, response) => ok(response, { items: services.workflows.store.listWorkflows() }));
  api.post("/workflows", route(async (request, response) => {
    const body = parseBody(WorkflowCreateSchema, request.body);
    assertTimezone(body.timezone);
    if (body.schedule) {
      assertTimezone(body.schedule.timezone);
      if (body.schedule.endAt && new Date(body.schedule.endAt).getTime() <= new Date(body.schedule.at).getTime()) throw new HttpProblem(400, "INVALID_REQUEST", "Workflow schedule end time must be after start time.");
    }
    const scheduledAt = body.schedule ? new Date(body.schedule.at) : undefined;
    const definition = {
      name: body.name,
      ...(body.description === undefined ? {} : { description: body.description }),
      steps: body.steps.map((step) => ({
        id: step.id,
        toolName: step.toolName,
        input: step.input,
        ...(step.dependsOn === undefined ? {} : { dependsOn: step.dependsOn }),
        ...(step.description === undefined ? {} : { description: step.description }),
        ...(step.requireApproval === undefined ? {} : { requireApproval: step.requireApproval }),
      })),
      ...(body.schedule === undefined ? {} : { schedule: {
        kind: body.schedule.kind,
        at: body.schedule.at,
        timezone: body.schedule.timezone,
        enabled: body.schedule.enabled,
        ...(body.schedule.weekday === undefined ? {} : { weekday: body.schedule.weekday }),
        ...(body.schedule.endAt === undefined ? {} : { endAt: body.schedule.endAt }),
      } }),
      ...(body.conversationId === undefined ? {} : { conversationId: body.conversationId }),
      maxDurationMs: body.maxDurationMs,
      timeoutMsPerStep: body.timeoutMsPerStep,
    };
    const workflow = services.workflows.store.createWorkflow({
      name: body.name,
      timezone: body.timezone,
      definition,
      ...(scheduledAt === undefined ? {} : { scheduledAt }),
      ...(body.conversationId === undefined ? {} : { conversationId: body.conversationId }),
      status: body.schedule?.enabled ? "scheduled" : "created",
      enabled: body.schedule?.enabled ?? true,
    });
    ok(response, workflow, 201);
  }));
  api.get("/workflows/interrupted", (_request, response) => ok(response, { items: services.workflows.interruptedWorkflows() }));
  api.get("/workflows/:id", (request, response) => {
    const workflow = services.workflows.store.getWorkflow(idParam(request));
    if (!workflow) throw new HttpProblem(404, "WORKFLOW_NOT_FOUND", "Workflow was not found.");
    ok(response, workflow);
  });
  api.put("/workflows/:id", route(async (request, response) => {
    const body = parseBody(WorkflowUpdateSchema, request.body);
    if (body.timezone) assertTimezone(body.timezone);
    const existing = services.workflows.store.getWorkflow(idParam(request));
    if (!existing) throw new HttpProblem(404, "WORKFLOW_NOT_FOUND", "Workflow was not found.");
    const scheduledAt = body.schedule ? new Date(body.schedule.at) : existing.scheduledAt;
    const nextRunAt = body.schedule?.enabled ? scheduledAt : existing.nextRunAt;
    const workflow = services.workflows.store.updateWorkflow(existing.id, {
      ...(body.name === undefined ? {} : { name: body.name }),
      ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
      ...(body.timezone === undefined ? {} : { timezone: body.timezone }),
      ...(body.status === undefined ? {} : { status: body.status }),
      ...(scheduledAt === undefined ? {} : { scheduledAt }),
      ...(nextRunAt === undefined ? {} : { nextRunAt }),
    });
    if (body.schedule) {
      const definition = { ...existing.definition, schedule: {
        kind: body.schedule.kind,
        at: body.schedule.at,
        timezone: body.schedule.timezone,
        enabled: body.schedule.enabled,
        ...(body.schedule.weekday === undefined ? {} : { weekday: body.schedule.weekday }),
        ...(body.schedule.endAt === undefined ? {} : { endAt: body.schedule.endAt }),
      } };
      if (body.description !== undefined) Object.assign(definition, { description: body.description });
      services.workflows.store.updateWorkflowDefinition(existing.id, definition);
    }
    ok(response, services.workflows.store.getWorkflow(existing.id));
  }));
  api.post("/workflows/:id/run", route(async (request, response) => {
    const execution = await services.workflows.executeWorkflow(idParam(request));
    ok(response, execution);
  }));
  api.post("/workflows/:id/cancel", (request, response) => ok(response, services.workflows.cancelWorkflow(idParam(request))));
  api.post("/workflows/:id/disable", (request, response) => {
    const workflow = services.workflows.store.updateWorkflow(idParam(request), { enabled: false, status: "cancelled" });
    if (!workflow) throw new HttpProblem(404, "WORKFLOW_NOT_FOUND", "Workflow was not found.");
    ok(response, workflow);
  });
  api.delete("/workflows/:id", (request, response) => {
    if (!services.workflows.store.deleteWorkflow(idParam(request))) throw new HttpProblem(404, "WORKFLOW_NOT_FOUND", "Workflow was not found.");
    response.status(204).end();
  });
  api.get("/workflows/:id/executions", (request, response) => ok(response, { items: services.workflows.store.listExecutions(idParam(request)) }));
  api.post("/workflows/:id/acknowledge-interruption", (request, response) => {
    const workflow = services.workflows.acknowledgeInterrupted(idParam(request));
    if (!workflow) throw new HttpProblem(404, "INTERRUPTION_NOT_FOUND", "Interrupted workflow was not found.");
    ok(response, workflow);
  });
  api.post("/workflows/:id/rerun-safe", route(async (request, response) => {
    try { ok(response, await services.workflows.rerunSafely(idParam(request))); }
    catch (error) { throw new HttpProblem(409, "WORKFLOW_RETRY_REQUIRES_REVIEW", error instanceof Error ? error.message : "Workflow cannot be safely rerun."); }
  }));
  api.get("/workflow-executions/:id/steps", (request, response) => ok(response, { items: services.workflows.store.listExecutionSteps(idParam(request)) }));
  api.get("/notifications", (_request, response) => ok(response, { items: services.workflows.store.listNotifications() }));
  api.post("/notifications/:id/read", (request, response) => {
    if (!services.workflows.store.markNotificationRead(idParam(request))) throw new HttpProblem(404, "NOTIFICATION_NOT_FOUND", "Notification was not found.");
    ok(response, { read: true });
  });
  api.get("/tools", (_request, response) => ok(response, services.tools.list().map((tool) => publicTool(tool, services.tools.isAvailable(tool.id)))));
  api.get("/tools/:id", (request, response) => { const tool = services.tools.getById(idParam(request)); if (!tool) throw new HttpProblem(404, "TOOL_NOT_FOUND", "Tool was not found."); ok(response, publicTool(tool, services.tools.isAvailable(tool.id))); });

  api.get("/persona", (_request, response) => ok(response, services.persona.getActivePersona()));
  api.put("/persona", (request, response) => { const input = parseBody(PersonaConfigurationSchema, request.body); ok(response, services.persona.updateConfiguration(input)); });

  api.get("/memories", route(async (request, response) => { const input = parseQueryMemory(request); ok(response, await services.memory.listMemories(input)); }));
  api.post("/memories", route(async (request, response) => { const input = parseBody(MemoryCreateSchema, request.body); ok(response, await services.memory.createMemory(input), 201); }));
  api.post("/memories/search", route(async (request, response) => {
    const input = parseBody(z.object({ query: z.string().max(10_000), categories: z.array(z.enum(["episodic", "semantic", "preference", "procedural"])).optional(), tags: z.array(z.string().min(1).max(100)).optional(), state: z.enum(["active", "archived"]).optional(), limit: z.number().int().positive().max(500).optional(), offset: z.number().int().nonnegative().max(10_000_000).optional() }).strict(), request.body);
    const { query, categories, tags, state, limit, offset } = input;
    ok(response, await services.memory.searchMemories(query, { ...(categories === undefined ? {} : { categories }), ...(tags === undefined ? {} : { tags }), ...(state === undefined ? {} : { state }), ...(limit === undefined ? {} : { limit }), ...(offset === undefined ? {} : { offset }) }));
  }));
  api.get("/memories/:id", route(async (request, response) => { const memory = await services.memory.getMemory(idParam(request)); if (!memory) throw new HttpProblem(404, "MEMORY_NOT_FOUND", "Memory was not found."); ok(response, memory); }));
  api.put("/memories/:id", route(async (request, response) => { const update = parseBody(MemoryUpdateSchema, request.body); const memory = await services.memory.updateMemory(idParam(request), update); if (!memory) throw new HttpProblem(404, "MEMORY_NOT_FOUND", "Memory was not found."); ok(response, memory); }));
  api.delete("/memories/:id", route(async (request, response) => { if (!await services.memory.deleteMemory(idParam(request))) throw new HttpProblem(404, "MEMORY_NOT_FOUND", "Memory was not found."); response.status(204).end(); }));
  api.post("/memories/:id/archive", route(async (request, response) => { const memory = await services.memory.archiveMemory(idParam(request)); if (!memory) throw new HttpProblem(404, "MEMORY_NOT_FOUND", "Memory was not found."); ok(response, memory); }));

  api.get("/approvals", (_request, response) => ok(response, services.approvals.listPending()));
  api.post("/approvals/:id/approve", (request, response) => approvalDecision(services, idParam(request), "approve", response));
  api.post("/approvals/:id/deny", (request, response) => approvalDecision(services, idParam(request), "deny", response));
  api.post("/approvals/:id/revoke", (request, response) => approvalDecision(services, idParam(request), "revoke", response));

  app.use("/api/v1", api);
  app.use((_request, response) => fail(response, 404, "NOT_FOUND", "Route was not found."));
  const errors: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    if (error instanceof HttpProblem) return fail(response, error.status, error.code, error.message);
    if (error instanceof InvalidConfigurationError) return fail(response, 400, "INVALID_REQUEST", error.message);
    if (error instanceof KaraError && error.code === "CONVERSATION_NOT_FOUND") return fail(response, 404, error.code, "Conversation was not found.");
    if (error instanceof KaraError && error.code === "MODEL_UNAVAILABLE") return fail(response, 409, error.code, "The selected model is unavailable.");
    if (error instanceof KaraError && error.code === "PROVIDER_CONNECTION_FAILED") return fail(response, 503, error.code, "The selected model provider is unavailable.");
    if (error instanceof KaraError && error.code === "RESOURCE_BUDGET_EXCEEDED") return fail(response, 409, error.code, "The selected model exceeds the current resource budget.");
    if (error instanceof KaraError && error.code === "INVALID_TURN_STATE") return fail(response, 409, error.code, "Conversation turn conflicts with its current state.");
    if (error instanceof KaraError && error.code === "SCREEN_CAPTURE_PERMISSION_DENIED") return fail(response, 403, error.code, "Screen capture is disabled by backend configuration.");
    if (error instanceof KaraError && error.code === "SCREEN_CAPTURE_UNAVAILABLE") return fail(response, 501, error.code, "Native Windows screen capture is unavailable.");
    if (error instanceof KaraError && error.code === "SCREEN_CAPTURE_FAILED") return fail(response, 502, error.code, "Screen capture failed.");
    if (error instanceof KaraError && error.code === "CANCELLED") return fail(response, 499, error.code, "Screen capture was cancelled.");
    if (error instanceof KaraError && (error.code === "VOICE_PROVIDER_UNAVAILABLE" || error.code === "VOICE_AUDIO_LIMIT" || error.code === "VOICE_UNSUPPORTED_FORMAT" || error.code === "VOICE_INVALID_REQUEST")) {
      const status = error.code === "VOICE_PROVIDER_UNAVAILABLE" ? 503 : 400;
      return fail(response, status, error.code, error.message);
    }
    if (isBodyError(error)) return fail(response, 400, "INVALID_JSON", "Request body is malformed or exceeds the configured limit.");
    logger.error?.("http.request.failed", { code: "INTERNAL_ERROR" });
    return fail(response, 500, "INTERNAL_ERROR", "Request failed.");
  };
  app.use(errors);
  return app;
}

export class HttpProblem extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } }
function approvalDecision(services: BackendServices, id: string, action: "approve" | "deny" | "revoke", response: Response): void {
  const changed = action === "approve" ? services.approvals.approvePending(id) : action === "deny" ? services.approvals.denyPending(id) : services.approvals.revoke(id);
  if (!changed) throw new HttpProblem(409, "APPROVAL_NOT_PENDING", "Approval is missing, expired, decided, or no longer revocable.");
  ok(response, { toolCallId: id, decision: action === "approve" ? "approved" : action === "deny" ? "denied" : "revoked" });
}
function route(handler: (request: Request, response: Response) => Promise<void>): RequestHandler { return (request, response, next) => { void handler(request, response).catch(next); }; }
function ok(response: Response, data: unknown, status = 200): void { response.status(status).json({ ok: true, data }); }
function fail(response: Response, status: number, code: string, message: string): void { response.status(status).json({ ok: false, error: { code, message } }); }
function parseBody<T>(schema: z.ZodType<T>, value: unknown): T { const parsed = schema.safeParse(value); if (!parsed.success) throw new HttpProblem(400, "INVALID_REQUEST", "Request body is invalid."); return parsed.data; }
function idParam(request: Request): string { const value = request.params.id; if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value)) throw new HttpProblem(400, "INVALID_ID", "Resource ID is invalid."); return value; }
function pagination(request: Request): { limit: number; offset: number } {
  const parsed = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).max(10_000_000).default(0) }).safeParse(request.query);
  if (!parsed.success) throw new HttpProblem(400, "INVALID_PAGINATION", "Pagination parameters are invalid."); return parsed.data;
}
function parseQueryMemory(request: Request) {
  const state = request.query.state; const category = request.query.category;
  const categories = typeof request.query.categories === "string" ? request.query.categories.split(",").filter(Boolean) : undefined;
  const tags = typeof request.query.tags === "string" ? request.query.tags.split(",").filter(Boolean) : undefined;
  const limit = request.query.limit === undefined ? 100 : Number(request.query.limit);
  const offset = request.query.offset === undefined ? 0 : Number(request.query.offset);
  const parsed = MemoryFilterSchema.safeParse({ ...(state ? { state } : {}), ...(category ? { category } : {}), ...(categories ? { categories } : {}), ...(tags ? { tags } : {}), limit, offset });
  if (!parsed.success) throw new HttpProblem(400, "INVALID_FILTER", "Memory filters are invalid."); return parsed.data;
}
function assertTimezone(timezone: string): void {
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date()); }
  catch { throw new HttpProblem(400, "INVALID_REQUEST", "Timezone is invalid."); }
}
function publicModel(model: ModelDefinition): Record<string, unknown> {
  return { id: model.id, displayName: model.displayName, providerId: model.providerId, providerModelId: model.providerModelId, modelType: model.modelType, capabilities: model.capabilities, verifiedCapabilities: model.verifiedCapabilities ?? [], availability: model.availability, contextWindow: model.contextWindow, imageInput: model.imageInput === true, multipleImageInput: model.multipleImageInput === true, supportedImageFormats: model.supportedImageFormats ?? [], maxImages: model.maxImages ?? 1 };
}
function publicTool(tool: NonNullable<ReturnType<BackendServices["tools"]["getById"]>>, available: boolean): unknown {
  return { id: tool.id, name: tool.name, description: tool.description, requiredPermissions: tool.requiredPermissions, available };
}
function isBodyError(error: unknown): boolean { return !!error && typeof error === "object" && "type" in error && ((error as { type?: unknown }).type === "entity.parse.failed" || (error as { type?: unknown }).type === "entity.too.large"); }
