import grpc from '@grpc/grpc-js';
import { APIService } from '../../src/gen/api.js';
import { BlockingService } from '../../src/gen/blocking.js';
import { methodSpec, type UnaryDefinition } from '../../src/grpc/methods.js';
import { ALLOWED_METHODS } from '../../src/security/allowlist.js';
import {
  defaultHandlers,
  dispatch,
  FAKE_METHODS,
  FakeRpcError,
  type Handlers,
} from './handlers.js';

export const SCOPED_KEY = 'fake-scoped-key-0123456789';
export const UNRESTRICTED_KEY = 'fake-unrestricted-key-0123456789';

export interface RecordedCall {
  method: string;
  request: unknown;
  metadata: Record<string, unknown>;
}

export interface FakeBackend {
  target: string;
  handlers: Handlers;
  calls: RecordedCall[];
  /** key -> allowed methods; null means unrestricted. */
  keys: Map<string, readonly string[] | null>;
  stop(): Promise<void>;
}

/** A loopback gRPC server that mimics the Couchers auth and allowed_methods checks. */
export async function startFakeBackend(
  options: { port?: number; tls?: { cert: string; key: string } } = {},
): Promise<FakeBackend> {
  const server = new grpc.Server();
  const handlers = defaultHandlers();
  const calls: RecordedCall[] = [];
  const keys = new Map<string, readonly string[] | null>([
    [SCOPED_KEY, ALLOWED_METHODS],
    [UNRESTRICTED_KEY, null],
  ]);

  const register = <A, B>(
    definition: UnaryDefinition<A, B>,
    impl: (req: unknown) => Promise<unknown>,
  ) => {
    const def = definition as grpc.MethodDefinition<unknown, unknown>;
    const handler: grpc.handleUnaryCall<unknown, unknown> = (call, callback) => {
      const metadata = call.metadata.getMap();
      calls.push({ method: def.path, request: call.request, metadata });
      const fail = (code: number, details: string) => {
        callback({ code, details });
      };
      if (metadata.cookie !== undefined) {
        fail(grpc.status.UNAUTHENTICATED, 'Both "cookie" and "authorization" in request');
        return;
      }
      const auth = String(metadata.authorization ?? '');
      const key = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!keys.has(key)) {
        fail(grpc.status.UNAUTHENTICATED, 'Unauthorized');
        return;
      }
      const allowed = keys.get(key);
      if (allowed && !allowed.includes(def.path)) {
        fail(grpc.status.PERMISSION_DENIED, 'Permission denied');
        return;
      }
      impl(call.request).then(
        (res) => {
          const md = new grpc.Metadata();
          md.set('set-cookie', 'couchers-sofa=abc');
          call.sendMetadata(md);
          callback(null, res);
        },
        (err: unknown) => {
          if (err instanceof FakeRpcError) fail(err.code, err.details);
          else fail(grpc.status.INTERNAL, 'internal');
        },
      );
    };
    server.addService({ m: def }, { m: handler });
  };

  for (const method of FAKE_METHODS) {
    register(methodSpec(method).def, (req) => dispatch(handlers, method, req));
  }
  register(BlockingService.getBlockedUsers, () =>
    Promise.resolve({ blockedUsers: [{ username: 'x', name: 'X', avatarThumbnailUrl: '' }] }),
  );
  register(APIService.removeFriend, () => Promise.resolve({}));

  const creds = options.tls
    ? grpc.ServerCredentials.createSsl(null, [
        { cert_chain: Buffer.from(options.tls.cert), private_key: Buffer.from(options.tls.key) },
      ])
    : grpc.ServerCredentials.createInsecure();
  const port = await new Promise<number>((resolve, reject) => {
    server.bindAsync(`127.0.0.1:${options.port ?? 0}`, creds, (err, p) => {
      if (err) reject(err);
      else resolve(p);
    });
  });
  return {
    target: `127.0.0.1:${port}`,
    handlers,
    calls,
    keys,
    stop: () => {
      server.forceShutdown();
      return Promise.resolve();
    },
  };
}
