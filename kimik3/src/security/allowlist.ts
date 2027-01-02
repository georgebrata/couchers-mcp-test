import { ALLOWED_METHODS_MANIFEST } from '../gen/proto-meta.js';

/**
 * The exact 24-method read-only gRPC allowlist (PDF §5.2), mirrored from
 * proto/allowed-methods-v1.json at codegen time. API keys provisioned for
 * couchers-mcp carry these methods in their backend `allowed_methods` scope,
 * and this set is additionally enforced client-side (defense in depth).
 */
export const ALLOWED_METHODS = Object.freeze([...ALLOWED_METHODS_MANIFEST] as const);

export type AllowedMethod = (typeof ALLOWED_METHODS)[number];

export const ALLOWED_SET: ReadonlySet<string> = new Set(ALLOWED_METHODS);

/**
 * Startup scope probe target (PDF §6.1): a harmless AUTH_LEVEL_SECURE read RPC
 * that is deliberately NOT in the allowlist. A correctly scoped key must get
 * PERMISSION_DENIED; anything else means the key is over-privileged.
 */
export const PROBE_METHOD = '/org.couchers.blocking.Blocking/GetBlockedUsers';

export class AllowlistError extends Error {
  readonly method: string;

  constructor(method: string) {
    super(`gRPC method ${method} is not in the couchers-mcp read-only allowlist`);
    this.name = 'AllowlistError';
    this.method = method;
  }
}

export function assertAllowed(allowed: ReadonlySet<string>, method: string): void {
  if (!allowed.has(method)) throw new AllowlistError(method);
}
