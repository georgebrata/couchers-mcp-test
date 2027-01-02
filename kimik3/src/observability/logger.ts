import { pino, type DestinationStream, type Logger as PinoLogger } from 'pino';
import { REDACT_PATHS } from '../security/redaction.js';

export type LogFields = Record<string, unknown>;

/** Minimal structured logger. All output goes to stderr (stdout is JSON-RPC). */
export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
}

export function errorFields(error: unknown): LogFields {
  if (error instanceof Error) {
    return { errorName: error.name, errorMessage: error.message };
  }
  return { errorName: 'UnknownError' };
}

export function createLogger(level: string = 'info', destination?: DestinationStream): Logger {
  const inner: PinoLogger = pino(
    {
      name: 'couchers-mcp',
      level,
      redact: { paths: [...REDACT_PATHS], censor: '[REDACTED]' },
      base: null,
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination ?? pino.destination({ fd: 2, sync: true }),
  );
  return {
    debug: (msg, fields) => inner.debug(fields ?? {}, msg),
    info: (msg, fields) => inner.info(fields ?? {}, msg),
    warn: (msg, fields) => inner.warn(fields ?? {}, msg),
    error: (msg, fields) => inner.error(fields ?? {}, msg),
  };
}

/** Discards everything; used in tests. */
export const nullLogger: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};
