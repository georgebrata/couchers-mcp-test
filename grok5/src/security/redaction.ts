import { createHash, timingSafeEqual } from 'node:crypto';
import { inspect } from 'node:util';
import { SENSITIVE_PROTO_FIELDS } from '../gen/proto-meta.js';

export const REDACTED = '[REDACTED]';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Constant-time string comparison that does not leak length. */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

/** Holds a secret and refuses to reveal it through logging or serialization. */
export class Secret {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  reveal(): string {
    return this.#value;
  }

  equals(other: string | Secret): boolean {
    return safeEqual(this.#value, other instanceof Secret ? other.#value : other);
  }

  get length(): number {
    return this.#value.length;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return REDACTED;
  }
}

const normalizeKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '');

const SENSITIVE_KEYS: ReadonlySet<string> = new Set(
  [
    ...SENSITIVE_PROTO_FIELDS,
    'authorization',
    'cookie',
    'set-cookie',
    'apiKey',
    'couchersApiKey',
    'accessToken',
    'refreshToken',
    'idToken',
    'clientSecret',
    'codeVerifier',
    'passphrase',
    'secret',
    'email',
    'phone',
    'displayPhone',
    'username',
    'name',
    'city',
    'aboutMe',
    'bio',
    'text',
    'body',
    'query',
    'lat',
    'lng',
    'address',
  ].map(normalizeKey),
);

const PATTERNS: readonly [RegExp, string][] = [
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED}`],
  [
    /\b(access_token|refresh_token|id_token|client_secret|code_verifier|code|token|password|passphrase|api_key)=[^&\s"']+/gi,
    `$1=${REDACTED}`,
  ],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, REDACTED],
];

/** Second line of defence behind the logger's fixed field list. */
export class Redactor {
  readonly #secrets = new Set<string>();

  register(secret: Secret | string): void {
    const value = secret instanceof Secret ? secret.reveal() : secret;
    if (value.length >= 6) {
      this.#secrets.add(value);
      this.#secrets.add(encodeURIComponent(value));
    }
  }

  text(input: string): string {
    let out = input;
    for (const secret of this.#secrets) out = out.split(secret).join(REDACTED);
    for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
    return out;
  }

  value(input: unknown, depth = 0): unknown {
    if (typeof input === 'string') return this.text(input);
    if (input === null || typeof input !== 'object') {
      return typeof input === 'bigint' ? input.toString() : input;
    }
    if (input instanceof Secret) return REDACTED;
    if (depth > 5) return REDACTED;
    if (input instanceof Error)
      return { errorName: input.name, errorMessage: this.text(input.message) };
    if (Array.isArray(input)) return input.map((v) => this.value(v, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(input)) {
      out[key] = SENSITIVE_KEYS.has(normalizeKey(key)) ? REDACTED : this.value(v, depth + 1);
    }
    return out;
  }
}
