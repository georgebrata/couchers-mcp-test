import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import type { AppConfig } from '../config.js';
import { AccountClient } from '../gen/account.js';
import { APIClient } from '../gen/api.js';
import { BlockingClient } from '../gen/blocking.js';
import { CommunitiesClient } from '../gen/communities.js';
import { ConversationsClient } from '../gen/conversations.js';
import { EventsClient } from '../gen/events.js';
import { NotificationsClient } from '../gen/notifications.js';
import { PublicTripsClient } from '../gen/public_trips.js';
import { ReferencesClient } from '../gen/references.js';
import { RequestsClient } from '../gen/requests.js';
import { SearchClient } from '../gen/search.js';
import { assertAllowed } from '../security/allowlist.js';
import { USER_AGENT } from '../version.js';
import { isRetryableReadError } from './errors.js';
import { assertNoCookie, createCallMetadata } from './metadata.js';
import type { RateLimiter } from './rate-limiter.js';

export interface CouchersClients {
  api: APIClient;
  account: AccountClient;
  blocking: BlockingClient;
  requests: RequestsClient;
  conversations: ConversationsClient;
  search: SearchClient;
  events: EventsClient;
  references: ReferencesClient;
  notifications: NotificationsClient;
  communities: CommunitiesClient;
  publicTrips: PublicTripsClient;
}

export interface GrpcRuntime {
  clients: CouchersClients;
  close: () => void;
}

type UnaryInvoker<TReq, TRes> = (
  request: TReq,
  metadata: grpc.Metadata,
  options: grpc.CallOptions,
  callback: (error: grpc.ServiceError | null, response: TRes) => void,
) => unknown;

function loadPinnedRoots(): Buffer {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../certs'),
    path.resolve(here, '../../../certs'),
  ];
  for (const dir of candidates) {
    try {
      const files = ['isrg-root-x1.pem', 'isrg-root-x2.pem'];
      return Buffer.concat(files.map((file) => readFileSync(path.join(dir, file))));
    } catch {
      // try next candidate
    }
  }
  throw new Error('COUCHERS_TLS_PIN_ISRG=true but ISRG root certificates were not found in certs/');
}

function createChannelCredentials(config: AppConfig): grpc.ChannelCredentials {
  if (config.insecureLocalhost) {
    return grpc.credentials.createInsecure();
  }
  if (config.tlsPinIsrg) {
    return grpc.credentials.createSsl(loadPinnedRoots());
  }
  return grpc.credentials.createSsl();
}

export function createGrpcRuntime(config: AppConfig): GrpcRuntime {
  const credentials = createChannelCredentials(config);
  const options: grpc.ClientOptions = {
    'grpc.primary_user_agent': USER_AGENT,
  };
  const clients: CouchersClients = {
    api: new APIClient(config.grpcTarget, credentials, options),
    account: new AccountClient(config.grpcTarget, credentials, options),
    blocking: new BlockingClient(config.grpcTarget, credentials, options),
    requests: new RequestsClient(config.grpcTarget, credentials, options),
    conversations: new ConversationsClient(config.grpcTarget, credentials, options),
    search: new SearchClient(config.grpcTarget, credentials, options),
    events: new EventsClient(config.grpcTarget, credentials, options),
    references: new ReferencesClient(config.grpcTarget, credentials, options),
    notifications: new NotificationsClient(config.grpcTarget, credentials, options),
    communities: new CommunitiesClient(config.grpcTarget, credentials, options),
    publicTrips: new PublicTripsClient(config.grpcTarget, credentials, options),
  };
  return {
    clients,
    close: () => {
      for (const client of Object.values(clients)) {
        client.close();
      }
    },
  };
}

function invokeOnce<TReq, TRes>(
  invoker: UnaryInvoker<TReq, TRes>,
  request: TReq,
  metadata: grpc.Metadata,
  deadlineMs: number,
): Promise<TRes> {
  return new Promise((resolve, reject) => {
    invoker(
      request,
      metadata,
      { deadline: Date.now() + deadlineMs },
      (error, response) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(response);
      },
    );
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function callUnary<TReq, TRes>(options: {
  method: string;
  request: TReq;
  invoker: UnaryInvoker<TReq, TRes>;
  apiKey: string;
  allowlist: ReadonlySet<string>;
  rateLimiter: RateLimiter;
  toolName: string;
  deadlineMs?: number;
  allowProbe?: boolean;
}): Promise<TRes> {
  assertAllowed(options.method, options.allowlist, { allowProbe: options.allowProbe === true });
  const release = await options.rateLimiter.acquire(options.toolName);
  const metadata = createCallMetadata(options.apiKey);
  assertNoCookie(metadata);
  const deadlineMs = options.deadlineMs ?? 10_000;
  try {
    try {
      return await invokeOnce(options.invoker, options.request, metadata, deadlineMs);
    } catch (error) {
      if (!isRetryableReadError(error)) {
        throw error;
      }
      const jitter = 50 + Math.floor(Math.random() * 150);
      await sleep(jitter);
      return await invokeOnce(options.invoker, options.request, metadata, deadlineMs);
    }
  } finally {
    release();
  }
}
