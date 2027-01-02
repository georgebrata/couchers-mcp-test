import { describe, expect, it } from 'vitest';
import {
  ALLOWED_METHODS,
  activeMethods,
  MANIFEST_VERSION,
  MANIFEST_METHODS,
  METHODS_WITH_MESSAGE_BODIES,
  PROBE_METHOD,
} from '../../src/security/allowlist.js';
import { encodeCursor, decodeCursor } from '../../src/security/cursor.js';
import { safeDate, safeId, safeText, untrustedEnvelope } from '../../src/security/sanitize.js';

const EXPECTED_METHODS = new Set([
  '/org.couchers.api.core.API/Ping',
  '/org.couchers.api.account.Account/GetAccountInfo',
  '/org.couchers.api.core.API/GetUser',
  '/org.couchers.api.core.API/GetLiteUsers',
  '/org.couchers.api.core.API/ListFriends',
  '/org.couchers.api.core.API/ListFriendRequests',
  '/org.couchers.api.requests.Requests/ListHostRequests',
  '/org.couchers.api.requests.Requests/GetHostRequest',
  '/org.couchers.api.requests.Requests/GetHostRequestMessages',
  '/org.couchers.api.requests.Requests/ListStays',
  '/org.couchers.api.requests.Requests/GetResponseRate',
  '/org.couchers.api.conversations.Conversations/ListMessageThreads',
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages',
  '/org.couchers.api.conversations.Conversations/SearchMessages',
  '/org.couchers.api.search.Search/UserSearchV2',
  '/org.couchers.api.search.Search/EventSearch',
  '/org.couchers.api.events.Events/GetEvent',
  '/org.couchers.api.references.References/ListReferences',
  '/org.couchers.api.references.References/ListPendingReferencesToWrite',
  '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
  '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
  '/org.couchers.api.communities.Communities/ListUserCommunities',
  '/org.couchers.api.communities.Communities/SearchCommunities',
  '/org.couchers.notifications.Notifications/ListNotifications',
]);
const GENERATED_CODE_POINTS = [0x0061, 0x00e9, 0x03bb, 0x1f642, 0x200f, 0x202e, 0x0000, 0x0009];

function generatedText(seed: number, length: number): string {
  let state = seed >>> 0;
  let value = '';
  for (let index = 0; index < length; index++) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    value += String.fromCodePoint(
      GENERATED_CODE_POINTS[state % GENERATED_CODE_POINTS.length] ?? 0x61,
    );
  }
  return value;
}

describe('read-only method policy', () => {
  it('keeps the fixed method count and removes the three message-body methods by default', () => {
    expect(MANIFEST_VERSION).toBe(1);
    expect(MANIFEST_METHODS).toHaveLength(24);
    expect(new Set(MANIFEST_METHODS).size).toBe(MANIFEST_METHODS.length);
    expect(ALLOWED_METHODS).toEqual(EXPECTED_METHODS);
    expect(ALLOWED_METHODS.size).toBe(24);
    const withoutMessages = activeMethods(false);
    expect(withoutMessages.size).toBe(21);
    for (const method of METHODS_WITH_MESSAGE_BODIES)
      expect(withoutMessages.has(method)).toBe(false);
    expect(activeMethods(true)).toEqual(ALLOWED_METHODS);
    expect(ALLOWED_METHODS.has(PROBE_METHOD)).toBe(false);
  });
});

describe('signed cursors', () => {
  it('binds an opaque token to its tool and normalized filters', () => {
    const cursor = encodeCursor('couchers_search_users', { query: 'walk' }, 'opaque-token', 2);
    expect(decodeCursor(cursor, 'couchers_search_users', { query: 'walk' })).toEqual({
      token: 'opaque-token',
      depth: 2,
    });
    expect(() => decodeCursor(cursor, 'couchers_list_friends', { query: 'walk' })).toThrow(
      /cursor/,
    );
    expect(() => decodeCursor(cursor, 'couchers_search_users', { query: 'other' })).toThrow(
      /cursor/,
    );
    expect(() => decodeCursor(`${cursor}x`, 'couchers_search_users', { query: 'walk' })).toThrow(
      /cursor/,
    );
    expect(() => decodeCursor('x'.repeat(5000), 'couchers_search_users', {})).toThrow(/cursor/);
  });

  it('round-trips bounded opaque tokens and rejects tampering across generated inputs', () => {
    for (let seed = 0; seed < 100; seed++) {
      const token = generatedText(seed, seed % 50);
      const filter = { query: generatedText(seed + 100, seed % 30) };
      const cursor = encodeCursor('couchers_search_users', filter, token, 3);
      expect(decodeCursor(cursor, 'couchers_search_users', filter)).toEqual({ token, depth: 3 });
      expect(() => decodeCursor(`${cursor}x`, 'couchers_search_users', filter)).toThrow(/cursor/);
    }
  });
});

describe('untrusted content handling', () => {
  it('removes controls and bidi overrides and truncates long fields', () => {
    expect(safeText('hello\u202Eworld\u0007')).toBe('helloworld');
    expect(safeText('visit https://example.invalid/path')).toBe('visit [link removed]');
    expect(safeText('[open](javascript:alert(1))')).toBe('open [link removed]');
    expect(safeText('x'.repeat(9000))).toMatch(/\[truncated\]$/);
    expect(safeText(42)).toBeUndefined();
    expect(safeText('![sample](https://img.example.invalid/pixel)', 100)).toContain(
      '[image removed]',
    );
    expect(safeText('[read](https://example.invalid/path)', 100)).toContain('[link removed]');
  });

  it('accepts only decimal identifiers and safe dates', () => {
    expect(safeId('0012')).toBe('0012');
    expect(safeId(42n)).toBe('42');
    expect(safeId('-1')).toBeUndefined();
    expect(safeDate(new Date('2027-01-01T00:00:00.000Z'))).toBe('2027-01-01T00:00:00.000Z');
    expect(safeDate('2027-01-01')).toBe('2027-01-01');
    expect(safeDate({})).toBeUndefined();
  });

  it('bounds generated Unicode text and removes unsafe formatting characters', () => {
    for (let seed = 0; seed < 128; seed++) {
      const output = safeText(generatedText(seed, (seed * 37) % 1001), 128) ?? '';
      expect(Buffer.byteLength(output, 'utf8')).toBeLessThanOrEqual(128);
      for (const point of output) {
        const code = point.codePointAt(0) ?? 0;
        const unsafe =
          (code <= 8 && code !== 9) ||
          code === 11 ||
          code === 12 ||
          (code >= 14 && code <= 31) ||
          (code >= 0x7f && code <= 0x9f) ||
          [0x061c, 0x200e, 0x200f].includes(code) ||
          (code >= 0x202a && code <= 0x202e) ||
          (code >= 0x2066 && code <= 0x2069);
        expect(unsafe).toBe(false);
      }
    }
  });

  it('marks member-authored content in the machine-readable envelope', () => {
    expect(untrustedEnvelope({ body: 'hello' }, true)).toMatchObject({
      _security: { untrusted_content: true },
    });
    expect(untrustedEnvelope({}, false)).toMatchObject({ _security: { untrusted_content: false } });
  });
});
