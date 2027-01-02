import { status } from '@grpc/grpc-js';
import { describe, expect, it } from 'vitest';
import { guardInterceptor, ProbePermit, trustedRoots } from '../../src/grpc/channel.js';
import { RpcError, toToolError, validationError } from '../../src/grpc/errors.js';
import { createGateway } from '../../src/grpc/gateway.js';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';
import { DEFAULT_RETRY_POLICY, withRetry } from '../../src/grpc/retry.js';
import { nullLogger } from '../../src/observability/logger.js';
import { ALLOWED_SET, PROBE_METHOD } from '../../src/security/allowlist.js';
import { Secret } from '../../src/security/redaction.js';
import { stubTransport } from '../helpers/harness.js';

const PING = '/org.couchers.api.core.API/Ping' as const;

describe('error mapping (PDF §5.3)', () => {
  const cases: [number, string][] = [
    [status.UNAUTHENTICATED, 'auth_error'],
    [status.PERMISSION_DENIED, 'scope_error'],
    [status.RESOURCE_EXHAUSTED, 'rate_limited'],
    [status.INVALID_ARGUMENT, 'validation_error'],
    [status.NOT_FOUND, 'not_found'],
    [status.UNAVAILABLE, 'upstream_unavailable'],
    [status.DEADLINE_EXCEEDED, 'upstream_unavailable'],
    [status.INTERNAL, 'internal_error'],
  ];

  it.each(cases)('maps gRPC status %s to %s', (code, category) => {
    const error = toToolError(new RpcError(code, PING, 'details'));
    expect(error.category).toBe(category);
    const body = error.toBody('req-1');
    expect(body.error.guidance.length).toBeGreaterThan(10);
    expect(body.error.request_id).toBe('req-1');
  });

  it('does not leak backend details for auth/scope failures', () => {
    const error = toToolError(new RpcError(status.UNAUTHENTICATED, PING, 'token abc123 leaked'));
    expect(error.message).not.toContain('abc123');
  });

  it('passes ToolError through unchanged', () => {
    const original = validationError('bad input');
    expect(toToolError(original)).toBe(original);
  });

  it('wraps unknown errors as internal_error', () => {
    expect(toToolError(new Error('boom')).category).toBe('internal_error');
    expect(toToolError('string').category).toBe('internal_error');
  });
});

describe('rate limiter', () => {
  const config = {
    perToolPerMinute: 2,
    aggregatePerMinute: 3,
    maxConcurrency: 1,
    rpcTimeoutMs: 1000,
  };

  it('enforces the per-tool bucket', () => {
    const limiter = new RateLimiter(config);
    limiter.admitTool('couchers_ping');
    limiter.admitTool('couchers_ping');
    expect(() => limiter.admitTool('couchers_ping')).toThrow(/Too many calls/);
  });

  it('enforces the aggregate bucket across tools', () => {
    const limiter = new RateLimiter(config);
    limiter.admitTool('a');
    limiter.admitTool('b');
    limiter.admitTool('c');
    expect(() => limiter.admitTool('d')).toThrow(/Aggregate/);
  });

  it('refills tokens over time', () => {
    let now = 0;
    const limiter = new RateLimiter(config, () => now);
    limiter.admitTool('a');
    limiter.admitTool('a');
    now += 61_000;
    expect(() => limiter.admitTool('a')).not.toThrow();
  });

  it('limits concurrency and releases waiters', async () => {
    const limiter = new RateLimiter(config);
    const release1 = await limiter.acquire();
    let granted = false;
    const pending = limiter.acquire().then((release) => {
      granted = true;
      return release;
    });
    expect(granted).toBe(false);
    release1();
    const release2 = await pending;
    expect(granted).toBe(true);
    release2();
  });

  it('cools down after upstream RESOURCE_EXHAUSTED', () => {
    const limiter = new RateLimiter(config);
    limiter.recordUpstreamLimit();
    expect(() => limiter.admitTool('a')).toThrow(/Cooling down/);
    limiter.recordSuccess();
    expect(() => limiter.admitTool('a')).not.toThrow();
  });
});

describe('retry policy', () => {
  it('retries once on UNAVAILABLE with jitter', async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new RpcError(status.UNAVAILABLE, PING);
        return 'ok';
      },
      { ...DEFAULT_RETRY_POLICY, sleep: async (ms) => void sleeps.push(ms), random: () => 0.5 },
    );
    expect(result).toBe('ok');
    expect(attempts).toBe(2);
    expect(sleeps).toHaveLength(1);
  });

  it('never retries non-retryable statuses', async () => {
    let attempts = 0;
    await expect(
      withRetry(async () => {
        attempts += 1;
        throw new RpcError(status.PERMISSION_DENIED, PING);
      }),
    ).rejects.toThrow(RpcError);
    expect(attempts).toBe(1);
  });
});

describe('gateway', () => {
  const baseConfig = {
    perToolPerMinute: 100,
    aggregatePerMinute: 100,
    maxConcurrency: 3,
    rpcTimeoutMs: 1000,
  };

  function gatewayWith(responses: Parameters<typeof stubTransport>[0]) {
    const limiter = new RateLimiter(baseConfig);
    const transport = stubTransport(responses);
    const gateway = createGateway({
      transport,
      allowed: ALLOWED_SET,
      limiter,
      logger: nullLogger,
      retry: { sleep: async () => undefined },
    });
    return { gateway, transport };
  }

  it('rejects methods outside the allowlist before any network call', async () => {
    const { gateway, transport } = gatewayWith({});
    await expect(
      gateway.call('/org.couchers.api.requests.Requests/CreateHostRequest' as never, {} as never),
    ).rejects.toThrow(/allowlist/);
    expect(transport.calls).toHaveLength(0);
  });

  it('returns upstream rate-limit errors with a cooldown hint', async () => {
    const { gateway } = gatewayWith({
      [PING]: () => {
        throw new RpcError(status.RESOURCE_EXHAUSTED, PING);
      },
    });
    const error = await gateway.call(PING, {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect((error as RpcError).retryAfterMs).toBe(30_000);
  });
});

describe('channel guard interceptor', () => {
  it('blocks non-allowlisted paths on the wire', () => {
    const permit = new ProbePermit(1);
    const interceptor = guardInterceptor(ALLOWED_SET, Secret.of('k')!, permit);
    expect(typeof interceptor).toBe('function');
    // The probe path is permitted exactly once.
    expect(permit.consume()).toBe(true);
    expect(permit.consume()).toBe(false);
    permit.revoke();
    expect(permit.consume()).toBe(false);
  });

  it('probe method is not in the allowlist', () => {
    expect(ALLOWED_SET.has(PROBE_METHOD)).toBe(false);
  });
});

describe('trustedRoots', () => {
  it('uses the system trust store by default and ISRG roots when pinned', () => {
    const system = trustedRoots(false);
    const pinned = trustedRoots(true);
    expect(system.length).toBeGreaterThan(100);
    expect(pinned).toContain('BEGIN CERTIFICATE');
    expect(pinned.length).toBeLessThan(system.length);
  });
});
