#!/usr/bin/env node
import { loadConfig, type TransportName } from './config.js';
import { logger } from './log.js';
import { initRuntime, shutdownRuntime } from './runtime.js';
import { startHttp } from './transports/http.js';
import { startStdio } from './transports/stdio.js';
import { hashPassword } from './auth/password.js';

function parseTransport(argv: string[]): TransportName | 'hash-password' {
  const hashIndex = argv.indexOf('hash-password');
  if (hashIndex !== -1) {
    return 'hash-password';
  }
  const flagIndex = argv.indexOf('--transport');
  const value = flagIndex === -1 ? 'stdio' : argv[flagIndex + 1];
  if (value === 'stdio' || value === 'http') {
    return value;
  }
  throw new Error('Usage: couchers-mcp --transport stdio|http');
}

async function main(): Promise<void> {
  const mode = parseTransport(process.argv.slice(2));
  if (mode === 'hash-password') {
    const password = process.argv[3];
    if (!password) {
      throw new Error('Usage: couchers-mcp hash-password <password>');
    }
    process.stderr.write(`${await hashPassword(password)}\n`);
    return;
  }

  const config = await loadConfig(mode);
  await initRuntime(config);
  if (mode === 'stdio') {
    await startStdio();
    return;
  }
  await startHttp(config);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'startup failed';
  logger.error({ err: message }, 'couchers-mcp failed to start');
  shutdownRuntime();
  process.exit(1);
});
