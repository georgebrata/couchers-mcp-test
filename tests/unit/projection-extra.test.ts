import { describe, expect, it } from 'vitest';
import {
  projectAccount,
  projectCommunity,
  projectEvent,
  projectGroupChat,
  projectLiteUser,
  projectMessage,
  projectNotification,
  projectReference,
  projectSearchUser,
  projectThread,
} from '../../src/security/projection.js';
import { errorResult } from '../../src/tools/result.js';
import { RateLimitExceededError } from '../../src/grpc/rate-limiter.js';
import { AllowlistError } from '../../src/security/allowlist.js';
import { HostingStatus, MeetupStatus } from '../../src/gen/api.js';
import { ReferenceType } from '../../src/gen/references.js';
import { NodeType } from '../../src/gen/communities.js';

describe('remaining projections', () => {
  it('projects account, lite, search, chat, event, community, reference, notification', () => {
    expect(projectAccount({ username: 'ada', timezone: 'UTC', email: 'a@b.c', displayPhone: '1' } as never, false)['email']).toBeUndefined();
    expect(projectLiteUser({ userId: '1', username: 'ada', name: 'Ada', city: 'X', age: 1, lat: 9, lng: 8 } as never)['lat']).toBeUndefined();
    expect(projectSearchUser({ userId: '1', username: 'a', name: 'A', city: 'C', profileSnippet: 's', lat: 1, lng: 2, hostingStatus: HostingStatus.HOSTING_STATUS_MAYBE, meetupStatus: MeetupStatus.MEETUP_STATUS_UNKNOWN, numReferences: 0 } as never)['lat']).toBeUndefined();
    expect(projectGroupChat({ groupChatId: '1', title: 't', memberUserIds: [], isDm: true, unseenMessageCount: 0, isArchived: false, canMessage: true, latestMessage: { messageId: '1', authorUserId: '1', text: { text: 'x' } } } as never, false)['latest_message']).toBeUndefined();
    expect(projectMessage({ messageId: '1', authorUserId: '2', text: { text: 'hi' } } as never)['text']).toBe('hi');
    expect(projectEvent({ eventId: '1', title: 'e', slug: 'e', content: 'c', timezone: 'UTC', location: { address: 'secret', lat: 1, lng: 2 } } as never, false)['location']).toEqual({ has_coordinates: true });
    expect(projectCommunity({ communityId: '1', name: 'n', slug: 's', description: 'd', member: true, memberCount: 1, timezone: 'UTC', nodeType: NodeType.NODE_TYPE_LOCALITY } as never)['name']).toBe('n');
    expect(projectReference({ referenceId: '1', fromUserId: '1', toUserId: '2', referenceType: ReferenceType.REFERENCE_TYPE_HOSTED, text: 'ok', hostRequestId: '3' } as never)['text']).toBe('ok');
    expect(projectNotification({ notificationId: '1', topic: 't', action: 'a', title: 'ti', body: 'b', isSeen: true } as never)['title']).toBe('ti');
    expect(projectThread({ groupChat: { groupChatId: '1', title: 't', memberUserIds: [], isDm: false, unseenMessageCount: 0, isArchived: false, canMessage: true } } as never, false)['kind']).toBe('group_chat');
  });

  it('maps local error types', () => {
    expect(errorResult(new RateLimitExceededError('x')).structuredContent).toMatchObject({ category: 'rate_limited' });
    expect(errorResult(new AllowlistError('/x')).structuredContent).toMatchObject({ category: 'scope_error' });
    expect(errorResult(new Error('user_id must be a decimal integer string')).structuredContent).toMatchObject({
      category: 'validation_error',
    });
  });
});
