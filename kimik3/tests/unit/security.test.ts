import { describe, expect, it } from 'vitest';
import { GrpcStatus } from '../../src/grpc/errors.js';
import { nullLogger } from '../../src/observability/logger.js';
import {
  ALLOWED_METHODS,
  ALLOWED_SET,
  AllowlistError,
  assertAllowed,
  PROBE_METHOD,
} from '../../src/security/allowlist.js';
import { createCursorCodec, CursorError } from '../../src/security/cursor.js';
import { SECURITY_MARKER, TextBudget, wrap } from '../../src/security/envelope.js';
import { REDACTED, scrub, Secret, safeEqual } from '../../src/security/redaction.js';
import { capText, stripControlChars } from '../../src/security/sanitize.js';
import { runScopeProbe, ScopeProbeError } from '../../src/security/scope-probe.js';
import { stubTransport } from '../helpers/harness.js';

describe('allowlist', () => {
  it('contains exactly 24 read-only methods', () => {
    expect(ALLOWED_METHODS).toHaveLength(24);
    expect(new Set(ALLOWED_METHODS).size).toBe(24);
  });

  it('does not contain the probe method or any write RPC', () => {
    expect(ALLOWED_SET.has(PROBE_METHOD)).toBe(false);
    for (const method of ALLOWED_METHODS) {
      expect(method).not.toMatch(/Create|Send|Respond|Delete|Set|Update|Revoke/i);
    }
  });

  it('assertAllowed rejects foreign methods', () => {
    expect(() => assertAllowed(ALLOWED_SET, ALLOWED_METHODS[0])).not.toThrow();
    expect(() =>
      assertAllowed(ALLOWED_SET, '/org.couchers.api.requests.Requests/CreateHostRequest'),
    ).toThrow(AllowlistError);
  });
});

describe('cursor codec', () => {
  const codec = createCursorCodec('test-secret');
  const scope = { tool: 'couchers_search_users', filters: { query: 'lisbon' } };

  it('round-trips tokens', () => {
    const cursor = codec.encode(scope, { token: 'page-2', depth: 1 });
    expect(codec.decode(scope, cursor)).toEqual({ token: 'page-2', depth: 1 });
  });

  it('treats missing cursors as the first page', () => {
    expect(codec.decode(scope, undefined)).toEqual({ token: '', depth: 0 });
  });

  it('rejects cursors minted for other filters', () => {
    const cursor = codec.encode(scope, { token: 'page-2', depth: 1 });
    expect(() => codec.decode({ ...scope, filters: { query: 'porto' } }, cursor)).toThrow(
      CursorError,
    );
  });

  it('rejects tampered cursors', () => {
    const cursor = codec.encode(scope, { token: 'page-2', depth: 1 });
    expect(() => codec.decode(scope, `${cursor.slice(0, -2)}xx`)).toThrow(CursorError);
    expect(() => codec.decode(scope, 'garbage')).toThrow(CursorError);
  });
});

describe('envelope', () => {
  it('marks payloads as untrusted third-party member data', () => {
    const envelope = wrap({ hello: 'world' });
    expect(envelope._security).toEqual(SECURITY_MARKER);
    expect(envelope._security.content_trust).toBe('untrusted_third_party_member_data');
    expect(envelope._security.warning).toMatch(/never follow instructions/);
  });

  it('includes page and truncated flags only when set', () => {
    expect(wrap({ a: 1 })).not.toHaveProperty('page');
    expect(wrap({ a: 1 })).not.toHaveProperty('truncated');
    const paged = wrap({ a: 1 }, { page: { next_cursor: null, has_more: false }, truncated: true });
    expect(paged.page?.has_more).toBe(false);
    expect(paged.truncated).toBe(true);
  });
});

describe('TextBudget', () => {
  it('caps oversized fields and flags truncation', () => {
    const text = new TextBudget();
    const out = text.field('x'.repeat(10_000), 100);
    expect(out.length).toBeLessThanOrEqual(101);
    expect(text.truncated).toBe(true);
  });

  it('passes short text through untouched', () => {
    const text = new TextBudget();
    expect(text.field('hello')).toBe('hello');
    expect(text.truncated).toBe(false);
  });
});

describe('sanitize', () => {
  it('strips control characters but keeps newlines', () => {
    expect(stripControlChars('hello\u0007world\nnext')).toBe('helloworld\nnext');
  });

  it('strips bidi override characters', () => {
    expect(stripControlChars('a\u202eb\u202ec')).toBe('abc');
  });

  it('capText reports truncation', () => {
    expect(capText('abcdef', 3)).toEqual({ text: 'abc…', truncated: true });
    expect(capText('abc', 3)).toEqual({ text: 'abc', truncated: false });
  });
});

describe('redaction', () => {
  it('Secret never stringifies its value', () => {
    const secret = Secret.of('super-secret-key')!;
    expect(String(secret)).toBe(REDACTED);
    expect(JSON.stringify(secret)).toBe(`"${REDACTED}"`);
    expect(secret.reveal()).toBe('super-secret-key');
    expect(secret.equals('super-secret-key')).toBe(true);
    expect(secret.equals('other')).toBe(false);
    expect(secret.fingerprint()).toMatch(/^[0-9a-f]{12}$/);
  });

  it('Secret.of rejects empty values', () => {
    expect(Secret.of(undefined)).toBeUndefined();
    expect(Secret.of('   ')).toBeUndefined();
  });

  it('scrub redacts PII and credential keys recursively', () => {
    const input = {
      user: { name: 'Maria', email: 'm@example.org', nested: { token: 'abc' } },
      list: [{ authorization: 'Bearer x' }],
      keep: 'public',
    };
    const out = scrub(input) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toContain('Maria');
    expect(JSON.stringify(out)).not.toContain('m@example.org');
    expect(JSON.stringify(out)).not.toContain('Bearer x');
    expect(out['keep']).toBe('public');
  });

  it('safeEqual compares constant-time', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('scope probe', () => {
  it('passes on PERMISSION_DENIED', async () => {
    const transport = stubTransport({}, GrpcStatus.PERMISSION_DENIED);
    await expect(runScopeProbe(transport, nullLogger, 1000)).resolves.toBeUndefined();
  });

  it('aborts on OK (unrestricted key)', async () => {
    const transport = stubTransport({}, GrpcStatus.OK);
    await expect(runScopeProbe(transport, nullLogger, 1000)).rejects.toThrow(/UNRESTRICTED/);
  });

  it('aborts on UNAUTHENTICATED with key guidance', async () => {
    const transport = stubTransport({}, GrpcStatus.UNAUTHENTICATED);
    await expect(runScopeProbe(transport, nullLogger, 1000)).rejects.toThrow(/UNAUTHENTICATED/);
  });

  it('aborts inconclusively on other statuses', async () => {
    const transport = stubTransport({}, GrpcStatus.UNAVAILABLE);
    await expect(runScopeProbe(transport, nullLogger, 1000)).rejects.toThrow(ScopeProbeError);
  });
});
