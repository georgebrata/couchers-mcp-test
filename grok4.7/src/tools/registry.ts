import type { McpServer } from '@modelcontextprotocol/server';
import type { AppConfig } from '../config.js';
import { registerAccountTools } from './account.js';
import { registerCommunityTools } from './communities.js';
import { registerConversationTools } from './conversations.js';
import { registerCoreTools, registerSearchTools } from './core.js';
import { registerEventTools } from './events.js';
import { registerNotificationTools } from './notifications.js';
import { registerReferenceTools } from './references.js';
import { registerRequestTools } from './requests.js';
import { enabledTools } from './toolsets.js';
import { registerTripTools } from './trips.js';

export function registerTools(server: McpServer, config: AppConfig): void {
  const enabled = new Set(enabledTools(config.toolsets, config.enableMessages).map((tool) => tool.name));
  const wrap = (names: string[], register: (server: McpServer) => void): void => {
    if (names.some((name) => enabled.has(name))) {
      register(server);
    }
  };

  wrap(
    [
      'couchers_ping',
      'couchers_get_user',
      'couchers_get_lite_users',
      'couchers_list_friends',
      'couchers_list_friend_requests',
    ],
    registerCoreTools,
  );
  wrap(['couchers_get_account_info'], registerAccountTools);
  wrap(['couchers_search_users'], registerSearchTools);
  wrap(['couchers_list_references', 'couchers_list_pending_references'], registerReferenceTools);
  wrap(
    [
      'couchers_list_host_requests',
      'couchers_get_host_request',
      'couchers_list_stays',
      'couchers_get_response_rate',
      'couchers_get_host_request_messages',
    ],
    registerRequestTools,
  );
  wrap(
    ['couchers_list_message_threads', 'couchers_get_chat_messages', 'couchers_search_messages'],
    registerConversationTools,
  );
  wrap(['couchers_list_notifications'], registerNotificationTools);
  wrap(['couchers_search_events', 'couchers_get_event'], registerEventTools);
  wrap(['couchers_list_public_trips'], registerTripTools);
  wrap(['couchers_list_communities'], registerCommunityTools);
}
