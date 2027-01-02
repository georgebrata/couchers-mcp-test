import { z } from 'zod';
import { Secret } from './security/redaction.js';

/** Composable tool partitions (PDF §5.2). */
export const TOOLSETS = ['profiles', 'inbox', 'events'] as const;
export type Toolset = (typeof TOOLSETS)[number];
export const ALL_TOOLSETS: readonly Toolset[] = TOOLSETS;

export function isToolset(value: string): value is Toolset {
  return (TOOLSETS as readonly string[]).includes(value);
}

/** Parses a comma-separated toolset list; undefined when any entry is invalid. */
export function parseToolsets(value: string | undefined): Toolset[] | undefined {
  if (value === undefined || value.trim() === '') return [...TOOLSETS];
  const parts = value
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.some((p) => !isToolset(p))) return undefined;
  return [...new Set(parts)] as Toolset[];
}

const boolFromEnv = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === '') return fallback;
      const normalized = v.trim().toLowerCase();
      if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
      if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
      ctx.addIssue({ code: 'custom', message: `expected a boolean, got ${JSON.stringify(v)}` });
      return z.NEVER;
    });

const intFromEnv = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === '') return fallback;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: 'custom', message: `expected an integer in [${min}, ${max}]` });
        return z.NEVER;
      }
      return n;
    });

const csvFromEnv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const envSchema = z.object({
  COUCHERS_GRPC_TARGET: z.string().default('api.couchers.org:8443'),
  COUCHERS_INSECURE_LOCALHOST: boolFromEnv(false),
  COUCHERS_PIN_ISRG_ROOT: boolFromEnv(false),
  COUCHERS_TOOLSETS: z
    .string()
    .optional()
    .transform((v, ctx) => {
      const parsed = parseToolsets(v);
      if (parsed === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: `invalid toolset; expected a comma-separated subset of ${TOOLSETS.join(', ')}`,
        });
        return z.NEVER;
      }
      return parsed;
    }),
  COUCHERS_ENABLE_MESSAGES: boolFromEnv(false),
  COUCHERS_ENABLE_WRITES: boolFromEnv(false),
  COUCHERS_RATE_PER_TOOL_PER_MINUTE: intFromEnv(20, 1, 600),
  COUCHERS_RATE_AGGREGATE_PER_MINUTE: intFromEnv(60, 1, 1200),
  COUCHERS_RATE_MAX_CONCURRENCY: intFromEnv(3, 1, 16),
  COUCHERS_RPC_TIMEOUT_MS: intFromEnv(10_000, 500, 60_000),
  COUCHERS_CURSOR_SECRET: z.string().optional(),
  COUCHERS_LOG_LEVEL: z.string().default('info'),

  // Remote Streamable HTTP transport (PDF §4.4)
  COUCHERS_HTTP_PORT: intFromEnv(3000, 1, 65_535),
  COUCHERS_HTTP_HOST: z.string().default('127.0.0.1'),
  COUCHERS_PUBLIC_URL: z.string().optional(),
  COUCHERS_ALLOWED_ORIGINS: csvFromEnv,
  COUCHERS_HTTP_RPM: intFromEnv(120, 10, 10_000),
  COUCHERS_TRUST_PROXY: boolFromEnv(false),
  MCP_SERVER_TOKEN: z.string().optional(),
  MCP_OPERATOR_PASSPHRASE: z.string().optional(),
  MCP_OPERATOR_PASSPHRASE_HASH: z.string().optional(),
  COUCHERS_OAUTH_DCR: boolFromEnv(true),
  COUCHERS_CIMD_ALLOWED_HOSTS: csvFromEnv,
  COUCHERS_AUTH_STATE_DIR: z.string().optional(),
  COUCHERS_AUTH_STATE_KEY: z.string().optional(),
});

export interface GrpcConfig {
  readonly target: string;
  readonly insecureLocalhost: boolean;
  readonly pinIsrg: boolean;
}

export interface RateLimitConfig {
  readonly perToolPerMinute: number;
  readonly aggregatePerMinute: number;
  readonly maxConcurrency: number;
  readonly rpcTimeoutMs: number;
}

export interface HttpConfig {
  readonly port: number;
  readonly host: string;
  /** Canonical external URL of this server, e.g. https://mcp.example.org */
  readonly publicUrl: string;
  readonly allowedOrigins: readonly string[];
  readonly requestsPerMinute: number;
  readonly trustProxy: boolean;
  /** Optional MCP-server-only static bearer for non-OAuth harnesses (PDF §4.4). */
  readonly staticToken: Secret | undefined;
  readonly operatorPassphrase: Secret | undefined;
  readonly operatorPassphraseHash: string | undefined;
  readonly enableDcr: boolean;
  readonly cimdAllowedHosts: readonly string[];
  readonly authStateDir: string | undefined;
  readonly authStateKey: string | undefined;
}

export interface Config {
  readonly grpc: GrpcConfig;
  readonly toolsets: readonly Toolset[];
  readonly enableMessages: boolean;
  readonly enableWrites: boolean;
  readonly rateLimits: RateLimitConfig;
  readonly cursorSecret: string | undefined;
  readonly logLevel: string;
  readonly http: HttpConfig;
}

export function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost')
  );
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 8)
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid couchers-mcp configuration:\n${issues}`);
  }
  const e = parsed.data;

  const target = e.COUCHERS_GRPC_TARGET.trim();
  const targetHost = target.split(':')[0] ?? '';
  if (e.COUCHERS_INSECURE_LOCALHOST && !isLoopbackHost(targetHost)) {
    throw new Error(
      'COUCHERS_INSECURE_LOCALHOST=true is only permitted for loopback gRPC targets ' +
        `(got ${target}). Plaintext upstream connections are refused otherwise.`,
    );
  }

  const port = e.COUCHERS_HTTP_PORT;
  const publicUrl = (e.COUCHERS_PUBLIC_URL ?? `http://127.0.0.1:${port}`).replace(/\/$/, '');
  const publicOrigin = URL.parse(publicUrl);
  if (!publicOrigin || !['http:', 'https:'].includes(publicOrigin.protocol)) {
    throw new Error(`COUCHERS_PUBLIC_URL must be an absolute http(s) URL (got ${publicUrl})`);
  }

  const http: HttpConfig = {
    port,
    host: e.COUCHERS_HTTP_HOST,
    publicUrl,
    allowedOrigins: e.COUCHERS_ALLOWED_ORIGINS,
    requestsPerMinute: e.COUCHERS_HTTP_RPM,
    trustProxy: e.COUCHERS_TRUST_PROXY,
    staticToken: Secret.of(e.MCP_SERVER_TOKEN),
    operatorPassphrase: Secret.of(e.MCP_OPERATOR_PASSPHRASE),
    operatorPassphraseHash: e.MCP_OPERATOR_PASSPHRASE_HASH,
    enableDcr: e.COUCHERS_OAUTH_DCR,
    cimdAllowedHosts: e.COUCHERS_CIMD_ALLOWED_HOSTS,
    authStateDir: e.COUCHERS_AUTH_STATE_DIR,
    authStateKey: e.COUCHERS_AUTH_STATE_KEY,
  };

  return {
    grpc: {
      target,
      insecureLocalhost: e.COUCHERS_INSECURE_LOCALHOST,
      pinIsrg: e.COUCHERS_PIN_ISRG_ROOT,
    },
    toolsets: e.COUCHERS_TOOLSETS,
    enableMessages: e.COUCHERS_ENABLE_MESSAGES,
    enableWrites: e.COUCHERS_ENABLE_WRITES,
    rateLimits: {
      perToolPerMinute: e.COUCHERS_RATE_PER_TOOL_PER_MINUTE,
      aggregatePerMinute: e.COUCHERS_RATE_AGGREGATE_PER_MINUTE,
      maxConcurrency: e.COUCHERS_RATE_MAX_CONCURRENCY,
      rpcTimeoutMs: e.COUCHERS_RPC_TIMEOUT_MS,
    },
    cursorSecret: e.COUCHERS_CURSOR_SECRET,
    logLevel: e.COUCHERS_LOG_LEVEL,
    http,
  };
}
