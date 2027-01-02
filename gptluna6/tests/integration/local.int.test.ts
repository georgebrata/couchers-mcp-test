import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

const enabled = process.env.COUCHERS_LOCAL_INTEGRATION === 'true';
const scopedKey = process.env.COUCHERS_LOCAL_SCOPED_KEY;
const broadKey = process.env.COUCHERS_LOCAL_UNRESTRICTED_KEY;

describe('local Couchers stack integration', () => {
  it.skipIf(!enabled || !scopedKey || !broadKey)(
    'accepts a scoped fixture and rejects an unrestricted fixture on loopback',
    async () => {
      const app = await createApp({
        COUCHERS_API_KEY: scopedKey,
        COUCHERS_GRPC_TARGET: '127.0.0.1:50051',
        COUCHERS_INSECURE_LOOPBACK: 'true',
        COUCHERS_TOOLSETS: 'profiles',
      });
      const handler = createMcpHandler(app.createServer, { legacy: 'stateless' });
      const client = new Client(
        { name: 'gptluna6-local-integration', version: '0.1.0' },
        { versionNegotiation: { mode: { pin: '2026-07-28' } } },
      );
      try {
        await client.connect(
          new StreamableHTTPClientTransport(new URL('http://local.invalid/mcp'), {
            fetch: (url, init) => handler.fetch(new Request(url, init)),
          }),
        );
        const read = await client.callTool({ name: 'couchers_ping', arguments: {} });
        expect(read.isError).not.toBe(true);
      } finally {
        await client.close();
        await handler.close();
        app.close();
      }
      await expect(
        createApp({
          COUCHERS_API_KEY: broadKey,
          COUCHERS_GRPC_TARGET: '127.0.0.1:50051',
          COUCHERS_INSECURE_LOOPBACK: 'true',
          COUCHERS_TOOLSETS: 'profiles',
        }),
      ).rejects.toThrow(/unexpectedly succeeded/);
    },
    30_000,
  );
});
