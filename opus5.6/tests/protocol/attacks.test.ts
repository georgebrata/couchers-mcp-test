import { mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_KEYS } from '../support/fake-couchers.js';
import { startHttpHarness, type HttpHarness } from '../support/http-harness.js';

describe('HTTP attacks', () => {
  let harness: HttpHarness | undefined;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  const start = async (): Promise<HttpHarness> => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'couchers-attack-'));
    harness = await startHttpHarness(path.join(dir, 'oauth.sqlite'));
    return harness;
  };

  it('rejects a missing bearer token', async () => {
    const { baseUrl } = await start();
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(response.status).toBe(401);
  });

  it('rejects the Couchers API key used as a bearer token', async () => {
    const { baseUrl } = await start();
    const response = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${FAKE_KEYS.scoped24}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    expect(response.status).toBe(401);
  });

  it('rejects a forged Origin', async () => {
    const { baseUrl } = await start();
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        `${baseUrl}/mcp`,
        {
          method: 'POST',
          headers: {
            origin: 'https://evil.example',
            'content-type': 'application/json',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
    expect(status).toBe(403);
  });

  it('serves protected resource metadata', async () => {
    const { baseUrl } = await start();
    const response = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { resource: string };
    expect(body.resource).toBe(`${baseUrl}/mcp`);
  });
});
