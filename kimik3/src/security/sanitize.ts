/**
 * Text sanitization for untrusted member-authored content (PDF §6.2).
 * Strips non-printable control characters (keeping tab/newline/carriage return)
 * and bidi/zero-width overrides that can be used to disguise instructions.
 */

// C0 controls except \t \n \r, plus C1 range.
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
// Bidi controls, isolates, and zero-width BOM that can visually reorder text.
const BIDI_AND_INVISIBLE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

export function stripControlChars(text: string): string {
  return text.replace(CONTROL_CHARS, '').replace(BIDI_AND_INVISIBLE, '');
}

export interface Truncated {
  readonly text: string;
  readonly truncated: boolean;
}

/** Caps a free-form field at `max` UTF-16 code units, flagging truncation. */
export function capText(text: string, max: number): Truncated {
  const clean = stripControlChars(text);
  if (clean.length <= max) return { text: clean, truncated: false };
  return { text: `${clean.slice(0, max)}…`, truncated: true };
}
