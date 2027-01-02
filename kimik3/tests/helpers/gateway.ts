import { type RpcGateway } from '../../src/grpc/gateway.js';
import { type AllowedMethod } from '../../src/security/allowlist.js';
import { type Loose } from './harness.js';

export type GatewayHandler = (request: Loose) => unknown;

/** An RpcGateway stub: method path -> decoded response (or throw an Error). */
export function stubGateway(
  handlers: Partial<Record<AllowedMethod, GatewayHandler>>,
): RpcGateway & {
  calls: { method: string; request: unknown }[];
} {
  const calls: { method: string; request: unknown }[] = [];
  return {
    calls,
    async call(method, request) {
      calls.push({ method, request });
      const handler = handlers[method];
      if (!handler) throw new Error(`no gateway stub for ${method}`);
      const value = handler(request);
      if (value instanceof Error) throw value;
      return value as never;
    },
  };
}
