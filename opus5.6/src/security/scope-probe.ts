import { status as GrpcStatus } from '@grpc/grpc-js';
import { isServiceError } from '../grpc/errors.js';

export type ProbeDecision =
  | { readonly kind: 'pass' }
  | { readonly kind: 'unrestricted' }
  | { readonly kind: 'auth_error' }
  | { readonly kind: 'retry' };

export const interpretProbe = (error: unknown): ProbeDecision => {
  if (error === undefined) {
    return { kind: 'unrestricted' };
  }
  if (!isServiceError(error)) {
    return { kind: 'retry' };
  }
  if (error.code === GrpcStatus.PERMISSION_DENIED) {
    return { kind: 'pass' };
  }
  if (error.code === GrpcStatus.UNAUTHENTICATED) {
    const detail = (error.details || error.message).trim();
    if (detail === 'Permission denied') {
      return { kind: 'unrestricted' };
    }
    return { kind: 'auth_error' };
  }
  return { kind: 'retry' };
};

export const UNRESTRICTED_KEY_MESSAGE =
  'This Couchers API key is unrestricted and can call write methods. Replace it with a key limited to the read-only allowlist.';
