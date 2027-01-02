import { type RateLimitConfig } from '../config.js';
import { ToolError } from './errors.js';

/**
 * Conservative client-side rate limiting (PDF §6.4): token buckets well below
 * Couchers' Valkey ceilings plus a concurrency guard. Buckets refill smoothly;
 * callers fail fast with `rate_limited` instead of queueing unboundedly.
 */

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export class RateLimiter {
  readonly #perTool: number;
  readonly #aggregate: number;
  readonly #maxConcurrency: number;
  readonly #now: () => number;
  readonly #toolBuckets = new Map<string, Bucket>();
  #aggregateBucket: Bucket;
  #inFlight = 0;
  #waiters: Array<() => void> = [];
  /** Adaptive cooldown after an upstream RESOURCE_EXHAUSTED. */
  #upstreamCooldownUntil = 0;

  constructor(config: RateLimitConfig, now: () => number = Date.now) {
    this.#perTool = config.perToolPerMinute;
    this.#aggregate = config.aggregatePerMinute;
    this.#maxConcurrency = config.maxConcurrency;
    this.#now = now;
    this.#aggregateBucket = { tokens: this.#aggregate, updatedAt: now() };
  }

  #take(bucket: Bucket, capacity: number): boolean {
    const now = this.#now();
    const elapsedMin = (now - bucket.updatedAt) / 60_000;
    bucket.tokens = Math.min(capacity, bucket.tokens + elapsedMin * capacity);
    bucket.updatedAt = now;
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  #bucketFor(tool: string): Bucket {
    let bucket = this.#toolBuckets.get(tool);
    if (!bucket) {
      bucket = { tokens: this.#perTool, updatedAt: this.#now() };
      this.#toolBuckets.set(tool, bucket);
    }
    return bucket;
  }

  /** Admits one tool call or throws a structured rate_limited error. */
  admitTool(tool: string): void {
    if (this.#now() < this.#upstreamCooldownUntil) {
      throw new ToolError(
        'rate_limited',
        'Cooling down after an upstream rate-limit response',
        this.#upstreamCooldownUntil - this.#now(),
      );
    }
    if (!this.#take(this.#bucketFor(tool), this.#perTool)) {
      throw new ToolError('rate_limited', `Too many calls to ${tool}; slow down`, 5_000);
    }
    if (!this.#take(this.#aggregateBucket, this.#aggregate)) {
      throw new ToolError('rate_limited', 'Aggregate request budget exhausted; slow down', 5_000);
    }
  }

  /** RPC-level admission shares the aggregate bucket only. */
  admitRpc(): void {
    if (!this.#take(this.#aggregateBucket, this.#aggregate)) {
      throw new ToolError('rate_limited', 'Aggregate request budget exhausted; slow down', 5_000);
    }
  }

  /** Concurrency guard: resolves a release function once a slot is free. */
  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (this.#inFlight < this.#maxConcurrency) {
      this.#inFlight += 1;
      return this.#releaseOnce();
    }
    return new Promise<() => void>((resolve, reject) => {
      const onAbort = () => {
        this.#waiters = this.#waiters.filter((w) => w !== grant);
        reject(new ToolError('upstream_unavailable', 'The request was cancelled'));
      };
      const grant = () => {
        this.#inFlight += 1;
        resolve(this.#releaseOnce());
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      this.#waiters.push(grant);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  #releaseOnce(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#inFlight -= 1;
      const next = this.#waiters.shift();
      if (next) next();
    };
  }

  /** Records an upstream RESOURCE_EXHAUSTED and returns the cooldown in ms. */
  recordUpstreamLimit(): number {
    const cooldownMs = 30_000;
    this.#upstreamCooldownUntil = Math.max(this.#upstreamCooldownUntil, this.#now() + cooldownMs);
    return cooldownMs;
  }

  recordSuccess(): void {
    // Successful calls slowly relax the upstream cooldown.
    if (this.#upstreamCooldownUntil > this.#now()) {
      this.#upstreamCooldownUntil = this.#now();
    }
  }
}
