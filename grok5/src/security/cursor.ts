import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Secret } from './redaction.js';

export class CursorError extends Error {
  override readonly name = 'CursorError';
}

const payloadSchema = z.strictObject({
  t: z.string(),
  f: z.string(),
  d: z.number().int().min(1),
  u: z.string(),
});

export interface CursorState {
  /** Opaque upstream page token. */
  readonly token: string;
  /** Zero-based index of the page this cursor fetches. */
  readonly depth: number;
}

export interface CursorScope {
  readonly tool: string;
  readonly filters: unknown;
  readonly maxPages?: number | undefined;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

const fingerprint = (filters: unknown): string =>
  createHash('sha256')
    .update(JSON.stringify(canonical(filters) ?? null))
    .digest('base64url')
    .slice(0, 16);

export const FIRST_PAGE: CursorState = { token: '', depth: 0 };

/** Wraps upstream page tokens in an authenticated envelope bound to one tool and filter set. */
export class CursorCodec {
  readonly #key: Buffer;

  constructor(key: Buffer) {
    this.#key = key;
  }

  /** Derives a stable key so cursors survive restarts of short-lived stdio processes. */
  static fromSecret(secret: Secret): CursorCodec {
    return new CursorCodec(
      Buffer.from(hkdfSync('sha256', secret.reveal(), 'couchers-mcp', 'cursor-v1', 32)),
    );
  }

  #mac(body: string): Buffer {
    return createHmac('sha256', this.#key).update(body).digest().subarray(0, 16);
  }

  encode(scope: CursorScope, state: CursorState): string {
    const body = Buffer.from(
      JSON.stringify({
        t: scope.tool,
        f: fingerprint(scope.filters),
        d: state.depth,
        u: state.token,
      }),
    ).toString('base64url');
    return `${body}.${this.#mac(body).toString('base64url')}`;
  }

  decode(scope: CursorScope, cursor: string | undefined): CursorState {
    if (cursor === undefined) return FIRST_PAGE;
    const [body, mac, extra] = cursor.split('.');
    if (!body || !mac || extra !== undefined) throw new CursorError('Malformed cursor');
    const given = Buffer.from(mac, 'base64url');
    const expected = this.#mac(body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new CursorError('Invalid or expired cursor');
    }
    let payload: z.infer<typeof payloadSchema>;
    try {
      payload = payloadSchema.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
    } catch {
      throw new CursorError('Malformed cursor');
    }
    if (payload.t !== scope.tool || payload.f !== fingerprint(scope.filters)) {
      throw new CursorError('Cursor belongs to a different tool or different filters');
    }
    if (scope.maxPages !== undefined && payload.d >= scope.maxPages) {
      throw new CursorError('Page limit reached for this query');
    }
    return { token: payload.u, depth: payload.d };
  }
}
