import pino, { type DestinationStream } from 'pino';

const SECRETISH =
  /(token|secret|password|authorization|cookie|email|phone|coordinate|latitude|longitude|user.?id|member.?id)/i;
const SAFE_KEYS = new Set([
  'event',
  'requestId',
  'tool',
  'rpc',
  'status',
  'category',
  'durationMs',
  'errorName',
  'transport',
]);

export function createLogger(level: string = 'info', destination?: DestinationStream) {
  const logger = pino(
    {
      level,
      base: { service: 'couchers-mcp-gptluna6' },
      redact: {
        paths: [
          '*.token',
          '*.authorization',
          '*.cookie',
          '*.email',
          '*.phone',
          '*.userId',
          '*.memberId',
        ],
        censor: '[redacted]',
      },
    },
    destination ?? pino.destination({ dest: 2, sync: true }),
  );
  const write = (
    severity: 'debug' | 'info' | 'warn' | 'error',
    event: string,
    fields: Record<string, unknown> = {},
  ) => {
    const safe: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (
        SAFE_KEYS.has(key) &&
        !SECRETISH.test(key) &&
        (typeof value === 'string' || typeof value === 'number')
      )
        safe[key] = value;
    }
    logger[severity](safe, event.replace(/[\r\n]/g, ' ').slice(0, 100));
  };
  return {
    debug: (event: string, fields?: Record<string, unknown>) => {
      write('debug', event, fields);
    },
    info: (event: string, fields?: Record<string, unknown>) => {
      write('info', event, fields);
    },
    warn: (event: string, fields?: Record<string, unknown>) => {
      write('warn', event, fields);
    },
    error: (event: string, fields?: Record<string, unknown>) => {
      write('error', event, fields);
    },
  };
}

export type Logger = ReturnType<typeof createLogger>;
