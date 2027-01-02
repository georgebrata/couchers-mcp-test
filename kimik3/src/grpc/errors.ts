import { status } from '@grpc/grpc-js';

/** gRPC status codes used by the mapper (mirrors @grpc/grpc-js `status`). */
export const GrpcStatus = status;
export type GrpcStatusCode = status;

/** Error raised for any failed RPC. */
export class RpcError extends Error {
  readonly code: GrpcStatusCode;
  readonly method: string;

  constructor(code: GrpcStatusCode, method: string, details?: string, retryAfterMs?: number) {
    super(details ?? `RPC ${method} failed with status ${status[code] ?? code}`);
    this.name = 'RpcError';
    this.code = code;
    this.method = method;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }

  readonly retryAfterMs?: number;
}

export function statusName(code: GrpcStatusCode): string {
  return status[code] ?? `CODE_${code}`;
}

/** MCP error categories (PDF §5.3). */
export type ToolErrorCategory =
  | 'auth_error'
  | 'scope_error'
  | 'rate_limited'
  | 'validation_error'
  | 'not_found'
  | 'upstream_unavailable'
  | 'internal_error';

const GUIDANCE: Record<ToolErrorCategory, string> = {
  auth_error:
    'API key is missing, expired, or revoked. Verify COUCHERS_API_KEY or re-authenticate.',
  scope_error:
    'The API key lacks allowed_methods permission for this RPC, or the account is jailed. Do not retry.',
  rate_limited:
    'A Couchers rate limit was reached. Back off before retrying; never retry in a tight loop.',
  validation_error: 'A parameter was rejected. Fix the indicated field and try again.',
  not_found: 'The requested resource does not exist or is not visible to this account.',
  upstream_unavailable:
    'Transient network or upstream timeout. A single retry with backoff is acceptable for read calls.',
  internal_error: 'Unexpected couchers-mcp failure. The error was logged with a request id.',
};

export interface ToolErrorBody {
  readonly error: {
    readonly category: ToolErrorCategory;
    readonly message: string;
    readonly guidance: string;
    readonly retry_after_ms?: number;
    readonly request_id?: string;
  };
}

export class ToolError extends Error {
  readonly category: ToolErrorCategory;
  readonly retryAfterMs?: number;

  constructor(category: ToolErrorCategory, message: string, retryAfterMs?: number) {
    super(message);
    this.name = 'ToolError';
    this.category = category;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }

  toBody(requestId?: string): ToolErrorBody {
    return {
      error: {
        category: this.category,
        message: this.message,
        guidance: GUIDANCE[this.category],
        ...(this.retryAfterMs !== undefined ? { retry_after_ms: this.retryAfterMs } : {}),
        ...(requestId ? { request_id: requestId } : {}),
      },
    };
  }
}

export function validationError(message: string): ToolError {
  return new ToolError('validation_error', message);
}

/** Maps any thrown value to a structured, non-leaking tool error (PDF §5.3). */
export function toToolError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  if (error instanceof RpcError) {
    // Details come from the backend and may embed request data; only forward
    // short, single-line messages for validation-style failures.
    const safeDetail =
      error.message.length <= 200 && !error.message.includes('\n') ? `: ${error.message}` : '';
    switch (error.code) {
      case status.UNAUTHENTICATED:
        return new ToolError('auth_error', 'The Couchers API key was rejected');
      case status.PERMISSION_DENIED:
        return new ToolError('scope_error', 'Permission denied for this RPC');
      case status.RESOURCE_EXHAUSTED:
        return new ToolError(
          'rate_limited',
          'Couchers rate limit reached',
          error.retryAfterMs ?? 30_000,
        );
      case status.INVALID_ARGUMENT:
        return new ToolError('validation_error', `Invalid argument${safeDetail}`);
      case status.NOT_FOUND:
        return new ToolError('not_found', 'Resource not found or not visible');
      case status.UNAVAILABLE:
      case status.DEADLINE_EXCEEDED:
        return new ToolError('upstream_unavailable', 'Couchers is temporarily unavailable');
      case status.CANCELLED:
        return new ToolError('upstream_unavailable', 'The request was cancelled');
      default:
        return new ToolError('internal_error', `Unexpected gRPC status ${statusName(error.code)}`);
    }
  }
  return new ToolError('internal_error', 'Unexpected error while executing the tool');
}
