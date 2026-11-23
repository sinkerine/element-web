/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "test-utils-rtl";
import {
    type ClientEventHandlerMap,
    type MatrixClient,
    type MatrixEvent,
    type Room,
    RoomEvent,
    type Thread,
    ThreadEvent,
    TypedEventEmitter,
} from "matrix-js-sdk/src/matrix";

import { useSpotlightThreads } from "./useSpotlightThreads";
import { MatrixClientPeg } from "../../MatrixClientPeg";
import { NotificationLevel } from "../../stores/notifications/NotificationLevel";
import * as UnreadThreadRooms from "../../components/views/spaces/threads-activity-centre/useUnreadThreadRooms";
import * as RoomVisible from "../../stores/room-list-v3/isRoomVisible";
import { MessagePreviewStore } from "../../stores/message-preview/MessagePreviewStore";

describe("useSpotlightThreads", () => {
    let emitter: TypedEventEmitter<any, ClientEventHandlerMap>;
    let mockClient: MatrixClient;

    const makeEvent = (id: string, ts: number, senderId: string, body: string): MatrixEvent =>
        ({
            getId: () => id,
            getTs: () => ts,
            getSender: () => senderId,
            sender: { name: senderId, rawDisplayName: senderId },
            getContent: () => ({ body }),
        }) as unknown as MatrixEvent;

    const makeThread = (id: string, root: MatrixEvent, latest: MatrixEvent, room: Room): Thread =>
        ({
            id,
            rootEvent: root,
            replyToEvent: latest,
            events: [root, latest],
            room,
        }) as unknown as Thread;

    beforeEach(() => {
        vi.useFakeTimers();
        emitter = new TypedEventEmitter<any, ClientEventHandlerMap>();
        mockClient = Object.assign(emitter, {
            getSafeUserId: () => "@jim:example.org",
            getVisibleRooms: vi.fn().mockReturnValue([]),
            getRoom: vi.fn(),
            isGuest: () => false,
            pushRules: undefined,
        }) as unknown as MatrixClient;
        vi.spyOn(MatrixClientPeg, "safeGet").mockReturnValue(mockClient);
        vi.spyOn(RoomVisible, "isRoomVisible").mockReturnValue(true);
        vi.spyOn(MessagePreviewStore.instance, "generatePreviewForEvent").mockImplementation(
            (ev) => ev.getContent().body ?? "",
        );
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("orders unread threads first (newest reply first), then read threads (newest reply first)", () => {
        const roomA = { roomId: "!a:example.org", name: "Alpha", client: mockClient } as unknown as Room;
        const roomB = { roomId: "!b:example.org", name: "Beta", client: mockClient } as unknown as Room;

        const tReadOld = makeThread(
            "$read-old",
            makeEvent("$read-old", 100, "@jim:example.org", "Root 1"),
            makeEvent("$r1", 1000, "@bot:example.org", "Read old"),
            roomA,
        );
        const tReadNew = makeThread(
            "$read-new",
            makeEvent("$read-new", 200, "@jim:example.org", "Root 2"),
            makeEvent("$r2", 2000, "@bot:example.org", "Read new"),
            roomA,
        );
        const tUnreadOld = makeThread(
            "$unread-old",
            makeEvent("$unread-old", 300, "@jim:example.org", "Root 3"),
            makeEvent("$r3", 3000, "@bot:example.org", "Unread old"),
            roomA,
        );
        const tUnreadNew = makeThread(
            "$unread-new",
            makeEvent("$unread-new", 400, "@jim:example.org", "Root 4"),
            makeEvent("$r4", 4000, "@bot:example.org", "Unread new"),
            roomB,
        );

        roomA.getThreads = () => [tReadOld, tUnreadOld, tReadNew];
        roomB.getThreads = () => [tUnreadNew];
        (mockClient.getVisibleRooms as ReturnType<typeof vi.fn>).mockReturnValue([roomA, roomB]);

        vi.spyOn(UnreadThreadRooms, "evaluateThreadUnread").mockImplementation((_cli, _room, thread) => {
            if (thread.id === "$unread-old" || thread.id === "$unread-new") {
                return {
                    notificationLevel: NotificationLevel.Notification,
                    notificationCount: 1,
                    hasServerNotifs: true,
                    isRelevantToMe: true,
                };
            }
            return null;
        });

        const { result } = renderHook(() => useSpotlightThreads(true));
        expect(result.current.threads.map((t) => t.thread.id)).toEqual([
            "$unread-new",
            "$unread-old",
            "$read-new",
            "$read-old",
        ]);
        expect(result.current.unreadCount).toBe(2);
        expect(result.current.threads[0].unread).toBe(true);
        expect(result.current.threads[0].rootPreview).toBe("Root 4");
        expect(result.current.threads[0].latestPreview).toBe("@bot:example.org: Unread new");
        expect(result.current.threads[2].unread).toBe(false);
    });

    it("omits rootPreview when rootEvent equals latestEvent", () => {
        const roomA = { roomId: "!a:example.org", name: "Alpha", client: mockClient } as unknown as Room;
        const root = makeEvent("$t1", 1000, "@jim:example.org", "Only root");
        const t = { id: "$t1", rootEvent: root, replyToEvent: root, events: [root], room: roomA } as unknown as Thread;
        roomA.getThreads = () => [t];
        (mockClient.getVisibleRooms as ReturnType<typeof vi.fn>).mockReturnValue([roomA]);
        vi.spyOn(UnreadThreadRooms, "evaluateThreadUnread").mockReturnValue(null);

        const { result } = renderHook(() => useSpotlightThreads(true));
        expect(result.current.threads[0].rootPreview).toBe("");
        expect(result.current.threads[0].latestPreview).toBe("@jim:example.org: Only root");
    });

    it("updates reactively on RoomEvent.Receipt and cleans up listeners on unmount", () => {
        const roomA = { roomId: "!a:example.org", name: "Alpha", client: mockClient } as unknown as Room;
        const t1 = makeThread(
            "$t1",
            makeEvent("$t1", 100, "@jim:example.org", "Root"),
            makeEvent("$r1", 1000, "@bot:example.org", "Reply"),
            roomA,
        );
        roomA.getThreads = () => [t1];
        (mockClient.getVisibleRooms as ReturnType<typeof vi.fn>).mockReturnValue([roomA]);

        let unread = true;
        vi.spyOn(UnreadThreadRooms, "evaluateThreadUnread").mockImplementation(() =>
            unread
                ? {
                      notificationLevel: NotificationLevel.Notification,
                      notificationCount: 1,
                      hasServerNotifs: true,
                      isRelevantToMe: true,
                  }
                : null,
        );

        const { result, unmount } = renderHook(() => useSpotlightThreads(true));
        expect(result.current.unreadCount).toBe(1);

        unread = false;
        act(() => {
            emitter.emit(RoomEvent.Receipt);
            vi.advanceTimersByTime(300);
        });
        expect(result.current.unreadCount).toBe(0);

        unmount();
        expect(emitter.listenerCount(RoomEvent.Receipt)).toBe(0);
        expect(emitter.listenerCount(ThreadEvent.Update)).toBe(0);
    });

    it("caps threads at 20, breaks timestamp ties deterministically, and re-sorts on receipt and ThreadEvent.Update", () => {
        const roomA = { roomId: "!a:example.org", name: "Alpha", client: mockClient } as unknown as Room;
        const threads = Array.from({ length: 22 }, (_, i) =>
            makeThread(
                `$t-${String(i).padStart(2, "0")}`,
                makeEvent(`$t-${String(i).padStart(2, "0")}`, 100, "@jim:example.org", `Root ${i}`),
                makeEvent(
                    `$r-${String(i).padStart(2, "0")}`,
                    i < 2 ? 5000 : 1000 + i,
                    "@bot:example.org",
                    `Reply ${i}`,
                ),
                roomA,
            ),
        );
        // Place $t-01 before $t-00 in input order so a timestamp-only stable sort would keep $t-01 first
        [threads[0], threads[1]] = [threads[1], threads[0]];
        roomA.getThreads = () => threads;
        (mockClient.getVisibleRooms as ReturnType<typeof vi.fn>).mockReturnValue([roomA]);

        const unreadSet = new Set(["$t-00", "$t-01"]);
        vi.spyOn(UnreadThreadRooms, "evaluateThreadUnread").mockImplementation((_cli, _room, thread) =>
            unreadSet.has(thread.id)
                ? {
                      notificationLevel: NotificationLevel.Notification,
                      notificationCount: 1,
                      hasServerNotifs: true,
                      isRelevantToMe: true,
                  }
                : null,
        );

        const { result } = renderHook(() => useSpotlightThreads(true));
        expect(result.current.threads).toHaveLength(20);
        // Same timestamp (5000) -> deterministic thread.id ascending tie-break ($t-00 before $t-01)
        expect(result.current.threads[0].thread.id).toBe("$t-00");
        expect(result.current.threads[1].thread.id).toBe("$t-01");

        // Mark $t-00 read -> moves below unread $t-01
        unreadSet.delete("$t-00");
        act(() => {
            emitter.emit(RoomEvent.Receipt);
            vi.advanceTimersByTime(300);
        });
        expect(result.current.threads[0].thread.id).toBe("$t-01");
        expect(result.current.threads[1].thread.id).toBe("$t-00");

        // New reply on $t-05 -> moves to top of read group
        threads[5] = makeThread(
            "$t-05",
            makeEvent("$t-05", 100, "@jim:example.org", "Root 5"),
            makeEvent("$r-05-new", 9000, "@bot:example.org", "Newest read reply"),
            roomA,
        );
        act(() => {
            (emitter.emit as (ev: string) => boolean)(ThreadEvent.Update);
            vi.advanceTimersByTime(300);
        });
        expect(result.current.threads[1].thread.id).toBe("$t-05");
    });
});
