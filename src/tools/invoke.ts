import type { CallOptions, Metadata, ServiceError } from '@grpc/grpc-js';
import { callUnary } from '../grpc/client.js';
import { getRuntime } from '../runtime.js';

export type UnaryInvoker<TReq, TRes> = (
  request: TReq,
  metadata: Metadata,
  options: CallOptions,
  callback: (error: ServiceError | null, response: TRes) => void,
) => unknown;


export function unaryInvoker<TReq, TRes>(method: unknown, client: unknown): UnaryInvoker<TReq, TRes> {
  return (method as UnaryInvoker<TReq, TRes>).bind(client) as UnaryInvoker<TReq, TRes>;
}

export async function invokeRpc<TReq, TRes>(options: {
  toolName: string;
  method: string;
  request: TReq;
  invoker: UnaryInvoker<TReq, TRes>;
  deadlineMs?: number;
}): Promise<TRes> {
  const runtime = getRuntime();
  const callOptions = {
    method: options.method,
    request: options.request,
    invoker: options.invoker,
    apiKey: runtime.config.apiKey,
    allowlist: runtime.allowlist,
    rateLimiter: runtime.rateLimiter,
    toolName: options.toolName,
  };
  if (options.deadlineMs !== undefined) {
    return callUnary({ ...callOptions, deadlineMs: options.deadlineMs });
  }
  return callUnary(callOptions);
}
