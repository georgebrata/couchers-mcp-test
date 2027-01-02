import { getAccountInfoTool } from './account.js';
import {
  getChatMessagesTool,
  listMessageThreadsTool,
  searchMessagesTool,
} from './conversations.js';
import {
  getLiteUsersTool,
  getUserTool,
  listFriendRequestsTool,
  listFriendsTool,
  pingTool,
} from './core.js';
import { type ToolDefinition } from './define-tool.js';
import { getEventTool, listCommunitiesTool, listPublicTripsTool } from './events.js';
import { listNotificationsTool } from './notifications.js';
import { listPendingReferencesTool, listReferencesTool } from './references.js';
import {
  getHostRequestMessagesTool,
  getHostRequestTool,
  getResponseRateTool,
  listHostRequestsTool,
  listStaysTool,
} from './requests.js';
import { searchEventsTool, searchUsersTool } from './search.js';

/**
 * The v1 read-only catalog: 22 tools backed by 24 distinct gRPC methods
 * (PDF §5.1). Write tools are never registered in v1 (PDF §5.4).
 */
export const ALL_TOOLS: readonly ToolDefinition[] = Object.freeze([
  // profiles (9)
  pingTool,
  getAccountInfoTool,
  getUserTool,
  getLiteUsersTool,
  listFriendsTool,
  listFriendRequestsTool,
  searchUsersTool,
  listReferencesTool,
  listPendingReferencesTool,
  // inbox (6 metadata + 3 opt-in message content)
  listHostRequestsTool,
  getHostRequestTool,
  listStaysTool,
  getResponseRateTool,
  listMessageThreadsTool,
  listNotificationsTool,
  getHostRequestMessagesTool,
  getChatMessagesTool,
  searchMessagesTool,
  // events (4)
  searchEventsTool,
  getEventTool,
  listPublicTripsTool,
  listCommunitiesTool,
]);
