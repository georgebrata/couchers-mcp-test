import { describe, expect, it } from 'vitest';
import { isLoopbackHost, loadConfig, parseToolsets } from '../../src/config.js';

describe('loadConfig', () => {
  it('applies secure defaults', () => {
    const config = loadConfig({ COUCHERS_API_KEY: 'k' });
    expect(config.grpc.target).toBe('api.couchers.org:8443');
    expect(config.grpc.insecureLocalhost).toBe(false);
    expect(config.grpc.pinIsrg).toBe(false);
    expect(config.toolsets).toEqual(['profiles', 'inbox', 'events']);
    expect(config.enableMessages).toBe(false);
    expect(config.enableWrites).toBe(false);
    expect(config.rateLimits.perToolPerMinute).toBe(20);
    expect(config.rateLimits.aggregatePerMinute).toBe(60);
    expect(config.rateLimits.maxConcurrency).toBe(3);
  });

  it('parses toolsets and gates', () => {
    const config = loadConfig({
      COUCHERS_TOOLSETS: 'profiles,events',
      COUCHERS_ENABLE_MESSAGES: 'true',
    });
    expect(config.toolsets).toEqual(['profiles', 'events']);
    expect(config.enableMessages).toBe(true);
  });

  it('rejects invalid toolsets', () => {
    expect(() => loadConfig({ COUCHERS_TOOLSETS: 'profiles,admin' })).toThrow(/toolset/);
  });

  it('rejects insecure plaintext for non-loopback targets', () => {
    expect(() =>
      loadConfig({
        COUCHERS_GRPC_TARGET: 'api.couchers.org:8443',
        COUCHERS_INSECURE_LOCALHOST: 'true',
      }),
    ).toThrow(/loopback/);
  });

  it('allows insecure plaintext for loopback dev targets', () => {
    const config = loadConfig({
      COUCHERS_GRPC_TARGET: 'localhost:1761',
      COUCHERS_INSECURE_LOCALHOST: 'true',
    });
    expect(config.grpc.insecureLocalhost).toBe(true);
  });

  it('validates booleans and integer ranges', () => {
    expect(() => loadConfig({ COUCHERS_ENABLE_MESSAGES: 'maybe' })).toThrow(/boolean/);
    expect(() => loadConfig({ COUCHERS_RATE_MAX_CONCURRENCY: '99' })).toThrow(/integer/);
  });

  it('builds http config with public URL default', () => {
    const config = loadConfig({ COUCHERS_HTTP_PORT: '4443' });
    expect(config.http.publicUrl).toBe('http://127.0.0.1:4443');
    expect(config.http.enableDcr).toBe(true);
  });

  it('rejects a non-URL public URL', () => {
    expect(() => loadConfig({ COUCHERS_PUBLIC_URL: 'not-a-url' })).toThrow(/COUCHERS_PUBLIC_URL/);
  });
});

describe('parseToolsets', () => {
  it('defaults to all toolsets', () => {
    expect(parseToolsets(undefined)).toEqual(['profiles', 'inbox', 'events']);
    expect(parseToolsets('')).toEqual(['profiles', 'inbox', 'events']);
  });

  it('deduplicates and preserves order', () => {
    expect(parseToolsets('events,profiles,events')).toEqual(['events', 'profiles']);
  });

  it('rejects unknown entries', () => {
    expect(parseToolsets('profiles,nope')).toBeUndefined();
    expect(parseToolsets('profiles,')).toEqual(['profiles']);
  });
});

describe('isLoopbackHost', () => {
  it('recognizes loopback hosts', () => {
    for (const host of ['localhost', '127.0.0.1', '::1', '[::1]', 'foo.localhost']) {
      expect(isLoopbackHost(host), host).toBe(true);
    }
  });
  it('rejects public hosts', () => {
    expect(isLoopbackHost('api.couchers.org')).toBe(false);
    expect(isLoopbackHost('8.8.8.8')).toBe(false);
  });
});
