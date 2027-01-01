import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Provider } from 'oidc-provider';
import { verifyPassword, type LoginLimiter } from './operator.js';
import { consentPage, loginPage, pageCsp } from './pages.js';
import { advertisedScopes } from './provider.js';

const CSRF_COOKIE = 'couchers_csrf';

const parseCookies = (header: string | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  if (header === undefined) {
    return out;
  }
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name !== undefined && name.length > 0) {
      out[name] = decodeURIComponent(rest.join('='));
    }
  }
  return out;
};

const safeEqual = (left: string, right: string): boolean => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

const hostOf = (value: string): string => {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
};

export interface InteractionDeps {
  readonly provider: Provider;
  readonly passwordHash: string;
  readonly enableMessages: boolean;
  readonly publicOrigin: string;
  readonly limiter: LoginLimiter;
}

export const handleInteraction = async (
  req: Request,
  res: Response,
  deps: InteractionDeps,
): Promise<void> => {
  const details = await deps.provider.interactionDetails(req, res);
  const cookies = parseCookies(req.headers.cookie);
  let csrf = cookies[CSRF_COOKIE];
  if (csrf === undefined || csrf.length < 16) {
    csrf = randomBytes(24).toString('hex');
    res.setHeader('Set-Cookie', `${CSRF_COOKIE}=${csrf}; HttpOnly; SameSite=Lax; Path=/`);
  }

  const client = await deps.provider.Client.find(details.params['client_id'] as string);
  const redirectParam = details.params['redirect_uri'];
  const redirectUri = typeof redirectParam === 'string' ? redirectParam : '';
  const redirectOrigin = (() => {
    try {
      return new URL(redirectUri).origin;
    } catch {
      return '';
    }
  })();
  res.setHeader('Content-Security-Policy', pageCsp(redirectOrigin === '' ? [] : [redirectOrigin]));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');

  if (req.method === 'GET') {
    if (details.prompt.name === 'login') {
      res.end(loginPage({ csrf }));
      return;
    }
    const scopes = advertisedScopes(deps.enableMessages).filter(
      (scope) => scope !== 'offline_access',
    );
    res.end(
      consentPage({
        csrf,
        clientName: client?.clientName ?? client?.clientId ?? 'Unknown client',
        clientIdHost: hostOf(client?.clientId ?? ''),
        redirectHost: hostOf(redirectUri),
        localhostRedirect: /localhost|127\.0\.0\.1/.test(redirectUri),
        messagesEnabled: deps.enableMessages,
        scopes,
      }),
    );
    return;
  }

  const origin = req.headers.origin;
  if (origin !== undefined && origin !== deps.publicOrigin) {
    res.status(403).end('Forbidden');
    return;
  }
  const body = req.body as Record<string, unknown>;
  const posted = typeof body['csrf'] === 'string' ? body['csrf'] : '';
  if (!safeEqual(posted, csrf)) {
    res.status(403).end('Forbidden');
    return;
  }

  if (details.prompt.name === 'login') {
    const address = req.ip ?? 'unknown';
    if (!deps.limiter.allow(address)) {
      res.status(429).end(loginPage({ csrf, error: 'Too many attempts. Try again later.' }));
      return;
    }
    const password = typeof body['password'] === 'string' ? body['password'] : '';
    const ok = await verifyPassword(password, deps.passwordHash);
    if (!ok) {
      deps.limiter.fail(address);
      res.status(401).end(loginPage({ csrf, error: 'Wrong password.' }));
      return;
    }
    deps.limiter.succeed(address);
    await deps.provider.interactionFinished(
      req,
      res,
      { login: { accountId: 'operator' } },
      { mergeWithLastSubmission: false },
    );
    return;
  }

  if (body['decision'] === 'deny') {
    await deps.provider.interactionFinished(req, res, {
      error: 'access_denied',
      error_description: 'The operator denied the request.',
    });
    return;
  }

  const requested = Array.isArray(body['scope'])
    ? body['scope'].filter((item): item is string => typeof item === 'string')
    : typeof body['scope'] === 'string'
      ? [body['scope']]
      : [];
  const allowed = new Set(advertisedScopes(deps.enableMessages));
  const granted = requested.filter((scope) => allowed.has(scope));
  if (!granted.includes('offline_access')) {
    granted.push('offline_access');
  }

  const grant = new deps.provider.Grant({
    accountId: details.session?.accountId ?? 'operator',
    clientId: String(details.params['client_id']),
  });
  grant.addOIDCScope(granted.join(' '));
  const resource = details.params['resource'];
  if (typeof resource === 'string') {
    grant.addResourceScope(resource, granted.join(' '));
  }
  const grantId = await grant.save();
  await deps.provider.interactionFinished(
    req,
    res,
    { consent: { grantId } },
    { mergeWithLastSubmission: true },
  );
};
