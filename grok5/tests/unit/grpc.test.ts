import net from 'node:net';
import { Metadata } from '@grpc/grpc-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { ISRG_ROOTS_PEM } from '../../src/gen/proto-meta.js';
import { createChannel, ProbePermit, trustedRoots } from '../../src/grpc/channel.js';
import { GrpcStatus, RpcError, toToolError, ToolError } from '../../src/grpc/errors.js';
import { createGateway, scopeGateway } from '../../src/grpc/gateway.js';
import {
  RateLimiter,
  Semaphore,
  TokenBucket,
  upstreamCeiling,
} from '../../src/grpc/rate-limiter.js';
import { DEFAULT_RETRY_POLICY, sleep, withRetry } from '../../src/grpc/retry.js';
import { silentLogger } from '../../src/observability/logger.js';
import { createTelemetry } from '../../src/observability/telemetry.js';
import { MethodNotAllowedError, runtimeAllowlist } from '../../src/security/allowlist.js';
import { Secret } from '../../src/security/redaction.js';
import { defineTool } from '../../src/tools/define-tool.js';
import { FakeRpcError } from '../fake-backend/handlers.js';
import {
  SCOPED_KEY,
  startFakeBackend,
  UNRESTRICTED_KEY,
  type FakeBackend,
} from '../fake-backend/server.js';
import { TEST_CERT, TEST_KEY } from '../fixtures/tls.js';
import {
  captureLogger,
  FAST_RETRY,
  harness,
  memoryTransport,
  WIDE_LIMITS,
} from '../helpers/harness.js';

const PING = '/org.couchers.api.core.API/Ping';
const id = (b: Buffer) => b;
const empty = Buffer.alloc(0);

describe('errors', () => {
  it.each([
    [16, 'auth_error'],
    [7, 'scope_error'],
    [3, 'validation_error'],
    [8, 'rate_limited'],
    [5, 'not_found'],
    [14, 'upstream_unavailable'],
    [4, 'upstream_unavailable'],
    [9, 'failed_precondition'],
    [1, 'cancelled'],
    [12, 'internal_error'],
    [13, 'internal_error'],
  ])('maps gRPC %i to %s', (code, category) => {
    const body = toToolError(new RpcError(code, PING, 'detail-text')).toBody('rid').error;
    expect(body.category).toBe(category);
    expect(body.request_id).toBe('rid');
    expect(body.message.includes('detail-text')).toBe(code === 3 || code === 9);
  });
  it('adds context-specific hints', () => {
    expect(toToolError(new RpcError(3, PING)).message).toBe('Couchers rejected the request.');
    expect(toToolError(new RpcError(16, PING)).hint).toMatch(/account/);
    expect(
      toToolError(new RpcError(14, '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips'))
        .hint,
    ).toMatch(/Public trips/);
    expect(toToolError(new Error('secret')).message).not.toContain('secret');
  });
});

describe('rate limiting', () => {
  let t = 0;
  const now = () => t;

  it('refills token buckets over time', () => {
    const b = new TokenBucket(60, now, 2);
    expect(b.tryTake() && b.tryTake()).toBe(true);
    expect(b.tryTake()).toBe(false);
    expect(b.waitMs()).toBe(1000);
    t += 1000;
    expect(b.tryTake()).toBe(true);
  });

  it('enforces per-tool and aggregate limits', () => {
    const l = new RateLimiter({ perToolPerMinute: 2, aggregatePerMinute: 3, concurrency: 1, now });
    l.admitTool('a');
    l.admitTool('a');
    expect(() => {
      l.admitTool('a');
    }).toThrow(/this tool/);
    l.admitTool('b');
    for (let i = 0; i < 3; i++) l.admitRpc(PING);
    expect(() => {
      l.admitRpc('/unknown/Method');
    }).toThrow(ToolError);
  });

  it('honours upstream ceilings', () => {
    expect(upstreamCeiling(undefined, 60)).toBe(60);
    expect(upstreamCeiling({ perIp: 10 }, 60)).toBe(10);
    expect(upstreamCeiling({ perUser: 5 }, 60)).toBe(5);
  });

  it('backs off exponentially after upstream limits', () => {
    const l = new RateLimiter({ ...WIDE_LIMITS, now, random: () => 0.5 });
    expect(l.recordUpstreamLimit()).toBe(5);
    expect(() => {
      l.admitTool('a');
    }).toThrow(/Couchers rate limit/);
    expect(l.recordUpstreamLimit()).toBe(10);
    t += 10_000;
    l.admitTool('a');
    l.recordSuccess();
    expect(l.recordUpstreamLimit()).toBe(5);
  });

  it('bounds concurrency and queueing', async () => {
    const s = new Semaphore(1, 1);
    const release = await s.acquire();
    const ac = new AbortController();
    const waiting = s.acquire(ac.signal);
    await expect(s.acquire()).rejects.toThrow(/concurrent/);
    ac.abort();
    await expect(waiting).rejects.toThrow(/cancelled/);
    await expect(s.acquire(ac.signal)).rejects.toThrow(/cancelled/);
    const next = s.acquire();
    release();
    release();
    (await next)();
  });
});

describe('retry', () => {
  const policy = { ...DEFAULT_RETRY_POLICY, ...FAST_RETRY };
  const run = (errors: number[], p = policy) => {
    let calls = 0;
    const result = withRetry(() => {
      const code = errors[calls++];
      return code === undefined ? Promise.resolve('ok') : Promise.reject(new RpcError(code, PING));
    }, p);
    return { result, calls: () => calls };
  };
  it('retries transient errors once', async () => {
    await expect(run([14]).result).resolves.toBe('ok');
    const r = run([4, 14, 14]);
    await expect(r.result).rejects.toBeInstanceOf(RpcError);
    expect(r.calls()).toBe(2);
  });
  it('does not retry other errors or exceed the budget', async () => {
    const r = run([8]);
    await expect(r.result).rejects.toBeInstanceOf(RpcError);
    expect(r.calls()).toBe(1);
    const tight = run([14], { ...policy, totalBudgetMs: 500 });
    await expect(tight.result).rejects.toBeInstanceOf(RpcError);
    expect(tight.calls()).toBe(1);
  });
  it('sleeps abortably', async () => {
    await sleep(1);
    const ac = new AbortController();
    const p = sleep(10_000, ac.signal);
    ac.abort();
    await expect(p).rejects.toThrow(/cancelled/);
    await expect(sleep(1, ac.signal)).rejects.toThrow(/cancelled/);
  });
});

describe('gateway', () => {
  const make = () => {
    const transport = memoryTransport();
    const limiter = new RateLimiter(WIDE_LIMITS);
    const gateway = createGateway({
      transport,
      allowed: runtimeAllowlist(false),
      limiter,
      logger: silentLogger,
      telemetry: createTelemetry(),
      retry: FAST_RETRY,
    });
    return { transport, gateway };
  };
  it('enforces runtime and per-tool allowlists', async () => {
    const { gateway, transport } = make();
    await expect(
      gateway.call('/org.couchers.api.conversations.Conversations/SearchMessages', {}),
    ).rejects.toBeInstanceOf(MethodNotAllowedError);
    const scoped = scopeGateway(gateway, [PING], {});
    await expect(
      scoped.call('/org.couchers.api.core.API/GetUser' as never, {} as never),
    ).rejects.toBeInstanceOf(MethodNotAllowedError);
    expect(transport.calls).toHaveLength(0);
  });
  it('opens a cooldown on RESOURCE_EXHAUSTED without retrying', async () => {
    const { gateway, transport } = make();
    transport.handlers[PING] = () => {
      throw new FakeRpcError(8);
    };
    await expect(gateway.call(PING, {})).rejects.toMatchObject({ code: 8 });
    await expect(gateway.call(PING, {})).rejects.toMatchObject({ category: 'rate_limited' });
    expect(transport.calls).toHaveLength(1);
  });
  it('turns invalid output into an internal error', async () => {
    const tool = defineTool({
      name: 'couchers_test',
      title: 't',
      description: 'd',
      toolset: 'profiles',
      methods: [PING],
      input: z.strictObject({}),
      output: z.strictObject({ a: z.string() }),
      handler: () => Promise.resolve({ data: { a: 'x', leak: 'y' } }),
    });
    const h = harness();
    const r = await tool.execute(h.runtime, undefined, { messagesEnabled: false });
    expect(r.ok).toBe(false);
    expect(h.logs.text()).toContain('tool.output_invalid');
    const thrower = defineTool({
      ...tool,
      name: 'couchers_throw',
      methods: [PING],
      input: z.strictObject({}),
      output: z.strictObject({}),
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      handler: () => Promise.reject('odd'),
    });
    expect((await thrower.execute(h.runtime, {}, { messagesEnabled: false })).ok).toBe(false);
  });
});

describe('channel', () => {
  let backend: FakeBackend;
  beforeAll(async () => {
    backend = await startFakeBackend();
  });
  afterAll(() => backend.stop());
  const open = (key = SCOPED_KEY) =>
    createChannel({
      target: backend.target,
      apiKey: new Secret(key),
      allowed: runtimeAllowlist(false),
      insecure: true,
      pinIsrg: false,
    });

  it('blocks disallowed paths in the interceptor and rewrites metadata', async () => {
    const ch = open(UNRESTRICTED_KEY);
    const call = (path: string, md = new Metadata()) =>
      new Promise<number>((resolve) => {
        ch.client.makeUnaryRequest(path, id, id, empty, md, (err) => {
          resolve(err?.code ?? 0);
        });
      });
    backend.calls.length = 0;
    expect(await call('/org.couchers.api.core.API/RemoveFriend')).toBe(7);
    expect(backend.calls).toHaveLength(0);
    const md = new Metadata();
    md.set('cookie', 'stolen=1');
    md.set('authorization', 'Bearer other');
    expect(await call(PING, md)).toBe(0);
    expect(backend.calls[0]?.metadata).toMatchObject({
      authorization: `Bearer ${UNRESTRICTED_KEY}`,
    });
    expect(backend.calls[0]?.metadata.cookie).toBeUndefined();
    ch.close();
  });

  it('allows the probe only once and only before traffic', async () => {
    const a = open();
    expect(await a.probe({ timeoutMs: 2000 })).toBe(7);
    backend.calls.length = 0;
    await a.probe({ timeoutMs: 2000 });
    expect(backend.calls).toHaveLength(0);
    a.close();
    const b = open(UNRESTRICTED_KEY);
    expect(await b.probe({ timeoutMs: 2000 })).toBe(0);
    await b.probe({ timeoutMs: 2000 });
    expect(backend.calls).toHaveLength(1);
    b.close();
    const c = open();
    await c.unary(PING, id, id, empty, { timeoutMs: 2000 });
    backend.calls.length = 0;
    await c.probe({ timeoutMs: 2000 });
    expect(backend.calls).toHaveLength(0);
    c.close();
    const permit = new ProbePermit(1);
    expect([permit.consume(), permit.consume()]).toEqual([true, false]);
  });

  it('propagates cancellation and deadlines', async () => {
    const ch = open();
    backend.handlers[PING] = () => new Promise(() => undefined);
    const ac = new AbortController();
    const p = ch.unary(PING, id, id, empty, { timeoutMs: 5000, signal: ac.signal });
    setTimeout(() => {
      ac.abort();
    }, 20);
    await expect(p).rejects.toMatchObject({ code: GrpcStatus.CANCELLED });
    await expect(
      ch.unary(PING, id, id, empty, { timeoutMs: 100, signal: ac.signal }),
    ).rejects.toMatchObject({
      code: GrpcStatus.CANCELLED,
    });
    await expect(ch.unary(PING, id, id, empty, { timeoutMs: 50 })).rejects.toMatchObject({
      code: GrpcStatus.DEADLINE_EXCEEDED,
    });
    ch.close();
  });

  it('keeps the probe permit after a transient failure', async () => {
    const ch = createChannel({
      target: '127.0.0.1:1',
      apiKey: new Secret(SCOPED_KEY),
      allowed: new Set(),
      insecure: true,
      pinIsrg: false,
    });
    expect(await ch.probe({ timeoutMs: 2000 })).toBe(14);
    ch.close();
  });

  it('verifies TLS certificates', async () => {
    const tlsBackend = await startFakeBackend({ tls: { cert: TEST_CERT, key: TEST_KEY } });
    const base = {
      target: tlsBackend.target,
      apiKey: new Secret(SCOPED_KEY),
      allowed: runtimeAllowlist(false),
      insecure: false,
    };
    const trusted = createChannel({ ...base, pinIsrg: false, rootCerts: TEST_CERT });
    expect(await trusted.probe({ timeoutMs: 3000 })).toBe(7);
    trusted.close();
    const pinned = createChannel({ ...base, pinIsrg: true });
    expect(await pinned.probe({ timeoutMs: 3000 })).toBe(14);
    pinned.close();
    await tlsBackend.stop();
    expect(trustedRoots(true)).toBe(ISRG_ROOTS_PEM);
    expect(trustedRoots(false)).toContain('BEGIN CERTIFICATE');
  });

  it('is protected by the test network guard', () => {
    expect(() => net.connect(443, 'example.com')).toThrow(/Network guard/);
    expect(() => new net.Socket().connect(443, 'example.com')).toThrow(/Network guard/);
  });
});

describe('app', () => {
  it('closes the transport when the probe fails', async () => {
    const transport = memoryTransport();
    transport.probeStatus = 0;
    await expect(
      createApp(loadConfig({}), new Secret(SCOPED_KEY), silentLogger, { transport }),
    ).rejects.toThrow(/unrestricted/);
    expect(transport.closed).toBe(true);
  });
  it('announces enabled message access', async () => {
    const logs = captureLogger();
    const app = await createApp(
      loadConfig({ COUCHERS_ENABLE_MESSAGES: 'true' }),
      new Secret(SCOPED_KEY),
      logs.logger,
      { transport: memoryTransport() },
    );
    expect(app.access.messages).toBe(true);
    expect(logs.text()).toContain('AI provider');
    app.close();
  });
});
