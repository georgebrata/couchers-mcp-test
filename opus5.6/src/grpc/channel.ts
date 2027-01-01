import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { credentials, type ChannelCredentials } from '@grpc/grpc-js';
import { USER_AGENT } from '../version.js';

export interface ChannelTarget {
  readonly target: string;
  readonly insecureLocalhost: boolean;
  readonly tlsRoots: 'system' | 'isrg';
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export const hostOf = (target: string): string => {
  const trimmed = target.trim();
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    return end === -1 ? trimmed : trimmed.slice(0, end + 1);
  }
  const colon = trimmed.lastIndexOf(':');
  return colon === -1 ? trimmed : trimmed.slice(0, colon);
};

export const isLoopbackTarget = (target: string): boolean =>
  LOOPBACK.has(hostOf(target).toLowerCase());

const systemRoots = (): Buffer => {
  const bundled = tls.getCACertificates('bundled');
  const system = tls.getCACertificates('system');
  const defaults = tls.getCACertificates('default');
  const extraPath = process.env['NODE_EXTRA_CA_CERTS'];
  const extra =
    extraPath !== undefined && extraPath !== '' && existsSync(extraPath)
      ? [readFileSync(extraPath, 'utf8')]
      : [];
  return Buffer.from([...new Set([...bundled, ...system, ...defaults, ...extra])].join('\n'));
};

const isrgRoots = (): Buffer => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  return readFileSync(path.join(root, 'certs', 'isrg-roots.pem'));
};

export const createChannelCredentials = (options: ChannelTarget): ChannelCredentials => {
  if (options.insecureLocalhost) {
    if (!isLoopbackTarget(options.target)) {
      throw new Error('Plaintext gRPC is allowed only for a loopback target.');
    }
    return credentials.createInsecure();
  }
  const roots = options.tlsRoots === 'isrg' ? isrgRoots() : systemRoots();
  return credentials.createSsl(roots);
};

export const channelOptions = (): Record<string, string | number> => ({
  'grpc.primary_user_agent': USER_AGENT,
  'grpc.enable_retries': 0,
  'grpc.max_receive_message_length': 4 * 1024 * 1024,
});
