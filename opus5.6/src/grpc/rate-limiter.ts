export interface RateLimiterOptions {
  readonly perToolPerMinute: number;
  readonly aggregatePerMinute: number;
  readonly maxConcurrency: number;
  readonly now?: () => number;
}

interface Window {
  count: number;
  startedAt: number;
}

export class RateLimiter {
  private readonly perTool = new Map<string, Window>();
  private aggregate: Window = { count: 0, startedAt: 0 };
  private inFlight = 0;
  private pauseUntil = 0;
  private pauseMs = 60_000;
  private readonly now: () => number;

  constructor(private readonly options: RateLimiterOptions) {
    this.now = options.now ?? Date.now;
  }

  tryAcquire(tool: string): { ok: true } | { ok: false; retryAfterSeconds: number } {
    const now = this.now();
    if (now < this.pauseUntil) {
      return {
        ok: false,
        retryAfterSeconds: Math.max(1, Math.ceil((this.pauseUntil - now) / 1000)),
      };
    }
    if (this.inFlight >= this.options.maxConcurrency) {
      return { ok: false, retryAfterSeconds: 1 };
    }
    this.roll(now);
    const toolWindow = this.perTool.get(tool) ?? { count: 0, startedAt: now };
    if (
      toolWindow.count >= this.options.perToolPerMinute ||
      this.aggregate.count >= this.options.aggregatePerMinute
    ) {
      const resetAt = Math.max(toolWindow.startedAt, this.aggregate.startedAt) + 60_000;
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
    }
    toolWindow.count += 1;
    this.perTool.set(tool, toolWindow);
    this.aggregate.count += 1;
    this.inFlight += 1;
    return { ok: true };
  }

  release(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
  }

  noteResourceExhausted(): number {
    const now = this.now();
    const nextMinute = Math.ceil((now + 1) / 60_000) * 60_000;
    this.pauseUntil = Math.max(this.pauseUntil, nextMinute, now + this.pauseMs);
    const wait = Math.ceil((this.pauseUntil - now) / 1000);
    this.pauseMs = Math.min(this.pauseMs * 2, 5 * 60_000);
    return wait;
  }

  private roll(now: number): void {
    if (now - this.aggregate.startedAt >= 60_000) {
      this.aggregate = { count: 0, startedAt: now };
    }
    for (const [tool, window] of this.perTool) {
      if (now - window.startedAt >= 60_000) {
        this.perTool.set(tool, { count: 0, startedAt: now });
      }
    }
  }
}
