import { describe, expect, it } from 'vitest';
import { ConfigError, DEFAULT_GRPC_TARGET, loadConfig } from '../../src/config.js';
import { parseApiKey, resolveApiKey } from '../../src/credentials.js';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

describe('configuration boundaries', () => {
  it('uses the smallest toolset and secure production target by default', () => {
    const config = loadConfig({});
    expect(config.toolsets).toEqual(['profiles']);
    expect(config.grpcTarget).toBe(DEFAULT_GRPC_TARGET);
    expect(config.enableMessages).toBe(false);
    expect(config.insecureLoopback).toBe(false);
  });

  it('rejects unknown toolsets, writes and unsafe upstream targets', () => {
    expect(() => loadConfig({ COUCHERS_TOOLSETS: 'profiles,admin' })).toThrow(ConfigError);
    expect(() => loadConfig({ COUCHERS_ENABLE_WRITES: 'true' })).toThrow(/not supported/);
    expect(() => loadConfig({ COUCHERS_CALLS_PER_MINUTE: '21' })).toThrow();
    expect(() => loadConfig({ COUCHERS_AGGREGATE_PER_MINUTE: '61' })).toThrow();
    expect(() => loadConfig({ COUCHERS_GRPC_TARGET: 'attacker.example:443' })).toThrow(/must be/);
    expect(() => loadConfig({ COUCHERS_GRPC_TARGET: 'localhost:50051' })).toThrow(/must be/);
    expect(() => loadConfig({ COUCHERS_API_KEY: 'too-short' })).toThrow(/COUCHERS_API_KEY/);
    expect(() =>
      loadConfig({ COUCHERS_API_KEY: 'secret-value-1234567', COUCHERS_API_KEY_FILE: '/tmp/key' }),
    ).toThrow(/either COUCHERS_API_KEY/);
    expect(loadConfig({ COUCHERS_TOOLSETS: '' }).toolsets).toEqual([]);
  });

  it('permits plaintext only for an explicitly enabled loopback target', () => {
    const config = loadConfig({
      COUCHERS_GRPC_TARGET: '127.0.0.1:50051',
      COUCHERS_INSECURE_LOOPBACK: 'true',
    });
    expect(config.insecureLoopback).toBe(true);
    expect(() =>
      loadConfig({ COUCHERS_GRPC_TARGET: DEFAULT_GRPC_TARGET, COUCHERS_INSECURE_LOOPBACK: 'true' }),
    ).toThrow(/cannot be used/);
  });

  it('keeps API keys printable but redacted when stringified', () => {
    const secret = parseApiKey('secret-value-1234567');
    expect(secret.reveal()).toBe('secret-value-1234567');
    expect(String(secret)).toBe('[redacted]');
    expect(JSON.stringify(secret)).toBe('"[redacted]"');
    expect(() => parseApiKey('${COUCHERS_API_KEY}')).toThrow(/malformed/);
  });

  it('rejects key files readable by other local users and removes raw environment keys', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'gptluna6-credential-test-'));
    const file = path.join(dir, 'key');
    try {
      await writeFile(file, 'secret-value-1234567', { mode: 0o644 });
      await expect(resolveApiKey({ COUCHERS_API_KEY_FILE: file })).rejects.toThrow(
        /must not be readable/,
      );
      await writeFile(file, 'secret-value-1234567', { mode: 0o600 });
      await chmod(file, 0o600);
      expect((await resolveApiKey({ COUCHERS_API_KEY_FILE: file })).reveal()).toBe(
        'secret-value-1234567',
      );
      await expect(
        resolveApiKey({ COUCHERS_API_KEY_FILE: path.join(dir, 'missing') }),
      ).rejects.toThrow(/Cannot read/);
      await expect(resolveApiKey({})).rejects.toThrow(/No Couchers API key/);
      const env: NodeJS.ProcessEnv = { COUCHERS_API_KEY: 'secret-value-1234567' };
      await resolveApiKey(env);
      expect(env.COUCHERS_API_KEY).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
