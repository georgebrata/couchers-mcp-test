const SECRET_KEY =
  /^(authorization|cookie|api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|token)$/i;
const PII_KEY =
  /^(email|display[_-]?phone|phone|name|username|about[_-]?me|bio|body|text|lat|lng|latitude|longitude|address)$/i;

const BEARER = /bearer\s+[a-z0-9._-]+/gi;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

export function redactString(value: string): string {
  return value.replace(BEARER, 'Bearer [REDACTED]').replace(EMAIL, '[REDACTED_EMAIL]');
}

export function redactValue(value: unknown, key?: string): unknown {
  if (typeof value === 'string') {
    if (key && (SECRET_KEY.test(key) || PII_KEY.test(key))) {
      return '[REDACTED]';
    }
    return redactString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      if (SECRET_KEY.test(childKey) || PII_KEY.test(childKey)) {
        out[childKey] = '[REDACTED]';
      } else {
        out[childKey] = redactValue(childValue, childKey);
      }
    }
    return out;
  }
  return value;
}
