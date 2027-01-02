export const MAX_FIELD_BYTES = 8 * 1024;

// C0/C1 controls except tab and newline.
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
// Bidirectional overrides, zero-width and other invisible formatting characters, and tag characters.
// ZWNJ, ZWJ and variation selectors stay because scripts and emoji sequences need them.
const INVISIBLE =
  // eslint-disable-next-line no-misleading-character-class -- each code point is removed individually
  /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;
const LONE_SURROGATES = /[\uD800-\uDFFF]/gu;

export function sanitizeText(input: string): string {
  return (
    input
      .replace(/\r\n?|[\u2028\u2029]/g, '\n')
      .replace(CONTROLS, '')
      .replace(INVISIBLE, '')
      .replace(LONE_SURROGATES, '')
      .normalize('NFC')
      // Defang Markdown and HTML images, which clients may fetch automatically.
      .replace(/!(?=\[)/g, '! ')
      .replace(
        /<(?=\s*\/?\s*(?:img|image|picture|source|video|audio|iframe|svg|object|embed|link|script|style)\b)/gi,
        '< ',
      )
      .trim()
  );
}

export function sanitizeLine(input: string): string {
  return sanitizeText(input).replace(/\s+/g, ' ');
}

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Truncates to at most `maxBytes` of UTF-8 without splitting a grapheme. */
export function truncateBytes(
  input: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return { text: input, truncated: false };
  // One UTF-16 unit is at least one byte, so this prefix bounds the segmentation work.
  const prefix = input.slice(0, maxBytes + 64);
  let bytes = 0;
  let end = 0;
  for (const { segment, index } of segmenter.segment(prefix)) {
    bytes += Buffer.byteLength(segment, 'utf8');
    if (bytes > maxBytes) break;
    end = index + segment.length;
  }
  return { text: input.slice(0, end).trimEnd(), truncated: true };
}
