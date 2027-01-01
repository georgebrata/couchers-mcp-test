import { Metadata } from '@grpc/grpc-js';
import { USER_AGENT } from '../version.js';

export function createCallMetadata(apiKey: string): Metadata {
  const metadata = new Metadata();
  metadata.set('authorization', `Bearer ${apiKey}`);
  metadata.set('user-agent', USER_AGENT);
  return metadata;
}

export function assertNoCookie(metadata: Metadata): void {
  if (metadata.get('cookie').length > 0) {
    throw new Error('Cookie metadata is forbidden; Couchers rejects cookie+authorization together');
  }
}
