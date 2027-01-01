import { readFileSync } from 'node:fs';
import { parseToolsets, type Toolset } from './tools/toolsets.js';

export type TransportMode = 'stdio' | 'http';
export type KeyCheckMode = 'auto' | 'startup' | 'first-call';
export type TlsRoots = 'system' | 'isrg';

export interface AppConfig {
  readonly apiKey: string;
  readonly grpcTarget: string;
  readonly insecureLocalhost: boolean;
  readonly tlsRoots: TlsRoots;
  readonly toolsets: readonly Toolset[];
  readonly enableMessages: boolean;
  readonly keyCheck: 'startup' | 'first-call';
  readonly transport: TransportMode;
  readonly publicUrl: string | undefined;
  readonly httpHost: string;
  readonly httpPort: number;
  readonly operatorPasswordHash: string | undefined;
  readonly oauthDb: string;
  readonly oauthDcr: boolean;
  readonly allowedOrigins: readonly string[];
  readonly trustProxy: string;
  readonly staticToken: string | undefined;
}

const KNOWN = new Set([
  'COUCHERS_API_KEY',
  'COUCHERS_API_KEY_FILE',
  'COUCHERS_GRPC_TARGET',
  'COUCHERS_INSECURE_LOCALHOST',
  'COUCHERS_TLS_ROOTS',
  'COUCHERS_TOOLSETS',
  'COUCHERS_ENABLE_MESSAGES',
  'COUCHERS_ENABLE_WRITES',
  'COUCHERS_KEY_CHECK',
  'COUCHERS_PUBLIC_URL',
  'COUCHERS_HTTP_HOST',
  'COUCHERS_HTTP_PORT',
  'COUCHERS_OPERATOR_PASSWORD_HASH',
  'COUCHERS_OAUTH_DB',
  'COUCHERS_OAUTH_DCR',
  'COUCHERS_ALLOWED_ORIGINS',
  'COUCHERS_TRUST_PROXY',
  'MCP_SERVER_TOKEN',
]);

const HEX_KEY = /^[a-f0-9]{64}$/;

export const parseBoolean = (
  name: string,
  value: string | undefined,
  fallback: boolean,
): boolean => {
  if (value === undefined || value === '') {
    return fallback;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  throw new Error(`${name} must be true or false`);
};

const rejectUnexpanded = (name: string, value: string): void => {
  if (value.includes('${')) {
    throw new Error(
      `${name} looks unexpanded. The client may have left a \${...} placeholder in place.`,
    );
  }
};

export const warnUnknownCouchersEnv = (
  env: NodeJS.ProcessEnv,
  warn: (message: string) => void,
): void => {
  for (const key of Object.keys(env)) {
    if (key.startsWith('COUCHERS_') && !KNOWN.has(key)) {
      warn(`Unknown environment variable ${key}`);
    }
  }
};

export const loadApiKey = async (
  env: NodeJS.ProcessEnv,
  readKeychain: () => Promise<string | undefined>,
): Promise<string> => {
  const fromEnv = env['COUCHERS_API_KEY'];
  if (fromEnv !== undefined && fromEnv !== '') {
    rejectUnexpanded('COUCHERS_API_KEY', fromEnv);
    if (!HEX_KEY.test(fromEnv)) {
      throw new Error('COUCHERS_API_KEY must be a 64-character hex string');
    }
    return fromEnv;
  }
  const file = env['COUCHERS_API_KEY_FILE'];
  if (file !== undefined && file !== '') {
    rejectUnexpanded('COUCHERS_API_KEY_FILE', file);
    const value = readFileSync(file, 'utf8').trim();
    if (!HEX_KEY.test(value)) {
      throw new Error('COUCHERS_API_KEY_FILE must contain a 64-character hex string');
    }
    return value;
  }
  const fromKeychain = await readKeychain();
  if (fromKeychain !== undefined && HEX_KEY.test(fromKeychain)) {
    return fromKeychain;
  }
  throw new Error(
    'No Couchers API key found. Set COUCHERS_API_KEY, COUCHERS_API_KEY_FILE, or run couchers-mcp key set.',
  );
};

export const resolveKeyCheck = (
  mode: KeyCheckMode,
  transport: TransportMode,
): 'startup' | 'first-call' => {
  if (mode === 'startup' || mode === 'first-call') {
    return mode;
  }
  return transport === 'http' ? 'startup' : 'first-call';
};

export const loadConfig = async (
  env: NodeJS.ProcessEnv,
  transport: TransportMode,
  readKeychain: () => Promise<string | undefined>,
): Promise<AppConfig> => {
  if (parseBoolean('COUCHERS_ENABLE_WRITES', env['COUCHERS_ENABLE_WRITES'], false)) {
    throw new Error(
      'Write tools are not available in this release. Unset COUCHERS_ENABLE_WRITES or set it to false.',
    );
  }
  const insecureLocalhost = parseBoolean(
    'COUCHERS_INSECURE_LOCALHOST',
    env['COUCHERS_INSECURE_LOCALHOST'],
    false,
  );
  if (insecureLocalhost && transport === 'http') {
    throw new Error('COUCHERS_INSECURE_LOCALHOST cannot be used in HTTP mode.');
  }
  const tlsRoots = env['COUCHERS_TLS_ROOTS'] ?? 'system';
  if (tlsRoots !== 'system' && tlsRoots !== 'isrg') {
    throw new Error('COUCHERS_TLS_ROOTS must be system or isrg');
  }
  const keyCheckRaw = env['COUCHERS_KEY_CHECK'] ?? 'auto';
  if (keyCheckRaw !== 'auto' && keyCheckRaw !== 'startup' && keyCheckRaw !== 'first-call') {
    throw new Error('COUCHERS_KEY_CHECK must be auto, startup, or first-call');
  }
  const httpPort = Number(env['COUCHERS_HTTP_PORT'] ?? '3737');
  if (!Number.isInteger(httpPort) || httpPort <= 0) {
    throw new Error('COUCHERS_HTTP_PORT must be a positive integer');
  }
  const staticToken = env['MCP_SERVER_TOKEN'];
  if (staticToken !== undefined && staticToken !== '' && staticToken.length < 32) {
    throw new Error('MCP_SERVER_TOKEN must be at least 32 characters');
  }
  const apiKey = await loadApiKey(env, readKeychain);
  if (staticToken !== undefined && staticToken === apiKey) {
    throw new Error('MCP_SERVER_TOKEN must not equal the Couchers API key');
  }
  return {
    apiKey,
    grpcTarget: env['COUCHERS_GRPC_TARGET'] ?? 'api.couchers.org:8443',
    insecureLocalhost,
    tlsRoots,
    toolsets: parseToolsets(env['COUCHERS_TOOLSETS']),
    enableMessages: parseBoolean(
      'COUCHERS_ENABLE_MESSAGES',
      env['COUCHERS_ENABLE_MESSAGES'],
      false,
    ),
    keyCheck: resolveKeyCheck(keyCheckRaw, transport),
    transport,
    publicUrl: env['COUCHERS_PUBLIC_URL'],
    httpHost: env['COUCHERS_HTTP_HOST'] ?? '127.0.0.1',
    httpPort,
    operatorPasswordHash: env['COUCHERS_OPERATOR_PASSWORD_HASH'],
    oauthDb: env['COUCHERS_OAUTH_DB'] ?? './data/oauth.sqlite',
    oauthDcr: parseBoolean('COUCHERS_OAUTH_DCR', env['COUCHERS_OAUTH_DCR'], true),
    allowedOrigins: (env['COUCHERS_ALLOWED_ORIGINS'] ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
    trustProxy: env['COUCHERS_TRUST_PROXY'] ?? 'loopback',
    staticToken: staticToken === '' ? undefined : staticToken,
  };
};
