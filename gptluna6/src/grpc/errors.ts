import { status } from '@grpc/grpc-js';

export class RpcError extends Error {
  constructor(
    readonly code: number,
    readonly method: string,
  ) {
    super('Couchers upstream request failed');
    this.name = 'RpcError';
  }
}

export function publicError(error: unknown): {
  category: string;
  message: string;
  retryable: boolean;
} {
  if (!(error instanceof RpcError))
    return {
      category: 'internal_error',
      message: 'The request could not be completed.',
      retryable: false,
    };
  switch (error.code) {
    case status.UNAUTHENTICATED:
      return {
        category: 'auth_error',
        message: 'The server-held Couchers key is missing, expired, or revoked.',
        retryable: false,
      };
    case status.PERMISSION_DENIED:
      return {
        category: 'scope_error',
        message: 'The key lacks this method or the account cannot access it.',
        retryable: false,
      };
    case status.RESOURCE_EXHAUSTED:
      return {
        category: 'rate_limited',
        message: 'Couchers rate limit reached. Back off before retrying.',
        retryable: true,
      };
    case status.INVALID_ARGUMENT:
      return {
        category: 'validation_error',
        message: 'Couchers rejected the validated request.',
        retryable: false,
      };
    case status.NOT_FOUND:
      return {
        category: 'not_found',
        message: 'The item does not exist or is not visible to this account.',
        retryable: false,
      };
    case status.UNAVAILABLE:
    case status.DEADLINE_EXCEEDED:
      return {
        category: 'upstream_unavailable',
        message: 'Couchers did not respond within the request budget.',
        retryable: true,
      };
    case status.CANCELLED:
      return { category: 'cancelled', message: 'The request was cancelled.', retryable: false };
    default:
      return {
        category: 'internal_error',
        message: 'The request could not be completed.',
        retryable: false,
      };
  }
}
