import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Operator passphrase verification for the OAuth login page (self-hosted,
 * single-operator model, PDF §4.4). Accepts a scrypt hash from
 * MCP_OPERATOR_PASSPHRASE_HASH or hashes the plaintext
 * MCP_OPERATOR_PASSPHRASE at startup.
 */

const SCRYPT_N = 16384;
const KEY_LEN = 32;

export function hashPassphrase(passphrase: string, salt?: string): string {
  const useSalt = salt ?? randomBytes(16).toString('base64url');
  const derived = scryptSync(passphrase, useSalt, KEY_LEN, { N: SCRYPT_N });
  return `scrypt:${SCRYPT_N}:${useSalt}:${derived.toString('base64url')}`;
}

export interface PassphraseVerifier {
  verify(candidate: string): boolean;
}

export function createPassphraseVerifier(storedHash: string): PassphraseVerifier {
  const parts = storedHash.split(':');
  if (parts.length !== 4 || parts[0] !== 'scrypt') {
    throw new Error('MCP_OPERATOR_PASSPHRASE_HASH must use the scrypt:N:salt:hash format');
  }
  const [, n, salt, expected] = parts as [string, string, string, string];
  const expectedBuf = Buffer.from(expected, 'base64url');
  return {
    verify(candidate) {
      let derived: Buffer;
      try {
        derived = scryptSync(candidate, salt, expectedBuf.length, { N: Number(n) });
      } catch {
        return false;
      }
      return derived.length === expectedBuf.length && timingSafeEqual(derived, expectedBuf);
    },
  };
}

/** Fixed-window rate limiter (per key), used for login and DCR throttling. */
export class WindowLimiter {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #now: () => number;
  readonly #hits = new Map<string, { count: number; resetAt: number }>();

  constructor(limit: number, windowMs: number, now: () => number = Date.now) {
    this.#limit = limit;
    this.#windowMs = windowMs;
    this.#now = now;
  }

  take(key: string): boolean {
    const now = this.#now();
    let entry = this.#hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.#windowMs };
      this.#hits.set(key, entry);
    }
    if (entry.count >= this.#limit) return false;
    entry.count += 1;
    // Opportunistic cleanup to bound memory.
    if (this.#hits.size > 10_000) {
      for (const [k, v] of this.#hits) if (v.resetAt <= now) this.#hits.delete(k);
    }
    return true;
  }
}

/** Brute-force guard for the login form: per-IP throttling plus lockout. */
export class LoginGuard {
  readonly #verifier: PassphraseVerifier;
  readonly #limiter: WindowLimiter;

  constructor(verifier: PassphraseVerifier, limiter = new WindowLimiter(10, 10 * 60_000)) {
    this.#verifier = verifier;
    this.#limiter = limiter;
  }

  check(passphrase: string, ip: string): boolean {
    if (!this.#limiter.take(ip)) return false;
    return this.#verifier.verify(passphrase);
  }
}
