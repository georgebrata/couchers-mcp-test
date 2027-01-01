import { Client, Metadata, status as GrpcStatus, type CallOptions } from '@grpc/grpc-js';
import type { Logger } from '../logger.js';
import { assertAllowedMethod, PROBE_METHOD } from '../security/allowlist.js';
import { interpretProbe, UNRESTRICTED_KEY_MESSAGE } from '../security/scope-probe.js';
import { channelOptions, createChannelCredentials, type ChannelTarget } from './channel.js';
import { CouchersCallError, isRetryableTransport, mapGrpcError } from './errors.js';
import { methodDefinition } from './methods.js';
import { RateLimiter } from './rate-limiter.js';

export interface GatewayOptions extends ChannelTarget {
  readonly apiKey: string;
  readonly keyCheck: 'startup' | 'first-call';
  readonly logger: Logger;
  readonly limiter?: RateLimiter;
  readonly deadlineMs?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const jitterMs = (): number => 200 + Math.floor(Math.random() * 600);

export class CouchersGateway {
  private readonly client: Client;
  private readonly limiter: RateLimiter;
  private probe: Promise<void> | undefined;
  private probePassed = false;

  constructor(private readonly options: GatewayOptions) {
    this.client = new Client(options.target, createChannelCredentials(options), channelOptions());
    this.limiter =
      options.limiter ??
      new RateLimiter({ perToolPerMinute: 20, aggregatePerMinute: 60, maxConcurrency: 3 });
  }

  async start(): Promise<void> {
    if (this.options.keyCheck === 'startup') {
      await this.ensureScopedKey();
    }
  }

  close(): void {
    this.client.close();
  }

  async call<Req, Res>(
    methodPath: string,
    request: Req,
    tool: string,
    signal?: AbortSignal,
  ): Promise<Res> {
    assertAllowedMethod(methodPath);
    await this.ensureScopedKey();
    return this.invoke<Req, Res>(methodPath, request, tool, signal, true);
  }

  private async ensureScopedKey(): Promise<void> {
    if (this.probePassed) {
      return;
    }
    this.probe ??= this.runProbe();
    await this.probe;
  }

  private async runProbe(): Promise<void> {
    try {
      await this.once(PROBE_METHOD, {}, undefined);
    } catch (error) {
      const decision = interpretProbe(error);
      if (decision.kind === 'pass') {
        this.probePassed = true;
        return;
      }
      if (decision.kind === 'unrestricted') {
        this.failUnrestricted();
      }
      if (decision.kind === 'auth_error') {
        throw new CouchersCallError({
          category: 'auth_error',
          message:
            'The Couchers API key is missing, expired, or revoked. Set a current key and retry.',
          retryable: false,
        });
      }
      this.probe = undefined;
      throw new CouchersCallError(mapGrpcError(error, PROBE_METHOD));
    }
    this.failUnrestricted();
  }

  private failUnrestricted(): never {
    throw new CouchersCallError({
      category: 'scope_error',
      message: UNRESTRICTED_KEY_MESSAGE,
      retryable: false,
    });
  }

  private async invoke<Req, Res>(
    methodPath: string,
    request: Req,
    tool: string,
    signal: AbortSignal | undefined,
    limit: boolean,
  ): Promise<Res> {
    if (limit) {
      const acquired = this.limiter.tryAcquire(tool);
      if (!acquired.ok) {
        throw new CouchersCallError({
          category: 'rate_limited',
          message: 'This connector is limiting request volume. Wait before trying again.',
          retryable: true,
          retryAfterSeconds: acquired.retryAfterSeconds,
        });
      }
    }
    const started = Date.now();
    try {
      try {
        return await this.once<Req, Res>(methodPath, request, signal);
      } catch (error) {
        if (isRetryableTransport(error, methodPath)) {
          await sleep(jitterMs());
          return await this.once<Req, Res>(methodPath, request, signal);
        }
        if (isResourceExhausted(error)) {
          const retryAfterSeconds = this.limiter.noteResourceExhausted();
          throw new CouchersCallError({
            ...mapGrpcError(error, methodPath),
            retryAfterSeconds,
          });
        }
        throw error;
      }
    } catch (error) {
      if (error instanceof CouchersCallError) {
        throw error;
      }
      throw new CouchersCallError(mapGrpcError(error, methodPath));
    } finally {
      if (limit) {
        this.limiter.release();
      }
      this.options.logger.info({
        event: 'grpc_call',
        tool,
        rpc: methodPath,
        durationMs: Date.now() - started,
      });
    }
  }

  private once<Req, Res>(methodPath: string, request: Req, signal?: AbortSignal): Promise<Res> {
    const method = methodDefinition(methodPath);
    const metadata = new Metadata();
    metadata.set('authorization', `Bearer ${this.options.apiKey}`);
    const deadline = new Date(Date.now() + (this.options.deadlineMs ?? 10_000));
    const options: CallOptions = { deadline };
    return new Promise<Res>((resolve, reject) => {
      const call = this.client.makeUnaryRequest<Req, Res>(
        method.path,
        method.requestSerialize,
        method.responseDeserialize as (value: Buffer) => Res,
        request,
        metadata,
        options,
        (error, response) => {
          if (error) {
            reject(error);
            return;
          }
          if (response === undefined) {
            reject(new Error('Couchers returned an empty response'));
            return;
          }
          resolve(response);
        },
      );
      if (signal !== undefined) {
        const onAbort = (): void => {
          call.cancel();
        };
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });
  }
}

const isResourceExhausted = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === GrpcStatus.RESOURCE_EXHAUSTED;
