import { readFile, stat } from 'node:fs/promises';
import type * as Keyring from '@napi-rs/keyring';
import type { Env, TransportKind } from '../config.js';
import { Secret } from './redaction.js';

export class CredentialError extends Error {
  override readonly name = 'CredentialError';
}

export interface KeyStore {
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  delete(): Promise<boolean>;
}

export type CredentialSource = 'env' | 'file' | 'keychain';

export interface Credential {
  readonly key: Secret;
  readonly source: CredentialSource;
  readonly warning?: string;
}

const KEYCHAIN_SERVICE = 'couchers-mcp';
const KEYCHAIN_ACCOUNT = 'api-key';

/** Lazily loads the native keyring so environments without one still work. */
export async function openKeychain(
  load: () => Promise<typeof Keyring> = () => import('@napi-rs/keyring'),
): Promise<KeyStore> {
  let entry: InstanceType<typeof Keyring.AsyncEntry>;
  try {
    const { AsyncEntry } = await load();
    entry = new AsyncEntry(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT);
  } catch {
    throw new CredentialError('The OS keychain is not available on this system');
  }
  return {
    get: () => entry.getPassword(),
    set: (value) => entry.setPassword(value),
    delete: () => entry.deleteCredential(),
  };
}

export function toApiKey(raw: string): Secret {
  const value = raw.trim();
  if (value.startsWith('${')) {
    throw new CredentialError('COUCHERS_API_KEY contains an unexpanded ${...} placeholder');
  }
  if (!/^[\x21-\x7e]{8,512}$/.test(value)) {
    throw new CredentialError('The Couchers API key has an invalid format');
  }
  return new Secret(value);
}

async function readKeyFile(file: string): Promise<Credential> {
  let raw: string;
  let mode: number;
  try {
    [raw, { mode }] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
  } catch {
    throw new CredentialError('Cannot read the file named by COUCHERS_API_KEY_FILE');
  }
  const key = toApiKey(raw);
  const exposed = process.platform !== 'win32' && (mode & 0o077) !== 0;
  return exposed
    ? { key, source: 'file', warning: 'COUCHERS_API_KEY_FILE is accessible by other users' }
    : { key, source: 'file' };
}

export async function resolveApiKey(
  env: Env,
  transport: TransportKind,
  keychain: () => Promise<KeyStore> = openKeychain,
): Promise<Credential> {
  const fromEnv = env.COUCHERS_API_KEY;
  const file = env.COUCHERS_API_KEY_FILE;
  delete env.COUCHERS_API_KEY;

  if (fromEnv && file) {
    throw new CredentialError('Set only one of COUCHERS_API_KEY and COUCHERS_API_KEY_FILE');
  }
  if (fromEnv) return { key: toApiKey(fromEnv), source: 'env' };
  if (file) return readKeyFile(file);

  if (transport === 'http') {
    throw new CredentialError('HTTP mode requires COUCHERS_API_KEY or COUCHERS_API_KEY_FILE');
  }
  let stored: string | null;
  try {
    stored = await (await keychain()).get();
  } catch {
    stored = null;
  }
  if (stored) return { key: toApiKey(stored), source: 'keychain' };
  throw new CredentialError(
    'No Couchers API key found. Run "couchers-mcp key set" or set COUCHERS_API_KEY.',
  );
}
