import { describe, expect, it } from 'vitest';
import { loadConfig, parseBoolean, resolveKeyCheck } from '../../src/config.js';

const key = 'a'.repeat(64);

describe('config', () => {
  it('accepts only true or false booleans', () => {
    expect(parseBoolean('X', 'true', false)).toBe(true);
    expect(() => parseBoolean('X', 'yes', false)).toThrow(/true or false/);
  });

  it('defaults stdio key checks to first-call', () => {
    expect(resolveKeyCheck('auto', 'stdio')).toBe('first-call');
    expect(resolveKeyCheck('auto', 'http')).toBe('startup');
  });

  it('rejects write mode and unexpanded placeholders', async () => {
    await expect(
      loadConfig({ COUCHERS_API_KEY: key, COUCHERS_ENABLE_WRITES: 'true' }, 'stdio', () =>
        Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/Write tools/);
    await expect(
      loadConfig({ COUCHERS_API_KEY: '${COUCHERS_API_KEY}' }, 'stdio', () =>
        Promise.resolve(undefined),
      ),
    ).rejects.toThrow(/unexpanded/);
  });

  it('loads a valid stdio config', async () => {
    const config = await loadConfig({ COUCHERS_API_KEY: key }, 'stdio', () =>
      Promise.resolve(undefined),
    );
    expect(config.apiKey).toBe(key);
    expect(config.keyCheck).toBe('first-call');
    expect(config.enableMessages).toBe(false);
  });
});
