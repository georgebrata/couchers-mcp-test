import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/logger.js';

describe('safe structured logging', () => {
  it('writes only allowlisted metadata and never serializes caller PII or secrets', () => {
    const lines: string[] = [];
    const logger = createLogger('trace', {
      write: (line) => {
        lines.push(line);
      },
    });
    logger.debug('rpc.completed', {
      rpc: '/safe/method',
      status: 'OK',
      email: 'person@example.invalid',
    });
    logger.info('tool.completed', {
      requestId: 'req-1',
      tool: 'couchers_ping',
      apiKey: 'secret-value-1234567',
    });
    logger.warn('tool.failed', { category: 'scope_error', errorName: 'RpcError', userId: '9001' });
    logger.error('tool.failed', { category: 'internal_error', token: 'secret-access-token' });
    const output = lines.join('');
    expect(output).toContain('couchers_ping');
    expect(output).toContain('scope_error');
    expect(output).not.toContain('person@example.invalid');
    expect(output).not.toContain('secret-value-1234567');
    expect(output).not.toContain('secret-access-token');
    expect(output).not.toContain('9001');
  });
});
