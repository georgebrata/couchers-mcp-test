import { createMcpHandler } from '@modelcontextprotocol/server';
import { createServer } from '../../src/server/create-server.js';

export async function callTool(name: string, args: Record<string, unknown> = {}): Promise<{
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }>;
}> {
  const handler = createMcpHandler(() => createServer());
  const response = await handler.fetch(
    new Request('http://127.0.0.1/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        host: '127.0.0.1',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    }),
  );
  const text = await response.text();
  const dataLine = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('data:'));
  const payload = dataLine ? dataLine.slice(5).trim() : text;
  const parsed = JSON.parse(payload) as {
    result?: {
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
      content?: Array<{ type: string; text?: string }>;
    };
    error?: { message: string };
  };
  if (parsed.error) {
    throw new Error(parsed.error.message);
  }
  return parsed.result ?? {};
}

export async function listTools(): Promise<string[]> {
  const handler = createMcpHandler(() => createServer());
  const response = await handler.fetch(
    new Request('http://127.0.0.1/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        host: '127.0.0.1',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    }),
  );
  const text = await response.text();
  const dataLine = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('data:'));
  const payload = dataLine ? dataLine.slice(5).trim() : text;
  const parsed = JSON.parse(payload) as { result?: { tools?: Array<{ name: string }> } };
  return (parsed.result?.tools ?? []).map((tool) => tool.name);
}
