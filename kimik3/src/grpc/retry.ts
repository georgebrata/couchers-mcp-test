import { status } from '@grpc/grpc-js';
import { RpcError } from './errors.js';

/**
 * Bounded retry for transient failures on idempotent read RPCs only (PDF §6.4):
 * at most one retry, full-jitter exponential backoff, never on other statuses.
 */

export interface RetryPolicy {
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly timeoutMs: number;
  readonly now: () => number;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly random: () => number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: 1,
  baseDelayMs: 400,
  timeoutMs: 10_000,
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new RpcError(status.CANCELLED, 'retry-sleep'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
  random: () => Math.random(),
};

const RETRYABLE: ReadonlySet<number> = new Set([status.UNAVAILABLE, status.DEADLINE_EXCEEDED]);

export async function withRetry<T>(
  fn: (timeoutMs: number, attempt: number) => Promise<T>,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
  signal?: AbortSignal,
): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn(policy.timeoutMs, attempt);
    } catch (error) {
      const retryable =
        error instanceof RpcError && RETRYABLE.has(error.code) && attempt < policy.maxRetries;
      if (!retryable) throw error;
      attempt += 1;
      const backoff = policy.baseDelayMs * 2 ** attempt;
      const jittered = Math.floor(policy.random() * backoff);
      await policy.sleep(jittered, signal);
    }
  }
}
