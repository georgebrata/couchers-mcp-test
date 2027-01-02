import { pino, type DestinationStream } from 'pino';
import { Redactor } from '../security/redaction.js';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** The only fields that may appear in a log line. Tool arguments and payloads have no slot. */
export interface LogFields {
  requestId?: string;
  tool?: string;
  rpc?: string;
  status?: string;
  category?: string;
  durationMs?: number;
  retries?: number;
  resultCount?: number;
  transport?: string;
  era?: string;
  reason?: string;
  errorName?: string;
  errorMessage?: string;
  listenAddress?: string;
  toolCount?: number;
  route?: string;
  httpStatus?: number;
  clientKind?: string;
}

const ALLOWED_FIELDS: ReadonlySet<string> = new Set<keyof LogFields>([
  'requestId',
  'tool',
  'rpc',
  'status',
  'category',
  'durationMs',
  'retries',
  'resultCount',
  'transport',
  'era',
  'reason',
  'errorName',
  'errorMessage',
  'listenAddress',
  'toolCount',
  'route',
  'httpStatus',
  'clientKind',
]);

type LogFn = (event: string, fields?: LogFields) => void;

export interface Logger {
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
}

export interface LoggerOptions {
  level?: LogLevel;
  redactor?: Redactor;
  destination?: DestinationStream;
}

export function errorFields(error: unknown): LogFields {
  if (error instanceof Error) return { errorName: error.name, errorMessage: error.message };
  return { errorName: 'UnknownError' };
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const redactor = options.redactor ?? new Redactor();
  const base = pino(
    { level: options.level ?? 'info', base: { service: 'couchers-mcp' } },
    options.destination ?? pino.destination({ dest: 2, sync: true }),
  );
  const clean = (fields: LogFields = {}): Record<string, string | number> => {
    const out: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (!ALLOWED_FIELDS.has(key)) continue;
      if (typeof value === 'number') out[key] = value;
      else if (typeof value === 'string') out[key] = redactor.text(value).slice(0, 500);
    }
    return out;
  };
  const at =
    (level: keyof Logger): LogFn =>
    (event, fields) => {
      base[level](clean(fields), redactor.text(event));
    };
  return { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') };
}

const noop: LogFn = () => undefined;
export const silentLogger: Logger = { debug: noop, info: noop, warn: noop, error: noop };
