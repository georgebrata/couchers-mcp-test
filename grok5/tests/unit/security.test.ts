import { createHmac, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GrpcStatus } from '../../src/grpc/errors.js';
import { createLogger, errorFields } from '../../src/observability/logger.js';
import { createTelemetry } from '../../src/observability/telemetry.js';
import { CursorCodec, CursorError } from '../../src/security/cursor.js';
import { TextBudget, wrap } from '../../src/security/envelope.js';
import { REDACTED, Redactor, safeEqual, Secret } from '../../src/security/redaction.js';
import { sanitizeLine, sanitizeText, truncateBytes } from '../../src/security/sanitize.js';
import { ScopeProbeError, verifyKeyScope } from '../../src/security/scope-probe.js';
import { safeCouchersUrl } from '../../src/tools/projections/inbox.js';
import { id64, uid64 } from '../../src/tools/schemas.js';
import { captureLogger, FAST_RETRY } from '../helpers/harness.js';

describe('scope probe', () => {
  const probe = (...codes: number[]) => {
    let i = 0;
    return { probe: () => Promise.resolve(codes[Math.min(i++, codes.length - 1)] ?? 0) };
  };
  it('passes only on PERMISSION_DENIED', async () => {
    await expect(verifyKeyScope(probe(7))).resolves.toBeUndefined();
    await expect(verifyKeyScope(probe(14, 7), FAST_RETRY)).resolves.toBeUndefined();
  });
  it.each([
    [0, 'unrestricted'],
    [16, 'unauthenticated'],
    [14, 'unavailable'],
    [4, 'unavailable'],
    [5, 'unexpected'],
    [8, 'unexpected'],
    [13, 'unexpected'],
    [99, 'unexpected'],
  ])('fails closed on status %i', async (code, reason) => {
    const err = await verifyKeyScope(probe(code), FAST_RETRY).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ScopeProbeError);
    expect((err as ScopeProbeError).reason).toBe(reason);
  });
  it('retries transient failures once', async () => {
    let n = 0;
    await verifyKeyScope(
      { probe: () => Promise.resolve((n++, GrpcStatus.UNAVAILABLE)) },
      FAST_RETRY,
    ).catch(() => undefined);
    expect(n).toBe(2);
  });
});

describe('redaction', () => {
  it('hides secrets everywhere', () => {
    const s = new Secret('super-secret-value');
    expect(`${String(s)} ${JSON.stringify({ s })} ${inspect({ s })}`).not.toContain('super');
    expect(s.length).toBe(18);
    expect(s.equals(new Secret('super-secret-value'))).toBe(true);
    expect(safeEqual('a', 'b')).toBe(false);
  });

  it('scrubs known secrets, patterns and sensitive keys', () => {
    const r = new Redactor();
    r.register(new Secret('abc/def+ghi'));
    r.register('x');
    expect(r.text('k=abc/def+ghi q=abc%2Fdef%2Bghi')).toBe(`k=${REDACTED} q=${REDACTED}`);
    expect(r.text('Bearer abc.def')).toBe(`Bearer ${REDACTED}`);
    expect(r.text('?code=123&refresh_token=456')).toBe(
      `?code=${REDACTED}&refresh_token=${REDACTED}`,
    );
    expect(r.text('mail me@example.com')).toBe(`mail ${REDACTED}`);
    expect(
      r.value({
        new_password: 'p',
        signupToken: 't',
        Authorization: 'a',
        nested: [{ email: 'e', ok: 1, n: 2n }],
        s: new Secret('zzz'),
        err: new Error('Bearer qqq'),
      }),
    ).toEqual({
      new_password: REDACTED,
      signupToken: REDACTED,
      Authorization: REDACTED,
      nested: [{ email: REDACTED, ok: 1, n: '2' }],
      s: REDACTED,
      err: { errorName: 'Error', errorMessage: `Bearer ${REDACTED}` },
    });
    const deep = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } };
    expect(JSON.stringify(r.value(deep))).toContain(REDACTED);
  });

  it('logs only allowed fields', () => {
    const r = new Redactor();
    r.register('topsecretvalue');
    const logs = captureLogger(r);
    logs.logger.info('evt topsecretvalue', {
      tool: 't',
      durationMs: 3,
      payload: 'leak',
      reason: { x: 1 },
    } as never);
    logs.logger.debug('d');
    logs.logger.error('e', errorFields(new Error('boom')));
    logs.logger.warn('w', errorFields('str'));
    expect(logs.text()).not.toMatch(/topsecretvalue|leak/);
    expect(JSON.parse(logs.lines[0] ?? '')).toMatchObject({ tool: 't', durationMs: 3 });
    expect(() => {
      createLogger({ level: 'silent' }).info('x');
    }).not.toThrow();
  });

  it('propagates errors through telemetry spans', async () => {
    const t = createTelemetry();
    await expect(t.span('s', {}, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    t.count('c');
    t.count('c', { a: 1 });
  });
});

describe('sanitization', () => {
  it('strips control, bidi and invisible characters', () => {
    expect(sanitizeText('a\u0000b\u202Ec\u200Bd\u{E0041}e\r\nf')).toBe('abcde\nf');
    expect(sanitizeText('👩‍💻')).toBe('👩‍💻');
    expect(sanitizeLine(' a \n\t b ')).toBe('a b');
  });
  it('defangs images', () => {
    expect(sanitizeText('![x](https://e.vil/?d=1)')).toBe('! [x](https://e.vil/?d=1)');
    expect(sanitizeText('<IMG src=x>')).toBe('< IMG src=x>');
  });
  it('never leaves dangerous characters', () => {
    void fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (s) => {
        const out = sanitizeText(`${s}\u202E![a](b)`);
        // eslint-disable-next-line no-control-regex
        expect(out).not.toMatch(/[\u0000-\u0008\u202A-\u202E\u2066-\u2069]|!\[/);
        expect(out.isWellFormed()).toBe(true);
      }),
    );
  });
  it('truncates within budget on character boundaries', () => {
    void fc.assert(
      fc.property(
        fc.string({ unit: 'grapheme', maxLength: 100 }),
        fc.integer({ min: 0, max: 200 }),
        (s, max) => {
          const { text, truncated } = truncateBytes(s, max);
          expect(Buffer.byteLength(text)).toBeLessThanOrEqual(max);
          expect(truncated).toBe(Buffer.byteLength(s) > max);
          expect(s.startsWith(text)).toBe(true);
        },
      ),
    );
  });
  it('tracks a shared budget', () => {
    const b = new TextBudget(10);
    expect(b.text('12345678', 'a')).toBe('12345678');
    expect(b.text('abcdef', 'b')).toBe('ab');
    expect(b.line('name', 'c')).toBe('name');
    b.markTruncated('b');
    expect(wrap({}, b)._security.truncated_fields).toEqual(['b']);
  });
  it('accepts only plain couchers.org links', () => {
    expect(safeCouchersUrl('https://couchers.org/user/a#x')).toBe('https://couchers.org/user/a');
    for (const u of [
      '',
      'http://couchers.org/',
      'https://evil.com/',
      'https://couchers.org/?t=1',
      'https://u@couchers.org/',
    ]) {
      expect(safeCouchersUrl(u)).toBeUndefined();
    }
  });
});

describe('cursors and identifiers', () => {
  const key = randomBytes(32);
  const codec = new CursorCodec(key);
  const scope = { tool: 't', filters: { a: 1, b: [1, { c: 2 }] } };

  it('round-trips any token', () => {
    void fc.assert(
      fc.property(
        fc.string({ unit: 'grapheme', minLength: 1 }),
        fc.integer({ min: 1, max: 1000 }),
        (token, depth) => {
          expect(codec.decode(scope, codec.encode(scope, { token, depth }))).toEqual({
            token,
            depth,
          });
        },
      ),
    );
  });
  it('ignores key order and rejects tampering', () => {
    const c = codec.encode(scope, { token: 'x', depth: 1 });
    expect(codec.decode({ tool: 't', filters: { b: [1, { c: 2 }], a: 1 } }, c).token).toBe('x');
    const [body = '', mac = ''] = c.split('.');
    const forged = Buffer.from(JSON.stringify({ t: 't', f: '', d: 1, u: 'y' })).toString(
      'base64url',
    );
    for (const bad of [`${forged}.${mac}`, body, `${c}.x`, `${body}.AAAA`]) {
      expect(() => codec.decode(scope, bad)).toThrow(CursorError);
    }
    expect(() => new CursorCodec(randomBytes(32)).decode(scope, c)).toThrow(CursorError);
    expect(() => codec.decode({ ...scope, maxPages: 1 }, c)).toThrow(/limit/);
  });
  it('rejects signed but malformed payloads', () => {
    const body = Buffer.from('{}').toString('base64url');
    const mac = createHmac('sha256', key)
      .update(body)
      .digest()
      .subarray(0, 16)
      .toString('base64url');
    expect(() => codec.decode({ tool: 't', filters: undefined }, `${body}.${mac}`)).toThrow(
      /Malformed/,
    );
  });
  it('accepts every in-range 64-bit id', () => {
    void fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 2n ** 63n - 1n }),
        (n) => id64('x').parse(String(n)) === String(n),
      ),
    );
    expect(uid64('x').safeParse(String(2n ** 64n - 1n)).success).toBe(true);
    expect(uid64('x').safeParse(String(2n ** 64n)).success).toBe(false);
    expect(id64('x').safeParse('0').success).toBe(false);
  });
});
