/*
 * Copyright 2024 New Vector Ltd.
 * Copyright 2024 The Matrix.org Foundation C.I.C.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import {
    type MatrixClient,
    NotificationCountType,
    PendingEventOrdering,
    ReceiptType,
    Room,
} from "matrix-js-sdk/src/matrix";
import { muteRoom, stubClient } from "test-utils";
import { populateThread } from "test-utils/threads";

import { NotificationLevel } from "../../../../stores/notifications/NotificationLevel";
import { computeUnreadThreadRooms, threadDecorationProps } from "./useUnreadThreadRooms";
import SettingsStore from "../../../../settings/SettingsStore";

describe("useUnreadThreadRooms", () => {
    let client: MatrixClient;
    let room: Room;

    beforeEach(() => {
        client = stubClient();
        client.supportsThreads = () => true;
        room = new Room("!room1:example.org", client, "@fee:bar", {
            pendingEventOrdering: PendingEventOrdering.Detached,
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("has no notifications with no rooms", async () => {
        const { greatestNotificationLevel, rooms } = computeUnreadThreadRooms(client, false, false);

        expect(greatestNotificationLevel).toBe(NotificationLevel.None);
        expect(rooms.length).toEqual(0);
    });

    it("an Other-threads activity-only thread is hidden when settingTACOnlyNotifs is on", async () => {
        // Setting on → drop activity-only entries from Other threads.
        vi.spyOn(SettingsStore, "getValue").mockReturnValue(true);

        const notifThreadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(notifThreadInfo.thread.id, NotificationCountType.Total, 0);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { greatestNotificationLevel, rooms, otherThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(otherThreads.length).toEqual(0);
        expect(greatestNotificationLevel).toBe(NotificationLevel.None);
        expect(rooms.length).toEqual(0);
    });

    it("an Other-threads activity-only thread is displayed when settingTACOnlyNotifs is off", async () => {
        vi.spyOn(SettingsStore, "getValue").mockReturnValue(false);

        const notifThreadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(notifThreadInfo.thread.id, NotificationCountType.Total, 0);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { greatestNotificationLevel, rooms, otherThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(otherThreads.length).toEqual(1);
        expect(greatestNotificationLevel).toBe(NotificationLevel.Activity);
        expect(rooms.length).toEqual(1);
    });

    it("a participated activity-only thread stays in My threads even when settingTACOnlyNotifs is on", async () => {
        // Setting on → "Other threads" loses activity entries, but "My threads" must keep them.
        vi.spyOn(SettingsStore, "getValue").mockReturnValue(true);

        const threadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(threadInfo.thread.id, NotificationCountType.Total, 0);

        // Server flag: the current user participated in this thread.
        vi.spyOn(threadInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(true);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { greatestNotificationLevel, rooms, participatingThreads, otherThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(participatingThreads.length).toEqual(1);
        expect(otherThreads.length).toEqual(0);
        expect(greatestNotificationLevel).toBe(NotificationLevel.Activity);
        expect(rooms.length).toEqual(1);
    });

    it("the setting only filters Other threads, not My threads", async () => {
        // Setting on → only Other-threads activity is dropped, My threads keeps both.
        vi.spyOn(SettingsStore, "getValue").mockReturnValue(true);

        // Participated activity-only thread (should stay in My threads).
        const mineInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(mineInfo.thread.id, NotificationCountType.Total, 0);
        vi.spyOn(mineInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(true);

        // Non-participated activity-only thread (should be dropped from Other threads).
        const otherInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(otherInfo.thread.id, NotificationCountType.Total, 0);
        vi.spyOn(otherInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(false);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { participatingThreads, otherThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(participatingThreads.length).toEqual(1);
        expect(otherThreads.length).toEqual(0);
    });

    it("a participated thread in a muted room still appears in My threads", async () => {
        // Bug fix: the previous doesRoomHaveUnreadThreads() pre-filter short-circuited
        // muted rooms, hiding participated threads that should always be relevant.
        muteRoom(room);

        const threadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(threadInfo.thread.id, NotificationCountType.Total, 1);
        vi.spyOn(threadInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(true);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { participatingThreads, otherThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(participatingThreads.length).toEqual(1);
        // The row renders the muted indicator from this, matching the room list
        expect(participatingThreads[0].muted).toBe(true);
        expect(otherThreads.length).toEqual(0);
    });

    it("a non-participated thread in a muted room does not appear in Other threads", async () => {
        // Mute should still hide background noise in Other threads (preserves the
        // existing rationale for the room-level mute check).
        muteRoom(room);

        const threadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        // Server count > 0 to make sure setting-based filter wouldn't drop it on its own.
        room.setThreadUnreadNotificationCount(threadInfo.thread.id, NotificationCountType.Total, 1);
        vi.spyOn(threadInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(false);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { participatingThreads, otherThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(participatingThreads.length).toEqual(0);
        expect(otherThreads.length).toEqual(0);
    });

    it("a server-highlight thread surfaces in My threads even without local timeline activity", async () => {
        // Bug fix: the previous doesRoomHaveUnreadThreads() pre-filter required the
        // local timeline to detect unread. A server-pushed highlight (mention/keyword)
        // on a thread with no locally-visible unread events was missed.
        const threadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        // Server-pushed highlight; user did not participate yet.
        room.setThreadUnreadNotificationCount(threadInfo.thread.id, NotificationCountType.Highlight, 1);
        vi.spyOn(threadInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(false);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { participatingThreads, otherThreads, greatestNotificationLevel } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        // Highlight makes the thread relevant to the user → My threads, not Other.
        expect(participatingThreads.length).toEqual(1);
        expect(participatingThreads[0].notificationLevel).toEqual(NotificationLevel.Highlight);
        expect(otherThreads.length).toEqual(0);
        expect(greatestNotificationLevel).toEqual(NotificationLevel.Highlight);
    });

    it("drops a thread we have read even while the server count is still stale", async () => {
        // Reading echoes a receipt locally, but the homeserver's `total` count only clears on a
        // later sync. Without trusting the receipt, the thread lingers in the list, counter and
        // all, for as long as the server takes to catch up.
        const threadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(threadInfo.thread.id, NotificationCountType.Total, 2);
        vi.spyOn(threadInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(true);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        // Before reading, the thread is listed with its count
        const beforeResult = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );
        expect(beforeResult.participatingThreads.length).toEqual(1);
        expect(beforeResult.participatingThreads[0].notificationCount).toEqual(2);

        // Read the thread: a local echo receipt lands on its latest event, the server count doesn't move
        room.addLocalEchoReceipt(client.getSafeUserId(), threadInfo.thread.events.at(-1)!, ReceiptType.Read);

        // Recompute from scratch: the count is still stale, but the thread is gone from the list
        const afterResult = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );
        expect(room.getThreadUnreadNotificationCount(threadInfo.thread.id, NotificationCountType.Total)).toEqual(2);
        expect(afterResult.participatingThreads.length).toEqual(0);
    });

    it("exposes the server notification count so the row can display it", async () => {
        const threadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(threadInfo.thread.id, NotificationCountType.Total, 3);
        vi.spyOn(threadInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(true);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { participatingThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(participatingThreads.length).toEqual(1);
        expect(participatingThreads[0].notificationCount).toEqual(3);
        expect(participatingThreads[0].muted).toBe(false);
    });

    it("reports a zero count for a thread that is only locally unread", async () => {
        // No server counts at all: the unread comes from local timeline inspection, so there is
        // no number to show and the row falls back to the activity indicator. Participated, so the
        // tac_only_notifications setting (on by default) doesn't filter it out of Other threads.
        const threadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        vi.spyOn(threadInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(true);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { participatingThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(participatingThreads.length).toEqual(1);
        expect(participatingThreads[0].notificationLevel).toEqual(NotificationLevel.Activity);
        expect(participatingThreads[0].notificationCount).toEqual(0);
    });

    it("a participated thread with a genuinely newer incoming message still surfaces in My threads", async () => {
        vi.spyOn(SettingsStore, "getValue").mockReturnValue(false);

        // Thread: root(@foo) -> reply(current user) -> reply(@foo).
        // participantUserIds is cycled as replies[i] = participantUserIds[i % len], so
        // reply 1 (i=1) is the current user and reply 2 (i=2) is @foo — leaving @foo as
        // the latest sender. The latest incoming message is newer than our reply, so it
        // is genuinely unread.
        const threadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@foo:bar", "@userId:matrix.org"],
            length: 3,
        });
        room.setThreadUnreadNotificationCount(threadInfo.thread.id, NotificationCountType.Total, 0);
        vi.spyOn(threadInfo.thread, "hasCurrentUserParticipated", "get").mockReturnValue(true);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { participatingThreads } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(participatingThreads.length).toEqual(1);
    });

    it("a notification and a highlight summarise to a highlight", async () => {
        const notifThreadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(notifThreadInfo.thread.id, NotificationCountType.Total, 1);

        const highlightThreadInfo = await populateThread({
            room: room,
            client: client,
            authorId: "@foo:bar",
            participantUserIds: ["@fee:bar"],
        });
        room.setThreadUnreadNotificationCount(highlightThreadInfo.thread.id, NotificationCountType.Highlight, 1);

        client.getVisibleRooms = vi.fn().mockReturnValue([room]);
        const { greatestNotificationLevel, rooms } = computeUnreadThreadRooms(
            client,
            false,
            Boolean(SettingsStore.getValue("Notifications.tac_only_notifications")),
        );

        expect(greatestNotificationLevel).toBe(NotificationLevel.Highlight);
        expect(rooms.length).toEqual(1);
    });

    describe("threadDecorationProps", () => {
        it("maps a highlight to a mention", () => {
            expect(threadDecorationProps(NotificationLevel.Highlight, 2, false)).toEqual(
                expect.objectContaining({
                    isMention: true,
                    isNotification: false,
                    isActivityNotification: false,
                    count: 2,
                    hasUnreadCount: true,
                    muted: false,
                }),
            );
        });

        it("maps a notification to a counter", () => {
            expect(threadDecorationProps(NotificationLevel.Notification, 5, false)).toEqual(
                expect.objectContaining({
                    isMention: false,
                    isNotification: true,
                    isActivityNotification: false,
                    count: 5,
                    hasUnreadCount: true,
                }),
            );
        });

        it("maps a local-only unread to activity, with no count", () => {
            expect(threadDecorationProps(NotificationLevel.Activity, 0, false)).toEqual(
                expect.objectContaining({
                    isMention: false,
                    isNotification: false,
                    isActivityNotification: true,
                    count: 0,
                    hasUnreadCount: false,
                }),
            );
        });

        it("passes the muted flag through", () => {
            expect(threadDecorationProps(NotificationLevel.Activity, 0, true).muted).toBe(true);
        });

        it("never reports a thread as unsent or invited", () => {
            const props = threadDecorationProps(NotificationLevel.Highlight, 1, false);
            expect(props.isUnsentMessage).toBe(false);
            expect(props.invited).toBe(false);
            expect(props.hasAnyNotificationOrActivity).toBe(true);
        });
    });
});
