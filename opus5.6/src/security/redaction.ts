const BEARER = /bearer\s+[A-Za-z0-9._~+/=-]+/gi;
const HEX_KEY = /\b[a-f0-9]{64}\b/gi;

export const redactSecrets = (value: string): string =>
  value.replace(BEARER, 'Bearer [redacted]').replace(HEX_KEY, '[redacted-key]');
