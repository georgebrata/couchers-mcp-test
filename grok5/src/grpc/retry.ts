import { cancelled, GrpcStatus, RpcError } from './errors.js';

export interface RetryPolicy {
  readonly attemptTimeoutMs: number;
  readonly totalBudgetMs: number;
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly now: () => number;
  readonly random: () => number;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelled());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  attemptTimeoutMs: 10_000,
  totalBudgetMs: 20_000,
  maxRetries: 1,
  baseDelayMs: 400,
  now: Date.now,
  random: Math.random,
  sleep,
};

export function isTransient(error: unknown): boolean {
  return (
    error instanceof RpcError &&
    (error.code === GrpcStatus.UNAVAILABLE || error.code === GrpcStatus.DEADLINE_EXCEEDED)
  );
}

/** Runs an idempotent call with bounded retries inside one overall time budget. */
export async function withRetry<T>(
  attempt: (timeoutMs: number, attemptIndex: number) => Promise<T>,
  policy: RetryPolicy,
  signal?: AbortSignal,
): Promise<T> {
  const deadline = policy.now() + policy.totalBudgetMs;
  for (let i = 0; ; i++) {
    const remaining = deadline - policy.now();
    try {
      return await attempt(Math.max(1, Math.min(policy.attemptTimeoutMs, remaining)), i);
    } catch (error) {
      if (i >= policy.maxRetries || !isTransient(error) || signal?.aborted) throw error;
      const delay = policy.baseDelayMs * 2 ** i * (0.5 + policy.random());
      // Skip the retry when too little budget is left for a useful attempt.
      if (deadline - policy.now() - delay < Math.min(1_000, policy.attemptTimeoutMs / 2)) {
        throw error;
      }
      await policy.sleep(delay, signal);
    }
  }
}
