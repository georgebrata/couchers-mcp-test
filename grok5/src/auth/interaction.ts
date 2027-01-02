import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type Provider from 'oidc-provider';
import type { Interaction } from 'oidc-provider';
import type { Logger } from '../observability/logger.js';
import { safeEqual } from '../security/redaction.js';
import { accessFromScopes, scopesFor } from '../tools/toolsets.js';
import { clientIp, HttpError, readBody, sendHtml } from '../transports/http-util.js';
import { classifyRedirect, isCimdClientId } from './cimd.js';
import type { LoginGuard } from './passphrase.js';
import { pageHeaders, renderConsent, renderError, type ConsentView } from './views.js';

export const OPERATOR_ID = 'operator';
export const INTERACTION_PREFIX = '/oauth/interaction/';

export interface InteractionDeps {
  provider: Provider;
  publicUrl: string;
  trustProxy: boolean;
  guard: LoginGuard;
  logger: Logger;
}

const param = (i: Interaction, name: string): string => {
  const v = i.params[name];
  return typeof v === 'string' ? v : '';
};

export function createInteractionHandler(deps: InteractionDeps) {
  const { provider, logger } = deps;
  const csrfKey = randomBytes(32);
  const csrfFor = (uid: string) => createHmac('sha256', csrfKey).update(uid).digest('base64url');
  const fail = (res: ServerResponse, status: number, title: string, message: string) => {
    sendHtml(res, status, renderError(title, message), pageHeaders());
  };

  return async (req: IncomingMessage, res: ServerResponse, uid: string): Promise<void> => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('allow', 'GET, POST');
      fail(res, 405, 'Method not allowed', 'This page only accepts GET and POST.');
      return;
    }
    let interaction: Interaction;
    try {
      interaction = await provider.interactionDetails(req, res);
    } catch {
      fail(res, 400, 'Sign-in expired', 'Start the connection again from your application.');
      return;
    }
    if (interaction.uid !== uid) {
      fail(res, 400, 'Sign-in expired', 'Start the connection again from your application.');
      return;
    }

    const clientId = param(interaction, 'client_id');
    const redirect = param(interaction, 'redirect_uri');
    const resource = param(interaction, 'resource');
    const offered = param(interaction, 'scope').split(' ').filter(Boolean);
    const client = await provider.Client.find(clientId);
    const target = URL.parse(redirect);
    if (!client || !target || !resource) {
      fail(res, 400, 'Invalid request', 'Start the connection again from your application.');
      return;
    }

    const signedIn = interaction.session?.accountId === OPERATOR_ID;
    const needsPassphrase = interaction.prompt.name === 'login' || !signedIn;
    const clientHost = isCimdClientId(clientId) ? new URL(clientId).host : undefined;
    const view: ConsentView = {
      action: `${INTERACTION_PREFIX}${uid}`,
      csrf: csrfFor(uid),
      clientName:
        typeof client.clientName === 'string' ? client.clientName : (clientHost ?? target.host),
      clientHost,
      redirectHost: target.host,
      loopback: classifyRedirect(redirect) === 'loopback',
      scopes: offered,
      needsPassphrase,
    };
    const render = (status: number, error?: string, extra: Record<string, string> = {}) => {
      sendHtml(res, status, renderConsent(error ? { ...view, error } : view), {
        ...pageHeaders(target.origin),
        ...extra,
      });
    };

    if (req.method === 'GET') {
      render(200);
      return;
    }

    const origin = req.headers.origin;
    if (origin !== undefined && origin !== deps.publicUrl) {
      fail(res, 403, 'Request blocked', 'The form was submitted from another site.');
      return;
    }
    if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
      fail(res, 415, 'Unsupported request', 'Expected a form submission.');
      return;
    }
    let form: URLSearchParams;
    try {
      form = new URLSearchParams(await readBody(req, 8 * 1024));
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      res.setHeader('connection', 'close');
      fail(res, error.status, 'Request rejected', error.message);
      return;
    }
    if (!safeEqual(form.get('csrf') ?? '', view.csrf)) {
      fail(res, 403, 'Request blocked', 'The form expired. Start the connection again.');
      return;
    }

    const clientKind = clientHost ? 'cimd' : 'registered';
    if (form.get('decision') !== 'allow') {
      logger.info('oauth.denied', { clientKind });
      await provider.interactionFinished(
        req,
        res,
        { error: 'access_denied', error_description: 'The operator denied access' },
        { mergeWithLastSubmission: false },
      );
      return;
    }

    const chosen = form.getAll('scope');
    const granted = scopesFor(accessFromScopes(offered.filter((s) => chosen.includes(s))));
    if (granted.length === 0) {
      render(400, 'Select at least one permission, or choose Deny.');
      return;
    }

    if (needsPassphrase) {
      const outcome = await deps.guard.attempt(
        clientIp(req, deps.trustProxy),
        form.get('passphrase') ?? '',
      );
      if (!outcome.ok) {
        logger.warn('oauth.login_failed', {
          clientKind,
          reason: outcome.retryAfter ? 'throttled' : 'invalid',
        });
        if (outcome.retryAfter) {
          render(429, 'Too many attempts. Try again later.', {
            'retry-after': String(outcome.retryAfter),
          });
        } else {
          render(401, 'Incorrect passphrase.');
        }
        return;
      }
    }

    const grant = new provider.Grant({ accountId: OPERATOR_ID, clientId });
    grant.addResourceScope(resource, granted);
    const rejected = offered.filter((s) => !granted.includes(s));
    if (rejected.length > 0) grant.rejectResourceScope(resource, rejected);
    const grantId = await grant.save();
    logger.info('oauth.granted', { clientKind, resultCount: granted.length });
    await provider.interactionFinished(
      req,
      res,
      {
        ...(needsPassphrase ? { login: { accountId: OPERATOR_ID, amr: ['pwd'] } } : {}),
        consent: { grantId },
      },
      { mergeWithLastSubmission: false },
    );
  };
}
