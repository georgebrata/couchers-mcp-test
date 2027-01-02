import tls from 'node:tls';
import {
  Client,
  credentials,
  InterceptingCall,
  Metadata,
  status,
  type ChannelCredentials,
  type Interceptor,
} from '@grpc/grpc-js';
import { ISRG_ROOTS_PEM } from '../gen/proto-meta.js';
import { PROBE_METHOD } from '../security/allowlist.js';
import { type Secret } from '../security/redaction.js';
import { SERVER_NAME, SERVER_VERSION } from '../version.js';
import { GrpcStatus, RpcError } from './errors.js';

export interface CallOptions {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
}

/** Lowest-level transport; everything above it is independent of grpc-js. */
export interface RpcTransport {
  unary<Req, Res>(
    path: string,
    serialize: (value: Req) => Buffer,
    deserialize: (value: Buffer) => Res,
    request: Req,
    options: CallOptions,
  ): Promise<Res>;
  /** Sends the scope probe; resolves with the upstream status code. */
  probe(options: CallOptions): Promise<status>;
  close(): void;
}

export interface ChannelOptions {
  readonly target: string;
  readonly apiKey: Secret;
  readonly allowed: ReadonlySet<string>;
  readonly insecure: boolean;
  readonly pinIsrg: boolean;
  /** Test hook: PEM roots to trust instead of the system store. */
  readonly rootCerts?: string | undefined;
}

/** System trust store by default; opt-in ISRG pinning (PDF §4.4). */
export function trustedRoots(pinIsrg: boolean): string {
  if (pinIsrg) return ISRG_ROOTS_PEM;
  const roots = new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')]);
  return [...roots].join('\n');
}

function channelCredentials(options: ChannelOptions): ChannelCredentials {
  if (options.insecure) return credentials.createInsecure();
  return credentials.createSsl(Buffer.from(options.rootCerts ?? trustedRoots(options.pinIsrg)));
}

/** Grants the probe path a fixed number of uses, then closes it for good. */
export class ProbePermit {
  #remaining: number;

  constructor(uses: number) {
    this.#remaining = uses;
  }

  consume(): boolean {
    if (this.#remaining <= 0) return false;
    this.#remaining -= 1;
    return true;
  }

  revoke(): void {
    this.#remaining = 0;
  }
}

/**
 * Final guard on the wire: rejects paths outside the allowlist and replaces all
 * outgoing metadata, so nothing but the server-held bearer credential is sent.
 */
export function guardInterceptor(
  allowed: ReadonlySet<string>,
  apiKey: Secret,
  permit: ProbePermit,
): Interceptor {
  return (options, nextCall) => {
    const path = options.method_definition.path;
    return new InterceptingCall(nextCall(options), {
      start: (_metadata, listener, next) => {
        const permitted = path === PROBE_METHOD ? permit.consume() : allowed.has(path);
        if (!permitted) {
          process.nextTick(() => {
            listener.onReceiveStatus({
              code: status.PERMISSION_DENIED,
              details: 'Blocked by couchers-mcp allowlist',
              metadata: new Metadata(),
            });
          });
          return;
        }
        const metadata = new Metadata();
        metadata.set('authorization', `Bearer ${apiKey.reveal()}`);
        next(metadata, listener);
      },
    });
  };
}

const identity = (b: Buffer) => b;
const discard = () => undefined;

export function createChannel(options: ChannelOptions): RpcTransport {
  // One probe use plus one transient-failure retry.
  const permit = new ProbePermit(2);
  const client = new Client(options.target, channelCredentials(options), {
    interceptors: [guardInterceptor(options.allowed, options.apiKey, permit)],
    'grpc.primary_user_agent': `${SERVER_NAME}/${SERVER_VERSION}`,
    'grpc.enable_retries': 0,
    'grpc.max_receive_message_length': 8 * 1024 * 1024,
    'grpc.max_send_message_length': 256 * 1024,
    'grpc.keepalive_time_ms': 60_000,
    'grpc.keepalive_permit_without_calls': 0,
  });

  const unary = <Req, Res>(
    path: string,
    serialize: (value: Req) => Buffer,
    deserialize: (value: Buffer) => Res,
    request: Req,
    { timeoutMs, signal }: CallOptions,
  ): Promise<Res> =>
    new Promise<Res>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new RpcError(GrpcStatus.CANCELLED, path));
        return;
      }
      const onAbort = () => call.cancel();
      const call = client.makeUnaryRequest(
        path,
        serialize,
        deserialize,
        request,
        new Metadata(),
        { deadline: Date.now() + timeoutMs },
        (error, response) => {
          signal?.removeEventListener('abort', onAbort);
          if (error) reject(new RpcError(error.code, path, error.details));
          else resolve(response as Res);
        },
      );
      signal?.addEventListener('abort', onAbort, { once: true });
    });

  return {
    unary: (path, ...rest) => {
      // Regular traffic permanently closes the probe window.
      permit.revoke();
      return unary(path, ...rest);
    },
    probe: async (opts): Promise<status> => {
      try {
        await unary(PROBE_METHOD, identity, discard, Buffer.alloc(0), opts);
        permit.revoke();
        return GrpcStatus.OK;
      } catch (error) {
        const code = error instanceof RpcError ? error.code : GrpcStatus.UNKNOWN;
        if (code !== GrpcStatus.UNAVAILABLE && code !== GrpcStatus.DEADLINE_EXCEEDED) {
          permit.revoke();
        }
        return code;
      }
    },
    close: () => {
      client.close();
    },
  };
}
