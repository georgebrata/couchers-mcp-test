const MAX_FIELD_BYTES = 8 * 1024;

export interface SanitizedText {
  text: string;
  truncated: boolean;
}

export function sanitizeText(input: string | undefined | null): SanitizedText {
  if (input === undefined || input === null || input === '') {
    return { text: '', truncated: false };
  }
  let cleaned = '';
  for (const char of input) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x09 || code === 0x0a) {
      cleaned += char;
      continue;
    }
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      continue;
    }
    cleaned += char;
  }
  const bytes = Buffer.byteLength(cleaned, 'utf8');
  if (bytes <= MAX_FIELD_BYTES) {
    return { text: cleaned, truncated: false };
  }
  let end = cleaned.length;
  while (end > 0 && Buffer.byteLength(cleaned.slice(0, end), 'utf8') > MAX_FIELD_BYTES) {
    end -= 1;
  }
  return { text: cleaned.slice(0, end), truncated: true };
}

export function sanitizeOptionalText(
  input: string | undefined | null,
): { text: string; truncated: boolean } | undefined {
  if (input === undefined || input === null || input === '') {
    return undefined;
  }
  return sanitizeText(input);
}
