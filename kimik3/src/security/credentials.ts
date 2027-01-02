import { Secret } from './redaction.js';

/**
 * Couchers API key resolution (PDF §4.4): the key comes from the server
 * process environment or the OS keychain — never from MCP client requests
 * (zero upstream token passthrough).
 */

const KEYCHAIN_SERVICE = 'couchers-mcp';
const KEYCHAIN_ACCOUNT = 'COUCHERS_API_KEY';

interface Keyring {
  getPassword(): string | null;
}

async function loadKeyring(): Promise<Keyring | undefined> {
  try {
    // Optional dependency: absent on platforms without prebuilt binaries.
    const mod = await import('@napi-rs/keyring');
    return new mod.Entry(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT);
  } catch {
    return undefined;
  }
}

export interface CredentialSource {
  readonly kind: 'env' | 'keychain';
  readonly key: Secret;
}

export async function resolveApiKey(
  env: NodeJS.ProcessEnv = process.env,
): Promise<CredentialSource> {
  const fromEnv = Secret.of(env['COUCHERS_API_KEY']);
  if (fromEnv) return { kind: 'env', key: fromEnv };

  const keyring = await loadKeyring();
  if (keyring) {
    try {
      const fromStore = Secret.of(keyring.getPassword() ?? undefined);
      if (fromStore) return { kind: 'keychain', key: fromStore };
    } catch {
      // Keychain locked or unavailable; fall through to the error below.
    }
  }

  throw new Error(
    'COUCHERS_API_KEY is not set and no keychain entry was found. ' +
      'Provision a 24-method read-only API key (proto/allowed-methods-v1.json) and set it ' +
      'via the COUCHERS_API_KEY environment variable or your OS keychain.',
  );
}
