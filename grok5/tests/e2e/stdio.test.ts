import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SCOPED_KEY,
  startFakeBackend,
  UNRESTRICTED_KEY,
  type FakeBackend,
} from '../fake-backend/server.js';
import { CANARY, SAMPLE_ARGS } from '../fixtures/data.js';
import { callTool, ERAS, testClient } from '../helpers/mcp.js';

const entry = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
const root = fileURLToPath(new URL('../..', import.meta.url));
const args = ['--import', 'tsx', entry, '--transport', 'stdio'];

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
});
afterAll(() => backend.stop());

const env = (extra: Record<string, string> = {}) => ({
  PATH: process.env.PATH ?? '',
  ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  COUCHERS_API_KEY: SCOPED_KEY,
  COUCHERS_GRPC_TARGET: backend.target,
  COUCHERS_INSECURE_LOCALHOST: 'true',
  COUCHERS_LOG_LEVEL: 'debug',
  ...extra,
});

describe('stdio transport', () => {
  it.each(ERAS)('serves tools in the %s era', async (era) => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args,
      cwd: root,
      env: env(),
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (c: Buffer) => {
      stderr += c.toString();
    });
    const client = testClient(era);
    await client.connect(transport);
    expect(client.getProtocolEra()).toBe(era);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(19);
    for (const tool of tools) {
      const r = await callTool(client, tool.name, SAMPLE_ARGS[tool.name]);
      expect(r.isError, tool.name).toBe(false);
    }
    await client.close();
    expect(stderr).toContain('scope_probe.passed');
    expect(stderr).not.toContain(SCOPED_KEY);
    expect(stderr).not.toContain('Maria');
    expect(stderr).not.toContain(CANARY.email);
  });

  it('writes only JSON-RPC to stdout and exits when stdin closes', async () => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: env({ COUCHERS_TOOLSETS: 'events' }),
    });
    let out = '';
    child.stdout.on('data', (c: Buffer) => {
      out += c.toString();
      if (out.includes('"id":2')) child.stdin.end();
    });
    const send = (m: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'raw', version: '1' },
      },
    });
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
    const [code] = (await once(child, 'close')) as [number];
    expect(code).toBe(0);
    const lines = out.trim().split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' });
    expect(
      (JSON.parse(lines[1] ?? '') as { result: { tools: unknown[] } }).result.tools,
    ).toHaveLength(4);
  });

  it('refuses to start with an unrestricted key', async () => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: env({ COUCHERS_API_KEY: UNRESTRICTED_KEY }),
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    const [code] = (await once(child, 'close')) as [number];
    expect(code).toBe(2);
    expect(out).toBe('');
    expect(err).toContain('unrestricted');
    expect(err).not.toContain(UNRESTRICTED_KEY);
  });
});
