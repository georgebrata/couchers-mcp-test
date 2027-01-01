import { status as GrpcStatus } from '@grpc/grpc-js';
import { afterEach, describe, expect, it } from 'vitest';
import { CouchersGateway } from '../../src/grpc/gateway.js';
import { CouchersCallError } from '../../src/grpc/errors.js';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';
import { createLogger } from '../../src/logger.js';
import { interpretProbe } from '../../src/security/scope-probe.js';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from '../support/fake-couchers.js';

const logger = createLogger();

describe('scope probe interpretation', () => {
  it('passes a restricted key', () => {
    expect(
      interpretProbe({ code: GrpcStatus.PERMISSION_DENIED, details: 'Permission denied' }),
    ).toEqual({
      kind: 'pass',
    });
  });

  it('rejects an unrestricted key that succeeds', () => {
    expect(interpretProbe(undefined)).toEqual({ kind: 'unrestricted' });
  });

  it('rejects an unrestricted key on a jailed account', () => {
    expect(
      interpretProbe({
        code: GrpcStatus.UNAUTHENTICATED,
        details: 'Permission denied',
        message: '',
      }),
    ).toEqual({ kind: 'unrestricted' });
  });

  it('maps a bad key to auth_error', () => {
    expect(
      interpretProbe({ code: GrpcStatus.UNAUTHENTICATED, details: 'Unauthorized', message: '' }),
    ).toEqual({
      kind: 'auth_error',
    });
  });
});

describe('gateway against the fake Couchers server', () => {
  let fake: FakeCouchers | undefined;
  let gateway: CouchersGateway | undefined;

  afterEach(async () => {
    gateway?.close();
    await fake?.close();
    fake = undefined;
    gateway = undefined;
  });

  const connect = async (apiKey: string): Promise<CouchersGateway> => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey,
      keyCheck: 'first-call',
      logger,
    });
    return gateway;
  };

  it('pings with a 24-method key after the probe passes', async () => {
    const client = await connect(FAKE_KEYS.scoped24);
    const response = await client.call<Record<string, never>, { unseenMessageCount: number }>(
      '/org.couchers.api.core.API/Ping',
      {},
      'couchers_ping',
    );
    expect(response.unseenMessageCount).toBe(1);
    expect(fake?.calls).toContain('/org.couchers.blocking.Blocking/GetBlockedUsers');
  });

  it('refuses an unrestricted key', async () => {
    const client = await connect(FAKE_KEYS.unrestricted);
    await expect(
      client.call('/org.couchers.api.core.API/Ping', {}, 'couchers_ping'),
    ).rejects.toMatchObject({
      failure: { category: 'scope_error' },
    });
  });

  it('refuses a jailed unrestricted key', async () => {
    const client = await connect(FAKE_KEYS.jailed);
    await expect(
      client.call('/org.couchers.api.core.API/Ping', {}, 'couchers_ping'),
    ).rejects.toMatchObject({
      failure: { category: 'scope_error' },
    });
  });

  it('maps an expired key to auth_error', async () => {
    const client = await connect(FAKE_KEYS.expired);
    await expect(
      client.call('/org.couchers.api.core.API/Ping', {}, 'couchers_ping'),
    ).rejects.toMatchObject({
      failure: { category: 'auth_error' },
    });
  });

  it('retries a transient UNAVAILABLE once', async () => {
    const client = await connect(FAKE_KEYS.scoped24);
    fake?.failNext.set('/org.couchers.api.core.API/Ping', {
      code: GrpcStatus.UNAVAILABLE,
      details: 'down',
      times: 1,
    });
    const response = await client.call<Record<string, never>, { unseenMessageCount: number }>(
      '/org.couchers.api.core.API/Ping',
      {},
      'couchers_ping',
    );
    expect(response.unseenMessageCount).toBe(1);
  });

  it('does not retry trip UNAVAILABLE', async () => {
    const client = await connect(FAKE_KEYS.scoped24);
    fake?.failNext.set('/org.couchers.api.public_trips.PublicTrips/ListPublicTrips', {
      code: GrpcStatus.UNAVAILABLE,
      details: 'disabled',
      times: 2,
    });
    await expect(
      client.call(
        '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
        { communityId: '1', pageSize: 10, pageToken: '' },
        'couchers_list_public_trips',
      ),
    ).rejects.toBeInstanceOf(CouchersCallError);
    const tripCalls = fake?.calls.filter((call) => call.endsWith('/ListPublicTrips')) ?? [];
    expect(tripCalls).toHaveLength(1);
  });

  it('refuses methods outside the allowlist before calling Couchers', async () => {
    const client = await connect(FAKE_KEYS.scoped24);
    await expect(
      client.call('/org.couchers.api.core.API/UpdateProfile', {}, 'couchers_ping'),
    ).rejects.toThrow(/allowlist/);
  });

  it('enforces the client-side rate limit', async () => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger,
      limiter: new RateLimiter({ perToolPerMinute: 1, aggregatePerMinute: 10, maxConcurrency: 3 }),
    });
    await gateway.call('/org.couchers.api.core.API/Ping', {}, 'couchers_ping');
    await expect(
      gateway.call('/org.couchers.api.core.API/Ping', {}, 'couchers_ping'),
    ).rejects.toMatchObject({
      failure: { category: 'rate_limited' },
    });
  });
});
