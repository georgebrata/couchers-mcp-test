import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { AppConfig } from '../config.js';
import { fetchClientMetadata } from './cimd.js';
import { verifyPassword } from './password.js';

interface RegisteredClient {
  clientId: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: string;
}

interface AuthCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scope: string;
  expiresAt: number;
  subject: string;
}

interface PendingLogin {
  params: URLSearchParams;
  expiresAt: number;
}

const clients = new Map<string, RegisteredClient>();
const codes = new Map<string, AuthCode>();
const pending = new Map<string, PendingLogin>();

function issuerOf(config: AppConfig): string {
  return (config.oauthIssuer ?? config.publicUrl ?? 'http://127.0.0.1').replace(/\/$/, '');
}

function signingKey(config: AppConfig): Uint8Array {
  const secret = config.oauthSigningKey ?? createHash('sha256').update(`couchers-mcp:${config.apiKey}`).digest('hex');
  return new TextEncoder().encode(secret);
}

function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function html(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-frame-options': 'DENY',
      'cache-control': 'no-store',
    },
  });
}

export function authorizationServerMetadata(config: AppConfig): Record<string, unknown> {
  const issuer = issuerOf(config);
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  };
}

async function resolveClient(clientId: string): Promise<RegisteredClient> {
  const existing = clients.get(clientId);
  if (existing) {
    return existing;
  }
  if (clientId.startsWith('https://')) {
    const metadata = await fetchClientMetadata(clientId);
    const registered = {
      clientId,
      redirectUris: metadata.redirect_uris,
      tokenEndpointAuthMethod: metadata.token_endpoint_auth_method ?? 'none',
    };
    clients.set(clientId, registered);
    return registered;
  }
  throw new Error('Unknown client_id');
}

export async function handleRegister(request: Request): Promise<Response> {
  const body = (await request.json()) as Record<string, unknown>;
  const redirectUris = Array.isArray(body['redirect_uris'])
    ? body['redirect_uris'].filter((item): item is string => typeof item === 'string')
    : [];
  if (redirectUris.length === 0) {
    return Response.json({ error: 'invalid_client_metadata' }, { status: 400 });
  }
  for (const uri of redirectUris) {
    const parsed = new URL(uri);
    const loopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !loopback) {
      return Response.json({ error: 'invalid_redirect_uri' }, { status: 400 });
    }
  }
  const clientId = `dcr_${randomBytes(16).toString('hex')}`;
  clients.set(clientId, {
    clientId,
    redirectUris,
    tokenEndpointAuthMethod: 'none',
  });
  return Response.json({
    client_id: clientId,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code'],
    response_types: ['code'],
    application_type: typeof body['application_type'] === 'string' ? body['application_type'] : 'web',
  });
}

export async function handleAuthorize(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const clientId = url.searchParams.get('client_id');
  const redirectUri = url.searchParams.get('redirect_uri');
  const challenge = url.searchParams.get('code_challenge');
  const method = url.searchParams.get('code_challenge_method');
  const responseType = url.searchParams.get('response_type');
  if (!clientId || !redirectUri || !challenge || method !== 'S256' || responseType !== 'code') {
    return Response.json({ error: 'invalid_request' }, { status: 400 });
  }
  const client = await resolveClient(clientId);
  if (!client.redirectUris.includes(redirectUri)) {
    return Response.json({ error: 'invalid_redirect_uri' }, { status: 400 });
  }
  const nonce = randomBytes(16).toString('hex');
  pending.set(nonce, { params: url.searchParams, expiresAt: Date.now() + 5 * 60_000 });
  return html(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Authorize couchers-mcp</title></head>
<body>
  <h1>Authorize couchers-mcp</h1>
  <p>This login is for the MCP server operator. It is not your Couchers password.</p>
  <form method="post" action="/oauth/login">
    <input type="hidden" name="nonce" value="${nonce}">
    <label>Operator password <input type="password" name="password" required></label>
    <button type="submit">Approve</button>
  </form>
</body></html>`);
}

export async function handleLogin(request: Request, config: AppConfig): Promise<Response> {
  const form = await request.formData();
  const nonce = String(form.get('nonce') ?? '');
  const password = String(form.get('password') ?? '');
  const entry = pending.get(nonce);
  pending.delete(nonce);
  if (!entry || entry.expiresAt < Date.now()) {
    return Response.json({ error: 'invalid_request' }, { status: 400 });
  }
  if (!config.operatorPasswordHash || !(await verifyPassword(password, config.operatorPasswordHash))) {
    return html('<p>Authorization denied.</p>');
  }
  const clientId = entry.params.get('client_id') ?? '';
  const redirectUri = entry.params.get('redirect_uri') ?? '';
  const code = randomBytes(24).toString('hex');
  codes.set(code, {
    clientId,
    redirectUri,
    codeChallenge: entry.params.get('code_challenge') ?? '',
    resource: entry.params.get('resource') ?? `${issuerOf(config)}/mcp`,
    scope: entry.params.get('scope') ?? 'mcp',
    expiresAt: Date.now() + 5 * 60_000,
    subject: 'operator',
  });
  const redirect = new URL(redirectUri);
  redirect.searchParams.set('code', code);
  const state = entry.params.get('state');
  if (state) {
    redirect.searchParams.set('state', state);
  }
  redirect.searchParams.set('iss', issuerOf(config));
  return Response.redirect(redirect, 302);
}

export async function handleToken(request: Request, config: AppConfig): Promise<Response> {
  const body = new URLSearchParams(await request.text());
  if (body.get('grant_type') !== 'authorization_code') {
    return Response.json({ error: 'unsupported_grant_type' }, { status: 400 });
  }
  const code = body.get('code') ?? '';
  const verifier = body.get('code_verifier') ?? '';
  const redirectUri = body.get('redirect_uri') ?? '';
  const clientId = body.get('client_id') ?? '';
  const stored = codes.get(code);
  codes.delete(code);
  if (!stored || stored.expiresAt < Date.now()) {
    return Response.json({ error: 'invalid_grant' }, { status: 400 });
  }
  if (stored.clientId !== clientId || stored.redirectUri !== redirectUri) {
    return Response.json({ error: 'invalid_grant' }, { status: 400 });
  }
  if (pkceChallenge(verifier) !== stored.codeChallenge) {
    return Response.json({ error: 'invalid_grant' }, { status: 400 });
  }
  const audience = stored.resource || `${config.publicUrl}/mcp`;
  const expiresAt = Math.floor(Date.now() / 1000) + 15 * 60;
  const token = await new SignJWT({
    scope: stored.scope,
    client_id: stored.clientId,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(issuerOf(config))
    .setAudience(audience)
    .setSubject(stored.subject)
    .setExpirationTime(expiresAt)
    .setIssuedAt()
    .sign(signingKey(config));
  return Response.json({
    access_token: token,
    token_type: 'Bearer',
    expires_in: 15 * 60,
    scope: stored.scope,
  });
}

export async function verifyAccessToken(token: string, config: AppConfig): Promise<{
  clientId: string;
  scopes: string[];
  expiresAt: number;
  resource: URL;
}> {
  if (config.mcpServerToken && token === config.mcpServerToken) {
    return {
      clientId: 'static-bearer',
      scopes: ['mcp'],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      resource: new URL(`${config.publicUrl}/mcp`),
    };
  }
  const { payload } = await jwtVerify(token, signingKey(config), {
    issuer: issuerOf(config),
  });
  const aud = Array.isArray(payload.aud) ? payload.aud[0] : payload.aud;
  if (typeof aud !== 'string' || typeof payload.exp !== 'number') {
    throw new Error('invalid token');
  }
  return {
    clientId: typeof payload['client_id'] === 'string' ? payload['client_id'] : String(payload.sub ?? 'unknown'),
    scopes: typeof payload['scope'] === 'string' ? payload['scope'].split(' ') : ['mcp'],
    expiresAt: payload.exp,
    resource: new URL(aud),
  };
}
