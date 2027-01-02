import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Opaque pagination cursors (PDF §6.4: single-page responses, no auto-pagination).
 * A cursor is an HMAC-signed, base64url-encoded JSON blob carrying the upstream
 * page token plus the caller's filter hash, so a cursor minted for one query
 * cannot be replayed against different filters.
 */

export interface CursorState {
  readonly token: string;
  readonly depth: number;
}

export interface CursorScope {
  readonly tool: string;
  readonly filters: Record<string, unknown>;
  readonly maxPages?: number | undefined;
}

export interface CursorCodec {
  encode(scope: CursorScope, state: CursorState): string;
  decode(scope: CursorScope, cursor: string | undefined): CursorState;
}

export class CursorError extends Error {
  constructor() {
    super('Invalid pagination cursor');
    this.name = 'CursorError';
  }
}

const VERSION = 1;

/** Deterministic JSON with recursively sorted object keys. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function filtersHash(scope: CursorScope): string {
  const stable = stableStringify({ tool: scope.tool, filters: scope.filters });
  return createHash('sha256').update(stable).digest('base64url').slice(0, 16);
}

export function createCursorCodec(secret: string): CursorCodec {
  const sign = (payload: string): string =>
    createHmac('sha256', secret).update(payload).digest('base64url').slice(0, 27);

  return {
    encode(scope, state) {
      const body = Buffer.from(
        JSON.stringify({ v: VERSION, f: filtersHash(scope), t: state.token, d: state.depth }),
      ).toString('base64url');
      return `${body}.${sign(body)}`;
    },
    decode(scope, cursor) {
      if (cursor === undefined || cursor === '') return { token: '', depth: 0 };
      const dot = cursor.lastIndexOf('.');
      if (dot <= 0) throw new CursorError();
      const body = cursor.slice(0, dot);
      const expected = Buffer.from(sign(body));
      const actual = Buffer.from(cursor.slice(dot + 1));
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        throw new CursorError();
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      } catch {
        throw new CursorError();
      }
      const p = parsed as { v?: number; f?: string; t?: unknown; d?: unknown };
      if (p.v !== VERSION || p.f !== filtersHash(scope) || typeof p.t !== 'string') {
        throw new CursorError();
      }
      return { token: p.t, depth: typeof p.d === 'number' ? p.d : 0 };
    },
  };
}
