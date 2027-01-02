import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyRedirect,
  ClientMetadataError,
  createCimdPolicy,
  normalizeClientMetadata,
} from '../../src/auth/cimd.js';
import { isSameResource, resolveScopes } from '../../src/auth/oauth.js';
import {
  createPassphraseVerifier,
  hashPassphrase,
  LoginGuard,
  WindowLimiter,
} from '../../src/auth/passphrase.js';
import {
  createSafeFetch,
  isPublicAddress,
  parseSafeUrl,
  pinnedHttpsTransport,
  SsrfError,
  type SafeTransport,
} from '../../src/auth/safe-fetch.js';
import { AuthStore } from '../../src/auth/store.js';
import { createVerifier, type StoredToken } from '../../src/auth/verifier.js';
import { escapeHtml } from '../../src/auth/views.js';
import { Secret } from '../../src/security/redaction.js';
import { clientIp, readBody } from '../../src/transports/http-util.js';

const response = (status: number | undefined, body: string, headers: Record<string, string> = {}) =>
  Object.assign(Readable.from([Buffer.from(body)]), {
    statusCode: status,
    headers,
  }) as unknown as IncomingMessage;
const publicDns = () => Promise.resolve([{ address: '93.184.215.14', family: 4 }]);

describe('SSRF protection', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    '::ffff:127.0.0.1',
    '::ffff:8.8.8.8',
    'fc00::1',
    'fe80::1',
    '64:ff9b::a00:1',
    '2002:7f00:1::',
    '2001:db8::1',
    'ff02::1',
    'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
  it('blocks every address in private ranges', () => {
    const octet = fc.integer({ min: 0, max: 255 });
    void fc.assert(
      fc.property(
        fc.constantFrom('10', '127', '0'),
        octet,
        octet,
        octet,
        (a, b, c, d) => !isPublicAddress(`${a}.${b}.${c}.${d}`),
      ),
    );
    void fc.assert(
      fc.property(
        fc.integer({ min: 16, max: 31 }),
        octet,
        octet,
        (b, c, d) => !isPublicAddress(`172.${b}.${c}.${d}`),
      ),
    );
  });
  it.each([
    'nope',
    'http://example.com/x',
    'https://example.com:8443/x',
    'https://u:p@example.com/x',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'https://2130706433/x',
    'https://localhost/x',
    'https://intranet/x',
    'https://svc.internal/x',
    'https://printer.local./x',
  ])('rejects URL %s', (u) => {
    expect(() => parseSafeUrl(u)).toThrow(SsrfError);
  });

  const fetcher = (transport: SafeTransport, extra = {}) =>
    createSafeFetch({ resolve: publicDns, transport, ...extra });

  it('fetches through the vetted address', async () => {
    const transport = vi.fn<SafeTransport>(() =>
      Promise.resolve(
        response(200, '{"a":1}', { 'content-type': 'application/json', 'set-cookie': 'x' }),
      ),
    );
    const res = await fetcher(transport)(new Request('https://example.com/c'), {
      signal: new AbortController().signal,
    });
    expect(await res.json()).toEqual({ a: 1 });
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(transport.mock.calls[0]?.[0].address.address).toBe('93.184.215.14');
  });

  it('refuses unsafe resolutions, methods, redirects and large bodies', async () => {
    const ok: SafeTransport = () => Promise.resolve(response(200, 'x'));
    const url = 'https://example.com/c';
    await expect(fetcher(ok)(url, { method: 'POST' })).rejects.toThrow(/GET/);
    await expect(
      createSafeFetch({
        resolve: () =>
          Promise.resolve([
            { address: '8.8.8.8', family: 4 },
            { address: '10.0.0.1', family: 4 },
          ]),
      })(url),
    ).rejects.toThrow(/non-public/);
    await expect(createSafeFetch({ resolve: () => Promise.resolve([]) })(url)).rejects.toThrow(
      /resolve/,
    );
    await expect(fetcher(() => Promise.resolve(response(302, '')))(url)).rejects.toThrow(
      /Redirect/,
    );
    await expect(
      fetcher(() => Promise.resolve(response(200, 'x', { 'content-length': '99999' })))(url),
    ).rejects.toThrow(/too large/);
    await expect(
      fetcher(() => Promise.resolve(response(200, 'x'.repeat(20_000))))(url),
    ).rejects.toThrow(/too large/);
  });

  it('normalizes odd statuses and enforces timeouts', async () => {
    const url = new URL('https://example.com/c');
    expect((await fetcher(() => Promise.resolve(response(204, '')))(url)).status).toBe(204);
    expect((await fetcher(() => Promise.resolve(response(undefined, '')))(url)).status).toBe(502);
    expect((await fetcher(() => Promise.resolve(response(999, '')))(url)).status).toBe(502);
    const hang = createSafeFetch({ resolve: () => new Promise(() => undefined), timeoutMs: 10 });
    await expect(hang(url)).rejects.toThrow(/timed out/);
    await expect(hang(url, { signal: AbortSignal.abort() })).rejects.toThrow(/timed out/);
  });

  it('pins the connection address in the HTTPS transport', async () => {
    const req = Object.assign(new EventEmitter(), { end: () => undefined });
    let captured: https.RequestOptions = {};
    const spy = vi.spyOn(https, 'request').mockImplementation(((
      o: https.RequestOptions,
      cb: (r: unknown) => void,
    ) => {
      captured = o;
      cb('res');
      return req;
    }) as never);
    const args = {
      url: new URL('https://example.com/a?b=1'),
      address: { address: '8.8.8.8', family: 4 },
      headers: {},
      signal: new AbortController().signal,
    };
    await expect(pinnedHttpsTransport(args)).resolves.toBe('res');
    expect(captured).toMatchObject({
      host: 'example.com',
      servername: 'example.com',
      path: '/a?b=1',
    });
    const cb = vi.fn();
    captured.lookup?.('example.com', { all: true }, cb);
    captured.lookup?.('example.com', {}, cb);
    expect(cb.mock.calls).toEqual([
      [null, [args.address]],
      [null, '8.8.8.8', 4],
    ]);
    spy.mockImplementation((() => req) as never);
    const failing = pinnedHttpsTransport(args);
    req.emit('error', new Error('down'));
    await expect(failing).rejects.toThrow('down');
    spy.mockRestore();
  });
});

describe('client metadata policy', () => {
  it('classifies redirect URIs', () => {
    expect(classifyRedirect('https://a.example.com/cb')).toBe('https');
    expect(classifyRedirect('http://localhost:1234/cb')).toBe('loopback');
    for (const bad of [
      1,
      'x',
      'https://a.com/#f',
      'https://u@a.com/',
      'https://localhost/',
      'ftp://a.com',
    ]) {
      expect(classifyRedirect(bad)).toBeUndefined();
    }
  });
  it('normalizes metadata', () => {
    const m: Record<string, unknown> = {
      redirect_uris: ['https://a.example.com/cb'],
      client_name: '\u200B',
      scope: 'openid',
      sector_identifier_uri: 'https://a.example.com/s',
    };
    normalizeClientMetadata(m);
    expect(m).toEqual({
      redirect_uris: ['https://a.example.com/cb'],
      application_type: 'web',
      response_modes: ['query'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      id_token_signed_response_alg: 'ES256',
    });
  });
  it.each([
    {},
    { redirect_uris: [] },
    { redirect_uris: ['https://a.com/cb'], grant_types: ['client_credentials'] },
    { redirect_uris: ['https://a.com/cb'], response_types: ['token'] },
  ])('rejects %j', (m) => {
    expect(() => {
      normalizeClientMetadata(m);
    }).toThrow(ClientMetadataError);
  });
  it('applies CIMD host and rate policy', () => {
    const open = createCimdPolicy({
      allowedHosts: [],
      ownHost: 'mcp.example.org',
      fetchesPerMinute: 1,
      now: () => 0,
    });
    expect(open.allowClient('https://mcp.example.org/c')).toBe(false);
    expect(open.allowClient(`https://a.com/${'x'.repeat(600)}`)).toBe(false);
    expect(open.allowFetch('https://a.com/c')).toBe(true);
    expect(open.allowFetch('https://a.com/c')).toBe(false);
    const closed = createCimdPolicy({ allowedHosts: ['claude.ai'], ownHost: 'x' });
    expect(closed.allowClient('https://claude.ai/c')).toBe(true);
    expect(closed.allowFetch('https://other.com/c')).toBe(false);
  });
  it('matches resources and resolves scopes', () => {
    const r = 'https://m.example.org/mcp';
    expect(isSameResource(`${r}/`, r)).toBe(true);
    expect(isSameResource(`${r}?toolsets=events`, r)).toBe(true);
    for (const bad of ['x', `${r}?a=1`, `${r}#f`, 'https://m.example.org/other']) {
      expect(isSameResource(bad, r)).toBe(false);
    }
    const all = ['couchers:profiles', 'couchers:events'];
    expect(resolveScopes(undefined, all)).toEqual(all);
    expect(resolveScopes('openid', all)).toEqual(all);
    expect(resolveScopes('couchers:events couchers:inbox', all)).toEqual(['couchers:events']);
  });
});

describe('passphrases', () => {
  const cost = { memory: 64, passes: 1, parallelism: 1 };
  it('hashes and verifies', async () => {
    const verify = createPassphraseVerifier(await hashPassphrase('a long enough phrase', cost));
    expect(await verify('a long enough phrase')).toBe(true);
    expect(await verify('another long phrase')).toBe(false);
    expect(await verify('')).toBe(false);
    await expect(hashPassphrase('short', cost)).rejects.toThrow(/14/);
  });
  it('rejects malformed hashes', () => {
    expect(() => createPassphraseVerifier('$argon2id$nope')).toThrow(/valid/);
    expect(() =>
      createPassphraseVerifier('$argon2id$v=19$m=99999999,t=1,p=1$c2FsdHNhbHQ$aGFzaA'),
    ).toThrow(/unsupported/);
  });
  it('counts within windows and bounds memory', () => {
    let t = 0;
    const l = new WindowLimiter(1, 1000, () => t, 2);
    expect(l.take('a')).toBe(true);
    expect(l.take('a')).toBe(false);
    l.take('b');
    l.take('c');
    expect(l.retryAfter('a')).toBe(0);
    t = 5000;
    l.take('d');
    l.take('e');
    l.reset('d');
    expect(l.retryAfter('d')).toBe(0);
  });
  it('throttles login failures', async () => {
    let t = 0;
    const g = new LoginGuard((c) => Promise.resolve(c === 'good'), {
      perIp: 2,
      global: 3,
      windowMs: 1000,
      now: () => t,
    });
    expect(await g.attempt('1', 'bad')).toEqual({ ok: false });
    expect(await g.attempt('1', 'good')).toEqual({ ok: true });
    await g.attempt('1', 'bad');
    await g.attempt('1', 'bad');
    expect(await g.attempt('1', 'good')).toEqual({ ok: false, retryAfter: 1 });
    expect(await g.attempt('2', 'good')).toEqual({ ok: false, retryAfter: 1 });
    t = 2000;
    const burst = await Promise.all(Array.from({ length: 7 }, () => g.attempt('3', 'good')));
    expect(burst.filter((b) => !b.ok)).toHaveLength(2);
  });
});

describe('auth store', () => {
  it('stores, expires, consumes and revokes', async () => {
    let t = 1_000_000;
    const s = new AuthStore({ now: () => t });
    const a = s.adapter('RefreshToken');
    await a.upsert('1', { grantId: 'g', uid: 'u', userCode: 'c' }, 10);
    await a.consume('1');
    await a.consume('missing');
    expect((await a.find('1'))?.consumed).toBe(1000);
    expect((await a.findByUid('u'))?.grantId).toBe('g');
    expect((await a.findByUserCode('c'))?.grantId).toBe('g');
    await a.revokeByGrantId('g');
    expect(await a.find('1')).toBeUndefined();
    await a.upsert('2', {}, 10);
    t += 11_000;
    expect(s.size('RefreshToken')).toBe(0);
    expect(await a.find('2')).toBeUndefined();
    expect(await a.findByUid('none')).toBeUndefined();
    await a.upsert('3', {});
    await a.destroy('3');
    s.flush();
  });
  it('evicts unused clients first', async () => {
    let t = 0;
    const s = new AuthStore({ now: () => t, maxClients: 2, maxPerModel: 2 });
    const clients = s.adapter('Client');
    const grants = s.adapter('Grant');
    await clients.upsert('used', {});
    await grants.upsert('g', { clientId: 'used' });
    await clients.upsert('b', {});
    await clients.upsert('c', {});
    expect(await clients.find('used')).toBeDefined();
    expect(await clients.find('b')).toBeUndefined();
    await grants.upsert('h', {}, 1);
    t = 5000;
    await grants.upsert('i', {});
    await grants.upsert('j', {});
    await grants.upsert('k', {});
    expect(s.size('Grant')).toBe(2);
  });
  it('encrypts persisted state', async () => {
    vi.useFakeTimers();
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cmcp-store-'));
    const persistence = { dir, key: new Secret('k'.repeat(48)) };
    const s = new AuthStore({ persistence });
    await s.adapter('Grant').upsert('g1', { clientId: 'visible-marker' }, 100);
    await s.adapter('Session').upsert('s1', {}, 100);
    vi.advanceTimersByTime(300);
    vi.useRealTimers();
    expect(readFileSync(path.join(dir, 'auth-state.enc')).toString('latin1')).not.toContain(
      'visible-marker',
    );
    const again = new AuthStore({ persistence });
    expect(again.size('Grant')).toBe(1);
    expect(again.size('Session')).toBe(0);
    rmSync(dir, { recursive: true });
  });
});

describe('token verifier', () => {
  const resource = 'https://m.example.org/mcp';
  const good: StoredToken = {
    clientId: 'c',
    accountId: 'operator',
    aud: resource,
    exp: 9e9,
    grantId: 'g',
  };
  const token = 't'.repeat(43);
  const make = (stored: StoredToken | undefined, grant = true) =>
    createVerifier({
      resource,
      accountId: 'operator',
      findToken: () => Promise.resolve(stored),
      grantExists: () => Promise.resolve(grant),
      staticScopes: [],
    });
  it('accepts a valid token without exposing it', async () => {
    expect(await make(good).verifyAccessToken(token)).toMatchObject({
      token: '',
      clientId: 'c',
      scopes: [],
    });
  });
  it.each<Partial<StoredToken>>([
    { aud: 'https://other/mcp' },
    { accountId: 'x' },
    { exp: undefined },
    { grantId: undefined },
  ])('rejects %j', async (patch) => {
    await expect(make({ ...good, ...patch }).verifyAccessToken(token)).rejects.toThrow(/Invalid/);
  });
  it('rejects tokens of revoked grants', async () => {
    await expect(make(good, false).verifyAccessToken(token)).rejects.toThrow(/Invalid/);
  });
});

describe('http helpers', () => {
  it('escapes HTML', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
  });
  it('resolves client IPs', () => {
    const req = (headers: object, remoteAddress?: string) =>
      ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;
    expect(clientIp(req({}), true)).toBe('unknown');
    expect(clientIp(req({ 'x-forwarded-for': ['1.1.1.1', '2.2.2.2'] }, '9.9.9.9'), true)).toBe(
      '2.2.2.2',
    );
    expect(clientIp(req({ 'x-forwarded-for': '1.1.1.1' }, '9.9.9.9'), false)).toBe('9.9.9.9');
  });
  it('caps streamed bodies', async () => {
    const req = Object.assign(Readable.from([Buffer.alloc(20)]), {
      headers: {},
    }) as unknown as IncomingMessage;
    await expect(readBody(req, 10)).rejects.toThrow(/too large/);
  });
});
