import { afterEach, describe, expect, it } from 'vitest';
import { status } from '@grpc/grpc-js';
import { loadConfig } from '../../src/config.js';
import { clampPageSize, parseDecimalId, parseUint32Id } from '../../src/ids.js';
import { RateLimiter, RateLimitExceededError } from '../../src/grpc/rate-limiter.js';
import { probeUnrestrictedKey, UnrestrictedKeyError } from '../../src/security/scope-probe.js';
import { createCallMetadata, assertNoCookie } from '../../src/grpc/metadata.js';
import { Metadata } from '@grpc/grpc-js';
import { installRuntime } from '../helpers/runtime.js';
import { setRuntimeForTests } from '../../src/runtime.js';
import { RateLimiter as RL } from '../../src/grpc/rate-limiter.js';
import { loadAllowlist } from '../../src/security/allowlist.js';

afterEach(() => {
  setRuntimeForTests(undefined);
});

describe('ids and pagination', () => {
  it('preserves 64-bit ids as decimal strings and clamps pages', () => {
    expect(parseDecimalId('9007199254740993', 'id')).toBe('9007199254740993');
    expect(() => parseDecimalId('abc', 'id')).toThrow(/decimal/);
    expect(parseUint32Id('42', 'user_id')).toBe(42);
    expect(clampPageSize(100)).toBe(50);
    expect(clampPageSize(undefined)).toBe(20);
  });
});

describe('config', () => {
  it('rejects writes, unknown keys, and non-loopback insecure targets', async () => {
    await expect(
      loadConfig('stdio', { COUCHERS_API_KEY: 'k', COUCHERS_ENABLE_WRITES: 'true' }),
    ).rejects.toThrow(/WRITES/);
    await expect(
      loadConfig('stdio', { COUCHERS_API_KEY: 'k', COUCHERS_UNKNOWN: '1' }),
    ).rejects.toThrow(/Unknown/);
    await expect(
      loadConfig('stdio', {
        COUCHERS_API_KEY: 'k',
        COUCHERS_GRPC_TARGET: 'api.couchers.org:8443',
        COUCHERS_INSECURE_LOCALHOST: 'true',
      }),
    ).rejects.toThrow(/localhost/);
  });

  it('loads stdio defaults', async () => {
    const config = await loadConfig('stdio', { COUCHERS_API_KEY: 'secret-key' });
    expect(config.toolsets).toEqual(['profiles', 'inbox', 'events']);
    expect(config.enableMessages).toBe(false);
    expect(config.grpcTarget).toBe('api.couchers.org:8443');
  });
});

describe('rate limiter', () => {
  it('enforces per-tool limits', async () => {
    const limiter = new RateLimiter({ perToolPerMinute: 1, aggregatePerMinute: 10, maxConcurrency: 3 });
    const release = await limiter.acquire('couchers_ping');
    release();
    await expect(limiter.acquire('couchers_ping')).rejects.toBeInstanceOf(RateLimitExceededError);
  });
});

describe('metadata', () => {
  it('sets bearer auth and never cookies', () => {
    const metadata = createCallMetadata('abc');
    expect(metadata.get('authorization')[0]).toBe('Bearer abc');
    expect(metadata.get('cookie')).toHaveLength(0);
    const bad = new Metadata();
    bad.set('cookie', 'couchers-sesh=1');
    expect(() => assertNoCookie(bad)).toThrow(/Cookie/);
  });
});

describe('scope probe', () => {
  it('passes only on PERMISSION_DENIED and aborts on OK', async () => {
    const allowlist = loadAllowlist(false);
    const rateLimiter = new RL({ perToolPerMinute: 20, aggregatePerMinute: 60, maxConcurrency: 3 });

    await expect(
      probeUnrestrictedKey({
        clients: {
          blocking: {
            getBlockedUsers: (
              _req: unknown,
              _md: unknown,
              _opts: unknown,
              cb: (err: { code: number } | null, res: unknown) => void,
            ) => cb({ code: status.PERMISSION_DENIED }, null),
          },
        } as never,
        apiKey: 'k',
        allowlist,
        rateLimiter,
      }),
    ).resolves.toBeUndefined();

    await expect(
      probeUnrestrictedKey({
        clients: {
          blocking: {
            getBlockedUsers: (
              _req: unknown,
              _md: unknown,
              _opts: unknown,
              cb: (err: null, res: unknown) => void,
            ) => cb(null, { blockedUsers: [] }),
          },
        } as never,
        apiKey: 'k',
        allowlist,
        rateLimiter,
      }),
    ).rejects.toBeInstanceOf(UnrestrictedKeyError);
  });
});

describe('runtime helper', () => {
  it('installs a test runtime', () => {
    const runtime = installRuntime({});
    expect(runtime.config.apiKey).toBe('test-api-key');
  });
});
