"""
Seeds a local Couchers development backend for the couchers-mcp integration suite.

Runs inside the upstream backend container, fed through stdin:
    docker compose exec -T -e PROMETHEUS_MULTIPROC_DIR=/tmp -e SEED_ALLOWED_METHODS='[...]' \
        backend python - < tests/integration/seed.py

It reuses upstream's own demo data (store_screenshot_data.py) for members, friendships,
references, chats, host requests and events, then adds what that data lacks. API keys are
issued through the real Admin.CreateApiKey RPC. Upstream only emails issued keys, so the
tokens are read back from the database. Safe to re-run.
"""

import json
import os
import sys
from datetime import timedelta

sys.path.insert(0, "/app/src")

import grpc
from google.protobuf import empty_pb2
from google.protobuf.duration_pb2 import Duration
from sqlalchemy import delete, select, update

from couchers.config import config
from couchers.constants import API_BASE_PORT
from couchers.context import make_notification_user_context
from couchers.crypto import cookiesafe_secure_token
from couchers.db import session_scope
from couchers.experimentation import setup_experimentation
from couchers.materialized_views import refresh_materialized_views, refresh_materialized_views_rapid
from couchers.models import (
    Event,
    EventOccurrence,
    FriendRelationship,
    FriendStatus,
    GroupChat,
    GroupChatSubscription,
    HostRequest,
    HostRequestStatus,
    ModerationObjectType,
    Notification,
    User,
    UserSession,
)
from couchers.models.notifications import NotificationTopicAction
from couchers.models.public_trips import PublicTrip
from couchers.proto import admin_pb2, admin_pb2_grpc, notification_data_pb2
from couchers.servicers.api import user_model_to_pb
from couchers.utils import now, today
import store_screenshot_data as demo

MARKER = "COUCHERS_MCP_SEED="
TRIP_TEXT = (
    "Visiting Melbourne for a few days and hoping to meet local people. I enjoy cooking, "
    "long walks and live music, and I am happy to share stories from home over dinner."
)
REQUEST_TEXT = "Seeded stay for the couchers-mcp integration suite."


def _add_friend_request(session, from_user, to_user):
    existing = session.execute(
        select(FriendRelationship)
        .where(FriendRelationship.from_user_id == from_user.id)
        .where(FriendRelationship.to_user_id == to_user.id)
    ).scalar_one_or_none()
    if existing:
        return

    def create(moderation_state_id):
        row = FriendRelationship(
            from_user_id=from_user.id,
            to_user_id=to_user.id,
            status=FriendStatus.pending,
            moderation_state_id=moderation_state_id,
        )
        session.add(row)
        session.flush()
        return row.id

    demo._make_visible(session, ModerationObjectType.friend_request, create, from_user.id)


def _ensure_stay(session, surfer, host, status, from_days, nights):
    stay = session.execute(
        select(HostRequest)
        .where(HostRequest.initiator_user_id == surfer.id)
        .where(HostRequest.recipient_user_id == host.id)
    ).scalar_one_or_none()
    from_date = today() + timedelta(days=from_days)
    to_date = from_date + timedelta(days=nights)
    if stay is None:
        conversation_id = demo._create_host_request(
            session,
            surfer,
            host,
            status,
            [{"author": surfer.username, "minutes_ago": 60, "text": REQUEST_TEXT}],
            from_date,
            to_date,
        )
        return conversation_id
    # Re-running the demo seeder cancels stays it does not know about.
    stay.status = status
    stay.from_date = from_date
    stay.to_date = to_date
    stay.is_initiator_archived = False
    stay.is_recipient_archived = False
    session.flush()
    return stay.conversation_id


def _ensure_trip(session, traveller, node_id):
    trip = session.execute(
        select(PublicTrip).where(PublicTrip.user_id == traveller.id).where(PublicTrip.node_id == node_id)
    ).scalar_one_or_none()
    from_date = today() + timedelta(days=20)
    to_date = from_date + timedelta(days=4)
    if trip is not None:
        trip.from_date = from_date
        trip.to_date = to_date
        session.flush()
        return trip.id

    def create(moderation_state_id):
        row = PublicTrip(
            user_id=traveller.id,
            node_id=node_id,
            from_date=from_date,
            to_date=to_date,
            description=TRIP_TEXT,
            same_gender_only=False,
            moderation_state_id=moderation_state_id,
        )
        session.add(row)
        session.flush()
        return row.id

    state_id = demo._make_visible(session, ModerationObjectType.public_trip, create, traveller.id)
    return session.execute(select(PublicTrip.id).where(PublicTrip.moderation_state_id == state_id)).scalar_one()


def _add_notifications(session, me, requester, chat_id, chat_peer, chat_text):
    session.execute(delete(Notification).where(Notification.user_id == me.id))
    context = make_notification_user_context(user_id=me.id)
    rows = [
        (
            NotificationTopicAction.friend_request__create,
            str(requester.id),
            notification_data_pb2.FriendRequestCreate(other_user=user_model_to_pb(requester, session, context)),
        ),
        (
            NotificationTopicAction.chat__message,
            str(chat_id),
            notification_data_pb2.ChatMessage(
                author=user_model_to_pb(chat_peer, session, context), text=chat_text, group_chat_id=chat_id
            ),
        ),
    ]
    for topic_action, key, data in rows:
        session.add(Notification(user_id=me.id, topic_action=topic_action, key=key, data=data.SerializeToString()))
    session.flush()


def _seed_content():
    with open(demo.DATA_FILE) as f:
        data = json.load(f)

    with session_scope() as session:
        # The same steps as add_store_screenshot_data, without the hundreds of crowd accounts.
        demo._sync_users(session, data, {})
        home = demo._ensure_home_community(session, data)
        demo._sync_community_members(session, data, home)
        demo._sync_friendships(session, data)
        demo._sync_references(session, data)
        conversations = demo._sync_host_requests(session, data) | demo._sync_direct_messages(session, data)
        demo._resequence_messages(session, data, conversations)
        demo._sync_events(session, data)

    with session_scope() as session:
        def user(name):
            return demo._user(session, name)

        me = user(data["demo_username"])
        community = demo._official_cluster(session, data["home_community"]["name"])
        node_id = community.parent_node_id

        requester, invited, traveller = user("felix_h"), user("kenji_t"), user("tiago_m")
        _add_friend_request(session, requester, me)
        _add_friend_request(session, me, invited)

        # A stay that ended recently still accepts a reference.
        past_stay = _ensure_stay(session, me, user("rui_c"), HostRequestStatus.confirmed, -6, 3)
        pending = _ensure_stay(session, user("leila_k"), me, HostRequestStatus.pending, 40, 2)
        trip_id = _ensure_trip(session, traveller, node_id)

        upcoming = data["host_requests"][0]
        host = user(upcoming["host"])
        stay_id = session.execute(
            select(HostRequest.conversation_id)
            .where(HostRequest.initiator_user_id == me.id)
            .where(HostRequest.recipient_user_id == host.id)
            .where(HostRequest.from_date >= today())
        ).scalar_one()

        chat = data["direct_messages"][0]
        peer = user(chat["with"])
        chat_id = session.execute(
            select(GroupChat.conversation_id)
            .join(GroupChatSubscription, GroupChatSubscription.group_chat_id == GroupChat.conversation_id)
            .where(GroupChat.creator_id == peer.id)
            .where(GroupChatSubscription.user_id == me.id)
        ).scalar_one()
        chat_text = chat["messages"][0]["text"]

        event = data["events"][0]
        event_id = session.execute(
            select(EventOccurrence.id)
            .join(Event, Event.id == EventOccurrence.event_id)
            .where(Event.title == event["title"])
        ).scalar_one()

        _add_notifications(session, me, requester, chat_id, peer, chat_text)

        def ref(u):
            return {"id": str(u.id), "username": u.username}

        return {
            "me": {**ref(me), "email": me.email},
            "host": ref(host),
            "friend": ref(peer),
            "requester": ref(requester),
            "invited": ref(invited),
            "traveller": ref(traveller),
            "hostRequestId": str(stay_id),
            "pendingRequestId": str(pending),
            "pastStayId": str(past_stay),
            "chatId": str(chat_id),
            "chatText": chat_text,
            "eventId": str(event_id),
            "eventTitle": event["title"],
            "communityId": str(node_id),
            "communityName": community.name,
            "tripId": str(trip_id),
        }


def _tokens(user_id):
    with session_scope() as session:
        return set(
            session.execute(
                select(UserSession.token).where(UserSession.user_id == user_id).where(UserSession.is_api_key)
            ).scalars()
        )


def _revoke_all(user_id):
    with session_scope() as session:
        session.execute(
            update(UserSession)
            .where(UserSession.user_id == user_id)
            .where(UserSession.is_api_key)
            .where(UserSession.deleted.is_(None))
            .values(deleted=now())
        )


def _issue_keys(user_id, allowed):
    _revoke_all(user_id)
    bootstrap = cookiesafe_secure_token()
    with session_scope() as session:
        admin_id = session.execute(select(User.id).where(User.is_superuser).order_by(User.id).limit(1)).scalar_one()
        row = UserSession(
            token=bootstrap,
            user_id=admin_id,
            long_lived=True,
            is_api_key=True,
            allowed_methods=["/org.couchers.admin.Admin/CreateApiKey", "/org.couchers.admin.Admin/RevokeApiKey"],
        )
        row.expiry = now() + timedelta(minutes=5)
        session.add(row)

    metadata = [("authorization", f"Bearer {bootstrap}")]
    duration = Duration(seconds=7 * 24 * 3600)
    try:
        with grpc.insecure_channel(f"localhost:{API_BASE_PORT}") as channel:
            stub = admin_pb2_grpc.AdminStub(channel)

            def issue(methods):
                before = _tokens(user_id)
                stub.CreateApiKey(
                    admin_pb2.CreateApiKeyReq(user=str(user_id), allowed_methods=methods, duration=duration),
                    metadata=metadata,
                    timeout=30,
                )
                (token,) = _tokens(user_id) - before
                return token

            # Revoked first, while it is the only live key, so its prefix cannot collide.
            revoked = issue(allowed)
            stub.RevokeApiKey(
                admin_pb2.RevokeApiKeyReq(user=str(user_id), key_prefix=revoked[:4]), metadata=metadata, timeout=30
            )
            return {
                "scoped": issue(allowed),
                "unrestricted": issue([]),
                "pingOnly": issue(["/org.couchers.api.core.API/Ping"]),
                "revoked": revoked,
            }
    finally:
        with session_scope() as session:
            session.execute(update(UserSession).where(UserSession.token == bootstrap).values(deleted=now()))


def main():
    if not config.DEV:
        raise SystemExit("Refusing to seed a backend that is not in DEV mode")
    allowed = json.loads(os.environ["SEED_ALLOWED_METHODS"])
    if not allowed:
        raise SystemExit("SEED_ALLOWED_METHODS is empty")
    setup_experimentation()

    seed = _seed_content()
    refresh_materialized_views_rapid(empty_pb2.Empty())
    refresh_materialized_views(empty_pb2.Empty())
    seed["keys"] = _issue_keys(int(seed["me"]["id"]), allowed)
    print(MARKER + json.dumps(seed), flush=True)


main()
