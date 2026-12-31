export interface ToolExecutionContext {
  readonly grantedPermissions: readonly string[];
  readonly signal?: AbortSignal;
}

export type ToolExecutionResult<TData> =
  | { readonly ok: true; readonly data: TData }
  | { readonly ok: false; readonly error: ToolExecutionError };

export interface ToolExecutionError {
  readonly code: string;
  readonly message: string;
}
