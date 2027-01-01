import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_KEYS, startFakeCouchers, type FakeCouchers } from '../support/fake-couchers.js';

const CLI = path.resolve('dist/cli.js');

const rpc = (id: number, method: string, params: Record<string, unknown> = {}) =>
  `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;

describe('stdio CLI', () => {
  let fake: FakeCouchers | undefined;

  afterEach(async () => {
    await fake?.close();
  });

  it('speaks JSON-RPC on stdout and exits when stdin closes', async () => {
    fake = await startFakeCouchers();
    const child = spawn(process.execPath, [CLI], {
      env: {
        ...process.env,
        COUCHERS_API_KEY: FAKE_KEYS.scoped24,
        COUCHERS_GRPC_TARGET: fake.target,
        COUCHERS_INSECURE_LOCALHOST: 'true',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines: string[] = [];
    const stdout = createInterface({ input: child.stdout });
    stdout.on('line', (line) => {
      lines.push(line);
    });

    child.stdin.write(
      rpc(1, 'initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'stdio-test', version: '0.0.0' },
      }),
    );

    const initialized = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for initialize')), 10_000);
      const check = (): void => {
        const match = lines.find((line) => line.includes('"id":1'));
        if (match !== undefined) {
          clearTimeout(timer);
          resolve(match);
        } else {
          setTimeout(check, 50);
        }
      };
      check();
    });
    expect(JSON.parse(initialized) as { jsonrpc: string; id: number }).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
    });
    for (const line of lines) {
      expect(() => {
        JSON.parse(line);
      }).not.toThrow();
    }

    child.stdin.end();
    const code = await new Promise<number | null>((resolve) => {
      child.on('exit', (exitCode) => resolve(exitCode));
    });
    expect(code).toBe(0);
  });
});
