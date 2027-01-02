import { z } from 'zod';
import { LOG_LEVELS, type LogLevel } from './observability/logger.js';
import { Secret } from './security/redaction.js';

export const TOOLSETS = ['profiles', 'inbox', 'events'] as const;
export type Toolset = (typeof TOOLSETS)[number];
export type TransportKind = 'stdio' | 'http';

export const DEFAULT_GRPC_TARGET = 'api.couchers.org:8443';
export const LIMIT_CEILINGS = { perToolPerMinute: 20, aggregatePerMinute: 60, concurrency: 3 };

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export interface LimitsConfig {
  readonly perToolPerMinute: number;
  readonly aggregatePerMinute: number;
  readonly concurrency: number;
}

export interface StaticClient {
  readonly client_id: string;
  readonly client_name?: string | undefined;
  readonly redirect_uris: string[];
}

export interface HttpConfig {
  readonly host: string;
  readonly port: number;
  /** Origin of the public deployment, without a trailing slash. */
  readonly publicUrl: string;
  readonly allowedOrigins: readonly string[];
  readonly trustProxy: boolean;
  readonly passphraseHash: Secret;
  readonly staticToken: Secret | undefined;
  readonly enableDcr: boolean;
  readonly cimdAllowedHosts: readonly string[];
  readonly staticClients: readonly StaticClient[];
  readonly authStateDir: string | undefined;
  readonly authStateKey: Secret | undefined;
  readonly requestsPerMinute: number;
}

export interface AppConfig {
  readonly transport: TransportKind;
  readonly grpcTarget: string;
  readonly insecure: boolean;
  readonly pinIsrg: boolean;
  readonly toolsets: readonly Toolset[];
  readonly enableMessages: boolean;
  readonly logLevel: LogLevel;
  readonly limits: LimitsConfig;
  readonly http: HttpConfig | undefined;
}

export type Env = Record<string, string | undefined>;

const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false'], { error: 'must be "true" or "false"' })
    .default(fallback ? 'true' : 'false')
    .transform((v) => v === 'true');

const int = (fallback: number, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, 'must be an integer')
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .optional()
    .transform((v) => v ?? fallback);

const list = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

export function parseToolsets(raw: string): Toolset[] | undefined {
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;
  const known: readonly string[] = TOOLSETS;
  if (!parts.every((p) => known.includes(p))) return undefined;
  return TOOLSETS.filter((t) => parts.includes(t));
}

export function isLoopbackHost(host: string): boolean {
  return ['127.0.0.1', '::1', '[::1]', 'localhost'].includes(host.toLowerCase());
}

const hostname = z.string().regex(/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)$/i, 'must be a bare hostname');

const staticClients = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined) return [];
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'must be valid JSON' });
      return z.NEVER;
    }
  })
  .pipe(
    z.array(
      z.strictObject({
        client_id: z.string().regex(/^[A-Za-z0-9._-]{3,100}$/),
        client_name: z.string().max(100).optional(),
        redirect_uris: z.array(z.url()).min(1).max(10),
      }),
    ),
  );

const envSchema = z.object({
  COUCHERS_GRPC_TARGET: z.string().default(DEFAULT_GRPC_TARGET),
  COUCHERS_INSECURE_LOCALHOST: bool(false),
  COUCHERS_TLS_PIN_ISRG: bool(false),
  COUCHERS_TOOLSETS: z
    .string()
    .default(TOOLSETS.join(','))
    .transform((v, ctx) => {
      const parsed = parseToolsets(v);
      if (!parsed) {
        ctx.addIssue({ code: 'custom', message: `must be a comma list of ${TOOLSETS.join(', ')}` });
        return [];
      }
      return parsed;
    }),
  COUCHERS_ENABLE_MESSAGES: bool(false),
  COUCHERS_ENABLE_WRITES: bool(false),
  COUCHERS_LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  COUCHERS_RATE_PER_TOOL: int(LIMIT_CEILINGS.perToolPerMinute, 1, LIMIT_CEILINGS.perToolPerMinute),
  COUCHERS_RATE_TOTAL: int(LIMIT_CEILINGS.aggregatePerMinute, 1, LIMIT_CEILINGS.aggregatePerMinute),
  COUCHERS_MAX_CONCURRENCY: int(LIMIT_CEILINGS.concurrency, 1, LIMIT_CEILINGS.concurrency),
});

const httpSchema = z.object({
  MCP_HOST: z.string().default('127.0.0.1'),
  MCP_PORT: int(8787, 1, 65535),
  MCP_PUBLIC_URL: z.string().optional(),
  MCP_ALLOWED_ORIGINS: list.pipe(z.array(hostname)),
  MCP_TRUST_PROXY: bool(false),
  MCP_OPERATOR_PASSPHRASE_HASH: z
    .string({ error: 'is required for HTTP mode (run "couchers-mcp hash-passphrase")' })
    .regex(/^\$argon2id\$/, 'must be an argon2id hash from "couchers-mcp hash-passphrase"'),
  MCP_SERVER_TOKEN: z
    .string()
    .regex(
      /^[A-Za-z0-9._~+/-]{43,512}=*$/,
      'must be at least 43 URL-safe characters (32 random bytes)',
    )
    .refine((v) => new Set(v).size >= 12, 'does not look random')
    .optional(),
  MCP_ENABLE_DCR: bool(true),
  MCP_CIMD_ALLOWED_HOSTS: list.pipe(z.array(hostname)),
  MCP_STATIC_CLIENTS: staticClients,
  MCP_AUTH_STATE_DIR: z.string().optional(),
  MCP_AUTH_STATE_KEY: z.string().min(43, 'must be at least 43 characters').optional(),
  MCP_HTTP_RATE_LIMIT: int(300, 10, 10_000),
});

function parse<T extends z.ZodType>(schema: T, env: Env): z.output<T> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  // Messages come from the schema only; input values are never echoed.
  const issues = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new ConfigError(`Invalid configuration:\n${issues.join('\n')}`);
}

function validateTarget(target: string, insecure: boolean, transport: TransportKind): void {
  if (insecure && transport === 'http') {
    throw new ConfigError('COUCHERS_INSECURE_LOCALHOST is not permitted in HTTP mode');
  }
  if (target === DEFAULT_GRPC_TARGET) {
    if (insecure) {
      throw new ConfigError('COUCHERS_INSECURE_LOCALHOST requires a loopback COUCHERS_GRPC_TARGET');
    }
    return;
  }
  const match = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+):(\d{1,5})$/.exec(target);
  if (!match?.[1] || Number(match[2]) < 1 || Number(match[2]) > 65535) {
    throw new ConfigError('COUCHERS_GRPC_TARGET must have the form host:port');
  }
  if (!isLoopbackHost(match[1])) {
    throw new ConfigError(
      `COUCHERS_GRPC_TARGET may only be ${DEFAULT_GRPC_TARGET} or a loopback address`,
    );
  }
}

function resolvePublicUrl(raw: string | undefined, port: number): string {
  const url = URL.parse(raw ?? `http://127.0.0.1:${port}`);
  if (!url) throw new ConfigError('MCP_PUBLIC_URL must be a valid URL');
  const local = isLoopbackHost(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new ConfigError('MCP_PUBLIC_URL must use https outside loopback');
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new ConfigError('MCP_PUBLIC_URL must be an origin without path, query, or credentials');
  }
  return url.origin;
}

function loadHttpConfig(env: Env): HttpConfig {
  const e = parse(httpSchema, env);
  if ((e.MCP_AUTH_STATE_DIR === undefined) !== (e.MCP_AUTH_STATE_KEY === undefined)) {
    throw new ConfigError('MCP_AUTH_STATE_DIR and MCP_AUTH_STATE_KEY must be set together');
  }
  if (!isLoopbackHost(e.MCP_HOST) && e.MCP_PUBLIC_URL === undefined) {
    throw new ConfigError('MCP_PUBLIC_URL is required when MCP_HOST is not loopback');
  }
  return Object.freeze({
    host: e.MCP_HOST,
    port: e.MCP_PORT,
    publicUrl: resolvePublicUrl(e.MCP_PUBLIC_URL, e.MCP_PORT),
    allowedOrigins: e.MCP_ALLOWED_ORIGINS.map((h) => h.toLowerCase()),
    trustProxy: e.MCP_TRUST_PROXY,
    passphraseHash: new Secret(e.MCP_OPERATOR_PASSPHRASE_HASH),
    staticToken: e.MCP_SERVER_TOKEN === undefined ? undefined : new Secret(e.MCP_SERVER_TOKEN),
    enableDcr: e.MCP_ENABLE_DCR,
    cimdAllowedHosts: e.MCP_CIMD_ALLOWED_HOSTS.map((h) => h.toLowerCase()),
    staticClients: e.MCP_STATIC_CLIENTS,
    authStateDir: e.MCP_AUTH_STATE_DIR,
    authStateKey: e.MCP_AUTH_STATE_KEY === undefined ? undefined : new Secret(e.MCP_AUTH_STATE_KEY),
    requestsPerMinute: e.MCP_HTTP_RATE_LIMIT,
  });
}

export function loadConfig(rawEnv: Env, transport: TransportKind = 'stdio'): AppConfig {
  // Treat empty variables as unset, which is how many hosts pass optional values.
  const env: Env = Object.fromEntries(
    Object.entries(rawEnv).filter(([, v]) => v !== undefined && v !== ''),
  );
  const e = parse(envSchema, env);
  if (e.COUCHERS_ENABLE_WRITES) {
    throw new ConfigError(
      'COUCHERS_ENABLE_WRITES=true is not supported: couchers-mcp v1 is read-only and has no write tools',
    );
  }
  validateTarget(e.COUCHERS_GRPC_TARGET, e.COUCHERS_INSECURE_LOCALHOST, transport);
  return Object.freeze({
    transport,
    grpcTarget: e.COUCHERS_GRPC_TARGET,
    insecure: e.COUCHERS_INSECURE_LOCALHOST,
    pinIsrg: e.COUCHERS_TLS_PIN_ISRG,
    toolsets: Object.freeze(e.COUCHERS_TOOLSETS),
    enableMessages: e.COUCHERS_ENABLE_MESSAGES,
    logLevel: e.COUCHERS_LOG_LEVEL,
    limits: Object.freeze({
      perToolPerMinute: e.COUCHERS_RATE_PER_TOOL,
      aggregatePerMinute: e.COUCHERS_RATE_TOTAL,
      concurrency: e.COUCHERS_MAX_CONCURRENCY,
    }),
    http: transport === 'http' ? loadHttpConfig(env) : undefined,
  });
}
