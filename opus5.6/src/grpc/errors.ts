import { status as GrpcStatus, type ServiceError } from '@grpc/grpc-js';

export type ErrorCategory =
  | 'auth_error'
  | 'scope_error'
  | 'rate_limited'
  | 'validation_error'
  | 'not_found'
  | 'upstream_unavailable'
  | 'upstream_error';

export interface ToolFailure {
  readonly category: ErrorCategory;
  readonly message: string;
  readonly retryable: boolean;
  readonly retryAfterSeconds?: number;
}

export class CouchersCallError extends Error {
  readonly failure: ToolFailure;

  constructor(failure: ToolFailure) {
    super(failure.message);
    this.name = 'CouchersCallError';
    this.failure = failure;
  }
}

const TRIP_METHODS = new Set([
  '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
  '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
]);

const cleanDetail = (detail: string): string => detail.replace(/\s+/g, ' ').trim().slice(0, 300);

export const isServiceError = (error: unknown): error is ServiceError =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number';

export const mapGrpcError = (error: unknown, method: string): ToolFailure => {
  if (!isServiceError(error)) {
    return {
      category: 'upstream_error',
      message: 'The Couchers API call failed unexpectedly.',
      retryable: false,
    };
  }

  const detail = cleanDetail(error.details || error.message);

  switch (error.code) {
    case GrpcStatus.UNAUTHENTICATED:
      if (detail === 'Permission denied') {
        return {
          category: 'scope_error',
          message:
            'This Couchers account is restricted. Resolve the restriction on couchers.org, then try again.',
          retryable: false,
        };
      }
      return {
        category: 'auth_error',
        message:
          'The Couchers API key is missing, expired, or revoked. Set a current key and retry.',
        retryable: false,
      };
    case GrpcStatus.PERMISSION_DENIED:
      return {
        category: 'scope_error',
        message: 'This API key is not allowed to call that Couchers method. Do not retry.',
        retryable: false,
      };
    case GrpcStatus.RESOURCE_EXHAUSTED:
      return {
        category: 'rate_limited',
        message: 'Couchers rate-limited this request. Wait before trying again.',
        retryable: true,
      };
    case GrpcStatus.INVALID_ARGUMENT:
      return {
        category: 'validation_error',
        message: detail.length > 0 ? detail : 'Couchers rejected a parameter.',
        retryable: false,
      };
    case GrpcStatus.NOT_FOUND:
      return {
        category: 'not_found',
        message: 'That record does not exist or is not visible to this account.',
        retryable: false,
      };
    case GrpcStatus.UNAVAILABLE:
    case GrpcStatus.DEADLINE_EXCEEDED:
      if (TRIP_METHODS.has(method) && error.code === GrpcStatus.UNAVAILABLE) {
        return {
          category: 'upstream_unavailable',
          message:
            'Public trips may be switched off, or the Couchers API is temporarily unavailable.',
          retryable: false,
        };
      }
      return {
        category: 'upstream_unavailable',
        message: 'The Couchers API is temporarily unavailable. Retry once after a short wait.',
        retryable: true,
      };
    case GrpcStatus.INTERNAL:
      return {
        category: 'upstream_error',
        message:
          'Couchers returned an internal error. If you passed a page token, start again from the first page.',
        retryable: false,
      };
    case GrpcStatus.UNIMPLEMENTED:
      return {
        category: 'upstream_error',
        message: 'Couchers does not implement this method. The connector may need an update.',
        retryable: false,
      };
    default:
      return {
        category: 'upstream_error',
        message: 'The Couchers API returned an unexpected error.',
        retryable: false,
      };
  }
};

export const isRetryableTransport = (error: unknown, method: string): boolean => {
  if (!isServiceError(error)) {
    return false;
  }
  if (error.code !== GrpcStatus.UNAVAILABLE && error.code !== GrpcStatus.DEADLINE_EXCEEDED) {
    return false;
  }
  if (error.code === GrpcStatus.UNAVAILABLE && TRIP_METHODS.has(method)) {
    return false;
  }
  return true;
};
