import type { MethodDefinition } from '@grpc/grpc-js';
import { AccountService } from '../gen/account.js';
import { APIService } from '../gen/api.js';
import { BlockingService } from '../gen/blocking.js';
import { CommunitiesService } from '../gen/communities.js';
import { ConversationsService } from '../gen/conversations.js';
import { EventsService } from '../gen/events.js';
import { NotificationsService } from '../gen/notifications.js';
import { PublicTripsService } from '../gen/public_trips.js';
import { ReferencesService } from '../gen/references.js';
import { RequestsService } from '../gen/requests.js';
import { SearchService } from '../gen/search.js';

type AnyMethod = MethodDefinition<unknown, unknown>;

const collect = (service: Record<string, AnyMethod>): AnyMethod[] => Object.values(service);

export const METHOD_DEFINITIONS: ReadonlyMap<string, AnyMethod> = new Map(
  [
    ...collect(APIService as unknown as Record<string, AnyMethod>),
    ...collect(AccountService as unknown as Record<string, AnyMethod>),
    ...collect(BlockingService as unknown as Record<string, AnyMethod>),
    ...collect(RequestsService as unknown as Record<string, AnyMethod>),
    ...collect(ConversationsService as unknown as Record<string, AnyMethod>),
    ...collect(SearchService as unknown as Record<string, AnyMethod>),
    ...collect(EventsService as unknown as Record<string, AnyMethod>),
    ...collect(ReferencesService as unknown as Record<string, AnyMethod>),
    ...collect(PublicTripsService as unknown as Record<string, AnyMethod>),
    ...collect(CommunitiesService as unknown as Record<string, AnyMethod>),
    ...collect(NotificationsService as unknown as Record<string, AnyMethod>),
  ].map((method) => [method.path, method]),
);

export const methodDefinition = (path: string): AnyMethod => {
  const method = METHOD_DEFINITIONS.get(path);
  if (method === undefined) {
    throw new Error(`No generated client method for ${path}`);
  }
  return method;
};
