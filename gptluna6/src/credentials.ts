import { readFile, stat } from 'node:fs/promises';
import { createLogger, type Logger } from './logger.js';

export class Secret {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  reveal(): string {
    return this.#value;
  }
  toString(): string {
    return '[redacted]';
  }
  toJSON(): string {
    return '[redacted]';
  }
}

export function parseApiKey(value: string): Secret {
  const key = value.trim();
  if (!/^[\x21-\x7e]{20,512}$/.test(key) || key.includes('${'))
    throw new Error('Couchers API key is missing or malformed');
  return new Secret(key);
}

export async function resolveApiKey(
  source: NodeJS.ProcessEnv = process.env,
  logger: Logger = createLogger('silent'),
): Promise<Secret> {
  const rawApiKey = source.COUCHERS_API_KEY;
  const apiKeyFile = source.COUCHERS_API_KEY_FILE;
  delete source.COUCHERS_API_KEY;
  if (rawApiKey) return parseApiKey(rawApiKey);
  if (apiKeyFile) {
    let value: string;
    let mode: number;
    try {
      [value, { mode }] = await Promise.all([readFile(apiKeyFile, 'utf8'), stat(apiKeyFile)]);
    } catch {
      throw new Error('Cannot read COUCHERS_API_KEY_FILE');
    }
    if (process.platform !== 'win32' && (mode & 0o077) !== 0) {
      logger.warn('credential.file_permissions', { status: 'too_open' });
      throw new Error('COUCHERS_API_KEY_FILE must not be readable by group or other users');
    }
    return parseApiKey(value);
  }
  try {
    const keyring = await import('@napi-rs/keyring');
    const entry = new keyring.AsyncEntry('couchers-mcp-gptluna6', 'couchers-api-key');
    const stored = await entry.getPassword();
    if (stored) return parseApiKey(stored);
  } catch {
    logger.debug('credential.keychain_unavailable', { status: 'unavailable' });
  }
  throw new Error(
    'No Couchers API key was found. Set COUCHERS_API_KEY, COUCHERS_API_KEY_FILE, or save it in the couchers-mcp-gptluna6 OS keychain entry.',
  );
}
