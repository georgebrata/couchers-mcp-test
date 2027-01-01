import { mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { status as GrpcStatus } from '@grpc/grpc-js';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createProvider } from '../../src/auth/provider.js';
import { consentPage, loginPage } from '../../src/auth/pages.js';
import { LoginLimiter, verifyPassword } from '../../src/auth/operator.js';
import { OauthStore } from '../../src/auth/store.js';
import { createTokenVerifier } from '../../src/auth/verifier.js';
import { runCli } from '../../src/cli.js';
import { loadApiKey, loadConfig } from '../../src/config.js';
import { CouchersCallError, isRetryableTransport, mapGrpcError } from '../../src/grpc/errors.js';
import { CouchersGateway } from '../../src/grpc/gateway.js';
import { hostOf, createChannelCredentials } from '../../src/grpc/channel.js';
import { methodDefinition } from '../../src/grpc/methods.js';
import { createLogger } from '../../src/logger.js';
import { serverFromRuntime, createRuntime } from '../../src/runtime.js';
import { wrapEnvelope, pageFromToken } from '../../src/security/envelope.js';
import { cleanOptional } from '../../src/security/sanitize.js';
import { interpretProbe } from '../../src/security/scope-probe.js';
import { executeTool } from '../../src/tools/define-tool.js';
import { selectTools } from '../../src/tools/index.js';
import { parseToolsets } from '../../src/tools/toolsets.js';
import {
  getLiteUsersTool,
  listFriendRequestsTool,
  listFriendsTool,
  listPendingReferencesTool,
  listReferencesTool,
  pingTool,
  searchUsersTool,
} from '../../src/tools/profiles.js';
import {
  getHostRequestTool,
  getResponseRateTool,
  listHostRequestsTool,
  listMessageThreadsTool,
  listNotificationsTool,
  listStaysTool,
} from '../../src/tools/inbox.js';
import {
  getChatMessagesTool,
  getHostRequestMessagesTool,
  searchMessagesTool,
} from '../../src/tools/messages.js';
import {
  getEventTool,
  listCommunitiesTool,
  listPublicTripsTool,
  searchEventsTool,
} from '../../src/tools/events.js';
import { viewEvent } from '../../src/tools/views/event.js';
import { viewHostRequest } from '../../src/tools/views/host-request.js';
import { viewMessage } from '../../src/tools/views/message.js';
import { viewUser } from '../../src/tools/views/user.js';
import { createCouchersServer } from '../../src/server.js';
import { createHttpApp } from '../../src/transports/http.js';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from '../support/fake-couchers.js';
import { makeCert, pkcePair, startHttpHarness, type HttpHarness } from '../support/http-harness.js';
import type { CouchersGateway as Gateway } from '../../src/grpc/gateway.js';

class CookieJar {
  private readonly cookies = new Map<string, string>();

  absorb(response: Response): void {
    for (const item of response.headers.getSetCookie()) {
      const pair = item.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq > 0) {
        this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    }
  }

  header(): string {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

const stubGateway = (impl: (method: string, request: unknown) => unknown): Gateway =>
  ({
    call: (method: string, request: unknown) => Promise.resolve(impl(method, request)),
  }) as unknown as Gateway;

describe('remaining coverage', () => {
  let fake: FakeCouchers | undefined;
  let gateway: CouchersGateway | undefined;
  let harness: HttpHarness | undefined;
  const previousEnv = { ...process.env };

  afterEach(async () => {
    gateway?.close();
    await fake?.close();
    await harness?.close();
    gateway = undefined;
    fake = undefined;
    harness = undefined;
    for (const key of Object.keys(process.env)) {
      if (!(key in previousEnv)) {
        delete process.env[key];
      }
    }
    Object.assign(process.env, previousEnv);
  });

  it('covers remaining unit branches', async () => {
    expect(hostOf('[::1')).toBe('[::1');
    expect(hostOf('localhost')).toBe('localhost');
    const previousCa = process.env['NODE_EXTRA_CA_CERTS'];
    process.env['NODE_EXTRA_CA_CERTS'] = path.join(os.tmpdir(), 'missing-ca.pem');
    expect(
      createChannelCredentials({
        target: 'api.couchers.org:8443',
        insecureLocalhost: false,
        tlsRoots: 'system',
      }),
    ).toBeDefined();
    if (previousCa === undefined) {
      delete process.env['NODE_EXTRA_CA_CERTS'];
    } else {
      process.env['NODE_EXTRA_CA_CERTS'] = previousCa;
    }

    expect(
      mapGrpcError({ code: GrpcStatus.INVALID_ARGUMENT, details: '', message: '' }, '/x').message,
    ).toMatch(/rejected/);
    expect(isRetryableTransport('nope', '/x')).toBe(false);
    expect(isRetryableTransport({ code: GrpcStatus.NOT_FOUND }, '/x')).toBe(false);
    expect(
      interpretProbe({
        code: GrpcStatus.UNAUTHENTICATED,
        details: '',
        message: 'Permission denied',
      }),
    ).toEqual({ kind: 'unrestricted' });

    expect(() => methodDefinition('/missing')).toThrow(/No generated/);
    expect(pageFromToken('abc')).toEqual({ next_page_token: 'abc', has_more: true });
    expect(
      wrapEnvelope({ data: { ok: true }, truncated_fields: ['data.about_me'] }).truncated_fields,
    ).toEqual(['data.about_me']);
    const truncated: string[] = [];
    expect(cleanOptional('x'.repeat(700), 'list', 'data.city', truncated)).toHaveLength(600);
    expect(truncated).toEqual(['data.city']);

    expect(parseToolsets('profiles,profiles,events')).toEqual(['profiles', 'events']);
    expect(
      selectTools({
        toolsets: ['profiles', 'inbox'],
        enableMessages: true,
        scopes: ['couchers:profiles'],
      }).every((tool) => tool.toolset === 'profiles'),
    ).toBe(true);
    expect(
      selectTools({
        toolsets: ['inbox'],
        enableMessages: true,
        scopes: ['couchers:inbox'],
      }).some((tool) => tool.needsMessages === true),
    ).toBe(false);

    expect(await verifyPassword('x', 'scrypt$1$1$1')).toBe(false);
    let now = 1_000;
    const limiter = new LoginLimiter(() => now);
    limiter.fail('1.1.1.1');
    now += 16 * 60_000;
    expect(limiter.allow('1.1.1.1')).toBe(true);
    limiter.fail('1.1.1.1');
    limiter.succeed('1.1.1.1');

    expect(loginPage({ csrf: 'abc', error: 'Wrong <password>' })).toContain(
      'Wrong &lt;password&gt;',
    );
    const consent = consentPage({
      csrf: 'abc',
      clientName: 'Remote',
      clientIdHost: 'app.example',
      redirectHost: 'app.example',
      localhostRedirect: false,
      messagesEnabled: true,
      scopes: ['couchers:profiles', 'couchers:messages'],
    });
    expect(consent).toContain('couchers:messages');
    expect(consent).not.toContain('localhost');

    const dir = mkdtempSync(path.join(os.tmpdir(), 'remain-key-'));
    const badFile = path.join(dir, 'bad-key');
    writeFileSync(badFile, 'not-a-key\n');
    await expect(
      loadApiKey({ COUCHERS_API_KEY: 'zz' }, () => Promise.resolve(undefined)),
    ).rejects.toThrow(/64-character/);
    await expect(
      loadApiKey({ COUCHERS_API_KEY_FILE: badFile }, () => Promise.resolve(undefined)),
    ).rejects.toThrow(/64-character/);
    await expect(
      loadConfig(
        { COUCHERS_API_KEY: 'a'.repeat(64), COUCHERS_ENABLE_WRITES: 'true' },
        'stdio',
        () => Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/Write tools/);

    expect(
      viewEvent(
        {
          eventId: '3',
          isNext: true,
          isCancelled: false,
          isDeleted: false,
          title: 'Meetup',
          slug: 'meetup',
          content: 'Bring snacks',
          photoUrl: '',
          photoKey: '',
          timezone: 'UTC',
          startTime: '2027-02-01T18:00:00Z',
          endTime: '2027-02-01T20:00:00Z',
          attendanceState: 'ATTENDANCE_STATE_NOT_GOING',
          organizer: false,
          subscriber: false,
          goingCount: 1,
          organizerCount: 1,
          subscriberCount: 1,
          creatorUserId: '42',
          canEdit: false,
          canModerate: false,
          communityInviteRequested: false,
        } as never,
        [],
        'data',
        'record',
      ).start_time,
    ).toBe('2027-02-01T18:00:00Z');
    expect(
      viewEvent(
        {
          eventId: '3',
          isNext: true,
          isCancelled: false,
          isDeleted: false,
          title: 'Meetup',
          slug: 'meetup',
          content: 'Bring snacks',
          photoUrl: '',
          photoKey: '',
          timezone: 'UTC',
          startTime: '2027-02-01T18:00:00.000Z',
          endTime: '2027-02-01T20:00:00.000Z',
          attendanceState: 'ATTENDANCE_STATE_NOT_GOING',
          organizer: false,
          subscriber: false,
          goingCount: 1,
          organizerCount: 1,
          subscriberCount: 1,
          creatorUserId: '42',
          canEdit: false,
          canModerate: false,
          communityInviteRequested: false,
        } as never,
        [],
        'data',
        'record',
      ).end_time,
    ).toBe('2027-02-01T20:00:00.000Z');
    expect(
      viewUser(
        {
          userId: '42',
          isGhost: false,
          username: 'ada',
          name: 'Ada',
          city: 'Berlin',
          joined: '2020-01-01T00:00:00Z',
          lastActive: '2027-01-01T00:00:00Z',
        } as never,
        { includeDetails: false, includeHome: false },
        [],
      ).joined,
    ).toBe('2020-01-01T00:00:00Z');
    expect(viewMessage({ messageId: '1', authorUserId: '2' }, true, 'data', []).kind).toBe(
      'unknown',
    );
    expect(
      viewHostRequest(
        {
          hostRequestId: '1',
          surferUserId: '2',
          hostUserId: '3',
          status: 'HOST_REQUEST_STATUS_PENDING' as never,
          fromDate: '2027-02-01',
          toDate: '2027-02-02',
          timezone: 'UTC',
          lastSeenMessageId: '0',
          hostingCity: 'Berlin',
          hostingLat: 1,
          hostingLng: 2,
          hostingRadius: 3,
          needHostRequestFeedback: false,
          isArchived: false,
          unseenMessageCount: 0,
        },
        false,
        'data',
        [],
        true,
      ).is_archived,
    ).toBeUndefined();
  });

  it('covers tool mapping branches against the fake server', async () => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger: createLogger(),
    });
    const ctx = { gateway, enableMessages: true };
    const ping = (await pingTool.run({}, ctx)).data as { user_id?: string };
    expect(ping.user_id).toBe('42');
    expect(
      ((await getLiteUsersTool.run({ users: ['42', 'missing'] }, ctx)).data as { users: unknown[] })
        .users,
    ).toHaveLength(2);
    expect(
      (await listFriendsTool.run({ hydrate: true }, ctx)).data as {
        users?: { user_id: string }[];
      },
    ).toMatchObject({ users: [{ user_id: '42' }] });
    expect(
      ((await listFriendRequestsTool.run({}, ctx)).data as { sent: unknown[] }).sent,
    ).toHaveLength(1);
    const searched = await executeTool(searchUsersTool, { query: 'ada' }, ctx);
    expect(searched.isError).not.toBe(true);
    expect((searched.structuredContent as { data: { users: unknown[] } }).data.users).toHaveLength(
      1,
    );
    expect(
      (
        (await listReferencesTool.run({ to_user_id: '42', page_size: 20, page_token: '' }, ctx))
          .data as { references: unknown[] }
      ).references,
    ).toHaveLength(2);
    expect(
      ((await listPendingReferencesTool.run({}, ctx)).data as { pending: unknown[] }).pending,
    ).toHaveLength(2);
    expect(
      (
        (await listHostRequestsTool.run({ role: 'any', page_size: 20, page_token: '' }, ctx))
          .data as { host_requests: unknown[] }
      ).host_requests,
    ).toHaveLength(1);
    expect(
      (
        (await getHostRequestTool.run({ host_request_id: '9' }, ctx)).data as {
          host_request_id: string;
        }
      ).host_request_id,
    ).toBe('9');
    expect(
      (
        (await listStaysTool.run({ role: 'hosting', page_size: 20, page_token: '' }, ctx)).data as {
          stays: unknown[];
        }
      ).stays,
    ).toHaveLength(1);
    expect(
      ((await getResponseRateTool.run({ user_id: '3' }, ctx)).data as { band: string }).band,
    ).toBe('some');
    const threads = await executeTool(listMessageThreadsTool, {}, ctx);
    expect(threads.isError).not.toBe(true);
    expect(
      (threads.structuredContent as { data: { threads: { kind: string }[] } }).data.threads.map(
        (thread) => thread.kind,
      ),
    ).toEqual(['group_chat', 'group_chat', 'host_request', 'host_request']);
    const unknownThread = await listMessageThreadsTool.run(
      { categories: [], unread_only: false, page_size: 20, page_token: '' },
      {
        gateway: stubGateway(() => ({
          threads: [{ thread: undefined }],
          nextPageToken: '',
        })),
        enableMessages: false,
      },
    );
    expect((unknownThread.data as { threads: { kind: string }[] }).threads[0]?.kind).toBe(
      'unknown',
    );
    const notes = await executeTool(listNotificationsTool, {}, ctx);
    expect(
      (notes.structuredContent as { data: { notifications: unknown[] } }).data.notifications,
    ).toHaveLength(3);
    const hostMessages = await executeTool(
      getHostRequestMessagesTool,
      { host_request_id: '9' },
      ctx,
    );
    expect(
      (hostMessages.structuredContent as { page?: { has_more: boolean } }).page?.has_more,
    ).toBe(true);
    const chatMessages = await executeTool(getChatMessagesTool, { group_chat_id: '3' }, ctx);
    expect(
      (chatMessages.structuredContent as { page?: { has_more: boolean } }).page?.has_more,
    ).toBe(true);
    const foundMessages = await executeTool(searchMessagesTool, { query: 'hi' }, ctx);
    expect(
      (foundMessages.structuredContent as { data: { results: unknown[] } }).data.results,
    ).toHaveLength(2);
    expect(
      (
        (await searchEventsTool.run({ page_size: 10, page_token: '' }, ctx)).data as {
          events: unknown[];
        }
      ).events,
    ).toHaveLength(1);
    expect(
      ((await getEventTool.run({ event_id: '3' }, ctx)).data as { start_time?: string }).start_time,
    ).toMatch(/^2027-02-01T18:00:00/);
    expect(
      (
        (await listPublicTripsTool.run({ community_id: '1', page_size: 20, page_token: '' }, ctx))
          .data as { trips: unknown[] }
      ).trips,
    ).toHaveLength(1);
    expect(
      (
        (await listPublicTripsTool.run({ user_id: '42', page_size: 20, page_token: '' }, ctx))
          .data as { trips: unknown[] }
      ).trips,
    ).toHaveLength(1);
    expect(
      (
        (await listCommunitiesTool.run({ user_id: '42', page_size: 20, page_token: '' }, ctx))
          .data as { communities: unknown[] }
      ).communities,
    ).toHaveLength(1);

    const pingMissingUser = await pingTool.run(
      {},
      {
        gateway: stubGateway(() => ({
          unseenMessageCount: 0,
          unseenNotificationCount: 0,
          pendingFriendRequestCount: 0,
        })),
        enableMessages: false,
      },
    );
    expect((pingMissingUser.data as { user_id?: string }).user_id).toBeUndefined();

    const callError = await executeTool(
      pingTool,
      {},
      {
        gateway: stubGateway(() => {
          throw new CouchersCallError({
            category: 'not_found',
            message: 'missing',
            retryable: false,
          });
        }),
        enableMessages: false,
      },
    );
    expect(callError.isError).toBe(true);
    const unexpected = await executeTool(
      pingTool,
      {},
      {
        gateway: stubGateway(() => {
          throw new Error('boom');
        }),
        enableMessages: false,
      },
    );
    expect(unexpected.isError).toBe(true);

    const server = createCouchersServer({
      gateway,
      toolsets: ['profiles'],
      enableMessages: false,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'remaining', version: '0.0.0' });
    await client.connect(clientTransport);
    const listed = await client.listTools();
    expect(listed.tools.every((tool) => tool.name.startsWith('couchers_'))).toBe(true);
    await client.close();
    await server.close();
  });

  it('covers gateway abort, resource exhaustion, and runtime scopes', async () => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger: createLogger(),
    });
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      gateway.call('/org.couchers.api.core.API/Ping', {}, 'couchers_ping', aborted.signal),
    ).rejects.toBeInstanceOf(CouchersCallError);

    const later = new AbortController();
    const pending = gateway.call(
      '/org.couchers.api.core.API/Ping',
      {},
      'couchers_ping',
      later.signal,
    );
    later.abort();
    await pending.catch(() => undefined);

    gateway.close();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger: createLogger(),
    });
    fake.failNext.set('/org.couchers.api.core.API/Ping', {
      code: GrpcStatus.RESOURCE_EXHAUSTED,
      details: 'slow down',
      times: 1,
    });
    await expect(
      gateway.call('/org.couchers.api.core.API/Ping', {}, 'couchers_ping'),
    ).rejects.toMatchObject({ failure: { category: 'rate_limited' } });

    process.env['COUCHERS_API_KEY'] = FAKE_KEYS.scoped24;
    process.env['COUCHERS_GRPC_TARGET'] = fake.target;
    process.env['COUCHERS_INSECURE_LOCALHOST'] = 'true';
    const runtime = await createRuntime('stdio');
    expect(serverFromRuntime(runtime)).toBeDefined();
    runtime.gateway.close();
  });

  it('covers HTTP startup failures, OAuth edge cases, and consent branches', async () => {
    process.env['NODE_USE_ENV_PROXY'] = '1';
    await expect(createHttpApp()).rejects.toThrow(/NODE_USE_ENV_PROXY/);
    delete process.env['NODE_USE_ENV_PROXY'];

    const tls = makeCert();
    fake = await startFakeCouchers({ key: tls.key, cert: tls.cert });
    process.env['NODE_EXTRA_CA_CERTS'] = tls.certPath;
    process.env['COUCHERS_API_KEY'] = FAKE_KEYS.scoped24;
    process.env['COUCHERS_GRPC_TARGET'] = fake.target;
    process.env['COUCHERS_INSECURE_LOCALHOST'] = 'false';
    process.env['COUCHERS_KEY_CHECK'] = 'startup';
    delete process.env['COUCHERS_PUBLIC_URL'];
    delete process.env['COUCHERS_OPERATOR_PASSWORD_HASH'];
    await expect(createHttpApp()).rejects.toThrow(/PUBLIC_URL/);

    const dir = mkdtempSync(path.join(os.tmpdir(), 'remain-http-'));
    process.env['COUCHERS_ENABLE_MESSAGES'] = 'true';
    process.env['COUCHERS_TRUST_PROXY'] = 'false';
    process.env['MCP_SERVER_TOKEN'] = 't'.repeat(32);
    process.env['COUCHERS_ALLOWED_ORIGINS'] = 'https://app.example';
    harness = await startHttpHarness(path.join(dir, 'oauth.sqlite'));
    const { baseUrl, password } = harness;

    const allowed = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        origin: 'https://app.example',
        authorization: `Bearer ${'t'.repeat(32)}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'remain', version: '0.0.0' },
        },
      }),
    });
    expect(allowed.status).toBe(200);

    const meta = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`);
    const metadata = (await meta.json()) as { scopes_supported: string[] };
    expect(metadata.scopes_supported).toContain('couchers:messages');

    const store = new OauthStore(path.join(dir, 'oauth.sqlite'));
    const provider = createProvider(
      {
        apiKey: 'a'.repeat(64),
        grpcTarget: '127.0.0.1:1',
        insecureLocalhost: false,
        tlsRoots: 'system',
        toolsets: ['profiles', 'inbox', 'events'],
        enableMessages: true,
        keyCheck: 'startup',
        transport: 'http',
        publicUrl: 'http://localhost:3737',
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
    );
    const verifier = createTokenVerifier({
      provider: provider.provider,
      resource: provider.resource,
      staticToken: undefined,
      couchersKey: 'a'.repeat(64),
      logger: createLogger(),
    });
    await expect(verifier.verifyAccessToken('missing-token')).rejects.toThrow(/Invalid token/);
    store.close();

    const jar = new CookieJar();
    const registration = await fetch(`${baseUrl}/oauth/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['https://app.example/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    });
    expect([201, 400]).toContain(registration.status);

    const localReg = await fetch(`${baseUrl}/oauth/reg`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        redirect_uris: ['http://127.0.0.1:8787/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    });
    const client = (await localReg.json()) as { client_id: string };
    const { challenge } = pkcePair();
    const authorize = new URL(`${baseUrl}/oauth/auth`);
    authorize.searchParams.set('client_id', client.client_id);
    authorize.searchParams.set('redirect_uri', 'http://127.0.0.1:8787/callback');
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('scope', 'openid couchers:profiles offline_access');
    authorize.searchParams.set('code_challenge', challenge);
    authorize.searchParams.set('code_challenge_method', 'S256');
    authorize.searchParams.set('resource', `${baseUrl}/mcp`);
    const first = await fetch(authorize, { redirect: 'manual' });
    jar.absorb(first);
    const loginUrl = new URL(first.headers.get('location') ?? '', baseUrl);
    const loginPageResponse = await fetch(loginUrl, { headers: { cookie: jar.header() } });
    jar.absorb(loginPageResponse);
    const csrf = /name="csrf" value="([^"]+)"/.exec(await loginPageResponse.text())?.[1] ?? '';

    const badOrigin = await fetch(loginUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: jar.header(),
        origin: 'https://evil.example',
      },
      body: new URLSearchParams({ csrf, password }),
    });
    expect(badOrigin.status).toBe(403);

    const badCsrf = await fetch(loginUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: jar.header(),
        origin: baseUrl,
      },
      body: new URLSearchParams({ csrf: 'nope', password }),
    });
    expect(badCsrf.status).toBe(403);

    const login = await fetch(loginUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: jar.header(),
        origin: baseUrl,
      },
      body: new URLSearchParams({ csrf, password }),
    });
    jar.absorb(login);
    const resumeAfterLogin = await fetch(new URL(login.headers.get('location') ?? '', baseUrl), {
      redirect: 'manual',
      headers: { cookie: jar.header() },
    });
    jar.absorb(resumeAfterLogin);
    const consentUrl = new URL(resumeAfterLogin.headers.get('location') ?? '', baseUrl);
    const consentPageResponse = await fetch(consentUrl, { headers: { cookie: jar.header() } });
    jar.absorb(consentPageResponse);
    const consentHtml = await consentPageResponse.text();
    expect(consentHtml).toContain('couchers:messages');
    const consentCsrf = /name="csrf" value="([^"]+)"/.exec(consentHtml)?.[1] ?? '';
    const denied = await fetch(consentUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: jar.header(),
        origin: baseUrl,
      },
      body: new URLSearchParams({ csrf: consentCsrf, decision: 'deny' }),
    });
    expect([302, 303, 400]).toContain(denied.status);

    const noPkce = new URL(`${baseUrl}/oauth/auth`);
    noPkce.searchParams.set('client_id', client.client_id);
    noPkce.searchParams.set('redirect_uri', 'http://127.0.0.1:8787/callback');
    noPkce.searchParams.set('response_type', 'code');
    noPkce.searchParams.set('resource', 'https://evil.example/mcp');
    const rejected = await fetch(noPkce, { redirect: 'manual' });
    expect([303, 400]).toContain(rejected.status);

    const hostStatus = await new Promise<number>((resolve, reject) => {
      const req = request(
        `${baseUrl}/mcp`,
        { method: 'POST', headers: { host: 'evil.example', 'content-type': 'application/json' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(hostStatus).toBe(403);
  });

  it('covers remaining CLI branches', async () => {
    expect(await runCli(['-h'])).toBe(0);
  });
});
