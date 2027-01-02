import {
  Client,
  credentials,
  InterceptingCall,
  Metadata,
  status,
  type ClientUnaryCall,
  type Interceptor,
} from '@grpc/grpc-js';
import { randomUUID } from 'node:crypto';
import { Secret } from '../credentials.js';
import { PROBE_METHOD } from '../security/allowlist.js';
import { RpcError } from './errors.js';

export interface RpcTransport {
  unary(method: string, request: Buffer, timeoutMs: number, signal?: AbortSignal): Promise<Buffer>;
  probe(timeoutMs: number): Promise<number>;
  close(): void;
}

function isLoopback(target: string): boolean {
  return /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]):\d{1,5}$/i.test(target);
}

function interceptor(
  allowed: ReadonlySet<string>,
  key: Secret,
  probe: { open: boolean },
): Interceptor {
  return (options, nextCall) =>
    new InterceptingCall(nextCall(options), {
      start: (_incoming, listener, next) => {
        const method = options.method_definition.path;
        if (!allowed.has(method) && !(method === PROBE_METHOD && probe.open)) {
          process.nextTick(() => {
            listener.onReceiveStatus({
              code: status.PERMISSION_DENIED,
              details: 'Blocked by local method policy',
              metadata: new Metadata(),
            });
          });
          return;
        }
        const metadata = new Metadata();
        metadata.set('authorization', `Bearer ${key.reveal()}`);
        metadata.set('x-request-id', randomUUID());
        next(metadata, listener);
      },
    });
}

export function createTransport(
  target: string,
  key: Secret,
  allowed: ReadonlySet<string>,
  insecureLoopback: boolean,
): RpcTransport {
  const insecure = insecureLoopback && isLoopback(target);
  const probe = { open: true };
  const client = new Client(
    target,
    insecure ? credentials.createInsecure() : credentials.createSsl(),
    {
      interceptors: [interceptor(allowed, key, probe)],
      'grpc.enable_retries': 0,
      'grpc.max_receive_message_length': 1024 * 1024,
      'grpc.max_send_message_length': 64 * 1024,
      'grpc.keepalive_time_ms': 60_000,
      'grpc.keepalive_permit_without_calls': 0,
    },
  );
  const invoke = (
    path: string,
    body: Buffer,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const current: { call?: ClientUnaryCall } = {};
      const abort = () => {
        current.call?.cancel();
      };
      const call = client.makeUnaryRequest(
        path,
        (value) => value,
        (value) => value,
        body,
        new Metadata(),
        { deadline: Date.now() + timeoutMs },
        (error, response) => {
          signal?.removeEventListener('abort', abort);
          if (error) reject(new RpcError(error.code, path));
          else resolve(response as Buffer);
        },
      );
      current.call = call;
      if (signal?.aborted) call.cancel();
      else signal?.addEventListener('abort', abort, { once: true });
    });
  return {
    async unary(method, request, timeoutMs, signal) {
      probe.open = false;
      if (signal?.aborted) throw new RpcError(status.CANCELLED, method);
      if (!allowed.has(method)) throw new RpcError(status.PERMISSION_DENIED, method);
      return invoke(method, request, timeoutMs, signal);
    },
    async probe(timeoutMs) {
      try {
        await invoke(PROBE_METHOD, Buffer.alloc(0), timeoutMs);
        probe.open = false;
        return status.OK;
      } catch (error) {
        probe.open = false;
        return error instanceof RpcError ? error.code : status.UNKNOWN;
      }
    },
    close: () => {
      client.close();
    },
  };
}
