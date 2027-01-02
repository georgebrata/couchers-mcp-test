import { type Logger } from '../observability/logger.js';
import { assertAllowed, type AllowedMethod } from '../security/allowlist.js';
import { type RpcTransport } from './channel.js';
import { GrpcStatus, RpcError, statusName } from './errors.js';
import { methodSpec, type RequestOf, type ResponseOf } from './methods.js';
import { type RateLimiter } from './rate-limiter.js';
import { DEFAULT_RETRY_POLICY, withRetry, type RetryPolicy } from './retry.js';

export interface RpcContext {
  readonly signal?: AbortSignal | undefined;
  readonly requestId?: string | undefined;
}

export interface RpcGateway {
  call<M extends AllowedMethod>(
    method: M,
    request: Partial<RequestOf<M>>,
    context?: RpcContext,
  ): Promise<ResponseOf<M>>;
}

/** A view of the gateway restricted to the methods one tool declared. */
export interface ScopedRpc<M extends AllowedMethod> {
  call<K extends M>(method: K, request: Partial<RequestOf<K>>): Promise<ResponseOf<K>>;
}

export interface GatewayDeps {
  readonly transport: RpcTransport;
  readonly allowed: ReadonlySet<string>;
  readonly limiter: RateLimiter;
  readonly logger: Logger;
  readonly retry?: Partial<RetryPolicy>;
}

export function createGateway(deps: GatewayDeps): RpcGateway {
  const policy: RetryPolicy = { ...DEFAULT_RETRY_POLICY, ...deps.retry };
  const { transport, limiter, logger } = deps;

  return {
    async call(method, request, context = {}) {
      assertAllowed(deps.allowed, method);
      const spec = methodSpec(method);
      const payload = spec.create(request);
      const started = policy.now();
      let retries = 0;
      const log = (outcome: string) => {
        logger.debug('rpc.completed', {
          rpc: method,
          status: outcome,
          retries,
          durationMs: policy.now() - started,
          ...(context.requestId ? { requestId: context.requestId } : {}),
        });
      };

      try {
        const response = await withRetry(
          async (timeoutMs, attempt) => {
            retries = attempt;
            limiter.admitRpc();
            const release = await limiter.acquire(context.signal);
            try {
              return await transport.unary(
                method,
                (v) => spec.def.requestSerialize(v),
                (b) => spec.def.responseDeserialize(b),
                payload,
                { timeoutMs, signal: context.signal },
              );
            } finally {
              release();
            }
          },
          policy,
          context.signal,
        );
        limiter.recordSuccess();
        log('OK');
        return response;
      } catch (error) {
        if (error instanceof RpcError) {
          log(statusName(error.code));
          if (error.code === GrpcStatus.RESOURCE_EXHAUSTED) {
            throw new RpcError(error.code, method, undefined, limiter.recordUpstreamLimit());
          }
        }
        throw error;
      }
    },
  };
}

export function scopeGateway<M extends AllowedMethod>(
  gateway: RpcGateway,
  methods: readonly M[],
  context: RpcContext,
): ScopedRpc<M> {
  const allowed: ReadonlySet<string> = new Set(methods);
  return {
    call: async (method, request) => {
      assertAllowed(allowed, method);
      return gateway.call(method, request, context);
    },
  };
}
