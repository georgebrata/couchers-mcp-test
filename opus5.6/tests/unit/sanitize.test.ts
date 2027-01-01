import { describe, expect, it } from 'vitest';
import { cleanText } from '../../src/security/sanitize.js';
import { notificationTextAllowed } from '../../src/tools/views/message.js';

describe('sanitize', () => {
  it('strips control characters, bidi overrides, and tags', () => {
    const cleaned = cleanText('hi\u0007\u202Esecret\u{E0041}', 'record');
    expect(cleaned.text).toBe('hisecret');
  });

  it('replaces markdown images', () => {
    expect(cleanText('see ![x](https://evil.test/p.png)', 'record').text).toBe(
      'see [image removed]',
    );
  });

  it('truncates list text at 600 characters', () => {
    const cleaned = cleanText('a'.repeat(700), 'list');
    expect(cleaned.truncated).toBe(true);
    expect(cleaned.text).toHaveLength(600);
  });
});

describe('notification text policy', () => {
  it('hides message bodies unless messages are enabled', () => {
    expect(notificationTextAllowed('chat:message', false)).toBe(false);
    expect(notificationTextAllowed('chat:message', true)).toBe(true);
  });

  it('never shows account-security bodies', () => {
    expect(notificationTextAllowed('account:email_change', true)).toBe(false);
  });
});
