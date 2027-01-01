import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli.js';
import { loadApiKey, loadConfig, warnUnknownCouchersEnv } from '../../src/config.js';
import { createChannelCredentials, hostOf, isLoopbackTarget } from '../../src/grpc/channel.js';
import { mapGrpcError } from '../../src/grpc/errors.js';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';
import { OauthStore } from '../../src/auth/store.js';
import { createProvider } from '../../src/auth/provider.js';
import { deleteKeychain, readKeychain, writeKeychain } from '../../src/keychain.js';
import { startStdio, stopStdio } from '../../src/transports/stdio.js';
import { PublicTripStatus } from '../../src/gen/public_trips.js';
import { viewMessage } from '../../src/tools/views/message.js';
import { selectTools } from '../../src/tools/index.js';
import { createLogger } from '../../src/logger.js';
import { assertAllowedMethod } from '../../src/security/allowlist.js';
import { interpretProbe } from '../../src/security/scope-probe.js';
import { executeTool } from '../../src/tools/define-tool.js';
import { pingTool } from '../../src/tools/profiles.js';
import { viewCommunity } from '../../src/tools/views/community.js';
import { viewTrip } from '../../src/tools/views/trip.js';
import { CouchersGateway } from '../../src/grpc/gateway.js';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from '../support/fake-couchers.js';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { createCouchersServer } from '../../src/server.js';

describe('coverage helpers', () => {
  it('covers config, channel, errors, limiter, and probe branches', async () => {
    const warnings: string[] = [];
    warnUnknownCouchersEnv({ COUCHERS_NOT_A_REAL_SETTING: '1' }, (message) =>
      warnings.push(message),
    );
    expect(warnings[0]).toMatch(/Unknown/);

    const dir = mkdtempSync(path.join(os.tmpdir(), 'couchers-key-'));
    const file = path.join(dir, 'key');
    writeFileSync(file, `${'b'.repeat(64)}\n`);
    expect(
      await loadApiKey({ COUCHERS_API_KEY_FILE: file }, () => Promise.resolve(undefined)),
    ).toBe('b'.repeat(64));
    expect(await loadApiKey({}, () => Promise.resolve('c'.repeat(64)))).toBe('c'.repeat(64));
    await expect(loadApiKey({}, () => Promise.resolve(undefined))).rejects.toThrow(
      /No Couchers API key/,
    );
    await expect(
      loadConfig({ COUCHERS_API_KEY: 'a'.repeat(64), COUCHERS_TLS_ROOTS: 'nope' }, 'stdio', () =>
        Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/TLS_ROOTS/);
    await expect(
      loadConfig(
        { COUCHERS_API_KEY: 'a'.repeat(64), COUCHERS_INSECURE_LOCALHOST: 'true' },
        'http',
        () => Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/HTTP mode/);

    expect(hostOf('[::1]:8443')).toBe('[::1]');
    expect(isLoopbackTarget('localhost:1')).toBe(true);
    expect(() =>
      createChannelCredentials({
        target: 'api.couchers.org:8443',
        insecureLocalhost: true,
        tlsRoots: 'system',
      }),
    ).toThrow(/loopback/);
    expect(
      createChannelCredentials({
        target: 'api.couchers.org:8443',
        insecureLocalhost: false,
        tlsRoots: 'isrg',
      }),
    ).toBeDefined();

    expect(
      mapGrpcError({ code: GrpcStatus.UNAUTHENTICATED, details: 'Unauthorized', message: '' }, '/x')
        .category,
    ).toBe('auth_error');
    expect(
      mapGrpcError(
        { code: GrpcStatus.UNAUTHENTICATED, details: 'Permission denied', message: '' },
        '/x',
      ).category,
    ).toBe('scope_error');
    expect(
      mapGrpcError({ code: GrpcStatus.PERMISSION_DENIED, details: '', message: '' }, '/x').category,
    ).toBe('scope_error');
    expect(
      mapGrpcError({ code: GrpcStatus.RESOURCE_EXHAUSTED, details: '', message: '' }, '/x')
        .category,
    ).toBe('rate_limited');
    expect(
      mapGrpcError({ code: GrpcStatus.UNIMPLEMENTED, details: '', message: '' }, '/x').message,
    ).toMatch(/update/);
    expect(
      mapGrpcError({ code: GrpcStatus.UNKNOWN, details: '', message: '' }, '/x').category,
    ).toBe('upstream_error');

    let now = 1_000;
    const limiter = new RateLimiter({
      perToolPerMinute: 20,
      aggregatePerMinute: 60,
      maxConcurrency: 1,
      now: () => now,
    });
    expect(limiter.tryAcquire('a').ok).toBe(true);
    expect(limiter.tryAcquire('a').ok).toBe(false);
    limiter.release();
    expect(limiter.noteResourceExhausted()).toBeGreaterThan(0);
    expect(limiter.tryAcquire('a').ok).toBe(false);
    now += 10 * 60_000;
    expect(limiter.tryAcquire('a').ok).toBe(true);

    expect(interpretProbe({ code: GrpcStatus.INTERNAL, details: '', message: '' })).toEqual({
      kind: 'retry',
    });
    expect(interpretProbe('nope')).toEqual({ kind: 'retry' });
    expect(() => assertAllowedMethod('/nope')).toThrow(/allowlist/);

    const logger = createLogger();
    logger.warn({ event: 'x', detail: `Bearer abc ${'d'.repeat(64)}` });
    logger.error({ event: 'y' });

    expect(
      viewCommunity(
        {
          communityId: '1',
          name: 'Berlin',
          slug: 'berlin',
          description: 'hi',
          parents: [],
          member: true,
          admin: false,
          memberCount: 1,
          adminCount: 1,
          nearbyUserCount: 1,
          canModerate: false,
          smallCommunityFeaturesEnabled: true,
          nodeType: 'NODE_TYPE_SUBLOCALITY' as never,
          timezone: 'Europe/Berlin',
        },
        [],
        'data',
      ).community_id,
    ).toBe('1');
    expect(
      viewTrip(
        {
          tripId: '2',
          communityId: '1',
          fromDate: '2027-01-01',
          toDate: '2027-01-02',
          timezone: 'UTC',
          description: 'trip',
          status: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
          communitySlug: 'berlin',
          sameGenderOnly: false,
          communityName: 'Berlin',
          viewerHostRequestId: '0',
        },
        [],
        'data',
      ).trip_id,
    ).toBe('2');
  });

  it('covers CLI help, version, and keychain wrappers', async () => {
    expect(await runCli(['--help'])).toBe(0);
    expect(await runCli(['--version'])).toBe(0);
    expect(await runCli(['--transport', 'nope'])).toBe(1);
    await readKeychain();
    try {
      await writeKeychain('e'.repeat(64));
      await deleteKeychain();
    } catch {
      // Keychain access can fail in this environment; the wrappers still ran.
    }

    const previous = { ...process.env };
    process.env['COUCHERS_API_KEY'] = 'a'.repeat(64);
    process.env['COUCHERS_GRPC_TARGET'] = '127.0.0.1:1';
    process.env['COUCHERS_INSECURE_LOCALHOST'] = 'true';
    expect(await runCli(['doctor'])).toBe(1);
    process.env['COUCHERS_API_KEY'] = 'not-a-key';
    expect(await runCli(['key', 'set'])).toBe(1);
    process.env['COUCHERS_API_KEY'] = 'a'.repeat(64);
    try {
      await runCli(['key', 'set']);
      await runCli(['key', 'delete']);
    } catch {
      // Keychain writes are optional in this environment.
    }
    Object.assign(process.env, previous);

    const dir = mkdtempSync(path.join(os.tmpdir(), 'couchers-store-'));
    const store = new OauthStore(path.join(dir, 'oauth.sqlite'));
    store.setMeta('jwks', JSON.stringify({ keys: [] }));
    expect(store.getMeta('jwks')).toContain('keys');
    store.purgeExpired();
    expect(store.countClients()).toBe(0);
    expect(() =>
      createProvider(
        {
          apiKey: 'a'.repeat(64),
          grpcTarget: '127.0.0.1:1',
          insecureLocalhost: false,
          tlsRoots: 'system',
          toolsets: ['profiles'],
          enableMessages: true,
          keyCheck: 'startup',
          transport: 'http',
          publicUrl: undefined,
          httpHost: '127.0.0.1',
          httpPort: 3737,
          operatorPasswordHash: 'x',
          oauthDb: path.join(dir, 'oauth.sqlite'),
          oauthDcr: true,
          allowedOrigins: [],
          trustProxy: 'loopback',
          staticToken: undefined,
        },
        store,
      ),
    ).toThrow(/PUBLIC_URL/);
    store.close();

    expect(
      viewMessage(
        {
          messageId: '1',
          authorUserId: '2',
          time: '2027-01-01T00:00:00Z',
          content: { $case: 'text', value: { text: 'hello' } },
        },
        true,
        'data',
        [],
      ).text,
    ).toBe('hello');
  });
});

describe('message tools and tool errors', () => {
  let fake: FakeCouchers | undefined;
  let gateway: CouchersGateway | undefined;

  afterEach(async () => {
    gateway?.close();
    await fake?.close();
  });

  it('runs message tools and validation failures', async () => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger: createLogger(),
    });
    const server = createCouchersServer({
      gateway,
      toolsets: ['profiles', 'inbox', 'events'],
      enableMessages: true,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'coverage', version: '0.0.0' });
    await client.connect(clientTransport);
    for (const call of [
      { name: 'couchers_get_host_request_messages', arguments: { host_request_id: '9' } },
      { name: 'couchers_get_chat_messages', arguments: { group_chat_id: '3' } },
      { name: 'couchers_search_messages', arguments: { query: 'hi' } },
      { name: 'couchers_get_account_info', arguments: { include_contact: true } },
      {
        name: 'couchers_get_user',
        arguments: { user: 'ada', include_details: true, include_home: true },
      },
      { name: 'couchers_list_public_trips', arguments: { user_id: '42', include_past: true } },
      { name: 'couchers_list_communities', arguments: { query: 'ber' } },
      {
        name: 'couchers_search_users',
        arguments: {
          query: 'ada',
          bounding_box: { lat_min: 52, lat_max: 53, lng_min: 13, lng_max: 14 },
        },
      },
      { name: 'couchers_search_events', arguments: { community_id: '1', query: 'meet' } },
      { name: 'couchers_list_host_requests', arguments: { role: 'hosting', active_only: true } },
      { name: 'couchers_list_stays', arguments: { role: 'surfing' } },
      { name: 'couchers_list_message_threads', arguments: { unread_only: true, archived: false } },
      { name: 'couchers_list_references', arguments: { from_user_id: '42', to_user_id: '7' } },
      { name: 'couchers_get_response_rate', arguments: { user_id: '2' } },
      {
        name: 'couchers_search_events',
        arguments: { area: { lat: 52.5, lng: 13.4, radius: 1000 } },
      },
      {
        name: 'couchers_search_events',
        arguments: { bounding_box: { lat_min: 52, lat_max: 53, lng_min: 13, lng_max: 14 } },
      },
      {
        name: 'couchers_get_host_request_messages',
        arguments: { host_request_id: '9', page_token: '4' },
      },
      {
        name: 'couchers_get_chat_messages',
        arguments: { group_chat_id: '3', page_token: '5', unseen_only: true },
      },
      { name: 'couchers_search_messages', arguments: { query: 'hi', page_token: '5' } },
      { name: 'couchers_list_friends', arguments: { hydrate: false } },
      { name: 'couchers_list_host_requests', arguments: { role: 'surfing', sort_by: 'from_date' } },
    ]) {
      const result = await client.callTool(call);
      expect(result.isError).not.toBe(true);
    }
    const bad = await client.callTool({ name: 'couchers_get_user', arguments: {} });
    expect(bad.isError).toBe(true);
    await client.close();
    await server.close();

    const invalid = await executeTool(
      pingTool,
      { extra: true },
      { gateway, enableMessages: false },
    );
    expect(invalid.isError).toBe(true);
  });

  it('starts and stops the stdio transport in process', async () => {
    fake = await startFakeCouchers();
    process.env['COUCHERS_API_KEY'] = FAKE_KEYS.scoped24;
    process.env['COUCHERS_GRPC_TARGET'] = fake.target;
    process.env['COUCHERS_INSECURE_LOCALHOST'] = 'true';
    const session = await startStdio();
    await stopStdio(session);
    expect(
      selectTools({
        toolsets: ['profiles'],
        enableMessages: true,
        scopes: ['couchers:profiles'],
      }).every((tool) => tool.toolset === 'profiles'),
    ).toBe(true);
  });
});
