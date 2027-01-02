import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, DEFAULT_GRPC_TARGET, loadConfig, parseToolsets } from '../../src/config.js';
import {
  CredentialError,
  openKeychain,
  resolveApiKey,
  toApiKey,
  type KeyStore,
} from '../../src/security/credentials.js';

const HASH = '$argon2id$v=19$m=64,t=1,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA';
const http = (env: Record<string, string> = {}) =>
  loadConfig({ MCP_OPERATOR_PASSPHRASE_HASH: HASH, ...env }, 'http');
const TOKEN = 'Zx81kQ0pLmN4vB7cR2tY6wE9uI3oP5aS8dF1gH0jK_static';

describe('config', () => {
  it('applies safe defaults', () => {
    const c = loadConfig({ COUCHERS_TOOLSETS: '' });
    expect(c).toMatchObject({
      transport: 'stdio',
      grpcTarget: DEFAULT_GRPC_TARGET,
      insecure: false,
      pinIsrg: false,
      toolsets: ['profiles', 'inbox', 'events'],
      enableMessages: false,
      limits: { perToolPerMinute: 20, aggregatePerMinute: 60, concurrency: 3 },
    });
    expect(Object.isFrozen(c)).toBe(true);
  });

  it('parses toolsets', () => {
    expect(parseToolsets('events, profiles,events')).toEqual(['profiles', 'events']);
    expect(parseToolsets('')).toBeUndefined();
    expect(parseToolsets('admin')).toBeUndefined();
  });

  it.each([
    [{ COUCHERS_ENABLE_WRITES: 'true' }, /read-only/],
    [{ COUCHERS_ENABLE_MESSAGES: 'yes' }, /COUCHERS_ENABLE_MESSAGES/],
    [{ COUCHERS_TOOLSETS: 'nope' }, /COUCHERS_TOOLSETS/],
    [{ COUCHERS_RATE_TOTAL: '600' }, /COUCHERS_RATE_TOTAL/],
    [{ COUCHERS_GRPC_TARGET: 'evil.example.com:443' }, /loopback/],
    [{ COUCHERS_GRPC_TARGET: 'dns:///x' }, /host:port/],
    [{ COUCHERS_GRPC_TARGET: 'localhost:99999' }, /host:port/],
    [{ COUCHERS_INSECURE_LOCALHOST: 'true' }, /loopback/],
  ])('rejects %j', (env, message) => {
    expect(() => loadConfig(env)).toThrow(message);
  });

  it('allows plaintext loopback for stdio only', () => {
    const env = { COUCHERS_GRPC_TARGET: '[::1]:1761', COUCHERS_INSECURE_LOCALHOST: 'true' };
    expect(loadConfig(env).insecure).toBe(true);
    expect(() => http(env)).toThrow(/not permitted in HTTP mode/);
  });

  it('builds HTTP config', () => {
    expect(http().http).toMatchObject({
      host: '127.0.0.1',
      publicUrl: 'http://127.0.0.1:8787',
      enableDcr: true,
    });
    const c = http({
      MCP_HOST: '0.0.0.0',
      MCP_PUBLIC_URL: 'https://mcp.example.org/',
      MCP_SERVER_TOKEN: TOKEN,
      MCP_ALLOWED_ORIGINS: 'App.Example.com',
      MCP_CIMD_ALLOWED_HOSTS: 'claude.ai',
      MCP_STATIC_CLIENTS: '[{"client_id":"abc","redirect_uris":["https://a.example.com/cb"]}]',
      MCP_AUTH_STATE_DIR: '/tmp/x',
      MCP_AUTH_STATE_KEY: TOKEN,
    }).http;
    expect(c?.publicUrl).toBe('https://mcp.example.org');
    expect(c?.allowedOrigins).toEqual(['app.example.com']);
    expect(c?.staticClients).toHaveLength(1);
    expect(JSON.stringify(c)).not.toContain(TOKEN);
  });

  it.each([
    [{ MCP_PUBLIC_URL: 'http://mcp.example.org' }, /https/],
    [{ MCP_PUBLIC_URL: 'nope' }, /valid URL/],
    [{ MCP_PUBLIC_URL: 'https://mcp.example.org/path' }, /origin/],
    [{ MCP_HOST: '0.0.0.0' }, /MCP_PUBLIC_URL/],
    [{ MCP_SERVER_TOKEN: 'short' }, /MCP_SERVER_TOKEN/],
    [{ MCP_SERVER_TOKEN: 'a'.repeat(50) }, /random/],
    [{ MCP_STATIC_CLIENTS: '{' }, /JSON/],
    [{ MCP_AUTH_STATE_DIR: '/x' }, /together/],
    [{ MCP_ALLOWED_ORIGINS: 'https://x.com' }, /hostname/],
  ])('rejects HTTP config %j', (env, message) => {
    expect(() => http(env)).toThrow(message);
  });

  it('requires a passphrase hash and never echoes secrets', () => {
    expect(() => loadConfig({}, 'http')).toThrow(ConfigError);
    expect(() => http({ MCP_SERVER_TOKEN: 'leaky-secret' })).not.toThrow(/leaky-secret/);
  });
});

describe('credentials', () => {
  const store =
    (value: string | null): (() => Promise<KeyStore>) =>
    () =>
      Promise.resolve({
        get: () => Promise.resolve(value),
        set: () => Promise.resolve(),
        delete: () => Promise.resolve(true),
      });
  const KEY = 'abcdefgh12345678';

  it('reads and removes the env variable', async () => {
    const env: Record<string, string | undefined> = { COUCHERS_API_KEY: KEY };
    const c = await resolveApiKey(env, 'stdio');
    expect(c.source).toBe('env');
    expect(c.key.reveal()).toBe(KEY);
    expect(env.COUCHERS_API_KEY).toBeUndefined();
  });

  it('reads a key file', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cmcp-'));
    const file = path.join(dir, 'key');
    writeFileSync(file, `${KEY}\n`, { mode: 0o600 });
    expect((await resolveApiKey({ COUCHERS_API_KEY_FILE: file }, 'http')).warning).toBeUndefined();
    if (process.platform !== 'win32') {
      chmodSync(file, 0o644);
      expect((await resolveApiKey({ COUCHERS_API_KEY_FILE: file }, 'http')).warning).toMatch(
        /other users/,
      );
    }
    await expect(resolveApiKey({ COUCHERS_API_KEY_FILE: `${file}x` }, 'http')).rejects.toThrow(
      CredentialError,
    );
    await expect(
      resolveApiKey({ COUCHERS_API_KEY_FILE: file, COUCHERS_API_KEY: KEY }, 'http'),
    ).rejects.toThrow(/only one/);
    rmSync(dir, { recursive: true });
  });

  it('falls back to the keychain in stdio mode only', async () => {
    expect((await resolveApiKey({}, 'stdio', store(KEY))).source).toBe('keychain');
    await expect(resolveApiKey({}, 'stdio', store(null))).rejects.toThrow(/key set/);
    await expect(resolveApiKey({}, 'stdio', () => Promise.reject(new Error('x')))).rejects.toThrow(
      /key set/,
    );
    await expect(resolveApiKey({}, 'http', store(KEY))).rejects.toThrow(/HTTP mode/);
  });

  it('validates key format', () => {
    expect(() => toApiKey('${COUCHERS_API_KEY}')).toThrow(/placeholder/);
    expect(() => toApiKey('has space inside')).toThrow(/invalid format/);
  });

  it('wraps the native keyring', async () => {
    let saved: string | null = null;
    class AsyncEntry {
      getPassword() {
        return Promise.resolve(saved);
      }
      setPassword(v: string) {
        saved = v;
        return Promise.resolve();
      }
      deleteCredential() {
        saved = null;
        return Promise.resolve(true);
      }
    }
    const k = await openKeychain(() => Promise.resolve({ AsyncEntry } as never));
    await k.set(KEY);
    expect(await k.get()).toBe(KEY);
    expect(await k.delete()).toBe(true);
    await expect(openKeychain(() => Promise.reject(new Error('missing')))).rejects.toThrow(
      /not available/,
    );
  });
});
