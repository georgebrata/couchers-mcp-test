import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';

const N = 2 ** 15;
const R = 8;
const P = 3;
const KEYLEN = 32;

const scrypt = (
  password: string,
  salt: Buffer,
  keylen: number,
  n: number,
  r: number,
  p: number,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (error, derived) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(derived);
    });
  });

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, KEYLEN, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${derived.toString('base64')}`;
};

export const verifyPassword = async (password: string, encoded: string): Promise<boolean> => {
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const expected = Buffer.from(parts[5] ?? '', 'base64');
  const derived = await scrypt(password, salt, expected.length, n, r, p);
  return derived.length === expected.length && timingSafeEqual(derived, expected);
};

export class LoginLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  allow(address: string): boolean {
    const current = this.failures.get(address);
    if (current === undefined || this.now() >= current.resetAt) {
      return true;
    }
    return current.count < 5;
  }

  fail(address: string): void {
    const now = this.now();
    const current = this.failures.get(address);
    if (current === undefined || now >= current.resetAt) {
      this.failures.set(address, { count: 1, resetAt: now + 15 * 60_000 });
      return;
    }
    current.count += 1;
  }

  succeed(address: string): void {
    this.failures.delete(address);
  }
}
