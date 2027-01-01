import pino from 'pino';
import { redactValue } from './security/redaction.js';

export const logger = pino(
  {
    level: process.env['COUCHERS_LOG_LEVEL'] ?? 'info',
    base: null,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      log(object) {
        return redactValue(object) as Record<string, unknown>;
      },
    },
  },
  pino.destination({ dest: 2, sync: true }),
);
