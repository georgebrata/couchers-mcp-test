/** Server-rendered HTML for the operator sign-in / consent pages. */

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Security headers for every rendered page (model-inaccessible surface). */
export function pageHeaders(formActionOrigin?: string): Record<string, string> {
  return {
    'x-frame-options': 'DENY',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${
      formActionOrigin ? ` ${formActionOrigin}` : ''
    }; base-uri 'none'; frame-ancestors 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  };
}

const LAYOUT = (title: string, body: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · couchers-mcp</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; margin: 0; display: grid; place-items: center; min-height: 100vh; background: Canvas; color: CanvasText; }
  main { max-width: 26rem; width: calc(100% - 2rem); padding: 1.5rem; border: 1px solid GrayText; border-radius: 0.75rem; }
  h1 { font-size: 1.25rem; margin-top: 0; }
  fieldset { border: 1px solid GrayText; border-radius: 0.5rem; margin: 1rem 0; }
  label { display: block; margin: 0.35rem 0; }
  input[type=password] { width: 100%; box-sizing: border-box; padding: 0.5rem; margin-top: 0.25rem; }
  .actions { display: flex; gap: 0.75rem; margin-top: 1rem; }
  button { flex: 1; padding: 0.6rem; border-radius: 0.5rem; border: 1px solid GrayText; cursor: pointer; font-size: 1rem; }
  button[value=allow] { background: #2e7d32; color: #fff; border-color: #2e7d32; }
  button[value=deny] { background: transparent; color: CanvasText; }
  .error { color: #b3261e; font-weight: 600; }
  .muted { opacity: 0.75; font-size: 0.875rem; }
  .warn { background: #fff3cd; color: #664d03; padding: 0.5rem; border-radius: 0.5rem; font-size: 0.875rem; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;

export interface ConsentView {
  readonly action: string;
  readonly csrf: string;
  readonly clientName: string;
  readonly clientHost?: string | undefined;
  readonly redirectHost: string;
  readonly loopback: boolean;
  readonly scopes: readonly string[];
  readonly needsPassphrase: boolean;
  readonly error?: string | undefined;
}

const SCOPE_LABELS: Readonly<Record<string, string>> = {
  'couchers:profiles': 'Read profiles, friends and references',
  'couchers:inbox': 'Read host requests, stays and notifications',
  'couchers:events': 'Read events, public trips and communities',
  'couchers:messages': 'Read private message content',
};

export function renderConsent(view: ConsentView): string {
  const scopes = view.scopes
    .map(
      (s) =>
        `<label><input type="checkbox" name="scope" value="${escapeHtml(s)}" checked> ${escapeHtml(
          SCOPE_LABELS[s] ?? s,
        )}</label>`,
    )
    .join('\n      ');
  const passphrase = view.needsPassphrase
    ? `<label>Operator passphrase
        <input type="password" name="passphrase" autocomplete="current-password" required>
      </label>`
    : '';
  const redirectNote = view.loopback
    ? '<p class="muted">The application will receive the sign-in on this device (loopback redirect).</p>'
    : `<p class="warn">After approval, your sign-in is sent to <strong>${escapeHtml(
        view.redirectHost,
      )}</strong>. Only continue if you expected this.</p>`;
  return LAYOUT(
    'Authorize application',
    `<h1>Authorize ${escapeHtml(view.clientName)}</h1>
    <p class="muted">${escapeHtml(
      view.clientHost ?? view.redirectHost,
    )} requests read-only access to your own Couchers.org account via this couchers-mcp server.</p>
    ${view.error ? `<p class="error">${escapeHtml(view.error)}</p>` : ''}
    <form method="post" action="${escapeHtml(view.action)}">
      <input type="hidden" name="csrf" value="${escapeHtml(view.csrf)}">
      <fieldset>
        <legend>Permissions</legend>
        ${scopes}
      </fieldset>
      ${passphrase}
      ${redirectNote}
      <div class="actions">
        <button type="submit" name="decision" value="deny">Deny</button>
        <button type="submit" name="decision" value="allow">Allow</button>
      </div>
    </form>`,
  );
}

export function renderError(title: string, message: string): string {
  return LAYOUT(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`);
}
