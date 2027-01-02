import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

export const MIN_PASSPHRASE_LENGTH = 14;
export const MAX_PASSPHRASE_LENGTH = 1024;

export interface Argon2Cost {
  memory: number;
  passes: number;
  parallelism: number;
}

// OWASP-recommended argon2id parameters (64 MiB, 3 passes).
export const DEFAULT_COST: Argon2Cost = { memory: 65_536, passes: 3, parallelism: 1 };

const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '');

function derive(passphrase: string, salt: Buffer, cost: Argon2Cost, tagLength: number) {
  return new Promise<Buffer>((resolve, reject) => {
    argon2(
      'argon2id',
      { message: Buffer.from(passphrase.normalize('NFKC')), nonce: salt, tagLength, ...cost },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      },
    );
  });
}

/** Returns a PHC-formatted argon2id hash. */
export async function hashPassphrase(
  passphrase: string,
  cost: Argon2Cost = DEFAULT_COST,
): Promise<string> {
  const length = Array.from(passphrase.normalize('NFKC')).length;
  if (length < MIN_PASSPHRASE_LENGTH || length > MAX_PASSPHRASE_LENGTH) {
    throw new Error(
      `Passphrase must be between ${MIN_PASSPHRASE_LENGTH} and ${MAX_PASSPHRASE_LENGTH} characters`,
    );
  }
  const salt = randomBytes(16);
  const key = await derive(passphrase, salt, cost, 32);
  return `$argon2id$v=19$m=${cost.memory},t=${cost.passes},p=${cost.parallelism}$${b64(salt)}$${b64(key)}`;
}

export type PassphraseVerifier = (candidate: string) => Promise<boolean>;

export function createPassphraseVerifier(hash: string): PassphraseVerifier {
  const m = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(
    hash,
  );
  if (!m) throw new Error('MCP_OPERATOR_PASSPHRASE_HASH is not a valid argon2id hash');
  const cost = { memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]) };
  const salt = Buffer.from(m[4] ?? '', 'base64');
  const expected = Buffer.from(m[5] ?? '', 'base64');
  if (
    cost.memory > 1_048_576 ||
    cost.passes < 1 ||
    cost.passes > 20 ||
    cost.parallelism < 1 ||
    cost.parallelism > 16 ||
    cost.memory < 8 * cost.parallelism ||
    salt.length < 8 ||
    expected.length < 16
  ) {
    throw new Error('MCP_OPERATOR_PASSPHRASE_HASH has unsupported parameters');
  }
  return async (candidate) => {
    if (candidate.length === 0 || candidate.length > MAX_PASSPHRASE_LENGTH * 2) return false;
    return timingSafeEqual(await derive(candidate, salt, cost, expected.length), expected);
  };
}

/** Fixed-window counters keyed by an arbitrary string, with bounded memory. */
export class WindowLimiter {
  readonly #hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 10_000,
  ) {}

  #entry(key: string) {
    const t = this.now();
    let e = this.#hits.get(key);
    if (!e || e.resetAt <= t) {
      if (!e && this.#hits.size >= this.maxKeys) {
        for (const [k, v] of this.#hits) if (v.resetAt <= t) this.#hits.delete(k);
        const oldest = this.#hits.keys().next();
        if (this.#hits.size >= this.maxKeys && !oldest.done) this.#hits.delete(oldest.value);
      }
      e = { count: 0, resetAt: t + this.windowMs };
      this.#hits.set(key, e);
    }
    return e;
  }

  /** Seconds to wait, or 0 when allowed. */
  retryAfter(key: string): number {
    const e = this.#entry(key);
    return e.count >= this.limit ? Math.max(1, Math.ceil((e.resetAt - this.now()) / 1000)) : 0;
  }

  hit(key: string): void {
    this.#entry(key).count++;
  }

  /** Counts the hit and reports whether it was within the limit. */
  take(key: string): boolean {
    if (this.retryAfter(key) > 0) return false;
    this.hit(key);
    return true;
  }

  reset(key: string): void {
    this.#hits.delete(key);
  }
}

export type LoginOutcome = { ok: true } | { ok: false; retryAfter?: number };

/** Serializes passphrase checks and throttles failures per address and globally. */
export class LoginGuard {
  readonly #perIp: WindowLimiter;
  readonly #global: WindowLimiter;
  #chain: Promise<unknown> = Promise.resolve();
  #pending = 0;

  constructor(
    private readonly verify: PassphraseVerifier,
    options: { perIp?: number; global?: number; windowMs?: number; now?: () => number } = {},
  ) {
    const windowMs = options.windowMs ?? 15 * 60_000;
    this.#perIp = new WindowLimiter(options.perIp ?? 5, windowMs, options.now);
    this.#global = new WindowLimiter(options.global ?? 30, windowMs, options.now);
  }

  attempt(ip: string, candidate: string): Promise<LoginOutcome> {
    if (this.#pending >= 5) return Promise.resolve({ ok: false, retryAfter: 5 });
    this.#pending++;
    const run = this.#chain.then(async (): Promise<LoginOutcome> => {
      try {
        const wait = Math.max(this.#perIp.retryAfter(ip), this.#global.retryAfter('*'));
        if (wait > 0) return { ok: false, retryAfter: wait };
        if (await this.verify(candidate)) {
          this.#perIp.reset(ip);
          return { ok: true };
        }
        this.#perIp.hit(ip);
        this.#global.hit('*');
        return { ok: false };
      } finally {
        this.#pending--;
      }
    });
    this.#chain = run.catch(() => undefined);
    return run;
  }
}
