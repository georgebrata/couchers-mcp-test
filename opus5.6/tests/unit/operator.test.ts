import { describe, expect, it } from 'vitest';
import { hashPassword, LoginLimiter, verifyPassword } from '../../src/auth/operator.js';

describe('operator password', () => {
  it('hashes and verifies a password', async () => {
    const encoded = await hashPassword('correct horse');
    expect(encoded.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('correct horse', encoded)).toBe(true);
    expect(await verifyPassword('wrong', encoded)).toBe(false);
  });

  it('locks out after five failures', () => {
    const limiter = new LoginLimiter(() => 1_000);
    for (let i = 0; i < 5; i += 1) {
      expect(limiter.allow('1.1.1.1')).toBe(true);
      limiter.fail('1.1.1.1');
    }
    expect(limiter.allow('1.1.1.1')).toBe(false);
  });
});
