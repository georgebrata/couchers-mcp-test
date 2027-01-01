import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { CouchersGateway } from '../../src/grpc/gateway.js';
import { createLogger } from '../../src/logger.js';
import { createCouchersServer } from '../../src/server.js';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from '../support/fake-couchers.js';

describe('couchers_ping over MCP', () => {
  let fake: FakeCouchers | undefined;
  let gateway: CouchersGateway | undefined;

  afterEach(async () => {
    gateway?.close();
    await fake?.close();
  });

  const connect = async (mode: 'legacy' | 'auto') => {
    fake = await startFakeCouchers();
    gateway = new CouchersGateway({
      target: fake.target,
      insecureLocalhost: true,
      tlsRoots: 'system',
      apiKey: FAKE_KEYS.scoped24,
      keyCheck: 'first-call',
      logger: createLogger(),
    });
    const server = createCouchersServer({
      gateway,
      toolsets: ['profiles', 'inbox', 'events'],
      enableMessages: false,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client(
      { name: 'test-client', version: '0.0.0' },
      mode === 'auto' ? { versionNegotiation: { mode: 'auto' } } : undefined,
    );
    await client.connect(clientTransport);
    return { client, server };
  };

  it('lists tools and pings in the 2025 era', async () => {
    const { client, server } = await connect('legacy');
    const listed = await client.listTools();
    expect(listed.tools.some((tool) => tool.name === 'couchers_ping')).toBe(true);
    expect(listed.tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
    const result = await client.callTool({ name: 'couchers_ping', arguments: {} });
    expect(result.isError).not.toBe(true);
    const structured = result.structuredContent as { data: { unseen_message_count: number } };
    expect(structured.data.unseen_message_count).toBe(1);
    await client.close();
    await server.close();
  });

  it('lists tools and pings in the 2026 era', async () => {
    const { client, server } = await connect('auto');
    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toContain('couchers_ping');
    const result = await client.callTool({ name: 'couchers_ping', arguments: {} });
    expect(result.isError).not.toBe(true);
    await client.close();
    await server.close();
  });
});
