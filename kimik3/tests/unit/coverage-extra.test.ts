import { once } from 'node:events';
import http from 'node:http';
import { status } from '@grpc/grpc-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PingReq } from '../../src/gen/api.js';
import { createApp } from '../../src/app.js';
import { createChannel } from '../../src/grpc/channel.js';
import { RpcError } from '../../src/grpc/errors.js';
import { scopeGateway } from '../../src/grpc/gateway.js';
import { DEFAULT_RETRY_POLICY, withRetry } from '../../src/grpc/retry.js';
import { nullLogger } from '../../src/observability/logger.js';
import { ALLOWED_SET } from '../../src/security/allowlist.js';
import { TextBudget } from '../../src/security/envelope.js';
import { Secret } from '../../src/security/redaction.js';
import { createSafeFetch, SsrfError } from '../../src/auth/safe-fetch.js';
import {
  SCOPED_KEY,
  startFakeBackend,
  UNRESTRICTED_KEY,
  type FakeBackend,
} from '../fake-backend/server.js';
import { stubGateway } from '../helpers/gateway.js';
import { stubTransport, testConfig } from '../helpers/harness.js';

describe('retry defaults', () => {
  it('default sleep resolves and default policy retries once', async () => {
    await DEFAULT_RETRY_POLICY.sleep(1);
    let attempts = 0;
    const result = await withRetry(async () => {
      attempts += 1;
      if (attempts === 1) throw new RpcError(status.UNAVAILABLE, '/x');
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(attempts).toBe(2);
  });

  it('sleep rejects when the signal aborts', async () => {
    const controller = new AbortController();
    const pending = DEFAULT_RETRY_POLICY.sleep(10_000, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow(RpcError);
  });
});

describe('TextBudget.optional', () => {
  it('returns undefined for empty input and caps otherwise', () => {
    const text = new TextBudget();
    expect(text.optional(undefined)).toBeUndefined();
    expect(text.optional('')).toBeUndefined();
    expect(text.optional('hi')).toBe('hi');
    expect(text.optional('x'.repeat(100), 10)?.length).toBeLessThanOrEqual(11);
    expect(text.truncated).toBe(true);
  });
});

describe('scopeGateway', () => {
  it('rejects methods the tool did not declare', async () => {
    const gateway = stubGateway({});
    const scoped = scopeGateway(gateway, ['/org.couchers.api.core.API/Ping'], {});
    await expect(
      scoped.call('/org.couchers.api.core.API/GetUser' as never, {} as never),
    ).rejects.toThrow(/allowlist/);
  });
});

describe('app lifecycle', () => {
  it('close() closes the transport', () => {
    const transport = stubTransport({});
    const app = createApp(testConfig(), nullLogger, {
      transport,
      credential: { kind: 'env', key: Secret.of('k')! },
    });
    const spy = vi.spyOn(transport, 'close');
    app.close();
    expect(spy).toHaveBeenCalled();
  });

  it('requires credentials when no transport is injected', () => {
    expect(() => createApp(testConfig(), nullLogger, {})).toThrow(/credentials/);
  });
});

describe('channel against the fake backend', () => {
  let backend: FakeBackend;
  beforeAll(async () => {
    backend = await startFakeBackend();
  });
  afterAll(() => backend.stop());

  function channelFor(key: string) {
    return createChannel({
      target: backend.target,
      apiKey: Secret.of(key)!,
      allowed: ALLOWED_SET,
      insecure: true,
      pinIsrg: false,
    });
  }

  it('probe returns PERMISSION_DENIED for scoped keys and OK for unrestricted keys', async () => {
    const scoped = channelFor(SCOPED_KEY);
    expect(await scoped.probe({ timeoutMs: 2000 })).toBe(status.PERMISSION_DENIED);
    scoped.close();

    const unrestricted = channelFor(UNRESTRICTED_KEY);
    expect(await unrestricted.probe({ timeoutMs: 2000 })).toBe(status.OK);
    unrestricted.close();
  });

  it('unary maps backend errors to RpcError with status codes', async () => {
    const channel = channelFor('wrong-key');
    await expect(
      channel.unary(
        '/org.couchers.api.core.API/Ping',
        (b: Buffer) => b,
        (b: Buffer) => b,
        Buffer.alloc(0),
        { timeoutMs: 2000 },
      ),
    ).rejects.toMatchObject({ code: status.UNAUTHENTICATED });
    channel.close();
  });

  it('guard interceptor blocks non-allowlisted paths on the wire', async () => {
    const channel = channelFor(UNRESTRICTED_KEY);
    await expect(
      channel.unary(
        '/org.couchers.api.requests.Requests/CreateHostRequest',
        (b: Buffer) => b,
        (b: Buffer) => b,
        Buffer.alloc(0),
        { timeoutMs: 2000 },
      ),
    ).rejects.toMatchObject({ code: status.PERMISSION_DENIED });
    channel.close();
    // And the backend never saw the call.
    expect(backend.calls.find((c) => c.method.includes('CreateHostRequest'))).toBeUndefined();
  });

  it('sends the bearer credential as gRPC metadata', async () => {
    const channel = channelFor(SCOPED_KEY);
    const before = backend.calls.length;
    await channel.unary(
      '/org.couchers.api.core.API/Ping',
      (v: PingReq) => Buffer.from(PingReq.encode(v).finish()),
      (b: Buffer) => b,
      PingReq.fromPartial({}),
      { timeoutMs: 2000 },
    );
    channel.close();
    const call = backend.calls
      .slice(before)
      .find((c) => c.method === '/org.couchers.api.core.API/Ping');
    expect(call?.metadata['authorization']).toBe(`Bearer ${SCOPED_KEY}`);
  });
});

describe('safe-fetch redirects', () => {
  let server: http.Server;
  let port: number;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { location: '/final' });
        res.end();
      } else if (req.url === '/loop') {
        res.writeHead(302, { location: '/loop' });
        res.end();
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    port = typeof address === 'object' && address ? address.port : 0;
  });
  afterAll(() => server.close());

  it('follows redirects to a capped depth on private targets when allowed', async () => {
    const fetcher = createSafeFetch({ allowPrivate: true });
    const res = await fetcher(`http://127.0.0.1:${port}/redirect`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"ok":true}');
  });

  it('fails on redirect loops', async () => {
    const fetcher = createSafeFetch({ allowPrivate: true, maxRedirects: 2 });
    await expect(fetcher(`http://127.0.0.1:${port}/loop`)).rejects.toThrow(SsrfError);
  });

  it('blocks private targets unless explicitly allowed', async () => {
    const fetcher = createSafeFetch();
    await expect(fetcher(`https://127.0.0.1:${port}/final`)).rejects.toThrow(SsrfError);
  });
});
