import type { Readable, Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { createApp, type AppOverrides } from './app.js';
import { ConfigError, loadConfig, type Env, type TransportKind } from './config.js';
import { UPSTREAM_COMMIT } from './gen/proto-meta.js';
import { createLogger, type Logger } from './observability/logger.js';
import { runtimeAllowlist } from './security/allowlist.js';
import {
  CredentialError,
  openKeychain,
  resolveApiKey,
  toApiKey,
  type KeyStore,
} from './security/credentials.js';
import { Redactor } from './security/redaction.js';
import { ScopeProbeError } from './security/scope-probe.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

const HELP = `${SERVER_NAME} ${SERVER_VERSION} - read-only MCP server for your Couchers.org account

Usage:
  couchers-mcp [--transport stdio|http]   Start the server (default: stdio)
  couchers-mcp key set                    Store your API key in the OS keychain
  couchers-mcp key status                 Show whether a key is stored
  couchers-mcp key delete                 Remove the stored key
  couchers-mcp doctor                     Check configuration and key scope
  couchers-mcp allowed-methods [--no-messages]
                                          Print the gRPC methods a key should allow
  couchers-mcp hash-passphrase            Create MCP_OPERATOR_PASSPHRASE_HASH for HTTP mode

Options:
  -h, --help       Show this help
  -v, --version    Show the version
`;

export interface CliIo {
  env: Env;
  stdin: Readable & { isTTY?: boolean; setRawMode?: (mode: boolean) => unknown };
  stdout: Writable;
  stderr: Writable;
  keychain?: () => Promise<KeyStore>;
  logger?: Logger;
  overrides?: AppOverrides;
  /** Resolves when the server should stop. */
  shutdown?: () => Promise<void>;
}

class UsageError extends Error {
  override readonly name = 'UsageError';
}

async function readAll(stream: Readable): Promise<string> {
  let data = '';
  for await (const chunk of stream as AsyncIterable<Buffer | string>) {
    data += chunk.toString();
    if (data.length > 4096) throw new UsageError('Input is too long');
  }
  return data.replace(/\r?\n$/, '');
}

/** Reads a secret without echoing it. */
export function readSecret(io: CliIo, prompt: string): Promise<string> {
  const { stdin } = io;
  if (!stdin.isTTY || !stdin.setRawMode) return readAll(stdin);
  io.stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const done = (error?: Error) => {
      stdin.off('data', onData);
      stdin.setRawMode?.(false);
      stdin.pause();
      io.stderr.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: Buffer | string) => {
      for (const ch of chunk.toString()) {
        if (ch === '\r' || ch === '\n') {
          done();
          return;
        }
        if (ch === '\u0003' || ch === '\u0004') {
          done(new UsageError('Cancelled'));
          return;
        }
        value = ch === '\u007f' || ch === '\b' ? value.slice(0, -1) : value + ch;
      }
    };
    stdin.on('data', onData);
  });
}

function waitForSignal(transport: TransportKind, stdin: Readable): Promise<void> {
  return new Promise((resolve) => {
    const stop = () => {
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    if (transport === 'stdio') {
      if (stdin.readableEnded || stdin.destroyed) stop();
      stdin.once('end', stop);
      stdin.once('close', stop);
    }
  });
}

async function boot(io: CliIo, transport: TransportKind) {
  const config = loadConfig(io.env, transport);
  const credential = await resolveApiKey(io.env, transport, io.keychain);
  const redactor = new Redactor();
  redactor.register(credential.key);
  for (const s of [config.http?.staticToken, config.http?.authStateKey]) {
    if (s) redactor.register(s);
  }
  if (config.http?.staticToken?.equals(credential.key)) {
    throw new ConfigError('MCP_SERVER_TOKEN must differ from the Couchers API key');
  }
  const logger = io.logger ?? createLogger({ level: config.logLevel, redactor });
  if (credential.warning) logger.warn('credentials.warning', { reason: credential.warning });
  const app = await createApp(config, credential.key, logger, io.overrides);
  return { app, source: credential.source };
}

async function serve(io: CliIo, transport: TransportKind): Promise<void> {
  let handle: { close(): Promise<void> };
  if (transport === 'stdio') {
    const { redirectConsoleToStderr, startStdio } = await import('./transports/stdio.js');
    redirectConsoleToStderr();
    const { app } = await boot(io, transport);
    handle = startStdio(app);
  } else {
    const { startHttp } = await import('./transports/http.js');
    const { app } = await boot(io, transport);
    if (app.config.http?.staticToken) {
      app.logger.warn('auth.static_token_enabled', {
        reason: 'MCP_SERVER_TOKEN is set. Prefer OAuth and use this only for clients without it.',
      });
    }
    try {
      handle = await startHttp(app);
    } catch (error) {
      app.close();
      throw error;
    }
  }
  await (io.shutdown ? io.shutdown() : waitForSignal(transport, io.stdin));
  await handle.close();
}

async function keyCommand(io: CliIo, action: string | undefined): Promise<void> {
  const open = io.keychain ?? openKeychain;
  const out = (s: string) => io.stdout.write(`${s}\n`);
  switch (action) {
    case 'set': {
      const store = await open();
      const key = toApiKey(await readSecret(io, 'Couchers API key: '));
      await store.set(key.reveal());
      out('API key stored in the OS keychain.');
      return;
    }
    case 'status':
      out((await (await open()).get()) ? 'An API key is stored.' : 'No API key is stored.');
      return;
    case 'delete':
      out((await (await open()).delete()) ? 'API key removed.' : 'No API key is stored.');
      return;
    default:
      throw new UsageError('Usage: couchers-mcp key set|status|delete');
  }
}

async function hashCommand(io: CliIo): Promise<void> {
  const { hashPassphrase } = await import('./auth/passphrase.js');
  const first = await readSecret(io, 'New operator passphrase (not your Couchers password): ');
  if (io.stdin.isTTY && (await readSecret(io, 'Repeat passphrase: ')) !== first) {
    throw new UsageError('Passphrases do not match');
  }
  io.stdout.write(`${await hashPassphrase(first)}\n`);
}

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  try {
    let parsed;
    try {
      parsed = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
          transport: { type: 'string', default: 'stdio' },
          'no-messages': { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h', default: false },
          version: { type: 'boolean', short: 'v', default: false },
        },
      });
    } catch (error) {
      throw new UsageError(`${(error as Error).message}\nRun "couchers-mcp --help" for usage.`);
    }
    const { values, positionals } = parsed;
    if (values.help) {
      io.stdout.write(HELP);
      return 0;
    }
    if (values.version) {
      io.stdout.write(`${SERVER_VERSION}\n`);
      return 0;
    }
    const transport = values.transport;
    if (transport !== 'stdio' && transport !== 'http') {
      throw new UsageError('--transport must be "stdio" or "http"');
    }
    const [command, arg] = positionals;
    switch (command) {
      case undefined:
      case 'serve':
        await serve(io, transport);
        return 0;
      case 'key':
        await keyCommand(io, arg);
        return 0;
      case 'allowed-methods':
        io.stdout.write(
          `${JSON.stringify([...runtimeAllowlist(!values['no-messages'])], null, 2)}\n`,
        );
        return 0;
      case 'hash-passphrase':
        await hashCommand(io);
        return 0;
      case 'doctor': {
        const { app, source } = await boot(io, transport);
        app.close();
        io.stdout.write(
          [
            `${SERVER_NAME} ${SERVER_VERSION} (Couchers API ${UPSTREAM_COMMIT.slice(0, 12)})`,
            `Target: ${app.config.grpcTarget}`,
            `API key: loaded from ${source}, scope check passed`,
            `Toolsets: ${app.access.toolsets.join(', ')}`,
            `Private messages: ${app.access.messages ? 'enabled' : 'disabled'}`,
            '',
          ].join('\n'),
        );
        return 0;
      }
      default:
        throw new UsageError(`Unknown command "${command}". Run "couchers-mcp --help".`);
    }
  } catch (error) {
    const known =
      error instanceof UsageError ||
      error instanceof ConfigError ||
      error instanceof CredentialError ||
      error instanceof ScopeProbeError;
    const message = error instanceof Error ? error.message : 'Unexpected error';
    io.stderr.write(`${SERVER_NAME}: ${new Redactor().text(message)}\n`);
    return known ? 2 : 1;
  }
}
