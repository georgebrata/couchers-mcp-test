import type { LimitsConfig } from '../config.js';
import { PROTO_METHODS, PROTO_SERVICES, type ProtoRateLimit } from '../gen/proto-meta.js';
import { cancelled, rateLimited } from './errors.js';

export type Clock = () => number;
const MINUTE = 60_000;

export class TokenBucket {
  #tokens: number;
  #updated: number;

  constructor(
    private readonly perMinute: number,
    private readonly now: Clock,
    private readonly capacity = perMinute,
  ) {
    this.#tokens = capacity;
    this.#updated = now();
  }

  #refill(): void {
    const t = this.now();
    this.#tokens = Math.min(
      this.capacity,
      this.#tokens + (Math.max(0, t - this.#updated) * this.perMinute) / MINUTE,
    );
    this.#updated = t;
  }

  /** Milliseconds until a token is available; 0 when one is available now. */
  waitMs(): number {
    this.#refill();
    return this.#tokens >= 1 ? 0 : Math.ceil(((1 - this.#tokens) * MINUTE) / this.perMinute);
  }

  take(): void {
    this.#refill();
    this.#tokens -= 1;
  }

  tryTake(): boolean {
    if (this.waitMs() > 0) return false;
    this.#tokens -= 1;
    return true;
  }
}

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

function takeAll(buckets: TokenBucket[], message: string): void {
  const wait = Math.max(...buckets.map((b) => b.waitMs()));
  if (wait > 0) throw rateLimited(message, seconds(wait));
  for (const b of buckets) b.take();
}

/** Upstream per-minute ceiling for one client, from proto annotations or backend defaults. */
export function upstreamCeiling(limit: ProtoRateLimit | undefined, fallback: number): number {
  return Math.min(limit?.perIp ?? fallback, limit?.perUser ?? fallback * 2);
}

interface Waiter {
  grant: () => void;
}

export class Semaphore {
  #active = 0;
  readonly #queue: Waiter[] = [];

  constructor(
    private readonly max: number,
    private readonly maxQueue: number,
  ) {}

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) throw cancelled();
    if (this.#active < this.max) {
      this.#active++;
    } else {
      if (this.#queue.length >= this.maxQueue) {
        throw rateLimited('Too many concurrent requests.', 2);
      }
      await new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          grant: () => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
          },
        };
        const onAbort = () => {
          this.#queue.splice(this.#queue.indexOf(waiter), 1);
          reject(cancelled());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.#queue.push(waiter);
      });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.#queue.shift();
      if (next) next.grant();
      else this.#active--;
    };
  }
}

export interface RateLimiterOptions extends LimitsConfig {
  now?: Clock;
  random?: () => number;
  maxQueue?: number;
  cooldownBaseMs?: number;
  cooldownMaxMs?: number;
  /** Load-test hook. Never set from configuration. */
  ignoreUpstreamCeilings?: boolean;
}

export class RateLimiter {
  readonly #now: Clock;
  readonly #random: () => number;
  readonly #buckets = new Map<string, TokenBucket>();
  readonly #aggregate: TokenBucket;
  readonly #semaphore: Semaphore;
  #cooldownUntil = 0;
  #strikes = 0;

  constructor(private readonly options: RateLimiterOptions) {
    this.#now = options.now ?? Date.now;
    this.#random = options.random ?? Math.random;
    this.#aggregate = new TokenBucket(options.aggregatePerMinute, this.#now);
    this.#semaphore = new Semaphore(options.concurrency, options.maxQueue ?? 10);
  }

  #bucket(key: string, perMinute: number): TokenBucket {
    let bucket = this.#buckets.get(key);
    if (!bucket) {
      bucket = new TokenBucket(perMinute, this.#now);
      this.#buckets.set(key, bucket);
    }
    return bucket;
  }

  #assertNoCooldown(): void {
    const wait = this.#cooldownUntil - this.#now();
    if (wait > 0) throw rateLimited('Couchers rate limit reached.', seconds(wait));
  }

  admitTool(tool: string): void {
    this.#assertNoCooldown();
    takeAll(
      [this.#bucket(`tool:${tool}`, this.options.perToolPerMinute)],
      'Local rate limit for this tool reached.',
    );
  }

  admitRpc(method: string): void {
    this.#assertNoCooldown();
    const meta = PROTO_METHODS[method];
    const service = meta?.service ?? method;
    if (this.options.ignoreUpstreamCeilings) {
      takeAll([this.#aggregate], 'Local rate limit for Couchers requests reached.');
      return;
    }
    takeAll(
      [
        this.#aggregate,
        this.#bucket(`rpc:${method}`, upstreamCeiling(meta?.rateLimit, 60)),
        this.#bucket(
          `svc:${service}`,
          upstreamCeiling(PROTO_SERVICES[service]?.aggregateLimit, 300),
        ),
      ],
      'Local rate limit for Couchers requests reached.',
    );
  }

  acquire(signal?: AbortSignal): Promise<() => void> {
    return this.#semaphore.acquire(signal);
  }

  /** Opens an exponentially growing cooldown and returns its length in seconds. */
  recordUpstreamLimit(): number {
    const base = this.options.cooldownBaseMs ?? 5_000;
    const max = this.options.cooldownMaxMs ?? 120_000;
    const backoff = Math.min(max, base * 2 ** this.#strikes);
    const wait = Math.min(max, backoff * (0.75 + this.#random() * 0.5));
    this.#strikes = Math.min(this.#strikes + 1, 10);
    this.#cooldownUntil = this.#now() + wait;
    return seconds(wait);
  }

  recordSuccess(): void {
    this.#strikes = 0;
  }
}
