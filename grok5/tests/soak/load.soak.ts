import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { expect, it } from 'vitest';
import { DEV_TOKEN, startDevStack } from '../fake-backend/stack.js';
import { SAMPLE_ARGS } from '../fixtures/data.js';
import { callTool, ERAS, testClient } from '../helpers/mcp.js';
import { freePort } from '../helpers/raw-http.js';

const DURATION_MS = Number(process.env.SOAK_SECONDS ?? 30) * 1000;
const WORKERS = 6;

function heapMb(): number {
  globalThis.gc?.();
  globalThis.gc?.();
  return process.memoryUsage().heapUsed / 1024 / 1024;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const handles = () =>
  process.getActiveResourcesInfo().filter((h) => h === 'Timeout' || h.startsWith('TCP')).length;

it('sustains mixed load with stable memory and no leaked handles', async () => {
  const baseline = handles();
  const stack = await startDevStack({
    port: await freePort(),
    passphrase: 'soak-test-passphrase',
    unlimited: true,
    env: { COUCHERS_ENABLE_MESSAGES: 'true', MCP_HTTP_RATE_LIMIT: '10000' },
  });
  // The HTTP limiter caps at 10k/min per address, so pace requests below that.
  const pace = 40;
  const names = Object.keys(SAMPLE_ARGS);
  const clients = await Promise.all(
    Array.from({ length: WORKERS }, async (_, i) => {
      const client = testClient(ERAS[i % 2] ?? 'modern');
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${stack.server.url}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${DEV_TOKEN}` } },
        }),
      );
      await client.listTools();
      return client;
    }),
  );

  let calls = 0;
  let failures = 0;
  const drive = async (ms: number) => {
    const end = Date.now() + ms;
    await Promise.all(
      clients.map(async (client, w) => {
        for (let i = w; Date.now() < end; i++) {
          const name = names[i % names.length] ?? 'couchers_ping';
          const r = await callTool(client, name, SAMPLE_ARGS[name]);
          calls++;
          if (r.isError) failures++;
          stack.backend.calls.length = 0;
          await sleep(pace);
        }
      }),
    );
  };

  await drive(Math.min(5_000, DURATION_MS / 4));
  const before = heapMb();
  const during = handles();
  await drive(DURATION_MS);
  const after = heapMb();
  const duringEnd = handles();
  process.stdout.write(
    `soak: ${calls} calls, ${failures} failures, heap ${before.toFixed(1)} -> ${after.toFixed(1)} MiB\n`,
  );
  await Promise.all(clients.map((c) => c.close()));
  await stack.close();
  await sleep(500);
  expect(failures).toBe(0);
  expect(calls).toBeGreaterThan(100);
  expect(after - before).toBeLessThan(25);
  expect(duringEnd - during).toBeLessThanOrEqual(WORKERS * 2);
  expect(handles() - baseline).toBeLessThanOrEqual(2);
});
