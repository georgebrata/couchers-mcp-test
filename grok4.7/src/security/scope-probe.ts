import { status as GrpcStatus, type ServiceError } from '@grpc/grpc-js';
import { callUnary, type CouchersClients } from '../grpc/client.js';
import type { RateLimiter } from '../grpc/rate-limiter.js';
import { PROBE_METHOD } from './allowlist.js';

export class UnrestrictedKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnrestrictedKeyError';
  }
}

function isServiceError(error: unknown): error is ServiceError {
  return typeof error === 'object' && error !== null && 'code' in error;
}

export async function probeUnrestrictedKey(options: {
  clients: CouchersClients;
  apiKey: string;
  allowlist: ReadonlySet<string>;
  rateLimiter: RateLimiter;
}): Promise<void> {
  try {
    await callUnary({
      method: PROBE_METHOD,
      request: {},
      invoker: (request, metadata, callOptions, callback) =>
        options.clients.blocking.getBlockedUsers(request, metadata, callOptions, callback),
      apiKey: options.apiKey,
      allowlist: options.allowlist,
      rateLimiter: options.rateLimiter,
      toolName: 'startup_probe',
      allowProbe: true,
    });
    throw new UnrestrictedKeyError(
      'The configured Couchers API key is unrestricted (Blocking/GetBlockedUsers succeeded). Replace it with a key scoped to proto/allowed-methods-v1.json.',
    );
  } catch (error) {
    if (error instanceof UnrestrictedKeyError) {
      throw error;
    }
    if (isServiceError(error) && error.code === GrpcStatus.PERMISSION_DENIED) {
      return;
    }
    const detail = error instanceof Error ? error.message : 'unknown error';
    throw new UnrestrictedKeyError(
      `Startup scope probe failed closed: expected PERMISSION_DENIED from Blocking/GetBlockedUsers, got ${detail}. Replace the API key or check connectivity.`,
    );
  }
}
