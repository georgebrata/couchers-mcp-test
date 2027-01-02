import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AuthStore } from '../../src/auth/store.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'couchers-auth-store-'));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('AuthStore persistence', () => {
  it('round-trips records through the encrypted snapshot', async () => {
    const dir = tempDir();
    const key = 'persistence-test-key';
    const first = new AuthStore({ persistence: { dir, key } });
    const tokens = new first.adapter('AccessToken');
    await tokens.upsert('tok-1', { grantId: 'g1', scope: 'a b' }, 3600);
    first.flush();

    const second = new AuthStore({ persistence: { dir, key } });
    const reloaded = await new second.adapter('AccessToken').find('tok-1');
    expect(reloaded).toMatchObject({ grantId: 'g1', scope: 'a b' });
  });

  it('starts clean when the snapshot is corrupt or the key differs', () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, 'auth-state.json.enc'), Buffer.from('garbage-not-encrypted'));
    const store = new AuthStore({ persistence: { dir, key: 'k' } });
    expect(store.adapter).toBeDefined();
  });

  it('finds records by userCode and uid', async () => {
    const store = new AuthStore();
    const device = new store.adapter('DeviceCode');
    await device.upsert('d1', { userCode: 'ABCD-EFGH', uid: 'uid-1' }, 600);
    expect(await device.findByUserCode('ABCD-EFGH')).toMatchObject({ uid: 'uid-1' });
    expect(await device.findByUid('uid-1')).toMatchObject({ userCode: 'ABCD-EFGH' });
    expect(await device.findByUserCode('nope')).toBeUndefined();
    expect(await device.findByUid('nope')).toBeUndefined();
  });

  it('expires records once their TTL passes', async () => {
    const store = new AuthStore();
    const adapter = new store.adapter('AccessToken');
    await adapter.upsert('short', { grantId: 'g' }, 1);
    expect(await adapter.find('short')).toBeDefined();
    // Force expiry by waiting just over a second would be slow; instead upsert with 0 TTL semantics.
    await adapter.upsert('expired', { grantId: 'g' }, 0.001);
    await new Promise((r) => setTimeout(r, 5));
    expect(await adapter.find('expired')).toBeUndefined();
  });
});
