import { describe, expect, it } from 'vitest';
import { status } from '@grpc/grpc-js';
import { callUnary, createGrpcRuntime } from '../../src/grpc/client.js';
import { RateLimiter } from '../../src/grpc/rate-limiter.js';
import { loadAllowlist } from '../../src/security/allowlist.js';
import { baseConfig } from '../helpers/runtime.js';
import { mapGrpcError } from '../../src/grpc/errors.js';
import { createResourceGate } from '../../src/auth/oauth-rs.js';
import { hashPassword } from '../../src/auth/password.js';
import { handleRegister, handleAuthorize, handleLogin, handleToken } from '../../src/auth/oauth-as.js';
import { createHash } from 'node:crypto';
import { sanitizeOptionalText } from '../../src/security/sanitize.js';
import { enabledTools } from '../../src/tools/toolsets.js';
import { errorResult } from '../../src/tools/result.js';

describe('grpc client runtime', () => {
  it('creates and closes insecure localhost clients', () => {
    const runtime = createGrpcRuntime(baseConfig());
    expect(runtime.clients.api).toBeDefined();
    runtime.close();
  });

  it('retries once on unavailable and then succeeds', async () => {
    let attempts = 0;
    const result = await callUnary({
      method: '/org.couchers.api.core.API/Ping',
      request: {},
      invoker: (_req, _md, _opts, cb) => {
        attempts += 1;
        if (attempts === 1) {
          cb({ code: status.UNAVAILABLE, details: 'down' } as never, null as never);
          return;
        }
        cb(null, { ok: true });
      },
      apiKey: 'k',
      allowlist: loadAllowlist(false),
      rateLimiter: new RateLimiter({ perToolPerMinute: 20, aggregatePerMinute: 60, maxConcurrency: 3 }),
      toolName: 'couchers_ping',
    });
    expect(result).toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  it('does not retry permission errors', async () => {
    await expect(
      callUnary({
        method: '/org.couchers.api.core.API/Ping',
        request: {},
        invoker: (_req, _md, _opts, cb) => {
          cb({ code: status.PERMISSION_DENIED, details: 'no' } as never, null as never);
        },
        apiKey: 'k',
        allowlist: loadAllowlist(false),
        rateLimiter: new RateLimiter({ perToolPerMinute: 20, aggregatePerMinute: 60, maxConcurrency: 3 }),
        toolName: 'couchers_ping',
      }),
    ).rejects.toMatchObject({ code: status.PERMISSION_DENIED });
  });
});

describe('oauth resource gate success path', () => {
  it('accepts a minted access token', async () => {
    const passwordHash = await hashPassword('pw');
    const config = baseConfig({
      transport: 'http',
      operatorPasswordHash: passwordHash,
      publicUrl: 'http://127.0.0.1:8787',
      oauthIssuer: 'http://127.0.0.1:8787',
    });
    const registered = await handleRegister(
      new Request('http://127.0.0.1/oauth/register', {
        method: 'POST',
        body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:9999/cb'] }),
      }),
    );
    const client = (await registered.json()) as { client_id: string };
    const verifier = 'b'.repeat(64);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const authorize = await handleAuthorize(
      new Request(
        `http://127.0.0.1:8787/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('http://127.0.0.1:9999/cb')}&code_challenge=${challenge}&code_challenge_method=S256&resource=${encodeURIComponent('http://127.0.0.1:8787/mcp')}`,
      ),
    );
    const nonce = (await authorize.text()).match(/name="nonce" value="([^"]+)"/)?.[1] ?? '';
    const form = new FormData();
    form.set('nonce', nonce);
    form.set('password', 'pw');
    const login = await handleLogin(new Request('http://127.0.0.1/oauth/login', { method: 'POST', body: form }), config);
    const code = new URL(login.headers.get('location') ?? '').searchParams.get('code') ?? '';
    const tokenRes = await handleToken(
      new Request('http://127.0.0.1/oauth/token', {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          code_verifier: verifier,
          redirect_uri: 'http://127.0.0.1:9999/cb',
          client_id: client.client_id,
        }),
      }),
      config,
    );
    const token = ((await tokenRes.json()) as { access_token: string }).access_token;
    const gate = createResourceGate(config);
    const auth = await gate(
      new Request('http://127.0.0.1:8787/mcp', {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(auth).not.toBeInstanceOf(Response);
  });
});

describe('misc coverage', () => {
  it('covers remaining helpers', () => {
    expect(sanitizeOptionalText('')).toBeUndefined();
    expect(enabledTools(['profiles'], false).every((tool) => tool.toolset === 'profiles')).toBe(true);
    expect(mapGrpcError(new Error('boom')).category).toBe('internal_error');
    expect(mapGrpcError({ code: 2 }).category).toBe('internal_error');
    expect(errorResult(Object.assign(new Error('bad'), { name: 'ZodError' })).isError).toBe(true);
  });
});
