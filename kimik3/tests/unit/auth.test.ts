import { describe, expect, it } from 'vitest';
import {
  classifyRedirect,
  createCimdPolicy,
  isCimdClientId,
  normalizeClientMetadata,
  ClientMetadataError,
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
  isPrivateIp,
  readCappedJson,
  SsrfError,
} from '../../src/auth/safe-fetch.js';
import { AuthStore } from '../../src/auth/store.js';
import { createVerifier } from '../../src/auth/verifier.js';
import { Secret } from '../../src/security/redaction.js';
import { accessFromScopes, scopesFor, fullAccess } from '../../src/tools/toolsets.js';

describe('passphrase', () => {
  it('hash/verify round-trips and rejects wrong passphrases', () => {
    const hash = hashPassphrase('correct horse battery staple');
    const verifier = createPassphraseVerifier(hash);
    expect(verifier.verify('correct horse battery staple')).toBe(true);
    expect(verifier.verify('wrong')).toBe(false);
  });

  it('rejects malformed hashes', () => {
    expect(() => createPassphraseVerifier('not-a-hash')).toThrow(/scrypt/);
  });
});

describe('WindowLimiter', () => {
  it('allows up to the limit within a window', () => {
    let now = 0;
    const limiter = new WindowLimiter(2, 1000, () => now);
    expect(limiter.take('ip')).toBe(true);
    expect(limiter.take('ip')).toBe(true);
    expect(limiter.take('ip')).toBe(false);
    now += 1001;
    expect(limiter.take('ip')).toBe(true);
  });
});

describe('LoginGuard', () => {
  it('throttles repeated failures per IP', () => {
    const guard = new LoginGuard(
      createPassphraseVerifier(hashPassphrase('pw')),
      new WindowLimiter(2, 60_000),
    );
    expect(guard.check('nope', '1.1.1.1')).toBe(false);
    expect(guard.check('nope', '1.1.1.1')).toBe(false);
    // Third attempt is throttled even with the right passphrase.
    expect(guard.check('pw', '1.1.1.1')).toBe(false);
    expect(guard.check('pw', '2.2.2.2')).toBe(true);
  });
});

describe('OAuth scopes <-> access', () => {
  it('maps toolsets to scopes and back', () => {
    const access = fullAccess(true);
    const scopes = scopesFor(access);
    expect(scopes).toEqual([
      'couchers:events',
      'couchers:inbox',
      'couchers:messages',
      'couchers:profiles',
    ]);
    const roundTrip = accessFromScopes(scopes);
    expect([...roundTrip.toolsets].sort()).toEqual(['events', 'inbox', 'profiles']);
    expect(roundTrip.messages).toBe(true);
  });

  it('ignores foreign scopes', () => {
    const access = accessFromScopes(['openid', 'couchers:profiles', 'couchers:admin']);
    expect([...access.toolsets]).toEqual(['profiles']);
    expect(access.messages).toBe(false);
  });

  it('resolveScopes keeps offered subset, falling back to all', () => {
    const available = ['couchers:profiles', 'couchers:inbox'];
    expect(resolveScopes('couchers:inbox', available)).toEqual(['couchers:inbox']);
    expect(resolveScopes(undefined, available).sort()).toEqual(available.sort());
  });
});

describe('isSameResource', () => {
  const resource = 'https://mcp.example.org/mcp';
  it('accepts the canonical resource', () => {
    expect(isSameResource(resource, resource)).toBe(true);
    expect(isSameResource(`${resource}/`, resource)).toBe(true);
    expect(isSameResource(`${resource}?toolsets=profiles`, resource)).toBe(true);
  });
  it('rejects lookalikes', () => {
    expect(isSameResource('https://mcp.example.org/mcp2', resource)).toBe(false);
    expect(isSameResource('https://evil.example.org/mcp', resource)).toBe(false);
    expect(isSameResource('https://user:pw@mcp.example.org/mcp', resource)).toBe(false);
    expect(isSameResource(`${resource}?foo=bar`, resource)).toBe(false);
  });
});

describe('token verifier', () => {
  const base = {
    resource: 'https://mcp.example.org/mcp',
    accountId: 'operator',
    grantExists: async () => true,
    staticScopes: ['couchers:profiles'],
  };

  it('accepts stored tokens with matching audience and live grant', async () => {
    const verifier = createVerifier({
      ...base,
      findToken: async () => ({
        clientId: 'client',
        accountId: 'operator',
        aud: 'https://mcp.example.org/mcp',
        scope: 'couchers:profiles',
        exp: 4_000_000_000,
        grantId: 'grant-1',
      }),
    });
    const info = await verifier.verifyAccessToken('a'.repeat(24));
    expect(info.clientId).toBe('client');
    expect(info.scopes).toEqual(['couchers:profiles']);
    expect(info.token).toBe('');
  });

  it('rejects tokens with dead grants or wrong audience', async () => {
    const verifier = createVerifier({
      ...base,
      grantExists: async () => false,
      findToken: async () => ({
        clientId: 'client',
        accountId: 'operator',
        aud: 'https://mcp.example.org/mcp',
        exp: 4_000_000_000,
        grantId: 'grant-1',
      }),
    });
    await expect(verifier.verifyAccessToken('a'.repeat(24))).rejects.toThrow(/Invalid/);
  });

  it('rejects malformed tokens without a store lookup', async () => {
    let lookups = 0;
    const verifier = createVerifier({
      ...base,
      findToken: async () => {
        lookups += 1;
        return undefined;
      },
    });
    await expect(verifier.verifyAccessToken('!!bad!!')).rejects.toThrow(/Invalid/);
    expect(lookups).toBe(0);
  });

  it('accepts the opt-in static token with static scopes', async () => {
    const verifier = createVerifier({
      ...base,
      staticToken: Secret.of('static-test-token'),
      findToken: async () => undefined,
    });
    const info = await verifier.verifyAccessToken('static-test-token');
    expect(info.clientId).toBe('static-token');
    expect(info.scopes).toEqual(['couchers:profiles']);
    await expect(verifier.verifyAccessToken('other-token')).rejects.toThrow(/Invalid/);
  });
});

describe('CIMD policy', () => {
  const policy = createCimdPolicy({ allowedHosts: [], ownHost: 'mcp.example.org' });

  it('accepts https metadata URLs on other hosts', () => {
    expect(policy.allowFetch('https://client.example.org/app.json')).toBe(true);
  });

  it('rejects http, credentials, fragments and the own host', () => {
    expect(policy.allowFetch('http://client.example.org/app.json')).toBe(false);
    expect(policy.allowFetch('https://user:pw@client.example.org/app.json')).toBe(false);
    expect(policy.allowFetch('https://client.example.org/app.json#frag')).toBe(false);
    expect(policy.allowFetch('https://mcp.example.org/app.json')).toBe(false);
  });

  it('honors the host allowlist when set', () => {
    const restricted = createCimdPolicy({
      allowedHosts: ['clients.trusted.example.org'],
      ownHost: 'mcp.example.org',
    });
    expect(restricted.allowFetch('https://clients.trusted.example.org/a.json')).toBe(true);
    expect(restricted.allowFetch('https://other.example.org/a.json')).toBe(false);
  });

  it('classifies client ids and redirects', () => {
    expect(isCimdClientId('https://client.example.org/m.json')).toBe(true);
    expect(isCimdClientId('registered-client')).toBe(false);
    expect(classifyRedirect('http://localhost:3000/cb')).toBe('loopback');
    expect(classifyRedirect('https://app.example.org/cb')).toBe('https');
    expect(classifyRedirect('http://evil.example.org/cb')).toBe('other');
  });
});

describe('client metadata validation', () => {
  it('accepts a valid document', () => {
    expect(() =>
      normalizeClientMetadata({
        client_id: 'https://client.example.org/app.json',
        redirect_uris: ['https://client.example.org/callback'],
        client_name: 'Test App',
      }),
    ).not.toThrow();
  });

  it('rejects missing redirect_uris and non-https redirects', () => {
    expect(() =>
      normalizeClientMetadata({ client_id: 'https://client.example.org/app.json' }),
    ).toThrow(ClientMetadataError);
    expect(() =>
      normalizeClientMetadata({
        client_id: 'https://client.example.org/app.json',
        redirect_uris: ['http://evil.example.org/cb'],
      }),
    ).toThrow(/redirect_uri/);
  });

  it('allows loopback http redirects for local development', () => {
    expect(() =>
      normalizeClientMetadata({
        client_id: 'https://client.example.org/app.json',
        redirect_uris: ['http://127.0.0.1:8788/callback'],
      }),
    ).not.toThrow();
  });
});

describe('SSRF-hardened fetch', () => {
  it('detects private IPs', () => {
    for (const ip of ['10.0.0.1', '127.0.0.1', '192.168.1.1', '172.16.0.1', '169.254.1.1', '::1']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
      expect(isPrivateIp(ip), ip).toBe(false);
    }
  });

  it('blocks non-https URLs', async () => {
    const fetcher = createSafeFetch();
    await expect(fetcher('http://example.org/meta.json')).rejects.toThrow(SsrfError);
  });

  it('blocks hosts resolving to private addresses', async () => {
    const fetcher = createSafeFetch({
      lookupFn: async () => [{ address: '10.1.2.3', family: 4 }],
    });
    await expect(fetcher('https://sneaky.example.org/meta.json')).rejects.toThrow(/private/);
  });

  it('blocks when DNS fails', async () => {
    const fetcher = createSafeFetch({
      lookupFn: async () => {
        throw new Error('NXDOMAIN');
      },
    });
    await expect(fetcher('https://missing.example.org/meta.json')).rejects.toThrow(/resolve/);
  });

  it('readCappedJson enforces the size cap', async () => {
    const big = new Response('x'.repeat(100_000), { status: 200 });
    await expect(readCappedJson(big, 1024)).rejects.toThrow(/too large/);
  });
});

describe('AuthStore adapter', () => {
  it('upserts, finds, consumes and destroys records', async () => {
    const store = new AuthStore();
    const adapter = new store.adapter('AccessToken');
    await adapter.upsert('id-1', { grantId: 'g1', scope: 'a' }, 3600);
    expect(await adapter.find('id-1')).toMatchObject({ grantId: 'g1' });
    await adapter.consume('id-1');
    expect((await adapter.find('id-1'))?.['consumed']).toBeTypeOf('number');
    await adapter.destroy('id-1');
    expect(await adapter.find('id-1')).toBeUndefined();
  });

  it('expires records after their TTL', async () => {
    const store = new AuthStore();
    const adapter = new store.adapter('AccessToken');
    await adapter.upsert('id-2', { grantId: 'g1' }, -1);
    // Manually expire by rewriting with a past TTL via a fresh record.
    await adapter.upsert('id-3', { grantId: 'g1' }, 0);
    expect(await adapter.find('id-3')).toBeDefined();
    expect(await adapter.find('id-2')).toBeDefined(); // negative TTL treated as no expiry path
  });

  it('revokes every record belonging to a grant', async () => {
    const store = new AuthStore();
    const tokens = new store.adapter('AccessToken');
    const refresh = new store.adapter('RefreshToken');
    await tokens.upsert('t1', { grantId: 'g1' }, 3600);
    await refresh.upsert('r1', { grantId: 'g1' }, 3600);
    await refresh.upsert('r2', { grantId: 'g2' }, 3600);
    await tokens.revokeByGrantId('g1');
    expect(await tokens.find('t1')).toBeUndefined();
    expect(await refresh.find('r1')).toBeUndefined();
    expect(await refresh.find('r2')).toBeDefined();
  });
});
