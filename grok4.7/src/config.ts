import { AsyncEntry } from '@napi-rs/keyring';
import * as z from 'zod/v4';

const boolFromEnv = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((value) => {
    if (value === undefined) {
      return undefined;
    }
    if (typeof value === 'boolean') {
      return value;
    }
    const normalized = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) {
      return true;
    }
    if (['0', 'false', 'no', 'off', ''].includes(normalized)) {
      return false;
    }
    throw new Error(`Invalid boolean value: ${value}`);
  });

const toolsetSchema = z.enum(['profiles', 'inbox', 'events']);

const envSchema = z
  .object({
    COUCHERS_API_KEY: z.string().optional(),
    COUCHERS_GRPC_TARGET: z.string().default('api.couchers.org:8443'),
    COUCHERS_INSECURE_LOCALHOST: boolFromEnv,
    COUCHERS_TLS_PIN_ISRG: boolFromEnv,
    COUCHERS_TOOLSETS: z.string().default('profiles,inbox,events'),
    COUCHERS_ENABLE_MESSAGES: boolFromEnv,
    COUCHERS_ENABLE_WRITES: boolFromEnv,
    COUCHERS_KEYCHAIN_SERVICE: z.string().default('couchers-mcp'),
    COUCHERS_RATE_PER_TOOL: z.coerce.number().int().positive().default(20),
    COUCHERS_RATE_AGGREGATE: z.coerce.number().int().positive().default(60),
    COUCHERS_MAX_CONCURRENCY: z.coerce.number().int().positive().default(3),
    COUCHERS_MCP_PUBLIC_URL: z.string().url().optional(),
    COUCHERS_OAUTH_ISSUER: z.string().url().optional(),
    COUCHERS_OPERATOR_PASSWORD_HASH: z.string().optional(),
    COUCHERS_OAUTH_SIGNING_KEY: z.string().optional(),
    MCP_SERVER_TOKEN: z.string().optional(),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().positive().default(8787),
    COUCHERS_SKIP_PROBE: boolFromEnv,
  })
  .strict();

export type ToolsetName = z.infer<typeof toolsetSchema>;
export type TransportName = 'stdio' | 'http';

export interface AppConfig {
  apiKey: string;
  grpcTarget: string;
  insecureLocalhost: boolean;
  tlsPinIsrg: boolean;
  toolsets: ToolsetName[];
  enableMessages: boolean;
  enableWrites: boolean;
  keychainService: string;
  ratePerTool: number;
  rateAggregate: number;
  maxConcurrency: number;
  publicUrl?: string;
  oauthIssuer?: string;
  operatorPasswordHash?: string;
  oauthSigningKey?: string;
  mcpServerToken?: string;
  host: string;
  port: number;
  skipProbe: boolean;
  transport: TransportName;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function parseToolsets(raw: string): ToolsetName[] {
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    throw new Error('COUCHERS_TOOLSETS must include at least one of profiles,inbox,events');
  }
  return parts.map((part) => toolsetSchema.parse(part));
}

function hostOfTarget(target: string): string {
  if (target.startsWith('[')) {
    const end = target.indexOf(']');
    return end === -1 ? target : target.slice(1, end);
  }
  const colon = target.lastIndexOf(':');
  return colon === -1 ? target : target.slice(0, colon);
}

async function resolveApiKey(
  envKey: string | undefined,
  keychainService: string,
  transport: TransportName,
): Promise<string> {
  if (envKey && envKey.trim() !== '') {
    return envKey.trim();
  }
  if (transport === 'stdio') {
    try {
      const entry = new AsyncEntry(keychainService, 'api-key');
      const stored = await entry.getPassword();
      if (stored && stored.trim() !== '') {
        return stored.trim();
      }
    } catch {
      // Keychain may be unavailable in CI or headless environments.
    }
  }
  throw new Error(
    'COUCHERS_API_KEY is required unless a stdio keychain entry exists for service couchers-mcp / api-key',
  );
}

export async function loadConfig(
  transport: TransportName,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AppConfig> {
  const known: Record<string, string | undefined> = {};
  for (const key of Object.keys(envSchema.shape)) {
    known[key] = env[key];
  }
  for (const key of Object.keys(env)) {
    if (key.startsWith('COUCHERS_') && !(key in envSchema.shape) && key !== 'COUCHERS_LOG_LEVEL') {
      throw new Error(`Unknown configuration key: ${key}`);
    }
  }

  const parsed = envSchema.parse(known);
  if (parsed.COUCHERS_ENABLE_WRITES === true) {
    throw new Error('COUCHERS_ENABLE_WRITES is not supported in v1 and must remain false');
  }

  const insecureLocalhost = parsed.COUCHERS_INSECURE_LOCALHOST ?? false;
  const targetHost = hostOfTarget(parsed.COUCHERS_GRPC_TARGET);
  if (insecureLocalhost && !LOOPBACK_HOSTS.has(targetHost)) {
    throw new Error('COUCHERS_INSECURE_LOCALHOST is allowed only for localhost/127.0.0.1 targets');
  }
  if (transport === 'http' && insecureLocalhost) {
    throw new Error('Remote HTTP mode refuses plaintext Couchers connections');
  }

  const apiKey = await resolveApiKey(parsed.COUCHERS_API_KEY, parsed.COUCHERS_KEYCHAIN_SERVICE, transport);
  if (parsed.MCP_SERVER_TOKEN && parsed.MCP_SERVER_TOKEN === apiKey) {
    throw new Error('MCP_SERVER_TOKEN must never equal COUCHERS_API_KEY');
  }

  if (transport === 'http') {
    if (!parsed.COUCHERS_MCP_PUBLIC_URL) {
      throw new Error('COUCHERS_MCP_PUBLIC_URL is required for HTTP transport');
    }
    const publicUrl = new URL(parsed.COUCHERS_MCP_PUBLIC_URL);
    const loopbackBind = LOOPBACK_HOSTS.has(parsed.HOST);
    if (!loopbackBind && publicUrl.protocol !== 'https:') {
      throw new Error('Public HTTP deployments require an https COUCHERS_MCP_PUBLIC_URL');
    }
    if (!parsed.COUCHERS_OPERATOR_PASSWORD_HASH && !parsed.MCP_SERVER_TOKEN) {
      throw new Error('HTTP mode requires COUCHERS_OPERATOR_PASSWORD_HASH and/or MCP_SERVER_TOKEN');
    }
  }

  const config: AppConfig = {
    apiKey,
    grpcTarget: parsed.COUCHERS_GRPC_TARGET,
    insecureLocalhost,
    tlsPinIsrg: parsed.COUCHERS_TLS_PIN_ISRG ?? false,
    toolsets: parseToolsets(parsed.COUCHERS_TOOLSETS),
    enableMessages: parsed.COUCHERS_ENABLE_MESSAGES ?? false,
    enableWrites: false,
    keychainService: parsed.COUCHERS_KEYCHAIN_SERVICE,
    ratePerTool: parsed.COUCHERS_RATE_PER_TOOL,
    rateAggregate: parsed.COUCHERS_RATE_AGGREGATE,
    maxConcurrency: parsed.COUCHERS_MAX_CONCURRENCY,
    host: parsed.HOST,
    port: parsed.PORT,
    skipProbe: parsed.COUCHERS_SKIP_PROBE ?? false,
    transport,
  };
  if (parsed.COUCHERS_MCP_PUBLIC_URL) {
    config.publicUrl = parsed.COUCHERS_MCP_PUBLIC_URL.replace(/\/$/, '');
  }
  if (parsed.COUCHERS_OAUTH_ISSUER) {
    config.oauthIssuer = parsed.COUCHERS_OAUTH_ISSUER.replace(/\/$/, '');
  }
  if (parsed.COUCHERS_OPERATOR_PASSWORD_HASH) {
    config.operatorPasswordHash = parsed.COUCHERS_OPERATOR_PASSWORD_HASH;
  }
  if (parsed.COUCHERS_OAUTH_SIGNING_KEY) {
    config.oauthSigningKey = parsed.COUCHERS_OAUTH_SIGNING_KEY;
  }
  if (parsed.MCP_SERVER_TOKEN) {
    config.mcpServerToken = parsed.MCP_SERVER_TOKEN;
  }
  return config;
}
