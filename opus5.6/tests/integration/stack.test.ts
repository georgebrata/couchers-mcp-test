import { describe, expect, it } from 'vitest';

const enabled = process.env['COUCHERS_INTEGRATION'] === '1';

describe.skipIf(!enabled)('Couchers Docker stack', () => {
  it('is opt-in and needs the pinned Couchers stack', () => {
    expect(process.env['COUCHERS_GRPC_TARGET']).toBeDefined();
  });
});
