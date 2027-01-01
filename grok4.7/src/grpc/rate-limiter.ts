export interface RateLimiterOptions {
  perToolPerMinute: number;
  aggregatePerMinute: number;
  maxConcurrency: number;
  now?: () => number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export class RateLimiter {
  private readonly perToolPerMinute: number;
  private readonly aggregatePerMinute: number;
  private readonly maxConcurrency: number;
  private readonly now: () => number;
  private readonly toolBuckets = new Map<string, Bucket>();
  private aggregate: Bucket;
  private inFlight = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(options: RateLimiterOptions) {
    this.perToolPerMinute = options.perToolPerMinute;
    this.aggregatePerMinute = options.aggregatePerMinute;
    this.maxConcurrency = options.maxConcurrency;
    this.now = options.now ?? Date.now;
    this.aggregate = { tokens: options.aggregatePerMinute, updatedAt: this.now() };
  }

  async acquire(toolName: string): Promise<() => void> {
    await this.waitForSlot();
    this.refill();
    const toolBucket = this.toolBuckets.get(toolName) ?? {
      tokens: this.perToolPerMinute,
      updatedAt: this.now(),
    };
    this.refillBucket(toolBucket, this.perToolPerMinute);
    if (toolBucket.tokens < 1 || this.aggregate.tokens < 1) {
      this.releaseSlot();
      throw new RateLimitExceededError(toolName);
    }
    toolBucket.tokens -= 1;
    this.aggregate.tokens -= 1;
    this.toolBuckets.set(toolName, toolBucket);
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.releaseSlot();
      }
    };
  }

  private async waitForSlot(): Promise<void> {
    if (this.inFlight < this.maxConcurrency) {
      this.inFlight += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.inFlight += 1;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
    const next = this.waiters.shift();
    if (next) {
      next();
    }
  }

  private refill(): void {
    this.refillBucket(this.aggregate, this.aggregatePerMinute);
  }

  private refillBucket(bucket: Bucket, perMinute: number): void {
    const now = this.now();
    const elapsedMs = Math.max(0, now - bucket.updatedAt);
    const refill = (elapsedMs / 60_000) * perMinute;
    bucket.tokens = Math.min(perMinute, bucket.tokens + refill);
    bucket.updatedAt = now;
  }
}

export class RateLimitExceededError extends Error {
  readonly toolName: string;

  constructor(toolName: string) {
    super(`Client-side rate limit exceeded for ${toolName}`);
    this.name = 'RateLimitExceededError';
    this.toolName = toolName;
  }
}
