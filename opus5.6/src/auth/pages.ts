const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export const pageCsp = (formActionOrigins: readonly string[]): string =>
  [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `form-action 'self' ${formActionOrigins.join(' ')}`.trim(),
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

export const loginPage = (options: {
  readonly csrf: string;
  readonly error?: string;
}): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Sign in to Couchers MCP</title>
  </head>
  <body>
    <h1>Sign in</h1>
    <p>Enter the operator password for this Couchers MCP server.</p>
    ${options.error === undefined ? '' : `<p>${escapeHtml(options.error)}</p>`}
    <form method="post">
      <input type="hidden" name="csrf" value="${escapeHtml(options.csrf)}" />
      <label>Password <input type="password" name="password" required /></label>
      <button type="submit">Continue</button>
    </form>
  </body>
</html>`;

export const consentPage = (options: {
  readonly csrf: string;
  readonly clientName: string;
  readonly clientIdHost: string;
  readonly redirectHost: string;
  readonly localhostRedirect: boolean;
  readonly messagesEnabled: boolean;
  readonly scopes: readonly string[];
}): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Allow Couchers access</title>
  </head>
  <body>
    <h1>Allow access</h1>
    <p>Client: ${escapeHtml(options.clientName)}</p>
    <p>Client ID host: ${escapeHtml(options.clientIdHost)}</p>
    <p>Redirect host: ${escapeHtml(options.redirectHost)}</p>
    ${
      options.localhostRedirect
        ? '<p>This client redirects to localhost. Only continue if you started the sign-in yourself.</p>'
        : ''
    }
    <form method="post">
      <input type="hidden" name="csrf" value="${escapeHtml(options.csrf)}" />
      ${options.scopes
        .map((scope) => {
          const checked = scope === 'couchers:messages' ? '' : ' checked';
          const note =
            scope === 'couchers:messages'
              ? ` Message text would be sent to ${escapeHtml(options.clientName)}.`
              : '';
          return `<label><input type="checkbox" name="scope" value="${escapeHtml(scope)}"${checked} /> ${escapeHtml(scope)}${note}</label><br />`;
        })
        .join('')}
      ${options.messagesEnabled ? '' : '<p>Message text is disabled on this server.</p>'}
      <button type="submit" name="decision" value="allow">Allow</button>
      <button type="submit" name="decision" value="deny">Deny</button>
    </form>
  </body>
</html>`;
