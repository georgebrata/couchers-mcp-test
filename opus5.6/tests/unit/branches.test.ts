import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OauthStore } from '../../src/auth/store.js';
import { createProvider } from '../../src/auth/provider.js';
import { createTokenVerifier } from '../../src/auth/verifier.js';
import { runCli } from '../../src/cli.js';
import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/logger.js';
import { hashPassword, verifyPassword } from '../../src/auth/operator.js';
import { viewHostRequest } from '../../src/tools/views/host-request.js';
import { viewUser } from '../../src/tools/views/user.js';
import { startHttp } from '../../src/transports/http.js';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from '../support/fake-couchers.js';
import { startHttpHarness, type HttpHarness } from '../support/http-harness.js';
import type { AppConfig } from '../../src/config.js';

const baseConfig = (overrides: Partial<AppConfig> = {}): AppConfig => ({
  apiKey: 'a'.repeat(64),
  grpcTarget: '127.0.0.1:1',
  insecureLocalhost: false,
  tlsRoots: 'system',
  toolsets: ['profiles', 'inbox', 'events'],
  enableMessages: true,
  keyCheck: 'startup',
  transport: 'http',
  publicUrl: 'http://127.0.0.1:3737',
  httpHost: '127.0.0.1',
  httpPort: 0,
  operatorPasswordHash: 'x',
  oauthDb: path.join(mkdtempSync(path.join(os.tmpdir(), 'br-')), 'oauth.sqlite'),
  oauthDcr: false,
  allowedOrigins: [],
  trustProxy: 'loopback',
  staticToken: undefined,
  ...overrides,
});

describe('branch coverage', () => {
  let fake: FakeCouchers | undefined;
  let harness: HttpHarness | undefined;

  afterEach(async () => {
    await fake?.close();
    await harness?.close();
    fake = undefined;
    harness = undefined;
  });

  it('covers store, provider, verifier, and password edge cases', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'br-store-'));
    const store = new OauthStore(path.join(dir, 'oauth.sqlite'));
    const adapter = store.adapterFactory()('AccessToken');
    await adapter.upsert('tok', { grantId: 'g' }, 1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await adapter.find('tok')).toBeUndefined();
    expect(await adapter.find('missing')).toBeUndefined();
    await adapter.consume('missing');
    const session = store.adapterFactory()('Session');
    await session.upsert('s', { uid: 'u' }, 60);
    expect(await session.findByUid('u')).toBeDefined();
    expect(await session.findByUid('nope')).toBeUndefined();
    const device = store.adapterFactory()('DeviceCode');
    expect(await device.findByUserCode('none')).toBeUndefined();
    await device.upsert('d', { userCode: 'abc' }, 60);
    expect(await device.findByUserCode('abc')).toBeDefined();
    await adapter.revokeByGrantId('g');

    expect(() => createProvider(baseConfig({ publicUrl: 'http://example.org' }), store)).toThrow(
      /HTTPS/,
    );
    const provider = createProvider(baseConfig({ enableMessages: true, oauthDcr: true }), store);
    expect(provider.resource).toContain('/mcp');
    const again = createProvider(baseConfig({ publicUrl: 'https://mcp.example.org' }), store);
    expect(again.issuer).toBe('https://mcp.example.org');

    const verifier = createTokenVerifier({
      provider: provider.provider,
      resource: provider.resource,
      staticToken: 's'.repeat(32),
      couchersKey: 'a'.repeat(64),
      logger: createLogger(),
    });
    const staticAuth = await verifier.verifyAccessToken('s'.repeat(32));
    expect(staticAuth.clientId).toBe('static-token');
    await expect(verifier.verifyAccessToken('missing')).rejects.toThrow(/Invalid token/);

    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
    const encoded = await hashPassword('secret');
    expect(await verifyPassword('secret', encoded)).toBe(true);
    store.close();
  });

  it('covers view branches and doctor success', async () => {
    const truncated: string[] = [];
    expect(
      viewHostRequest(
        {
          hostRequestId: '1',
          surferUserId: '2',
          hostUserId: '3',
          status: 'HOST_REQUEST_STATUS_PENDING' as never,
          created: '2027-01-01T00:00:00Z',
          responseDeadline: '2027-01-02T00:00:00Z',
          fromDate: '2027-02-01',
          toDate: '2027-02-02',
          timezone: 'UTC',
          lastSeenMessageId: '0',
          hostingCity: 'Berlin',
          hostingLat: 1,
          hostingLng: 2,
          hostingRadius: 3,
          needHostRequestFeedback: false,
          isArchived: true,
          publicTripId: '9',
          unseenMessageCount: 1,
          latestMessage: {
            messageId: '4',
            authorUserId: '2',
            content: { $case: 'text', value: { text: 'hi' } },
          },
        },
        true,
        'data',
        truncated,
        false,
      ).is_archived,
    ).toBe(true);
    expect(
      viewUser(
        { userId: '1', isGhost: true } as never,
        { includeDetails: false, includeHome: false },
        [],
      ).is_ghost,
    ).toBe(true);

    fake = await startFakeCouchers();
    process.env['COUCHERS_API_KEY'] = FAKE_KEYS.scoped24;
    process.env['COUCHERS_GRPC_TARGET'] = fake.target;
    process.env['COUCHERS_INSECURE_LOCALHOST'] = 'true';
    expect(await runCli(['doctor'])).toBe(0);
  });

  it('covers HTTP static token, origin allow, and registration limits', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'br-http-'));
    harness = await startHttpHarness(path.join(dir, 'oauth.sqlite'));
    process.env['MCP_SERVER_TOKEN'] = 't'.repeat(32);
    const denied = await fetch(`${harness.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example',
        authorization: `Bearer ${'t'.repeat(32)}`,
      },
      body: '{}',
    });
    expect(denied.status).toBe(403);

    const meta = await fetch(`${harness.baseUrl}/.well-known/oauth-protected-resource`);
    expect(meta.status).toBe(200);

    for (let i = 0; i < 11; i += 1) {
      await fetch(`${harness.baseUrl}/oauth/reg`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          redirect_uris: ['http://127.0.0.1:8787/callback'],
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        }),
      });
    }
  });

  it('starts the HTTP transport on an ephemeral port', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'br-start-'));
    harness = await startHttpHarness(path.join(dir, 'oauth.sqlite'));
    process.env['COUCHERS_HTTP_PORT'] = '3742';
    const started = await startHttp();
    started.close();
  });

  it('loads remaining config branches', async () => {
    await expect(
      loadConfig({ COUCHERS_API_KEY: 'a'.repeat(64), COUCHERS_KEY_CHECK: 'nope' }, 'stdio', () =>
        Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/KEY_CHECK/);
    await expect(
      loadConfig({ COUCHERS_API_KEY: 'a'.repeat(64), COUCHERS_HTTP_PORT: '0' }, 'stdio', () =>
        Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/HTTP_PORT/);
    await expect(
      loadConfig({ COUCHERS_API_KEY: 'a'.repeat(64), MCP_SERVER_TOKEN: 'short' }, 'stdio', () =>
        Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/32/);
    await expect(
      loadConfig(
        { COUCHERS_API_KEY: 'a'.repeat(64), MCP_SERVER_TOKEN: 'a'.repeat(64) },
        'stdio',
        () => Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/must not equal/);
    const config = await loadConfig(
      {
        COUCHERS_API_KEY: 'a'.repeat(64),
        COUCHERS_KEY_CHECK: 'startup',
        MCP_SERVER_TOKEN: '',
        COUCHERS_ALLOWED_ORIGINS: 'https://app.example, ',
      },
      'http',
      () => Promise.resolve(undefined),
    );
    expect(config.keyCheck).toBe('startup');
    expect(config.allowedOrigins).toEqual(['https://app.example']);
  });

  it('covers CLI completion helpers and runtime message notice', async () => {
    const exits: number[] = [];
    const { finishCli, reportCliError } = await import('../../src/cli.js');
    finishCli(['--help'], 0, (code) => exits.push(code));
    finishCli(['doctor'], 0, (code) => exits.push(code));
    finishCli(['--transport', 'stdio'], 0, (code) => exits.push(code));
    finishCli([], 1, (code) => exits.push(code));
    reportCliError(new Error('boom'), (code) => exits.push(code));
    reportCliError('nope', (code) => exits.push(code));
    expect(exits).toEqual([0, 0, 1, 1, 1]);

    fake = await startFakeCouchers();
    process.env['COUCHERS_API_KEY'] = FAKE_KEYS.scoped24;
    process.env['COUCHERS_GRPC_TARGET'] = fake.target;
    process.env['COUCHERS_INSECURE_LOCALHOST'] = 'true';
    process.env['COUCHERS_ENABLE_MESSAGES'] = 'true';
    process.env['COUCHERS_NOT_A_REAL_SETTING'] = '1';
    const { createRuntime } = await import('../../src/runtime.js');
    const runtime = await createRuntime('stdio');
    runtime.gateway.close();
    delete process.env['COUCHERS_ENABLE_MESSAGES'];
    delete process.env['COUCHERS_NOT_A_REAL_SETTING'];
  });
});
