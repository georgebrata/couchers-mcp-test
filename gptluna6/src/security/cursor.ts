import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const key = randomBytes(32);
interface CursorBody {
  tool: string;
  filter: string;
  token: string;
  depth: number;
  expires: number;
}

export function encodeCursor(tool: string, filter: unknown, token: string, depth: number): string {
  const body: CursorBody = {
    tool,
    filter: JSON.stringify(filter),
    token,
    depth,
    expires: Date.now() + 60 * 60_000,
  };
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  const mac = createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

export function decodeCursor(
  value: string | undefined,
  tool: string,
  filter: unknown,
): { token: string; depth: number } {
  if (!value) return { token: '', depth: 0 };
  if (value.length > 4096) throw new Error('Invalid continuation cursor');
  const [payload, signature, extra] = value.split('.');
  if (!payload || !signature || extra !== undefined) throw new Error('Invalid continuation cursor');
  const expected = createHmac('sha256', key).update(payload).digest();
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    throw new Error('Invalid continuation cursor');
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new Error('Invalid continuation cursor');
  try {
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as CursorBody;
    if (
      body.tool !== tool ||
      body.filter !== JSON.stringify(filter) ||
      body.expires < Date.now() ||
      !Number.isInteger(body.depth) ||
      body.depth < 0 ||
      typeof body.token !== 'string'
    )
      throw new Error();
    return { token: body.token, depth: body.depth };
  } catch {
    throw new Error('Invalid or expired continuation cursor');
  }
}
