import { describe, expect, it } from 'vitest';
import { assertSafeCimdUrl } from '../../src/auth/cimd.js';
import { hashPassword, verifyPassword } from '../../src/auth/password.js';
import { authorizationServerMetadata, handleRegister } from '../../src/auth/oauth-as.js';
import { baseConfig } from '../helpers/runtime.js';

describe('CIMD SSRF guards', () => {
  it('rejects http, localhost, and private IPs', () => {
    expect(() => assertSafeCimdUrl('http://example.com/client.json')).toThrow(/https/);
    expect(() => assertSafeCimdUrl('https://127.0.0.1/client.json')).toThrow(/blocked/);
    expect(() => assertSafeCimdUrl('https://localhost/client.json')).toThrow(/blocked/);
    expect(() => assertSafeCimdUrl('https://192.168.1.10/client.json')).toThrow(/blocked/);
    expect(() => assertSafeCimdUrl('https://10.0.0.8/client.json')).toThrow(/blocked/);
    expect(assertSafeCimdUrl('https://chatgpt.com/oauth/client.json').hostname).toBe('chatgpt.com');
  });
});

describe('passwords and DCR', () => {
  it('hashes and verifies operator passwords', async () => {
    const hashed = await hashPassword('correct horse');
    expect(await verifyPassword('correct horse', hashed)).toBe(true);
    expect(await verifyPassword('wrong', hashed)).toBe(false);
  });

  it('registers a public client and publishes AS metadata', async () => {
    const response = await handleRegister(
      new Request('http://127.0.0.1/oauth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          redirect_uris: ['http://127.0.0.1:9999/callback'],
          application_type: 'native',
        }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { client_id: string };
    expect(body.client_id.startsWith('dcr_')).toBe(true);
    const metadata = authorizationServerMetadata(baseConfig());
    expect(metadata['authorization_response_iss_parameter_supported']).toBe(true);
    expect(metadata['code_challenge_methods_supported']).toEqual(['S256']);
  });
});
