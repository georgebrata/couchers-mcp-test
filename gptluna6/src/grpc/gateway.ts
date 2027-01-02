import { randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { status } from '@grpc/grpc-js';
import type { Logger } from '../logger.js';
import { assertAllowed } from '../security/allowlist.js';
import { RPC_METHODS } from './methods.js';
import type { RpcTransport } from './channel.js';
import { RpcError } from './errors.js';

export class Gateway {
  readonly #minute = new Map<string, number[]>();
  #active = 0;
  constructor(
    private readonly transport: RpcTransport,
    private readonly allowed: ReadonlySet<string>,
    private readonly logger: Logger,
    private readonly perTool = 20,
    private readonly aggregate = 60,
    private readonly concurrency = 3,
  ) {}

  async call(
    method: string,
    request: Record<string, unknown>,
    tool: string,
    signal?: AbortSignal,
    requestId?: string,
  ): Promise<unknown> {
    assertAllowed(this.allowed, method);
    const definition = (
      RPC_METHODS as Partial<Record<string, (typeof RPC_METHODS)[keyof typeof RPC_METHODS]>>
    )[method];
    if (!definition) throw new RpcError(status.PERMISSION_DENIED, method);
    this.admit(tool);
    const start = Date.now();
    const deadline = start + 20_000;
    const body = definition.encode(request);
    let response: Buffer | undefined;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (signal?.aborted) throw new RpcError(status.CANCELLED, method);
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new RpcError(status.DEADLINE_EXCEEDED, method);
        if (this.#active >= this.concurrency) throw new RpcError(status.RESOURCE_EXHAUSTED, method);
        this.#active++;
        try {
          response = await this.transport.unary(method, body, Math.min(10_000, remaining), signal);
          break;
        } catch (error) {
          if (signal?.aborted) throw new RpcError(status.CANCELLED, method);
          if (
            !(error instanceof RpcError) ||
            attempt !== 0 ||
            (error.code !== status.UNAVAILABLE && error.code !== status.DEADLINE_EXCEEDED)
          )
            throw error;
          if (deadline - Date.now() <= 0) throw new RpcError(status.DEADLINE_EXCEEDED, method);
        } finally {
          this.#active--;
        }
        const retryDelay = Math.min(randomInt(100, 301), deadline - Date.now());
        if (retryDelay <= 0) throw new RpcError(status.DEADLINE_EXCEEDED, method);
        try {
          await sleep(retryDelay, undefined, { signal });
        } catch {
          if (signal?.aborted) throw new RpcError(status.CANCELLED, method);
          throw new RpcError(status.DEADLINE_EXCEEDED, method);
        }
      }
      if (response === undefined) throw new RpcError(status.UNKNOWN, method);
      this.logger.debug('rpc.completed', {
        requestId,
        tool,
        rpc: method,
        status: 'ok',
        durationMs: Date.now() - start,
      });
      return definition.decode(response);
    } catch (error) {
      this.logger.warn('rpc.failed', {
        requestId,
        tool,
        rpc: method,
        status: error instanceof RpcError ? error.code : 'unknown',
        errorName: error instanceof Error ? error.name : 'unknown',
        durationMs: Date.now() - start,
      });
      throw error;
    }
  }

  private admit(tool: string): void {
    const now = Date.now();
    const aggregate = this.#minute.get('*')?.filter((item) => now - item < 60_000) ?? [];
    const perTool = this.#minute.get(tool)?.filter((item) => now - item < 60_000) ?? [];
    if (aggregate.length >= this.aggregate || perTool.length >= this.perTool)
      throw new RpcError(status.RESOURCE_EXHAUSTED, tool);
    aggregate.push(now);
    perTool.push(now);
    this.#minute.set('*', aggregate);
    this.#minute.set(tool, perTool);
  }
}
