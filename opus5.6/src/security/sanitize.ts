// eslint-disable-next-line no-control-regex -- stripping C0 controls is the point of this sanitizer
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const BIDI = /[\u202A-\u202E\u2066-\u2069]/g;
const TAGS = /[\u{E0000}-\u{E007F}]/gu;
const MARKDOWN_IMAGE = /!\[[^\]]*]\([^)]*\)/g;

export const LIMITS = {
  record: 8 * 1024,
  reference: 2 * 1024,
  list: 600,
} as const;

export type TextKind = keyof typeof LIMITS;

export interface CleanedText {
  readonly text: string;
  readonly truncated: boolean;
}

export const cleanText = (value: string, kind: TextKind = 'list'): CleanedText => {
  const stripped = value
    .replace(CONTROL, '')
    .replace(BIDI, '')
    .replace(TAGS, '')
    .replace(MARKDOWN_IMAGE, '[image removed]');
  const limit = LIMITS[kind];
  if (stripped.length <= limit) {
    return { text: stripped, truncated: false };
  }
  return { text: stripped.slice(0, limit), truncated: true };
};

export const cleanOptional = (
  value: string | undefined,
  kind: TextKind,
  path: string,
  truncated: string[],
): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const cleaned = cleanText(value, kind);
  if (cleaned.truncated) {
    truncated.push(path);
  }
  return cleaned.text;
};
