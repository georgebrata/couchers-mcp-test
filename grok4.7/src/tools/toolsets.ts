import type { ToolsetName } from '../config.js';

export type Toolset = ToolsetName | 'messages';

export interface ToolManifestEntry {
  name: string;
  toolset: ToolsetName;
  methods: readonly string[];
  requiresMessages: boolean;
}

export const TOOL_MANIFEST: readonly ToolManifestEntry[] = [
  { name: 'couchers_ping', toolset: 'profiles', methods: ['/org.couchers.api.core.API/Ping'], requiresMessages: false },
  {
    name: 'couchers_get_account_info',
    toolset: 'profiles',
    methods: ['/org.couchers.api.account.Account/GetAccountInfo'],
    requiresMessages: false,
  },
  { name: 'couchers_get_user', toolset: 'profiles', methods: ['/org.couchers.api.core.API/GetUser'], requiresMessages: false },
  {
    name: 'couchers_get_lite_users',
    toolset: 'profiles',
    methods: ['/org.couchers.api.core.API/GetLiteUsers'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_friends',
    toolset: 'profiles',
    methods: ['/org.couchers.api.core.API/ListFriends', '/org.couchers.api.core.API/GetLiteUsers'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_friend_requests',
    toolset: 'profiles',
    methods: ['/org.couchers.api.core.API/ListFriendRequests'],
    requiresMessages: false,
  },
  {
    name: 'couchers_search_users',
    toolset: 'profiles',
    methods: ['/org.couchers.api.search.Search/UserSearchV2'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_references',
    toolset: 'profiles',
    methods: ['/org.couchers.api.references.References/ListReferences'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_pending_references',
    toolset: 'profiles',
    methods: ['/org.couchers.api.references.References/ListPendingReferencesToWrite'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_host_requests',
    toolset: 'inbox',
    methods: ['/org.couchers.api.requests.Requests/ListHostRequests'],
    requiresMessages: false,
  },
  {
    name: 'couchers_get_host_request',
    toolset: 'inbox',
    methods: ['/org.couchers.api.requests.Requests/GetHostRequest'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_stays',
    toolset: 'inbox',
    methods: ['/org.couchers.api.requests.Requests/ListStays'],
    requiresMessages: false,
  },
  {
    name: 'couchers_get_response_rate',
    toolset: 'inbox',
    methods: ['/org.couchers.api.requests.Requests/GetResponseRate'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_message_threads',
    toolset: 'inbox',
    methods: ['/org.couchers.api.conversations.Conversations/ListMessageThreads'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_notifications',
    toolset: 'inbox',
    methods: ['/org.couchers.notifications.Notifications/ListNotifications'],
    requiresMessages: false,
  },
  {
    name: 'couchers_get_host_request_messages',
    toolset: 'inbox',
    methods: ['/org.couchers.api.requests.Requests/GetHostRequestMessages'],
    requiresMessages: true,
  },
  {
    name: 'couchers_get_chat_messages',
    toolset: 'inbox',
    methods: ['/org.couchers.api.conversations.Conversations/GetGroupChatMessages'],
    requiresMessages: true,
  },
  {
    name: 'couchers_search_messages',
    toolset: 'inbox',
    methods: ['/org.couchers.api.conversations.Conversations/SearchMessages'],
    requiresMessages: true,
  },
  {
    name: 'couchers_search_events',
    toolset: 'events',
    methods: ['/org.couchers.api.search.Search/EventSearch'],
    requiresMessages: false,
  },
  {
    name: 'couchers_get_event',
    toolset: 'events',
    methods: ['/org.couchers.api.events.Events/GetEvent'],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_public_trips',
    toolset: 'events',
    methods: [
      '/org.couchers.api.public_trips.PublicTrips/ListPublicTrips',
      '/org.couchers.api.public_trips.PublicTrips/ListPublicTripsByUser',
    ],
    requiresMessages: false,
  },
  {
    name: 'couchers_list_communities',
    toolset: 'events',
    methods: [
      '/org.couchers.api.communities.Communities/ListUserCommunities',
      '/org.couchers.api.communities.Communities/SearchCommunities',
    ],
    requiresMessages: false,
  },
];

export function enabledTools(toolsets: readonly ToolsetName[], enableMessages: boolean): ToolManifestEntry[] {
  return TOOL_MANIFEST.filter((tool) => {
    if (!toolsets.includes(tool.toolset)) {
      return false;
    }
    if (tool.requiresMessages && !enableMessages) {
      return false;
    }
    return true;
  });
}

export function declaredMethods(tools: readonly ToolManifestEntry[] = TOOL_MANIFEST): Set<string> {
  const methods = new Set<string>();
  for (const tool of tools) {
    for (const method of tool.methods) {
      methods.add(method);
    }
  }
  return methods;
}
