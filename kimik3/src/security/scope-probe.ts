import { type Logger } from '../observability/logger.js';
import { type RpcTransport } from '../grpc/channel.js';
import { GrpcStatus, statusName } from '../grpc/errors.js';
import { PROBE_METHOD } from './allowlist.js';

export class ScopeProbeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScopeProbeError';
  }
}

/**
 * Startup unrestricted-key probe (PDF §6.1).
 *
 * Admin.CreateApiKey coerces an empty `allowed_methods` list into None, silently
 * granting unrestricted full-account access (including every write RPC). To fail
 * closed in that situation, we call Blocking/GetBlockedUsers — a harmless
 * AUTH_LEVEL_SECURE read RPC outside the 24-method manifest — and refuse to
 * start unless the backend answers PERMISSION_DENIED.
 */
export async function runScopeProbe(
  transport: RpcTransport,
  logger: Logger,
  timeoutMs: number,
): Promise<void> {
  logger.info('scope_probe.start', { probe: PROBE_METHOD });
  const code = await transport.probe({ timeoutMs });

  if (code === GrpcStatus.PERMISSION_DENIED) {
    logger.info('scope_probe.passed', { probe: PROBE_METHOD, status: statusName(code) });
    return;
  }
  if (code === GrpcStatus.OK) {
    throw new ScopeProbeError(
      'Startup scope probe failed: the configured Couchers API key is UNRESTRICTED. ' +
        `${PROBE_METHOD} returned OK, meaning the key was minted without an allowed_methods ` +
        'scope and grants full read/write account access. Replace it with a key scoped to ' +
        'proto/allowed-methods-v1.json (24 read-only methods).',
    );
  }
  if (code === GrpcStatus.UNAUTHENTICATED) {
    throw new ScopeProbeError(
      'Startup scope probe failed: the Couchers API key was rejected (UNAUTHENTICATED). ' +
        'Verify COUCHERS_API_KEY is valid and has not expired or been revoked.',
    );
  }
  throw new ScopeProbeError(
    `Startup scope probe inconclusive: ${PROBE_METHOD} returned ${statusName(code)} ` +
      'instead of the expected PERMISSION_DENIED. Refusing to start because the key scope ' +
      'could not be verified. Check connectivity and the upstream service, then retry.',
  );
}
