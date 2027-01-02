import type { RpcTransport } from '../grpc/channel.js';
import { GrpcStatus, RpcError, statusName } from '../grpc/errors.js';
import { DEFAULT_RETRY_POLICY, withRetry, type RetryPolicy } from '../grpc/retry.js';
import { PROBE_METHOD } from './allowlist.js';

export type ProbeFailure = 'unrestricted' | 'unauthenticated' | 'unavailable' | 'unexpected';

export class ScopeProbeError extends Error {
  override readonly name = 'ScopeProbeError';
  constructor(
    readonly reason: ProbeFailure,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function failure(status: number): ScopeProbeError {
  switch (status) {
    case GrpcStatus.OK:
      return new ScopeProbeError(
        'unrestricted',
        status,
        'Refusing to start: this Couchers API key has unrestricted or excessive access. ' +
          'Replace it with a key limited to the methods printed by "couchers-mcp allowed-methods", ' +
          'and ask Couchers to revoke the over-privileged key.',
      );
    case GrpcStatus.UNAUTHENTICATED:
      return new ScopeProbeError(
        'unauthenticated',
        status,
        'Refusing to start: Couchers rejected the API key. It may be mistyped, expired, or revoked, ' +
          'or the account may need attention on couchers.org.',
      );
    case GrpcStatus.UNAVAILABLE:
    case GrpcStatus.DEADLINE_EXCEEDED:
      return new ScopeProbeError(
        'unavailable',
        status,
        'Refusing to start: could not reach Couchers to verify the API key scope.',
      );
    default:
      return new ScopeProbeError(
        'unexpected',
        status,
        `Refusing to start: API key scope check returned ${statusName(status)} instead of PERMISSION_DENIED.`,
      );
  }
}

/** Fails closed unless the backend denies a read that lies outside the allowlist. */
export async function verifyKeyScope(
  transport: Pick<RpcTransport, 'probe'>,
  retry: Partial<RetryPolicy> = {},
): Promise<void> {
  const policy = { ...DEFAULT_RETRY_POLICY, ...retry, maxRetries: 1 };
  try {
    await withRetry(async (timeoutMs) => {
      const status = await transport.probe({ timeoutMs });
      if (status === GrpcStatus.UNAVAILABLE || status === GrpcStatus.DEADLINE_EXCEEDED) {
        throw new RpcError(status, PROBE_METHOD);
      }
      if (status !== GrpcStatus.PERMISSION_DENIED) throw failure(status);
    }, policy);
  } catch (error) {
    throw error instanceof RpcError ? failure(error.code) : error;
  }
}
