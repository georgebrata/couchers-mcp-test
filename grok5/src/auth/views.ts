import { createHash } from 'node:crypto';
import { MESSAGES_SCOPE, SCOPE_DESCRIPTIONS } from '../tools/toolsets.js';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const escapeHtml = (v: string): string => v.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);

const CSS = `
:root{color-scheme:light dark;--bg:#f4f5f7;--card:#fff;--fg:#1b1f24;--muted:#57606a;--line:#d0d7de;--accent:#0b5cad;--warn:#fff4d6;--warnfg:#5c3d00;--err:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#0f1216;--card:#181c22;--fg:#e8eaed;--muted:#a8b0ba;--line:#353c46;--accent:#2f6fbf;--warn:#3a2e10;--warnfg:#f5d98b;--err:#ff9b91}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:34rem;margin:2rem auto;padding:1.5rem;background:var(--card);border:1px solid var(--line);border-radius:12px}
@media (max-width:36rem){main{margin:0;border:0;border-radius:0;min-height:100vh}}
h1{font-size:1.35rem;margin:0 0 1rem}h2{font-size:1rem;margin:1.25rem 0 .5rem}
dl{display:grid;grid-template-columns:auto 1fr;gap:.25rem 1rem;margin:0}dt{color:var(--muted)}dd{margin:0;overflow-wrap:anywhere;font-weight:600}
.note{background:var(--warn);color:var(--warnfg);padding:.75rem 1rem;border-radius:8px;margin:1rem 0;font-size:.92rem}
.err{color:var(--err);font-weight:600}.muted{color:var(--muted);font-size:.92rem}
fieldset{border:1px solid var(--line);border-radius:8px;margin:1rem 0;padding:.5rem 1rem}
.check{display:flex;gap:.6rem;align-items:flex-start;padding:.4rem 0}.check input{margin-top:.3rem;width:1.1rem;height:1.1rem;flex:none}
label.field{display:block;font-weight:600;margin:1rem 0 .3rem}
input[type=password]{width:100%;padding:.6rem;font:inherit;border:1px solid var(--muted);border-radius:6px;background:var(--bg);color:var(--fg)}
.actions{display:flex;gap:.75rem;margin-top:1.25rem}
button{flex:1;padding:.65rem 1rem;font:inherit;font-weight:600;border-radius:6px;border:1px solid var(--muted);background:transparent;color:var(--fg);cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
`;
const CSS_HASH = createHash('sha256').update(CSS).digest('base64');

/** Browsers apply form-action to the redirect that follows a submit, so the target is listed. */
export function pageHeaders(redirectOrigin?: string): Record<string, string> {
  return {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': `default-src 'none'; style-src 'sha256-${CSS_HASH}'; form-action 'self'${redirectOrigin ? ` ${redirectOrigin}` : ''}; frame-ancestors 'none'; base-uri 'none'`,
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    // "no-referrer" would make browsers send "Origin: null" on form posts.
    'referrer-policy': 'same-origin',
  };
}

const layout = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} - couchers-mcp</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;

export interface ConsentView {
  action: string;
  csrf: string;
  clientName: string;
  clientHost: string | undefined;
  redirectHost: string;
  loopback: boolean;
  scopes: readonly string[];
  needsPassphrase: boolean;
  error?: string;
}

export function renderConsent(v: ConsentView): string {
  const e = escapeHtml;
  const scopes = v.scopes
    .map(
      (s) =>
        `<label class="check"><input type="checkbox" name="scope" value="${e(s)}" checked><span>${e(SCOPE_DESCRIPTIONS[s] ?? s)}</span></label>`,
    )
    .join('');
  return layout(
    'Authorize access',
    `<h1>Allow access to your Couchers account?</h1>
<dl>
<dt>Application</dt><dd>${e(v.clientName)}</dd>
<dt>Published by</dt><dd>${v.clientHost ? e(v.clientHost) : 'Unverified (self-registered)'}</dd>
<dt>Returns to</dt><dd>${e(v.redirectHost)}</dd>
</dl>
${v.loopback ? '<p class="note" role="note">This application runs on your own computer. Continue only if you started this connection yourself just now.</p>' : ''}
<form method="post" action="${e(v.action)}">
<input type="hidden" name="csrf" value="${e(v.csrf)}">
<fieldset><legend>Read-only permissions</legend>${scopes}</fieldset>
<div class="note" role="note"><strong>Before you continue:</strong> data about you and other members${v.scopes.includes(MESSAGES_SCOPE) ? ', including private messages,' : ''} will be sent to this application's AI provider, which may process it outside your country. Each request can also update your visible "last active" time on Couchers.</div>
${v.error ? `<p class="err" role="alert">${e(v.error)}</p>` : ''}
${
  v.needsPassphrase
    ? `<label class="field" for="passphrase">couchers-mcp operator passphrase</label>
<input id="passphrase" name="passphrase" type="password" autocomplete="current-password" maxlength="1024" required autofocus aria-describedby="hint">
<p class="muted" id="hint">This is the passphrase you created for this server. Never enter your Couchers password.</p>`
    : '<p class="muted">You are signed in as the operator of this server.</p>'
}
<div class="actions"><button class="primary" type="submit" name="decision" value="allow">Allow access</button><button type="submit" name="decision" value="deny" formnovalidate>Deny</button></div>
</form>`,
  );
}

export const renderError = (title: string, message: string): string =>
  layout(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`);
