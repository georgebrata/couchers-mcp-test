import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable, Writable } from 'node:stream';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { readSecret, runCli, type CliIo } from '../../src/cli.js';
import { loadConfig } from '../../src/config.js';
import { silentLogger } from '../../src/observability/logger.js';
import type { KeyStore } from '../../src/security/credentials.js';
import { Secret } from '../../src/security/redaction.js';
import { startStdio } from '../../src/transports/stdio.js';
import { captureLogger, memoryTransport } from '../helpers/harness.js';
import { testClient } from '../helpers/mcp.js';
import { freePort } from '../helpers/raw-http.js';
import { testHash } from '../helpers/oauth.js';

const KEY = 'Zx81kQ0pLmN4vB7cR2tY6wE9uI3oP5aS8dF1gH0jK_static';
const original = { ...console };
afterEach(() => {
  Object.assign(console, original);
});

function sink() {
  let data = '';
  const stream = new Writable({
    write(chunk: Buffer, _e, cb) {
      data += chunk.toString();
      cb();
    },
  });
  return { stream, text: () => data };
}

function setup(extra: Partial<CliIo> = {}, input = '') {
  const out = sink();
  const err = sink();
  let stored: string | null = null;
  const store: KeyStore = {
    get: () => Promise.resolve(stored),
    set: (v) => {
      stored = v;
      return Promise.resolve();
    },
    delete: () => {
      const had = stored !== null;
      stored = null;
      return Promise.resolve(had);
    },
  };
  const transport = memoryTransport();
  const io: CliIo = {
    env: {},
    stdin: Readable.from([input]),
    stdout: out.stream,
    stderr: err.stream,
    keychain: () => Promise.resolve(store),
    logger: silentLogger,
    overrides: { transport },
    shutdown: () => Promise.resolve(),
    ...extra,
  };
  return { io, out, err, transport, run: (...argv: string[]) => runCli(argv, io) };
}

function tty(chunks: string[]) {
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => undefined });
  const feed = (next: string[]) => {
    setImmediate(() => {
      const [c, ...rest] = next;
      if (c === undefined) return;
      stdin.write(c);
      feed(rest);
    });
  };
  feed(chunks);
  return stdin;
}

describe('cli', () => {
  it('prints help, version and methods', async () => {
    const c = setup();
    expect(await c.run('--help')).toBe(0);
    expect(await c.run('-v')).toBe(0);
    expect(c.out.text()).toContain('Usage:');
    const m = setup();
    await m.run('allowed-methods', '--no-messages');
    expect(JSON.parse(m.out.text())).toHaveLength(21);
  });

  it.each([[['--bogus']], [['--transport', 'ws']], [['frobnicate']], [['key', 'x']]])(
    'rejects usage %j',
    async (argv) => {
      const c = setup();
      expect(await c.run(...argv)).toBe(2);
      expect(c.err.text()).toMatch(/^couchers-mcp: /);
    },
  );

  it('manages the stored key', async () => {
    const c = setup({}, 'my-secret-key\n');
    await c.run('key', 'status');
    await c.run('key', 'set');
    await c.run('key', 'status');
    await c.run('key', 'delete');
    await c.run('key', 'delete');
    expect(c.out.text().trim().split('\n')).toEqual([
      'No API key is stored.',
      'API key stored in the OS keychain.',
      'An API key is stored.',
      'API key removed.',
      'No API key is stored.',
    ]);
    expect(await setup({}, 'x'.repeat(5000)).run('key', 'set')).toBe(2);
  });

  it('reads hidden input from a terminal', async () => {
    const c = setup({ stdin: tty(['ab', 'x\u007fc\r']) });
    expect(await readSecret(c.io, '> ')).toBe('abc');
    expect(c.err.text()).toBe('> \n');
    await expect(readSecret(setup({ stdin: tty(['\u0003']) }).io, '> ')).rejects.toThrow(
      'Cancelled',
    );
  });

  it('hashes passphrases', async () => {
    const c = setup({}, 'a sufficiently long passphrase\n');
    expect(await c.run('hash-passphrase')).toBe(0);
    expect(c.out.text()).toMatch(/^\$argon2id\$/);
    const mismatch = setup({ stdin: tty(['one\r', 'two\r']) });
    expect(await mismatch.run('hash-passphrase')).toBe(2);
    expect(await setup({}, 'short').run('hash-passphrase')).toBe(1);
  });

  it('runs doctor', async () => {
    const c = setup({ env: { COUCHERS_API_KEY: KEY, COUCHERS_ENABLE_MESSAGES: 'true' } });
    expect(await c.run('doctor')).toBe(0);
    expect(c.out.text()).toContain('loaded from env');
    expect(c.out.text()).toContain('Private messages: enabled');
    expect(c.out.text()).not.toContain(KEY);
    const d = setup({ env: { COUCHERS_API_KEY: KEY, COUCHERS_LOG_LEVEL: 'silent' } });
    delete d.io.logger;
    expect(await d.run('doctor')).toBe(0);
  });

  it('reports credential warnings', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cmcp-cli-'));
    const file = path.join(dir, 'k');
    writeFileSync(file, KEY);
    chmodSync(file, 0o644);
    const logs = captureLogger();
    await setup({ env: { COUCHERS_API_KEY_FILE: file }, logger: logs.logger }).run('doctor');
    if (process.platform !== 'win32') expect(logs.text()).toContain('credentials.warning');
    rmSync(dir, { recursive: true });
  });

  it('serves stdio until shutdown', async () => {
    const c = setup({ env: { COUCHERS_API_KEY: KEY } });
    expect(await c.run()).toBe(0);
    expect(c.transport.closed).toBe(true);
  });

  it('serves HTTP until a signal arrives', async () => {
    const logs = captureLogger();
    const env = {
      COUCHERS_API_KEY: 'another-api-key',
      MCP_PORT: String(await freePort()),
      MCP_OPERATOR_PASSPHRASE_HASH: await testHash(),
      MCP_SERVER_TOKEN: KEY,
    };
    const c = setup({ env, logger: logs.logger });
    delete c.io.shutdown;
    const done = c.run('serve', '--transport', 'http');
    while (!logs.text().includes('http.listening')) await new Promise((r) => setTimeout(r, 10));
    process.emit('SIGTERM');
    expect(await done).toBe(0);
    expect(logs.text()).toContain('static_token_enabled');
    expect(c.transport.closed).toBe(true);
  });

  it('rejects reused tokens and cleans up after startup failure', async () => {
    const same = setup({
      env: {
        COUCHERS_API_KEY: KEY,
        MCP_OPERATOR_PASSPHRASE_HASH: await testHash(),
        MCP_SERVER_TOKEN: KEY,
      },
    });
    expect(await same.run('--transport', 'http')).toBe(2);
    expect(same.err.text()).toContain('must differ');
    const bad = setup({
      env: {
        COUCHERS_API_KEY: KEY,
        MCP_PORT: String(await freePort()),
        MCP_OPERATOR_PASSPHRASE_HASH: '$argon2id$bad',
      },
    });
    expect(await bad.run('--transport', 'http')).toBe(1);
    expect(bad.transport.closed).toBe(true);
  });

  it('stops stdio when input has ended', async () => {
    const stdin = Readable.from([]);
    stdin.resume();
    await new Promise((r) => stdin.once('end', r));
    const c = setup({ env: { COUCHERS_API_KEY: KEY }, stdin });
    delete c.io.shutdown;
    expect(await c.run()).toBe(0);
  });
});

describe('stdio transport in process', () => {
  it('serves a client and logs transport errors', async () => {
    const logs = captureLogger();
    const app = await createApp(loadConfig({}), new Secret(KEY), logs.logger, {
      transport: memoryTransport(),
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const handle = startStdio(app, b);
    const client = testClient('legacy');
    await client.connect(a);
    expect((await client.listTools()).tools).toHaveLength(19);
    b.onerror?.(new Error('x'));
    expect(logs.text()).toContain('stdio.connected');
    await client.close();
    await handle.close();
  });
});
