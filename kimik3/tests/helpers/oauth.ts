import { createHash, randomBytes } from 'node:crypto';

/** Minimal cookie jar + form driver for the OAuth e2e flow. */
export class HttpClient {
  readonly #cookies = new Map<string, string>();

  cookieHeader(): string {
    return [...this.#cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.#cookies.size > 0) headers.set('cookie', this.cookieHeader());
    const res = await fetch(url, { ...init, headers, redirect: 'manual' });
    for (const setCookie of res.headers.getSetCookie()) {
      const [pair] = setCookie.split(';');
      const eq = pair?.indexOf('=') ?? -1;
      if (pair && eq > 0) {
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (value) this.#cookies.set(name, value);
        else this.#cookies.delete(name);
      }
    }
    return res;
  }
}

export interface Pkce {
  verifier: string;
  challenge: string;
}

export function pkce(): Pkce {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export interface OAuthFlowResult {
  clientId: string;
  accessToken: string;
  refreshToken: string | undefined;
  scope: string;
}

/**
 * Drives the full authorization_code + PKCE flow against a live test server:
 * DCR registration, authorize redirect, operator consent form, token exchange.
 */
export async function completeOAuthFlow(
  baseUrl: string,
  options: { passphrase: string; scopes?: string[] },
): Promise<OAuthFlowResult> {
  const http = new HttpClient();

  // 1. Dynamic client registration.
  const redirectUri = 'http://127.0.0.1:8788/callback';
  const registration = await http.fetch(`${baseUrl}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'e2e-test-client',
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      id_token_signed_response_alg: 'ES256',
    }),
  });
  if (registration.status !== 201) {
    throw new Error(`DCR failed: ${registration.status} ${await registration.text()}`);
  }
  const client = (await registration.json()) as { client_id: string };

  // 2. Authorization request with PKCE.
  const { verifier, challenge } = pkce();
  const scope = (options.scopes ?? ['couchers:profiles', 'couchers:inbox']).join(' ');
  const authorizeUrl = `${baseUrl}/oauth/authorize?${new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${baseUrl}/mcp`,
  }).toString()}`;
  const authorizeRes = await http.fetch(authorizeUrl);
  const interactionLocation = authorizeRes.headers.get('location');
  if (!interactionLocation?.includes('/oauth/interaction/')) {
    throw new Error(
      `expected interaction redirect, got ${authorizeRes.status} ${interactionLocation}`,
    );
  }

  // 3. Operator consent form.
  const formPage = await http.fetch(new URL(interactionLocation, baseUrl).toString());
  const html = await formPage.text();
  const csrf = html.match(/name="csrf" value="([^"]+)"/)?.[1];
  if (!csrf) throw new Error('consent form missing csrf token');

  const form = new URLSearchParams({
    csrf,
    decision: 'allow',
    passphrase: options.passphrase,
  });
  for (const s of scope.split(' ')) form.append('scope', s);
  const consent = await http.fetch(new URL(interactionLocation, baseUrl).toString(), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  // The consent POST redirects to the AS resume route; following it (with the
  // session cookies) lands on the client redirect_uri with the code.
  let backLocation = consent.headers.get('location') ?? '';
  if (backLocation.startsWith(baseUrl) || backLocation.startsWith('/')) {
    const resume = await http.fetch(new URL(backLocation, baseUrl).toString());
    backLocation = resume.headers.get('location') ?? '';
  }
  if (!backLocation.startsWith(redirectUri)) {
    throw new Error(`expected redirect to client, got ${consent.status} ${backLocation}`);
  }
  const code = new URL(backLocation).searchParams.get('code');
  if (!code) throw new Error('no authorization code returned');

  // 4. Token exchange.
  const tokenRes = await http.fetch(`${baseUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: client.client_id,
      code_verifier: verifier,
    }),
  });
  if (tokenRes.status !== 200) {
    throw new Error(`token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`);
  }
  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    scope: string;
  };
  return {
    clientId: client.client_id,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    scope: tokens.scope,
  };
}
