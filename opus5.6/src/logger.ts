import { redactSecrets } from './security/redaction.js';

export type LogFields = {
  readonly event: string;
  readonly tool?: string;
  readonly rpc?: string;
  readonly status?: string;
  readonly durationMs?: number;
  readonly attempt?: number;
  readonly requestId?: string;
  readonly detail?: string;
};

export interface Logger {
  info(fields: LogFields): void;
  warn(fields: LogFields): void;
  error(fields: LogFields): void;
}

const write = (level: string, fields: LogFields): void => {
  const payload = {
    level,
    time: new Date().toISOString(),
    ...fields,
    detail: fields.detail === undefined ? undefined : redactSecrets(fields.detail),
  };
  process.stderr.write(`${JSON.stringify(payload)}\n`);
};

export const createLogger = (): Logger => ({
  info: (fields) => write('info', fields),
  warn: (fields) => write('warn', fields),
  error: (fields) => write('error', fields),
});
