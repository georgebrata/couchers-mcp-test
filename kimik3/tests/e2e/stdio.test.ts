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
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const entry = fileURLToPath(new URL('../../src/index.ts', import.meta.url));
const root = fileURLToPath(new URL('../..', import.meta.url));
const args = ['--import', 'tsx', entry, '--transport', 'stdio'];

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
});
afterAll(() => backend.stop());

const env = (extra: Record<string, string> = {}) => ({
  PATH: process.env['PATH'] ?? '',
  ...(process.env['SystemRoot'] ? { SystemRoot: process.env['SystemRoot'] } : {}),
  COUCHERS_API_KEY: SCOPED_KEY,
  COUCHERS_GRPC_TARGET: backend.target,
  COUCHERS_INSECURE_LOCALHOST: 'true',
  COUCHERS_LOG_LEVEL: 'info',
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

    const { tools } = await client.listTools();
    expect(tools).toHaveLength(19);
    for (const tool of tools) {
      const r = await callTool(client, tool.name, SAMPLE_ARGS[tool.name]);
      expect(r.isError, tool.name).toBe(false);
      expect(JSON.stringify(r.body)).toContain('untrusted_third_party_member_data');
    }
    await client.close();

    expect(stderr).toContain('scope_probe.passed');
    // No secret or member-PII leakage into logs.
    expect(stderr).not.toContain(SCOPED_KEY);
    expect(stderr).not.toContain(CANARY);
  });

  it('refuses to start with an unrestricted key', async () => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: env({ COUCHERS_API_KEY: UNRESTRICTED_KEY }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString();
    });
    const [code] = (await once(child, 'exit')) as [number];
    expect(code).toBe(1);
    expect(stderr).toContain('UNRESTRICTED');
    expect(stderr).not.toContain(UNRESTRICTED_KEY);
  });

  it('fails fast without credentials', async () => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { PATH: process.env['PATH'] ?? '', COUCHERS_GRPC_TARGET: backend.target },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString();
    });
    const [code] = (await once(child, 'exit')) as [number];
    expect(code).toBe(1);
    expect(stderr).toContain('COUCHERS_API_KEY');
  });
});
