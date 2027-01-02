import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler, type McpServer } from '@modelcontextprotocol/server';
import type { Loose } from './harness.js';

export const ERAS = ['modern', 'legacy'] as const;
export type Era = (typeof ERAS)[number];

export function testClient(era: Era): Client {
  return new Client(
    { name: 'couchers-mcp-test', version: '1.0.0' },
    era === 'modern'
      ? { versionNegotiation: { mode: { pin: '2026-07-28' } } }
      : { versionNegotiation: { mode: 'legacy' }, supportedProtocolVersions: ['2025-11-25'] },
  );
}

/** Connects a real client to a server through the HTTP handler without sockets. */
export async function connectInProcess(factory: () => McpServer, era: Era = 'modern') {
  const handler = createMcpHandler(factory, { legacy: 'stateless' });
  const client = testClient(era);
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://test.local/mcp'), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
  return {
    client,
    close: async () => {
      await client.close();
      await handler.close();
    },
  };
}

export async function callTool(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const first = result.content[0] as { type: string; text: string } | undefined;
  let body: Loose;
  try {
    body = JSON.parse(first?.text ?? 'null');
  } catch {
    body = first?.text;
  }
  return { isError: result.isError === true, body, structured: result.structuredContent as Loose };
}
