import { status } from '@grpc/grpc-js';
import { describe, expect, it } from 'vitest';
import type { RpcTransport } from '../../src/grpc/channel.js';
import { createApp } from '../../src/app.js';

const source = (): NodeJS.ProcessEnv => ({
  COUCHERS_API_KEY: 'secret-value-1234567',
  COUCHERS_LOG_LEVEL: 'silent',
});

function makeTransport(probeStatus: number) {
  let probeCalls = 0;
  let closes = 0;
  const transport: RpcTransport = {
    unary: async () => Buffer.alloc(0),
    probe: async () => {
      probeCalls++;
      return probeStatus;
    },
    close: () => {
      closes++;
    },
  };
  return { transport, probeCalls: () => probeCalls, closes: () => closes };
}

describe('startup scope probe', () => {
  it('starts only when the out-of-manifest method is denied', async () => {
    const fake = makeTransport(status.PERMISSION_DENIED);
    const app = await createApp(source(), () => fake.transport);
    expect(fake.probeCalls()).toBe(1);
    expect(fake.closes()).toBe(0);
    app.close();
    expect(fake.closes()).toBe(1);
  });

  it('fails closed on success and every unexpected probe status', async () => {
    for (const probeStatus of [status.OK, status.UNAUTHENTICATED, status.UNAVAILABLE]) {
      const fake = makeTransport(probeStatus);
      await expect(createApp(source(), () => fake.transport)).rejects.toThrow(
        probeStatus === status.OK ? /unexpectedly succeeded/ : /unexpected status/,
      );
      expect(fake.probeCalls()).toBe(1);
      expect(fake.closes()).toBe(1);
    }
  });
});
