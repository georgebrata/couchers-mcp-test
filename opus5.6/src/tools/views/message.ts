import type { Message } from '../../gen/messages.js';
import { cleanOptional } from '../../security/sanitize.js';

export interface MessageView {
  readonly message_id: string;
  readonly author_user_id: string;
  readonly time?: string;
  readonly kind: string;
  readonly text?: string;
}

export const viewMessage = (
  message: Message,
  includeText: boolean,
  path: string,
  truncated: string[],
): MessageView => {
  const kind = message.content?.$case ?? 'unknown';
  const text =
    includeText && message.content?.$case === 'text'
      ? cleanOptional(message.content.value.text, 'record', `${path}.text`, truncated)
      : undefined;
  return {
    message_id: message.messageId,
    author_user_id: message.authorUserId,
    ...(message.time === undefined ? {} : { time: message.time }),
    kind,
    ...(text === undefined ? {} : { text }),
  };
};

const MESSAGE_TOPICS = new Set(['chat:message', 'host_request:message']);
const SECURITY_TOPICS = new Set([
  'account:email_change',
  'account:phone_change',
  'account:birthdate_change',
  'account:password_change',
]);

export const notificationTextAllowed = (topic: string, enableMessages: boolean): boolean => {
  if (SECURITY_TOPICS.has(topic) || topic.startsWith('account:')) {
    return false;
  }
  if (MESSAGE_TOPICS.has(topic)) {
    return enableMessages;
  }
  return false;
};
