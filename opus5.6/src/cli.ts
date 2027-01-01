#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin as input } from 'node:process';
import { hashPassword } from './auth/operator.js';
import { loadConfig } from './config.js';
import { CouchersGateway } from './grpc/gateway.js';
import { deleteKeychain, readKeychain, writeKeychain } from './keychain.js';
import { createLogger } from './logger.js';
import { startHttp } from './transports/http.js';
import { startStdio, stopStdio } from './transports/stdio.js';
import { PACKAGE_NAME, PACKAGE_VERSION } from './version.js';

const usage = (): void => {
  process.stderr.write(
    `${PACKAGE_NAME} ${PACKAGE_VERSION}\n` +
      'Usage:\n' +
      '  couchers-mcp [--transport stdio|http]\n' +
      '  couchers-mcp doctor\n' +
      '  couchers-mcp key set|delete\n' +
      '  couchers-mcp hash-password\n',
  );
};

const readSecret = async (prompt: string): Promise<string> => {
  const rl = createInterface({ input, output: process.stderr });
  try {
    return (await rl.question(prompt)).trim();
  } finally {
    rl.close();
  }
};

const runDoctor = async (): Promise<number> => {
  const logger = createLogger();
  const config = await loadConfig(process.env, 'stdio', readKeychain);
  const gateway = new CouchersGateway({
    target: config.grpcTarget,
    insecureLocalhost: config.insecureLocalhost,
    tlsRoots: config.tlsRoots,
    apiKey: config.apiKey,
    keyCheck: 'startup',
    logger,
  });
  try {
    await gateway.start();
    await gateway.call('/org.couchers.api.core.API/Ping', {}, 'doctor');
    process.stderr.write('Key check and ping succeeded.\n');
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Doctor failed';
    process.stderr.write(`${message}\n`);
    return 1;
  } finally {
    gateway.close();
  }
};

export const runCli = async (argv: readonly string[]): Promise<number> => {
  if (argv.includes('--help') || argv.includes('-h')) {
    usage();
    return 0;
  }
  if (argv.includes('--version')) {
    process.stderr.write(`${PACKAGE_NAME} ${PACKAGE_VERSION}\n`);
    return 0;
  }
  const [command, subcommand] = argv;
  if (command === 'doctor') {
    return runDoctor();
  }
  if (command === 'key' && subcommand === 'set') {
    const key = process.env['COUCHERS_API_KEY'] ?? (await readSecret('Couchers API key: '));
    if (!/^[a-f0-9]{64}$/.test(key)) {
      process.stderr.write('The key must be a 64-character hex string.\n');
      return 1;
    }
    await writeKeychain(key);
    process.stderr.write('Stored the Couchers API key in the OS keychain.\n');
    return 0;
  }
  if (command === 'key' && subcommand === 'delete') {
    await deleteKeychain();
    process.stderr.write('Deleted the Couchers API key from the OS keychain.\n');
    return 0;
  }
  if (command === 'hash-password') {
    const password = await readSecret('Operator password: ');
    process.stderr.write(`${await hashPassword(password)}\n`);
    return 0;
  }

  const transportFlag = argv.indexOf('--transport');
  const transport = transportFlag === -1 ? 'stdio' : argv[transportFlag + 1];
  if (transport === 'http') {
    await startHttp();
    return 0;
  }
  if (transport !== undefined && transport !== 'stdio') {
    usage();
    return 1;
  }
  const session = await startStdio();
  const shutdown = (): void => {
    void stopStdio(session).finally(() => {
      process.exit(0);
    });
  };
  process.stdin.on('end', shutdown);
  process.on('SIGINT', shutdown);
  return 0;
};

export const finishCli = (
  args: readonly string[],
  code: number,
  exit: (code: number) => void = (code) => {
    process.exit(code);
  },
): void => {
  const staysAlive =
    args[0] === undefined ||
    args[0] === '--transport' ||
    (args.includes('--transport') && (args.includes('stdio') || args.includes('http')));
  if (!staysAlive || code !== 0) {
    exit(code);
  }
};

export const reportCliError = (
  error: unknown,
  exit: (code: number) => void = (code) => {
    process.exit(code);
  },
): void => {
  const message = error instanceof Error ? error.message : 'Unexpected error';
  process.stderr.write(`${message}\n`);
  exit(1);
};

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/'));
if (invokedDirectly) {
  const args = process.argv.slice(2);
  runCli(args).then(
    (code) => finishCli(args, code),
    (error: unknown) => reportCliError(error),
  );
}
