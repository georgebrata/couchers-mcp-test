import { status as GrpcStatus, type ServiceError } from '@grpc/grpc-js';

export type McpErrorCategory =
  | 'auth_error'
  | 'scope_error'
  | 'rate_limited'
  | 'validation_error'
  | 'not_found'
  | 'upstream_unavailable'
  | 'internal_error';

export interface MappedGrpcError {
  category: McpErrorCategory;
  hint: string;
  retryable: boolean;
}

function isServiceError(error: unknown): error is ServiceError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'number'
  );
}

export function mapGrpcError(error: unknown): MappedGrpcError {
  if (!isServiceError(error)) {
    return {
      category: 'internal_error',
      hint: 'The Couchers request failed unexpectedly. Retry later if the problem persists.',
      retryable: false,
    };
  }

  const details = `${error.details ?? ''} ${error.message ?? ''}`.toLowerCase();

  switch (error.code) {
    case GrpcStatus.UNAUTHENTICATED:
      if (details.includes('jail')) {
        return {
          category: 'auth_error',
          hint: 'This Couchers account is jailed and cannot call authenticated APIs until required account steps are completed.',
          retryable: false,
        };
      }
      return {
        category: 'auth_error',
        hint: 'The Couchers API key is missing, expired, or revoked. Verify COUCHERS_API_KEY or request a replacement key.',
        retryable: false,
      };
    case GrpcStatus.PERMISSION_DENIED:
      return {
        category: 'scope_error',
        hint: 'The API key lacks allowed_methods permission for this RPC. Do not retry with the same key.',
        retryable: false,
      };
    case GrpcStatus.RESOURCE_EXHAUSTED:
      return {
        category: 'rate_limited',
        hint: 'A Couchers rate limit was reached. Wait and retry with backoff; do not loop tightly.',
        retryable: false,
      };
    case GrpcStatus.INVALID_ARGUMENT:
      return {
        category: 'validation_error',
        hint: 'Couchers rejected a parameter such as a date, identifier, or pagination cursor.',
        retryable: false,
      };
    case GrpcStatus.NOT_FOUND:
      return {
        category: 'not_found',
        hint: 'The requested user, host request, chat, or event does not exist or is not visible to this account.',
        retryable: false,
      };
    case GrpcStatus.UNAVAILABLE:
    case GrpcStatus.DEADLINE_EXCEEDED:
      return {
        category: 'upstream_unavailable',
        hint: 'Couchers was temporarily unavailable or timed out. A single bounded retry is allowed for read RPCs.',
        retryable: true,
      };
    default:
      return {
        category: 'internal_error',
        hint: 'The Couchers request failed. Retry later if the problem persists.',
        retryable: false,
      };
  }
}

export function isRetryableReadError(error: unknown): boolean {
  return mapGrpcError(error).retryable;
}
