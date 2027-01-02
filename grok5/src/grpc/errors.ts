import { MethodNotAllowedError } from '../security/allowlist.js';
import { CursorError } from '../security/cursor.js';
import { sanitizeLine, truncateBytes } from '../security/sanitize.js';

export const GrpcStatus = {
  OK: 0,
  CANCELLED: 1,
  UNKNOWN: 2,
  INVALID_ARGUMENT: 3,
  DEADLINE_EXCEEDED: 4,
  NOT_FOUND: 5,
  PERMISSION_DENIED: 7,
  RESOURCE_EXHAUSTED: 8,
  FAILED_PRECONDITION: 9,
  UNIMPLEMENTED: 12,
  INTERNAL: 13,
  UNAVAILABLE: 14,
  UNAUTHENTICATED: 16,
} as const;

export function statusName(code: number): string {
  return Object.entries(GrpcStatus).find(([, v]) => v === code)?.[0] ?? `STATUS_${code}`;
}

export const ERROR_CATEGORIES = [
  'auth_error',
  'scope_error',
  'validation_error',
  'rate_limited',
  'not_found',
  'upstream_unavailable',
  'failed_precondition',
  'cancelled',
  'internal_error',
] as const;
export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

export interface ToolErrorBody {
  error: {
    category: ErrorCategory;
    message: string;
    hint: string;
    retryable: boolean;
    retry_after_seconds?: number;
    request_id: string;
  };
}

export class RpcError extends Error {
  override readonly name = 'RpcError';
  constructor(
    readonly code: number,
    readonly method: string,
    readonly details = '',
    readonly retryAfterSeconds?: number,
  ) {
    super(`${method} failed with ${statusName(code)}`);
  }
}

export class ToolError extends Error {
  override readonly name = 'ToolError';
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    readonly category: ErrorCategory,
    message: string,
    readonly hint: string,
    options: { retryable?: boolean; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.retryable = options.retryable ?? false;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }

  toBody(requestId: string): ToolErrorBody {
    return {
      error: {
        category: this.category,
        message: this.message,
        hint: this.hint,
        retryable: this.retryable,
        ...(this.retryAfterSeconds === undefined
          ? {}
          : { retry_after_seconds: this.retryAfterSeconds }),
        request_id: requestId,
      },
    };
  }
}

export const validationError = (message: string, hint = 'Correct the arguments and try again.') =>
  new ToolError('validation_error', message, hint);

export const rateLimited = (message: string, retryAfterSeconds: number) =>
  new ToolError(
    'rate_limited',
    message,
    `Wait at least ${retryAfterSeconds} seconds before trying again.`,
    { retryable: true, retryAfterSeconds },
  );

export const cancelled = () =>
  new ToolError('cancelled', 'The request was cancelled.', 'Call the tool again if still needed.');

const withDetail = (base: string, details: string): string => {
  const detail = truncateBytes(sanitizeLine(details), 200).text;
  return detail ? `${base}: ${detail}` : `${base}.`;
};

const PUBLIC_TRIPS = '/org.couchers.api.public_trips.PublicTrips/';

function fromRpc(error: RpcError): ToolError {
  switch (error.code) {
    case GrpcStatus.UNAUTHENTICATED:
      return new ToolError(
        'auth_error',
        'Couchers did not accept the API key.',
        'The key may be expired or revoked, or the account may need attention on couchers.org (for example updated terms). Ask the user to check COUCHERS_API_KEY and their account. Do not retry.',
      );
    case GrpcStatus.PERMISSION_DENIED:
      return new ToolError(
        'scope_error',
        'The API key is not permitted to perform this operation.',
        'The key lacks this method in its allowed_methods. Do not retry.',
      );
    case GrpcStatus.INVALID_ARGUMENT:
      return validationError(withDetail('Couchers rejected the request', error.details));
    case GrpcStatus.FAILED_PRECONDITION:
      return new ToolError(
        'failed_precondition',
        withDetail('This operation is not available right now', error.details),
        'The account or resource is not in a state that allows this. Do not retry unchanged.',
      );
    case GrpcStatus.RESOURCE_EXHAUSTED:
      return rateLimited('Couchers rate limit reached.', error.retryAfterSeconds ?? 60);
    case GrpcStatus.NOT_FOUND:
      return new ToolError(
        'not_found',
        'The requested item does not exist or is not visible to this account.',
        'Check the identifier. Do not retry unchanged.',
      );
    case GrpcStatus.UNAVAILABLE:
    case GrpcStatus.DEADLINE_EXCEEDED:
      return new ToolError(
        'upstream_unavailable',
        'Couchers is temporarily unavailable or timed out.',
        error.method.startsWith(PUBLIC_TRIPS)
          ? 'Public trips may not be enabled for this account. Try again later once, then stop.'
          : 'Try again later.',
        { retryable: true },
      );
    case GrpcStatus.CANCELLED:
      return cancelled();
    case GrpcStatus.UNIMPLEMENTED:
      return new ToolError(
        'internal_error',
        'Couchers no longer supports this operation.',
        'Update couchers-mcp to a newer version.',
      );
    default:
      return internalError();
  }
}

const internalError = () =>
  new ToolError(
    'internal_error',
    'An unexpected error occurred.',
    'Try again later. If it persists, check the couchers-mcp logs for this request_id.',
  );

export function toToolError(error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  if (error instanceof RpcError) return fromRpc(error);
  if (error instanceof CursorError) {
    return validationError(
      `${error.message}.`,
      'Start again from the first page without a cursor.',
    );
  }
  if (error instanceof MethodNotAllowedError) {
    return new ToolError(
      'scope_error',
      'This operation is disabled in the server configuration.',
      'Do not retry.',
    );
  }
  return internalError();
}
