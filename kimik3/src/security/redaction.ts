import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * A secret value that never appears in logs. `reveal()` is the only way to read
 * the underlying value; `toString`/`toJSON` return a fixed placeholder so pino
 * and accidental stringification stay safe.
 */
export class Secret {
  readonly #value: string;

  private constructor(value: string) {
    this.#value = value;
  }

  static of(value: string | undefined): Secret | undefined {
    const trimmed = value?.trim();
    return trimmed ? new Secret(trimmed) : undefined;
  }

  reveal(): string {
    return this.#value;
  }

  equals(candidate: string): boolean {
    const a = Buffer.from(this.#value);
    const b = Buffer.from(candidate);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** Non-reversible fingerprint, safe for correlating logs. */
  fingerprint(): string {
    return createHash('sha256').update(this.#value).digest('hex').slice(0, 12);
  }

  toString(): string {
    return '[REDACTED]';
  }

  toJSON(): string {
    return '[REDACTED]';
  }
}

export const REDACTED = '[REDACTED]';

/** Constant-time string comparison for tokens and CSRF values. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * pino `redact` paths. Covers transport credentials, OAuth artifacts, and member
 * PII returned by couchers_ping / couchers_get_user so raw tool payloads are
 * never written to logs (PDF §6.1).
 */
export const REDACT_PATHS: readonly string[] = [
  // Transport & OAuth credentials
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'headers.authorization',
  'headers.cookie',
  'req.headers.authorization',
  'req.headers.cookie',
  'apiKey',
  'api_key',
  'accessToken',
  'access_token',
  'refreshToken',
  'refresh_token',
  'idToken',
  'id_token',
  'clientSecret',
  'client_secret',
  'token',
  '*.token',
  // Member PII (defense in depth: tool payloads are never logged whole, but any
  // structured field that slips through is scrubbed here)
  'email',
  '*.email',
  'phone',
  'displayPhone',
  'phoneNumber',
  'name',
  '*.name',
  'aboutMe',
  'aboutPlace',
  'address',
  '*.address',
  'lat',
  'lng',
  '*.lat',
  '*.lng',
];

/** Recursively replaces well-known PII/secret keys in a plain object. */
export function scrub(value: unknown, keys: readonly string[] = DEFAULT_SCRUB_KEYS): unknown {
  if (Array.isArray(value)) return value.map((v) => scrub(v, keys));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = keys.includes(k.toLowerCase()) ? REDACTED : scrub(v, keys);
    }
    return out;
  }
  return value;
}

const DEFAULT_SCRUB_KEYS: readonly string[] = [
  'authorization',
  'cookie',
  'token',
  'accesstoken',
  'refreshtoken',
  'clientsecret',
  'email',
  'displayphone',
  'phone',
  'name',
  'address',
  'lat',
  'lng',
];
