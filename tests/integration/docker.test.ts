import { describe, expect, it } from 'vitest';

const enabled = process.env['COUCHERS_INTEGRATION'] === '1';

describe.skipIf(!enabled)('Couchers local Docker integration', () => {
  it('never targets production', () => {
    const target = process.env['COUCHERS_GRPC_TARGET'] ?? 'localhost:1761';
    expect(target.includes('api.couchers.org')).toBe(false);
    expect(target.startsWith('localhost') || target.startsWith('127.0.0.1')).toBe(true);
  });

  it('documents the local stack requirement', () => {
    expect(process.env['COUCHERS_INSECURE_LOCALHOST']).toBe('true');
  });
});
