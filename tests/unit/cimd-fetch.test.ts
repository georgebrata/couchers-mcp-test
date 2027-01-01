import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchClientMetadata } from '../../src/auth/cimd.js';
import { handleAuthorize, handleLogin, handleRegister, handleToken } from '../../src/auth/oauth-as.js';
import { hashPassword } from '../../src/auth/password.js';
import { baseConfig } from '../helpers/runtime.js';
import { createGrpcRuntime } from '../../src/grpc/client.js';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CIMD fetch', () => {
  it('loads a valid metadata document', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({
            client_id: 'https://chatgpt.com/oauth/client.json',
            redirect_uris: ['https://chatgpt.com/callback'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const metadata = await fetchClientMetadata('https://chatgpt.com/oauth/client.json');
    expect(metadata.redirect_uris).toHaveLength(1);
    const cached = await fetchClientMetadata('https://chatgpt.com/oauth/client.json');
    expect(cached.client_id).toBe(metadata.client_id);
  });

  it('rejects oversized or mismatched documents', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response('x'.repeat(40_000), {
          status: 200,
        }),
    );
    await expect(fetchClientMetadata('https://claude.ai/oauth/client.json')).rejects.toThrow(/32 KiB/);
  });
});

describe('oauth negative paths', () => {
  it('rejects invalid registration, authorize, login, and token requests', async () => {
    expect((await handleRegister(new Request('http://127.0.0.1/oauth/register', { method: 'POST', body: '{}' }))).status).toBe(400);
    expect(
      (
        await handleRegister(
          new Request('http://127.0.0.1/oauth/register', {
            method: 'POST',
            body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }),
          }),
        )
      ).status,
    ).toBe(400);
    expect((await handleAuthorize(new Request('http://127.0.0.1/oauth/authorize'))).status).toBe(400);
    const config = baseConfig({ operatorPasswordHash: await hashPassword('pw') });
    expect(
      (
        await handleLogin(
          new Request('http://127.0.0.1/oauth/login', { method: 'POST', body: new URLSearchParams({ nonce: 'nope', password: 'pw' }) }),
          config,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await handleToken(
          new Request('http://127.0.0.1/oauth/token', {
            method: 'POST',
            body: new URLSearchParams({ grant_type: 'password' }),
          }),
          config,
        )
      ).status,
    ).toBe(400);
  });
});

describe('tls and concurrency', () => {
  it('refuses pinned TLS without certificates and exercises channel credential branches', () => {
    expect(() => createGrpcRuntime(baseConfig({ insecureLocalhost: false, tlsPinIsrg: true }))).toThrow(/ISRG/);
    const tls = createGrpcRuntime(baseConfig({ insecureLocalhost: false, tlsPinIsrg: false, grpcTarget: 'api.couchers.org:8443' }));
    tls.close();
  });

  it('waits for a concurrency slot', async () => {
    const limiter = new RateLimiter({ perToolPerMinute: 20, aggregatePerMinute: 60, maxConcurrency: 1 });
    const release = await limiter.acquire('a');
    let acquired = false;
    const pending = limiter.acquire('b').then((done) => {
      acquired = true;
      done();
    });
    expect(acquired).toBe(false);
    release();
    await pending;
    expect(acquired).toBe(true);
  });
});
