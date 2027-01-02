import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { createServer } from '../../src/server.js';
import { fakeGateway } from '../fake-backend/gateway.js';

describe('MCP protocol surface', () => {
  it('advertises only the configured tools and returns structured read-only data', async () => {
    const handler = createMcpHandler(
      () => createServer(fakeGateway, { toolsets: ['profiles'], enableMessages: false }),
      { legacy: 'stateless' },
    );
    const client = new Client(
      { name: 'gptluna6-test', version: '1.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
        fetch: (url, init) => handler.fetch(new Request(url, init)),
      }),
    );
    try {
      expect(client.getInstructions()).toContain('untrusted');
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(9);
      expect(
        tools.every(
          (tool) =>
            tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint === false,
        ),
      ).toBe(true);
      const result = await client.callTool({ name: 'couchers_ping', arguments: {} });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        schema_version: 1,
        data: { user: { username: 'riverfox' } },
      });
      const invalid = await client.callTool({ name: 'couchers_search_users', arguments: {} });
      expect(invalid.isError).toBe(true);
      expect(invalid.structuredContent).toBeUndefined();
    } finally {
      await client.close();
      await handler.close();
    }
  });
});
