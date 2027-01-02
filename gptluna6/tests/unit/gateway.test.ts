import { status } from '@grpc/grpc-js';
import { describe, expect, it, vi } from 'vitest';
import { APIService } from '../../src/gen/api.js';
import { createLogger } from '../../src/logger.js';
import { Gateway } from '../../src/grpc/gateway.js';
import { RpcError, publicError } from '../../src/grpc/errors.js';
import { ALLOWED_METHODS } from '../../src/security/allowlist.js';
import type { RpcTransport } from '../../src/grpc/channel.js';

const ping = '/org.couchers.api.core.API/Ping';
function transport(impl: (method: string, signal?: AbortSignal) => Promise<Buffer>): RpcTransport {
  return {
    unary: (method, _request, _timeout, signal) => impl(method, signal),
    probe: async () => status.PERMISSION_DENIED,
    close: () => undefined,
  };
}
const encoded = APIService.ping.responseSerialize({
  user: undefined,
  unseenMessageCount: 7,
  unseenSentHostRequestCount: 0,
  unseenReceivedHostRequestCount: 0,
  pendingFriendRequestCount: 0,
  unseenNotificationCount: 0,
  unseenHostingHostRequestCount: 0,
  unseenSurfingHostRequestCount: 0,
  unseenPublicTripOfferCount: 0,
});

describe('typed RPC gateway', () => {
  it('encodes requests, decodes responses and rejects unlisted methods before transport', async () => {
    const calls: string[] = [];
    const gateway = new Gateway(
      transport(async (method) => {
        calls.push(method);
        return encoded;
      }),
      ALLOWED_METHODS,
      createLogger('silent'),
    );
    const response = await gateway.call(ping, {}, 'couchers_ping');
    expect(response).toMatchObject({ unseenMessageCount: 7 });
    await expect(
      gateway.call('/org.couchers.api.account.Account/ChangeEmailV2', {}, 'nope'),
    ).rejects.toThrow();
    expect(calls).toEqual([ping]);
  });

  it('retries one transient idempotent read and enforces per-tool limits', async () => {
    let attempts = 0;
    const gateway = new Gateway(
      transport(async () => {
        attempts++;
        if (attempts === 1) throw new RpcError(status.UNAVAILABLE, ping);
        return encoded;
      }),
      ALLOWED_METHODS,
      createLogger('silent'),
      1,
      5,
      2,
    );
    await gateway.call(ping, {}, 'couchers_ping');
    expect(attempts).toBe(2);
    await expect(gateway.call(ping, {}, 'couchers_ping')).rejects.toMatchObject({
      code: status.RESOURCE_EXHAUSTED,
    });
  });

  it('enforces aggregate and concurrency ceilings across tool names', async () => {
    const aggregateLimited = new Gateway(
      transport(async () => encoded),
      ALLOWED_METHODS,
      createLogger('silent'),
      5,
      1,
      2,
    );
    await aggregateLimited.call(ping, {}, 'couchers_ping');
    await expect(aggregateLimited.call(ping, {}, 'another_tool')).rejects.toMatchObject({
      code: status.RESOURCE_EXHAUSTED,
    });

    let finish: ((value: Buffer) => void) | undefined;
    const blockedTransport = transport(
      () =>
        new Promise<Buffer>((resolve) => {
          finish = resolve;
        }),
    );
    const oneAtATime = new Gateway(
      blockedTransport,
      ALLOWED_METHODS,
      createLogger('silent'),
      5,
      5,
      1,
    );
    const inProgress = oneAtATime.call(ping, {}, 'couchers_ping');
    await Promise.resolve();
    await expect(oneAtATime.call(ping, {}, 'other_tool')).rejects.toMatchObject({
      code: status.RESOURCE_EXHAUSTED,
    });
    finish?.(encoded);
    await inProgress;
  });

  it('does not retry resource exhaustion and maps upstream statuses without raw details', async () => {
    let attempts = 0;
    const gateway = new Gateway(
      transport(async () => {
        attempts++;
        throw new RpcError(status.RESOURCE_EXHAUSTED, ping);
      }),
      ALLOWED_METHODS,
      createLogger('silent'),
    );
    await expect(gateway.call(ping, {}, 'couchers_ping')).rejects.toMatchObject({
      code: status.RESOURCE_EXHAUSTED,
    });
    expect(attempts).toBe(1);
    expect(publicError(new RpcError(status.PERMISSION_DENIED, ping))).toMatchObject({
      category: 'scope_error',
      retryable: false,
    });
    expect(publicError(new RpcError(status.UNAUTHENTICATED, ping)).category).toBe('auth_error');
    expect(publicError(new RpcError(status.RESOURCE_EXHAUSTED, ping)).category).toBe(
      'rate_limited',
    );
    expect(publicError(new RpcError(status.INVALID_ARGUMENT, ping)).category).toBe(
      'validation_error',
    );
    expect(publicError(new RpcError(status.NOT_FOUND, ping)).category).toBe('not_found');
    expect(publicError(new RpcError(status.UNAVAILABLE, ping))).toMatchObject({
      category: 'upstream_unavailable',
      retryable: true,
    });
    expect(publicError(new RpcError(status.DEADLINE_EXCEEDED, ping)).category).toBe(
      'upstream_unavailable',
    );
    expect(publicError(new RpcError(status.CANCELLED, ping)).category).toBe('cancelled');
    expect(publicError(new RpcError(status.UNKNOWN, ping)).category).toBe('internal_error');
    expect(publicError(new Error('private response body'))).toMatchObject({
      category: 'internal_error',
    });
    const inconsistent = new Gateway(
      transport(async () => encoded),
      new Set(['/org.couchers.api.account.Account/NotARealMethod']),
      createLogger('silent'),
    );
    await expect(
      inconsistent.call('/org.couchers.api.account.Account/NotARealMethod', {}, 'unknown'),
    ).rejects.toMatchObject({ code: status.PERMISSION_DENIED });
  });

  it('stops before the upstream call when the request budget has expired', async () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(1).mockReturnValueOnce(1).mockReturnValueOnce(20_001);
    const calls: string[] = [];
    const gateway = new Gateway(
      transport(async (method) => {
        calls.push(method);
        return encoded;
      }),
      ALLOWED_METHODS,
      createLogger('silent'),
    );
    await expect(gateway.call(ping, {}, 'couchers_ping')).rejects.toMatchObject({
      code: status.DEADLINE_EXCEEDED,
    });
    expect(calls).toEqual([]);
  });

  it('carries the generated request ID into safe RPC logs', async () => {
    const lines: string[] = [];
    const logger = createLogger('debug', {
      write: (line) => {
        lines.push(line);
      },
    });
    const gateway = new Gateway(
      transport(async () => encoded),
      ALLOWED_METHODS,
      logger,
    );
    await gateway.call(ping, {}, 'couchers_ping', undefined, 'request-123');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      requestId: 'request-123',
      tool: 'couchers_ping',
      rpc: ping,
      status: 'ok',
    });
  });

  it('propagates cancellation before the call and while waiting to retry', async () => {
    const before = new AbortController();
    before.abort();
    const beforeGateway = new Gateway(
      transport(async () => encoded),
      ALLOWED_METHODS,
      createLogger('silent'),
    );
    await expect(
      beforeGateway.call(ping, {}, 'couchers_ping', before.signal),
    ).rejects.toMatchObject({ code: status.CANCELLED });

    const during = new AbortController();
    let attempts = 0;
    const duringGateway = new Gateway(
      transport(async () => {
        attempts++;
        throw new RpcError(status.UNAVAILABLE, ping);
      }),
      ALLOWED_METHODS,
      createLogger('silent'),
    );
    setTimeout(() => {
      during.abort();
    }, 5);
    await expect(
      duringGateway.call(ping, {}, 'couchers_ping', during.signal),
    ).rejects.toMatchObject({ code: status.CANCELLED });
    expect(attempts).toBe(1);
  });

  it('does not retry a second transient failure and maps unexpected transport errors', async () => {
    let attempts = 0;
    const transient = new Gateway(
      transport(async () => {
        attempts++;
        throw new RpcError(status.DEADLINE_EXCEEDED, ping);
      }),
      ALLOWED_METHODS,
      createLogger('silent'),
    );
    await expect(transient.call(ping, {}, 'couchers_ping')).rejects.toMatchObject({
      code: status.DEADLINE_EXCEEDED,
    });
    expect(attempts).toBe(2);

    const unexpected = new Gateway(
      transport(async () => {
        throw new Error('member response body must not leak');
      }),
      ALLOWED_METHODS,
      createLogger('silent'),
    );
    await expect(unexpected.call(ping, {}, 'couchers_ping')).rejects.toThrow(
      /member response body must not leak/,
    );
  });
});
