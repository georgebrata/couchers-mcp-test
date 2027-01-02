import { describe, expect, it } from 'vitest';
import { resolveApiKey } from '../../src/security/credentials.js';

describe('resolveApiKey', () => {
  it('resolves from the environment first', async () => {
    const source = await resolveApiKey({ COUCHERS_API_KEY: 'env-key-123' });
    expect(source.kind).toBe('env');
    expect(source.key.reveal()).toBe('env-key-123');
  });

  it('falls back to keychain and otherwise fails with guidance', async () => {
    // CI/dev machines have no couchers-mcp keychain entry, so resolution fails.
    await expect(resolveApiKey({})).rejects.toThrow(/COUCHERS_API_KEY/);
  });

  it('trims whitespace around the key', async () => {
    const source = await resolveApiKey({ COUCHERS_API_KEY: '  padded-key  ' });
    expect(source.key.reveal()).toBe('padded-key');
  });
});
