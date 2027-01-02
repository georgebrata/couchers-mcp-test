import { AccountService } from '../gen/account.js';
import { APIService, GetLiteUsersReq, GetUserReq, PingReq } from '../gen/api.js';
import {
  CommunitiesService,
  ListUserCommunitiesReq,
  SearchCommunitiesReq,
} from '../gen/communities.js';
import {
  ConversationsService,
  GetGroupChatMessagesReq,
  ListMessageThreadsReq,
  SearchMessagesReq,
} from '../gen/conversations.js';
import { EventsService, GetEventReq } from '../gen/events.js';
import { Empty } from '../gen/google/protobuf/empty.js';
import { ListNotificationsReq, NotificationsService } from '../gen/notifications.js';
import {
  ListPublicTripsByUserReq,
  ListPublicTripsReq,
  PublicTripsService,
} from '../gen/public_trips.js';
import { ListReferencesReq, ReferencesService } from '../gen/references.js';
import {
  GetHostRequestMessagesReq,
  GetHostRequestReq,
  GetResponseRateReq,
  ListHostRequestsReq,
  ListStaysReq,
  RequestsService,
} from '../gen/requests.js';
import { EventSearchReq, SearchService, UserSearchReq } from '../gen/search.js';
import type { AllowedMethod } from '../security/allowlist.js';

interface RawDefinition {
  readonly path: AllowedMethod;
  requestSerialize(value: object): Buffer;
  responseDeserialize(value: Buffer): unknown;
}
interface ProtoType {
  fromPartial(value: never): object;
}
export interface MethodAdapter {
  readonly path: AllowedMethod;
  encode(value: Record<string, unknown>): Buffer;
  decode(value: Buffer): unknown;
}

function method(definition: unknown, proto: ProtoType): MethodAdapter {
  const raw = definition as RawDefinition;
  return {
    path: raw.path,
    encode: (value) => raw.requestSerialize(proto.fromPartial(value as never)),
    decode: (value) => raw.responseDeserialize(value),
  };
}

/** Fixed mapping from every v1 allowlisted path to its generated codec. */
export const RPC_METHODS = {
  '/org.couchers.api.core.API/Ping': method(APIService.ping, PingReq),
  '/org.couchers.api.account.Account/GetAccountInfo': method(AccountService.getAccountInfo, Empty),
  '/org.couchers.api.core.API/GetUser': method(APIService.getUser, GetUserReq),
  '/org.couchers.api.core.API/GetLiteUsers': method(APIService.getLiteUsers, GetLiteUsersReq),
  '/org.couchers.api.core.API/ListFriends': method(APIService.listFriends, Empty),
  '/org.couchers.api.core.API/ListFriendRequests': method(APIService.listFriendRequests, Empty),
  '/org.couchers.api.requests.Requests/ListHostRequests': method(
    RequestsService.listHostRequests,
    ListHostRequestsReq,
  ),
  '/org.couchers.api.requests.Requests/GetHostRequest': method(
    RequestsService.getHostRequest,
    GetHostRequestReq,
  ),
  '/org.couchers.api.requests.Requests/GetHostRequestMessages': method(
    RequestsService.getHostRequestMessages,
    GetHostRequestMessagesReq,
  ),
  '/org.couchers.api.requests.Requests/ListStays': method(RequestsService.listStays, ListStaysReq),
  '/org.couchers.api.requests.Requests/GetResponseRate': method(
    RequestsService.getResponseRate,
    GetResponseRateReq,
  ),
  '/org.couchers.api.conversations.Conversations/ListMessageThreads': method(
    ConversationsService.listMessageThreads,
    ListMessageThreadsReq,
  ),
  '/org.couchers.api.conversations.Conversations/GetGroupChatMessages': method(
    ConversationsService.getGroupChatMessages,
    GetGroupChatMessagesReq,
  ),
  '/org.couchers.api.conversations.Conversations/SearchMessages': method(
    ConversationsService.searchMessages,
    SearchMessagesReq,
  ),
  '/org.couchers.api.search.Search/UserSearchV2': method(SearchService.userSearchV2, UserSearchReq),
  '/org.couchers.api.search.Search/EventSearch': method(SearchService.eventSearch, EventSearchReq),
  '/org.couchers.api.events.Events/GetEvent': method(EventsService.getEvent, GetEventReq),
  '/org.couchers.api.references.References/ListReferences': method(
    ReferencesService.listReferences,
    ListReferencesReq,
  ),
  '/org.couchers.api.references.References/ListPendingReferencesToWrite': method(
    ReferencesService.listPendingReferencesToWrite,
    Empty,
  ),
  '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips': method(
    PublicTripsService.listPublicTrips,
    ListPublicTripsReq,
  ),
  '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser': method(
    PublicTripsService.listPublicTripsByUser,
    ListPublicTripsByUserReq,
  ),
  '/org.couchers.api.communities.Communities/ListUserCommunities': method(
    CommunitiesService.listUserCommunities,
    ListUserCommunitiesReq,
  ),
  '/org.couchers.api.communities.Communities/SearchCommunities': method(
    CommunitiesService.searchCommunities,
    SearchCommunitiesReq,
  ),
  '/org.couchers.notifications.Notifications/ListNotifications': method(
    NotificationsService.listNotifications,
    ListNotificationsReq,
  ),
} satisfies Record<AllowedMethod, MethodAdapter>;
