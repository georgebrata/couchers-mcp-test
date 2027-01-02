import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServer } from '../../src/server.js';
import { fakeGateway } from '../fake-backend/gateway.js';

const handler = createMcpHandler(
  () =>
    createServer(fakeGateway, { toolsets: ['profiles', 'inbox', 'events'], enableMessages: false }),
  { legacy: 'stateless' },
);
const client = new Client(
  { name: 'gptluna6-conformance', version: '0.1.0' },
  { versionNegotiation: { mode: { pin: '2026-07-28' } } },
);
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://local.invalid/mcp'), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
  assert.equal(client.getProtocolEra(), 'modern');
  assert.match(client.getInstructions() ?? '', /untrusted/i);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 19);
  assert.equal(
    tools.some((tool) => tool.name === 'couchers_get_chat_messages'),
    false,
  );
  const result = await client.callTool({ name: 'couchers_ping', arguments: {} });
  assert.equal(result.isError, undefined);
  assert.equal(
    (result.structuredContent as { data: { user: { username: string } } }).data.user.username,
    'riverfox',
  );
  process.stdout.write(
    'MCP SDK v2 in-process conformance passed (2026-07-28, 19 configured tools).\n',
  );
} finally {
  await client.close();
  await handler.close();
}
