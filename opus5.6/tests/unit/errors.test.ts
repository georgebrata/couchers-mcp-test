import { status as GrpcStatus } from '@grpc/grpc-js';
import { describe, expect, it } from 'vitest';
import { isRetryableTransport, mapGrpcError } from '../../src/grpc/errors.js';
import { pageFromToken, wrapEnvelope } from '../../src/security/envelope.js';
import { redactSecrets } from '../../src/security/redaction.js';
import { parseToolsets } from '../../src/tools/toolsets.js';

describe('error mapping', () => {
  it('maps Couchers status codes to tool categories', () => {
    expect(
      mapGrpcError({ code: GrpcStatus.NOT_FOUND, details: '', message: '' }, '/x').category,
    ).toBe('not_found');
    expect(
      mapGrpcError({ code: GrpcStatus.INVALID_ARGUMENT, details: 'bad cursor', message: '' }, '/x')
        .message,
    ).toBe('bad cursor');
    expect(
      mapGrpcError({ code: GrpcStatus.INTERNAL, details: '', message: '' }, '/x').message,
    ).toMatch(/page token/);
    expect(
      mapGrpcError(
        { code: GrpcStatus.UNAVAILABLE, details: '', message: '' },
        '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
      ).retryable,
    ).toBe(false);
    expect(mapGrpcError('nope', '/x').category).toBe('upstream_error');
  });

  it('retries only transient transport errors', () => {
    expect(isRetryableTransport({ code: GrpcStatus.DEADLINE_EXCEEDED }, '/x')).toBe(true);
    expect(
      isRetryableTransport(
        { code: GrpcStatus.UNAVAILABLE },
        '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
      ),
    ).toBe(false);
  });
});

describe('helpers', () => {
  it('redacts keys and bearer tokens', () => {
    expect(redactSecrets(`Bearer abc ${'a'.repeat(64)}`)).toContain('[redacted');
  });

  it('builds envelopes and pages', () => {
    expect(pageFromToken('', true)).toEqual({ has_more: false });
    expect(pageFromToken('next')).toEqual({ next_page_token: 'next', has_more: true });
    expect(wrapEnvelope({ data: { ok: true } })._security.content_trust).toBe(
      'untrusted_third_party_member_data',
    );
  });

  it('parses toolsets', () => {
    expect(parseToolsets('profiles,events')).toEqual(['profiles', 'events']);
    expect(() => parseToolsets('admin')).toThrow(/Unknown toolset/);
  });
});
