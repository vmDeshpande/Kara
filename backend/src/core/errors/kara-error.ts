export type KaraErrorCode =
  | "PLUGIN_INITIALIZATION_FAILED"
  | "PROVIDER_CONNECTION_FAILED"
  | "MODEL_UNAVAILABLE"
  | "UNSUPPORTED_CAPABILITY"
  | "TOOL_EXECUTION_FAILED"
  | "INVALID_CONFIGURATION"
  | "TIMEOUT"
  | "AUTHENTICATION_FAILED"
  | "CANCELLED"
  | "UNSUPPORTED_OPERATION"
  | "MALFORMED_RESPONSE"
  | "PROVIDER_FAILURE"
  | "MODEL_IN_USE"
  | "RESOURCE_BUDGET_EXCEEDED"
  | "RESOURCE_REQUIREMENTS_UNKNOWN"
  | "MODEL_AVAILABILITY_UNKNOWN"
  | "SCHEDULER_SHUTDOWN"
  | "INVALID_MODEL_STATE"
  | "MODEL_LOAD_FAILED"
  | "MODEL_UNLOAD_FAILED"
  | "MODEL_ROUTING_FAILED"
  | "ORCHESTRATION_FAILED"
  | "DELEGATION_DEPTH_EXCEEDED"
  | "CONVERSATION_NOT_FOUND"
  | "INVALID_TURN_STATE"
  | "DATABASE_FAILURE"
  | "MIGRATION_FAILED"
  | "DATABASE_CLOSED"
  | "SCREEN_CAPTURE_UNAVAILABLE"
  | "SCREEN_CAPTURE_FAILED"
  | "SCREEN_CAPTURE_PERMISSION_DENIED"
  | "VOICE_PROVIDER_UNAVAILABLE"
  | "VOICE_AUDIO_LIMIT"
  | "VOICE_UNSUPPORTED_FORMAT"
  | "VOICE_INVALID_REQUEST"
  | "BUDGET_EXHAUSTED"
  | "LOOP_DETECTED"
  | "CONSECUTIVE_FAILURES";

export interface KaraErrorContext {
  readonly component?: string;
  readonly operation?: string;
  readonly resourceId?: string;
}

export class KaraError extends Error {
  constructor(
    message: string,
    readonly code: KaraErrorCode,
    readonly context: KaraErrorContext = {},
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class PluginInitializationError extends KaraError {
  constructor(pluginId: string, message: string) {
    super(message, "PLUGIN_INITIALIZATION_FAILED", {
      component: "plugin",
      operation: "initialize",
      resourceId: pluginId,
    });
  }
}

export class ProviderConnectionError extends KaraError {
  constructor(providerId: string, message: string) {
    super(message, "PROVIDER_CONNECTION_FAILED", {
      component: "provider",
      operation: "connect",
      resourceId: providerId,
    });
  }
}

export class InferenceProviderError extends KaraError {
  constructor(
    providerId: string,
    code: "PROVIDER_CONNECTION_FAILED" | "AUTHENTICATION_FAILED" | "MODEL_UNAVAILABLE" | "CANCELLED" | "UNSUPPORTED_OPERATION" | "MALFORMED_RESPONSE" | "PROVIDER_FAILURE",
    message: string,
    operation: string,
    readonly statusCode?: number,
  ) {
    super(message, code, { component: "provider", operation, resourceId: providerId });
  }
}

export class ModelSchedulerError extends KaraError {
  constructor(
    modelId: string,
    code: "MODEL_IN_USE" | "RESOURCE_BUDGET_EXCEEDED" | "RESOURCE_REQUIREMENTS_UNKNOWN" | "MODEL_AVAILABILITY_UNKNOWN" | "SCHEDULER_SHUTDOWN" | "INVALID_MODEL_STATE" | "MODEL_LOAD_FAILED" | "MODEL_UNLOAD_FAILED",
    message: string,
    operation: string,
  ) {
    super(message, code, { component: "model-scheduler", operation, resourceId: modelId });
  }
}

export class ModelUnavailableError extends KaraError {
  constructor(modelId: string, message = `Model '${modelId}' is unavailable.`) {
    super(message, "MODEL_UNAVAILABLE", { component: "model", resourceId: modelId });
  }
}

export class UnsupportedCapabilityError extends KaraError {
  constructor(capability: string, resourceId?: string) {
    super(`Capability '${capability}' is not supported.`, "UNSUPPORTED_CAPABILITY", {
      component: "model",
      ...(resourceId === undefined ? {} : { resourceId }),
    });
  }
}

export class ToolExecutionFailure extends KaraError {
  constructor(toolId: string, message: string) {
    super(message, "TOOL_EXECUTION_FAILED", {
      component: "tool",
      operation: "execute",
      resourceId: toolId,
    });
  }
}

export class InvalidConfigurationError extends KaraError {
  constructor(component: string, message: string) {
    super(message, "INVALID_CONFIGURATION", { component, operation: "validate" });
  }
}

export class OperationTimeoutError extends KaraError {
  constructor(component: string, operation: string, resourceId?: string) {
    super(`${component} operation '${operation}' timed out.`, "TIMEOUT", {
      component,
      operation,
      ...(resourceId === undefined ? {} : { resourceId }),
    });
  }
}

export class ConversationNotFoundError extends KaraError {
  constructor(conversationId: string) {
    super(`Conversation '${conversationId}' was not found.`, "CONVERSATION_NOT_FOUND", { component: "conversation", resourceId: conversationId });
  }
}

export class InvalidTurnStateError extends KaraError {
  constructor(turnId: string, operation: string) {
    super(`Turn '${turnId}' cannot be finalized during '${operation}'.`, "INVALID_TURN_STATE", { component: "conversation", operation, resourceId: turnId });
  }
}

export class DatabaseOperationError extends KaraError {
  constructor(operation: string, code: "DATABASE_FAILURE" | "MIGRATION_FAILED" | "DATABASE_CLOSED" = "DATABASE_FAILURE") {
    super(`Database operation '${operation}' failed.`, code, { component: "database", operation });
  }
}
