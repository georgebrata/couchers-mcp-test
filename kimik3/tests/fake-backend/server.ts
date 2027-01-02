import grpc from '@grpc/grpc-js';
import { AccountService } from '../../src/gen/account.js';
import { APIService } from '../../src/gen/api.js';
import { BlockingService } from '../../src/gen/blocking.js';
import { CommunitiesService } from '../../src/gen/communities.js';
import { ConversationsService } from '../../src/gen/conversations.js';
import { EventsService } from '../../src/gen/events.js';
import { NotificationsService } from '../../src/gen/notifications.js';
import { PublicTripsService } from '../../src/gen/public_trips.js';
import { ReferencesService } from '../../src/gen/references.js';
import { RequestsService } from '../../src/gen/requests.js';
import { SearchService } from '../../src/gen/search.js';
import { ALLOWED_METHODS } from '../../src/security/allowlist.js';
import { defaultHandlers, dispatch, FakeRpcError, type Handlers } from './handlers.js';

export const SCOPED_KEY = 'fake-scoped-key-0123456789';
export const UNRESTRICTED_KEY = 'fake-unrestricted-key-0123456789';

const SERVICES = [
  APIService,
  AccountService,
  RequestsService,
  ConversationsService,
  SearchService,
  EventsService,
  ReferencesService,
  PublicTripsService,
  CommunitiesService,
  NotificationsService,
  BlockingService,
] as const;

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

/** A loopback gRPC server that mimics Couchers auth and allowed_methods checks. */
export async function startFakeBackend(options: { port?: number } = {}): Promise<FakeBackend> {
  const server = new grpc.Server();
  const handlers = defaultHandlers();
  const calls: RecordedCall[] = [];
  const keys = new Map<string, readonly string[] | null>([
    [SCOPED_KEY, ALLOWED_METHODS],
    [UNRESTRICTED_KEY, null],
  ]);

  const makeHandler = (path: string): grpc.handleUnaryCall<unknown, unknown> => {
    return (call, callback) => {
      const metadata = call.metadata.getMap();
      calls.push({ method: path, request: call.request, metadata });
      const fail = (code: number, details: string) => callback({ code, details });

      if (metadata['cookie'] !== undefined) {
        fail(grpc.status.UNAUTHENTICATED, 'Both "cookie" and "authorization" in request');
        return;
      }
      const auth = String(metadata['authorization'] ?? '');
      const key = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!keys.has(key)) {
        fail(grpc.status.UNAUTHENTICATED, 'Unauthorized');
        return;
      }
      const allowed = keys.get(key);
      if (allowed && !allowed.includes(path)) {
        fail(grpc.status.PERMISSION_DENIED, 'Permission denied');
        return;
      }
      const handler = dispatch(handlers, path);
      if (!handler) {
        fail(grpc.status.UNIMPLEMENTED, 'Unimplemented');
        return;
      }
      handler(call.request as never).then(
        (res) => callback(null, res),
        (err: unknown) => {
          if (err instanceof FakeRpcError) fail(err.code, err.details);
          else fail(grpc.status.INTERNAL, 'internal');
        },
      );
    };
  };

  for (const service of SERVICES) {
    const impl: Record<string, grpc.handleUnaryCall<unknown, unknown>> = {};
    for (const [methodName, def] of Object.entries(service)) {
      impl[methodName] = makeHandler(def.path);
    }
    server.addService(service, impl);
  }

  const port = await new Promise<number>((resolve, reject) => {
    server.bindAsync(
      `127.0.0.1:${options.port ?? 0}`,
      grpc.ServerCredentials.createInsecure(),
      (error, bound) => (error ? reject(error) : resolve(bound)),
    );
  });

  return {
    target: `127.0.0.1:${port}`,
    handlers,
    calls,
    keys,
    stop: () =>
      new Promise<void>((resolve) => {
        server.tryShutdown(() => resolve());
      }),
  };
}
