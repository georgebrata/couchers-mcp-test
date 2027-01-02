import { z } from 'zod';

export const TOOLSETS = ['profiles', 'inbox', 'events'] as const;
export type Toolset = (typeof TOOLSETS)[number];

export const DEFAULT_GRPC_TARGET = 'api.couchers.org:8443';

const envSchema = z.object({
  COUCHERS_API_KEY: z.string().min(20).optional(),
  COUCHERS_API_KEY_FILE: z.string().min(1).optional(),
  COUCHERS_GRPC_TARGET: z.string().default(DEFAULT_GRPC_TARGET),
  COUCHERS_TOOLSETS: z.string().default('profiles'),
  COUCHERS_ENABLE_MESSAGES: z.enum(['true', 'false']).default('false'),
  COUCHERS_ENABLE_WRITES: z.enum(['true', 'false']).default('false'),
  COUCHERS_INSECURE_LOOPBACK: z.enum(['true', 'false']).default('false'),
  COUCHERS_LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  COUCHERS_CALLS_PER_MINUTE: z.coerce.number().int().min(1).max(20).default(20),
  COUCHERS_AGGREGATE_PER_MINUTE: z.coerce.number().int().min(1).max(60).default(60),
  COUCHERS_MAX_CONCURRENT: z.coerce.number().int().min(1).max(3).default(3),
});

export interface Config {
  readonly grpcTarget: string;
  readonly toolsets: readonly Toolset[];
  readonly enableMessages: boolean;
  readonly logLevel: 'silent' | 'error' | 'warn' | 'info' | 'debug';
  readonly callsPerMinute: number;
  readonly aggregatePerMinute: number;
  readonly maxConcurrent: number;
  readonly insecureLoopback: boolean;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function parseToolsets(raw: string): Toolset[] {
  if (!raw.trim()) return [];
  const parts = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (
    new Set(parts).size !== parts.length ||
    parts.some((item) => !TOOLSETS.includes(item as Toolset))
  ) {
    throw new ConfigError(
      `COUCHERS_TOOLSETS must be a comma-separated subset of ${TOOLSETS.join(', ')}`,
    );
  }
  return TOOLSETS.filter((toolset) => parts.includes(toolset));
}

function validTarget(target: string, insecureLoopback: boolean): boolean {
  const normalized = target.toLowerCase();
  const production = normalized === DEFAULT_GRPC_TARGET;
  const loopback = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]):\d{1,5}$/.test(normalized);
  return production || (insecureLoopback && loopback);
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ConfigError(
      `${String(issue?.path[0] ?? 'environment')}: ${issue?.message ?? 'invalid value'}`,
    );
  }
  const env = parsed.data;
  const toolsets = parseToolsets(env.COUCHERS_TOOLSETS);
  if (env.COUCHERS_ENABLE_WRITES === 'true') {
    throw new ConfigError(
      'Couchers write operations are not supported by this read-only connector',
    );
  }
  if (env.COUCHERS_API_KEY && env.COUCHERS_API_KEY_FILE) {
    throw new ConfigError('Use either COUCHERS_API_KEY or COUCHERS_API_KEY_FILE, not both');
  }
  if (!validTarget(env.COUCHERS_GRPC_TARGET, env.COUCHERS_INSECURE_LOOPBACK === 'true')) {
    throw new ConfigError(
      'COUCHERS_GRPC_TARGET must be api.couchers.org:8443 or an explicitly enabled loopback target',
    );
  }
  if (
    env.COUCHERS_INSECURE_LOOPBACK === 'true' &&
    env.COUCHERS_GRPC_TARGET === DEFAULT_GRPC_TARGET
  ) {
    throw new ConfigError(
      'Insecure loopback mode cannot be used with the production Couchers target',
    );
  }
  return Object.freeze({
    grpcTarget: env.COUCHERS_GRPC_TARGET,
    toolsets: Object.freeze(toolsets),
    enableMessages: env.COUCHERS_ENABLE_MESSAGES === 'true',
    logLevel: env.COUCHERS_LOG_LEVEL,
    callsPerMinute: env.COUCHERS_CALLS_PER_MINUTE,
    aggregatePerMinute: env.COUCHERS_AGGREGATE_PER_MINUTE,
    maxConcurrent: env.COUCHERS_MAX_CONCURRENT,
    insecureLoopback: env.COUCHERS_INSECURE_LOOPBACK === 'true',
  });
}
